import { describe, expect, it } from 'vitest';
import { ValidationError } from '../../../shared/domain/errors';
import type { DadosDaAcao } from '../../../shared/motor/dados-da-acao';
import { AlertaDeAcoes, ALERTA_PADRAO, type ConfigDoAlerta } from './alerta-de-acoes';
import { entradaDaAnalise, notasDoDia } from './faixa';

const AGORA = new Date('2026-12-10T12:00:00.000Z');
const criar = (config: Partial<ConfigDoAlerta> = {}) =>
  AlertaDeAcoes.criar({ id: 'a1', subscriberId: 's1', config: { ...ALERTA_PADRAO, ...config }, agora: AGORA });

describe('AlertaDeAcoes — a escolha', () => {
  it('o padrão é a faixa do "Boa oportunidade" da calculadora, com dividendos e 1 ano', () => {
    expect(ALERTA_PADRAO).toEqual({ notaMinima: 65, notaMaxima: 100, objetivo: 'dividendos', periodo: '1a', ativo: true });
  });

  it('recusa nota fora de 0 a 100 ou com casas, máxima menor que a mínima, foco e período desconhecidos — com todas as mensagens', () => {
    const erro = (() => {
      try {
        criar({ notaMinima: 70.5, notaMaxima: 101, objetivo: 'crescimento' as never, periodo: '5a' as never });
      } catch (e) {
        return e;
      }
    })();
    expect(erro).toBeInstanceOf(ValidationError);
    expect((erro as ValidationError).details).toEqual({
      notaMinima: 'A nota vai de 0 a 100, sem casas.',
      notaMaxima: 'A nota vai de 0 a 100, sem casas.',
      objetivo: 'Escolha dividendos ou valorização.',
      periodo: 'Escolha 30 dias, 3 meses ou 1 ano.',
    });
    expect(() => criar({ notaMinima: 70, notaMaxima: 60 })).toThrow(ValidationError);
    expect(criar({ notaMinima: 0, notaMaxima: 0 }).notaMaxima).toBe(0);
  });

  it('uma chave a mais vinda de fora não entra', () => {
    const alerta = criar({ subscriberId: 'outra' } as Partial<ConfigDoAlerta>);
    expect(alerta.subscriberId).toBe('s1');
    expect(alerta.toSnapshot()).not.toHaveProperty('outra');
  });
});

describe('AlertaDeAcoes — a varredura', () => {
  it('avisa só o que ENTROU; a mesma data de novo não avisa nada', () => {
    const alerta = criar();
    expect(alerta.registrarVarredura('2026-12-09', ['WEGE3', 'ABEV3', 'WEGE3'])).toEqual(['ABEV3', 'WEGE3']);
    expect(alerta.registrarVarredura('2026-12-09', ['VALE3'])).toEqual([]);
    expect(alerta.registrarVarredura('2026-12-10', ['WEGE3', 'VALE3'])).toEqual(['VALE3']);
    expect(alerta.naFaixa).toEqual(['VALE3', 'WEGE3']);
    expect(alerta.ultimaVarredura).toBe('2026-12-10');
  });

  it('saiu e voltou: só avisa de novo depois de 7 dias do último aviso', () => {
    const alerta = criar();
    alerta.registrarVarredura('2026-12-01', ['ITUB4']);
    alerta.registrarVarredura('2026-12-02', []);
    expect(alerta.registrarVarredura('2026-12-03', ['ITUB4'])).toEqual([]);
    alerta.registrarVarredura('2026-12-04', []);
    expect(alerta.registrarVarredura('2026-12-08', ['ITUB4'])).toEqual(['ITUB4']);
    expect(alerta.avisadosEm).toEqual({ ITUB4: '2026-12-08' });
  });

  it('o registro de avisos esquece o que passou de 30 dias', () => {
    const alerta = criar();
    alerta.registrarVarredura('2026-10-01', ['PETR4']);
    alerta.registrarVarredura('2026-11-30', ['VALE3']);
    alerta.registrarVarredura('2026-12-01', ['VALE3']);
    expect(alerta.avisadosEm).toEqual({ VALE3: '2026-11-30' });
  });

  it('mudar a escolha ou religar recomeça (o próximo e-mail traz a faixa nova); só ligar/desligar sem mudar a escolha, não', () => {
    const alerta = criar();
    alerta.registrarVarredura('2026-12-09', ['WEGE3']);

    alerta.configurar({ ...ALERTA_PADRAO, ativo: false }, AGORA);
    expect(alerta.naFaixa).toEqual(['WEGE3']);
    alerta.configurar({ ...ALERTA_PADRAO, ativo: true }, AGORA);
    expect(alerta.naFaixa).toEqual([]);

    alerta.registrarVarredura('2026-12-10', ['WEGE3']);
    alerta.configurar({ ...ALERTA_PADRAO, periodo: '3m' }, new Date('2026-12-10T13:00:00.000Z'));
    expect(alerta.naFaixa).toEqual([]);
    expect(alerta.periodo).toBe('3m');
    expect(alerta.atualizadoEm).toEqual(new Date('2026-12-10T13:00:00.000Z'));
    // o aviso de hoje continua segurando: a escolha nova não repete WEGE3 amanhã
    expect(alerta.registrarVarredura('2026-12-11', ['WEGE3'])).toEqual([]);
  });
});

