import { beforeEach, describe, expect, it } from 'vitest';
import type { EmailMessage, Mailer } from '../../../shared/application/ports';
import { FixedClock, InMemoryMailer } from '../../../shared/infra/in-memory/doubles';
import type { DadosDaAcao } from '../../../shared/motor/dados-da-acao';
import { InMemoryBolsaRepository } from '../../bolsa/infra';
import { Subscriber } from '../../identidade';
import { InMemorySubscribersRepository } from '../../identidade/infra';
import { AlertaDeAcoes, ALERTA_PADRAO } from '../domain/alerta-de-acoes';
import { AvisarAlertasUseCase, InMemoryAlertasRepository } from '../infra';
import { assuntoAcoesNaFaixa, emailAcoesNaFaixa } from './emails/acoes-na-faixa';

const HOJE = '2026-12-10';
const DEPOIS_DO_FECHAMENTO = '2026-12-10T22:30:00.000Z';

let clock: FixedClock;
let subscribers: InMemorySubscribersRepository;
let bolsa: InMemoryBolsaRepository;
let alertas: InMemoryAlertasRepository;
let mailer: InMemoryMailer;
const liberados = new Set(['eu@teste.dindin.dev', 'outra@teste.dindin.dev']);
const liberacao = { liberado: (email: string) => liberados.has(email) };

const dados = (codigo: string, extra: Partial<DadosDaAcao> = {}): DadosDaAcao => ({
  codigo,
  nome: `Empresa ${codigo}`,
  preco: 20,
  precoEm: null,
  periodos: { '1a': { minima: 18, maxima: 30, valorizacao: 10 } },
  pl: 8,
  roe: 20,
  dividaEbitda: 1,
  dy: 7,
  bancoOuSeguradora: false,
  lucros: null,
  ...extra,
});
/** nota alta (passa de 65) e nota baixa */
const BOA = (codigo: string) => dados(codigo);
const RUIM = (codigo: string) => dados(codigo, { pl: 60, roe: 1, dy: 0, preco: 29 });

async function cadastrar(email: string, { verificado = true, ativo = true } = {}): Promise<string> {
  const agora = clock.now();
  const s = Subscriber.criar({ id: `sub-${email}`, email, tokenHash: `hash-${email}`, tokenExpiraEm: agora, agora });
  if (verificado) s.consumirLinkMagico(agora);
  if (!ativo) s.descadastrar(agora);
  await subscribers.save(s);
  return s.id;
}

async function alertaPara(subscriberId: string, config = ALERTA_PADRAO) {
  const alerta = AlertaDeAcoes.criar({ id: `alerta-${subscriberId}`, subscriberId, config, agora: clock.now() });
  await alertas.save(alerta);
  return alerta;
}

async function varreduraDe(data: string, analises: DadosDaAcao[]) {
  await bolsa.trocarAnalises(data, analises.map((d) => ({ codigo: d.codigo, data, dados: d })));
  await bolsa.concluirVarredura(data, { cdi: null, ipca: null }, clock.now());
}

const avisar = (m: Mailer = mailer) => new AvisarAlertasUseCase(alertas, subscribers, bolsa, liberacao, m, clock, { appUrl: 'https://dindin.app/' });

beforeEach(() => {
  clock = new FixedClock(DEPOIS_DO_FECHAMENTO);
  subscribers = new InMemorySubscribersRepository();
  bolsa = new InMemoryBolsaRepository();
  alertas = new InMemoryAlertasRepository({ subscriberExists: async (id) => (await subscribers.findById(id)) !== null });
  mailer = new InMemoryMailer();
});