const dados = (codigo: string, extra: Partial<DadosDaAcao> = {}): DadosDaAcao => ({
  codigo,
  nome: `Empresa ${codigo}`,
  preco: 20,
  precoEm: null,
  periodos: {
    '30d': { minima: 19, maxima: 25, valorizacao: -5 },
    '1a': { minima: 18, maxima: 30, valorizacao: 10 },
  },
  pl: 8,
  roe: 20,
  dividaEbitda: 1,
  dy: 7,
  bancoOuSeguradora: false,
  lucros: null,
  ...extra,
});

describe('a nota do dia', () => {
  it('a entrada é a da calculadora: o período escolhido, o que faltou vazio, as réguas do dia', () => {
    expect(entradaDaAnalise(dados('WEGE3', { dy: null, bancoOuSeguradora: null }), 'dividendos', '1a', { cdi: 14.9, ipca: null })).toEqual({
      objetivo: 'dividendos',
      periodo: '1a',
      bancoOuSeguradora: false,
      precoAtual: 20,
      minima: 18,
      maxima: 30,
      valorizacao: 10,
      pl: 8,
      roe: 20,
      dividaEbitda: 1,
      dy: undefined,
      cdi: 14.9,
      ipca: undefined,
      lucros: undefined,
    });
  });

  it('só as que têm nota e estão na faixa, da maior pra menor; sem a faixa do período, sem nota', () => {
    const analises = [
      { codigo: 'BOA3', data: '2026-12-10', dados: dados('BOA3') },
      { codigo: 'RUIM3', data: '2026-12-10', dados: dados('RUIM3', { pl: 60, roe: 1, dy: 0, preco: 29 }) },
      { codigo: 'SEMP3', data: '2026-12-10', dados: dados('SEMP3', { pl: null }) },
      { codigo: 'SEMF3', data: '2026-12-10', dados: dados('SEMF3', { periodos: {} }) },
    ];
    const juros = { cdi: null, ipca: null };

    const todas = notasDoDia(analises, { ...ALERTA_PADRAO, notaMinima: 0 }, juros);
    expect(todas.comNota).toBe(2);
    expect(todas.naFaixa.map((a) => a.codigo)).toEqual(['BOA3', 'RUIM3']);
    expect(todas.naFaixa[0]).toMatchObject({ codigo: 'BOA3', nome: 'Empresa BOA3', preco: 20, veredito: 'boa' });

    const boas = notasDoDia(analises, ALERTA_PADRAO, juros);
    expect(boas.naFaixa.map((a) => a.codigo)).toEqual(['BOA3']);
    // 30 dias não existe pra SEMF3, e nas outras a faixa muda a nota
    expect(notasDoDia(analises, { ...ALERTA_PADRAO, notaMinima: 0, periodo: '3m' }, juros).comNota).toBe(0);
  });
});