describe('AvisarAlertasUseCase', () => {
  it('sem a varredura de HOJE concluída, nada acontece (o e-mail nunca fala de pregão velho)', async () => {
    await alertaPara(await cadastrar('eu@teste.dindin.dev'));
    expect(await avisar().execute()).toMatchObject({ data: HOJE, varreduraDeHoje: false, alertas: 0 });

    await varreduraDe('2026-12-09', [BOA('WEGE3')]);
    expect(await avisar().execute()).toMatchObject({ varreduraDeHoje: false, enviados: 0 });
    expect(mailer.sent).toEqual([]);
  });

  it('manda o que entrou na faixa, uma vez; no dia seguinte, só o que entrou de novo', async () => {
    await alertaPara(await cadastrar('eu@teste.dindin.dev'));
    await varreduraDe(HOJE, [BOA('WEGE3'), BOA('ABEV3'), RUIM('VALE3')]);

    expect(await avisar().execute()).toEqual({
      data: HOJE,
      varreduraDeHoje: true,
      alertas: 1,
      enviados: 1,
      semNovidade: 0,
      jaVistos: 0,
      pulados: 0,
      falhas: 0,
    });
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]!.to).toBe('eu@teste.dindin.dev');
    expect(mailer.sent[0]!.subject).toBe('2 ações entraram na sua faixa de nota');

    // de novo hoje: já visto, sem e-mail
    expect(await avisar().execute()).toMatchObject({ jaVistos: 1, enviados: 0 });

    clock.set('2026-12-11T22:30:00.000Z');
    await varreduraDe('2026-12-11', [BOA('WEGE3'), BOA('ABEV3'), BOA('VALE3')]);
    expect(await avisar().execute()).toMatchObject({ enviados: 1 });
    expect(mailer.sent[1]!.subject).toBe('VALE3 entrou na sua faixa de nota');
    expect(mailer.sent[1]!.text).toContain('Hoje, 3 ações estão na faixa.');

    // nada novo no outro dia: grava o estado, sem e-mail
    clock.set('2026-12-14T22:30:00.000Z');
    await varreduraDe('2026-12-14', [BOA('WEGE3'), BOA('ABEV3'), BOA('VALE3')]);
    expect(await avisar().execute()).toMatchObject({ semNovidade: 1, enviados: 0 });
    expect((await alertas.findBySubscriber('sub-eu@teste.dindin.dev'))!.ultimaVarredura).toBe('2026-12-14');
  });

  it('pula conta fora da lista dos liberados, descadastrada, sem e-mail confirmado ou alerta desligado', async () => {
    await alertaPara(await cadastrar('fora@teste.dindin.dev'));
    await alertaPara(await cadastrar('outra@teste.dindin.dev', { ativo: false }));
    await alertaPara(await cadastrar('eu@teste.dindin.dev', { verificado: false }));
    const desligado = await cadastrar('quarta@teste.dindin.dev');
    liberados.add('quarta@teste.dindin.dev');
    await alertaPara(desligado, { ...ALERTA_PADRAO, ativo: false });
    await varreduraDe(HOJE, [BOA('WEGE3')]);

    expect(await avisar().execute()).toMatchObject({ alertas: 3, pulados: 3, enviados: 0 });
    expect(mailer.sent).toEqual([]);
    liberados.delete('quarta@teste.dindin.dev');
  });

  it('o envio falhou: desfaz a reserva e o estado, e a próxima execução manda', async () => {
    await alertaPara(await cadastrar('eu@teste.dindin.dev'));
    await varreduraDe(HOJE, [BOA('WEGE3')]);
    const quebrado: Mailer = {
      send: async () => {
        throw new Error('provedor fora do ar');
      },
    };

    expect(await avisar(quebrado).execute()).toMatchObject({ falhas: 1, enviados: 0 });
    const depois = (await alertas.findBySubscriber('sub-eu@teste.dindin.dev'))!;
    expect(depois.ultimaVarredura).toBeNull();
    expect(depois.naFaixa).toEqual([]);

    expect(await avisar().execute()).toMatchObject({ enviados: 1 });
    expect(mailer.sent[0]!.subject).toBe('WEGE3 entrou na sua faixa de nota');
  });

  it('outra execução reservou entre a leitura e o envio: esta não manda', async () => {
    await alertaPara(await cadastrar('eu@teste.dindin.dev'));
    await varreduraDe(HOJE, [BOA('WEGE3')]);
    const listAtivos = alertas.listAtivos.bind(alertas);
    alertas.listAtivos = async () => {
      const lidos = await listAtivos();
      // a "outra execução" reserva logo depois desta ler
      await alertas.reservarVarredura(lidos[0]!.id, null, HOJE);
      return lidos;
    };

    expect(await avisar().execute()).toMatchObject({ jaVistos: 1, enviados: 0 });
    expect(mailer.sent).toEqual([]);
  });

  it('cada alerta com a sua faixa e o seu foco', async () => {
    await alertaPara(await cadastrar('eu@teste.dindin.dev'));
    await alertaPara(await cadastrar('outra@teste.dindin.dev'), { ...ALERTA_PADRAO, notaMinima: 0, notaMaxima: 40 });
    await varreduraDe(HOJE, [BOA('WEGE3'), RUIM('VALE3')]);

    expect(await avisar().execute()).toMatchObject({ enviados: 2 });
    const para = Object.fromEntries(mailer.sent.map((m: EmailMessage) => [m.to, m.subject]));
    expect(para).toEqual({
      'eu@teste.dindin.dev': 'WEGE3 entrou na sua faixa de nota',
      'outra@teste.dindin.dev': 'VALE3 entrou na sua faixa de nota',
    });
  });
});

describe('o e-mail', () => {
  const config = { ...ALERTA_PADRAO };
  const novas = [
    { codigo: 'WEGE3', nome: 'WEG S.A.', nota: 72, veredito: 'boa' as const, preco: 40.1 },
    { codigo: 'AB&C3', nome: '<script>', nota: 66, veredito: 'boa' as const, preco: 5 },
  ];

  it('diz o pregão, a faixa escolhida, cada ação com nota, veredito e preço, o total, o link e que não é recomendação', () => {
    const email = emailAcoesNaFaixa({ para: 'eu@teste.dindin.dev', appUrl: 'https://dindin.app/', config, data: HOJE, novas, totalNaFaixa: 5 });
    expect(email.subject).toBe('2 ações entraram na sua faixa de nota');
    expect(email.text).toContain(
      'Pelo fechamento da bolsa de 10/12/2026, estas ações entraram na faixa que você escolheu (nota de 65 a 100, foco em dividendos, preço de 1 ano):',
    );
    expect(email.text).toContain('WEGE3 · WEG S.A. · nota 72 (Boa oportunidade) · R$\u00a040,10');
    expect(email.text).toContain('Hoje, 5 ações estão na faixa. Veja a lista e mude o alerta:\nhttps://dindin.app/conta/alertas');
    expect(email.text).toContain('Não é recomendação de compra.');
    // o HTML escapa o que vem da fonte
    expect(email.html).toContain('<strong>AB&amp;C3</strong>');
    expect(email.html).not.toContain('<script>');
  });

  it('uma ação só: o assunto diz qual', () => {
    expect(assuntoAcoesNaFaixa([novas[0]!])).toBe('WEGE3 entrou na sua faixa de nota');
  });
});
