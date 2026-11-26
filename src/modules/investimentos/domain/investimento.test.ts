import { describe, expect, it } from 'vitest';
import { BusinessRuleError, NotFoundError, ValidationError } from '../../../shared/domain/errors';
import {
  Investimento,
  MAX_COTACOES,
  MAX_LANCAMENTOS,
  type DadosDoInvestimento,
  type DadosDoLancamento,
  type InvestimentoProps,
  type LancamentoProps,
} from './investimento';

const agora = new Date('2026-09-17T12:00:00.000Z');
const depois = new Date('2026-09-17T13:00:00.000Z');
const HOJE = '2026-09-17';

const COMPRA: DadosDoLancamento = { tipo: 'compra', data: '2026-09-01', quantidade: 10, preco: 32.15, custos: 4.9 };

/** uma ação com a compra de 10 em 01/09 */
const acao = (dados: Partial<DadosDoInvestimento> = {}, lancamento: DadosDoLancamento | null = COMPRA) =>
  Investimento.criar({
    id: 'inv-1',
    subscriberId: 'sub-1',
    dados: { classe: 'acao', codigo: 'ABCD3', ...dados },
    lancamento: lancamento === null ? undefined : { id: 'l-1', dados: lancamento },
    hoje: HOJE,
    agora,
  });

/** um CDB com uma aplicação de R$ 5.000 em 02/09 */
const cdb = () =>
  Investimento.criar({
    id: 'inv-2',
    subscriberId: 'sub-1',
    dados: { classe: 'renda_fixa', subtipo: 'cdb', emissor: 'Emissor de teste', indexador: 'cdi', taxa: 1.1 },
    lancamento: { id: 'a-1', dados: { tipo: 'compra', data: '2026-09-02', valor: 5000 } },
    hoje: HOJE,
    agora,
  });

/** o AppError lançado, pra conferir mensagem e details */
function erroDe<E extends Error>(tipo: new (...args: never[]) => E, fn: () => unknown): E {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(tipo);
    return e as E;
  }
  return expect.unreachable();
}

const detalhes = (fn: () => unknown) => (erroDe(ValidationError, fn) as ValidationError).details;

/** lança e não muda nada: o estado de antes continua inteiro */
function semMudar(investimento: Investimento, fn: () => unknown) {
  const antes = investimento.toSnapshot();
  expect(fn).toThrow();
  expect(investimento.toSnapshot()).toEqual(antes);
}

describe('Investimento.criar', () => {
  it('nasce com os dados normalizados pelo motor, a primeira operação, a cotação, versão 0 e a hora recebida', () => {
    const investimento = Investimento.criar({
      id: 'inv-1',
      subscriberId: 'sub-1',
      dados: { classe: 'acao', codigo: ' abcd3 ', nome: '  Empresa   de teste ', subtipo: '' },
      lancamento: { id: 'l-1', dados: COMPRA },
      cotacao: { data: '2026-09-17', valor: 35.2 },
      hoje: HOJE,
      agora,
    });
    expect(investimento.toSnapshot()).toEqual({
      id: 'inv-1',
      subscriberId: 'sub-1',
      classe: 'acao',
      codigo: 'ABCD3',
      nome: 'Empresa de teste',
      lancamentos: [
        { id: 'l-1', tipo: 'compra', data: '2026-09-01', quantidade: 10, preco: 32.15, custos: 4.9, criadoEm: agora },
      ],
      cotacoes: [{ data: '2026-09-17', valor: 35.2 }],
      versao: 0,
      criadoEm: agora,
      atualizadoEm: agora,
    });
    // texto vazio é ausente: a chave nem existe (nunca null, nunca "")
    expect('subtipo' in investimento.toSnapshot()).toBe(false);
  });

  it('renda fixa pelo CDI, com aplicação em reais; sem operação nem cotação também nasce', () => {
    expect(cdb().toSnapshot()).toMatchObject({
      classe: 'renda_fixa',
      subtipo: 'cdb',
      emissor: 'Emissor de teste',
      indexador: 'cdi',
      taxa: 1.1,
      lancamentos: [{ id: 'a-1', tipo: 'compra', data: '2026-09-02', valor: 5000 }],
      cotacoes: [],
    });
    const vazio = Investimento.criar({
      id: 'inv-3',
      subscriberId: 'sub-1',
      dados: { classe: 'previdencia', subtipo: 'vgbl', nome: 'Previdência da empresa' },
      hoje: HOJE,
      agora,
    });
    expect(vazio.lancamentos).toEqual([]);
    expect(vazio.cotacoes).toEqual([]);
  });

  it('recusa com TODAS as mensagens de uma vez: dados, operação e cotação, cada uma com o prefixo do campo', () => {
    const erro = erroDe(ValidationError, () =>
      Investimento.criar({
        id: 'inv-1',
        subscriberId: 'sub-1',
        dados: { classe: 'acao', codigo: 'ab cd', nome: 'x'.repeat(61), emissor: 'Emissor de teste' },
        lancamento: { id: 'l-1', dados: { tipo: 'compra', data: '2026-09-18', quantidade: 1.5 } },
        cotacao: { data: '2026-09-17', valor: 0 },
        hoje: HOJE,
        agora,
      }),
    );
    expect(erro.message).toBe('Confira os campos destacados.');
    expect(erro.details).toEqual({
      codigo: 'Use só letras, números, ponto ou traço',
      nome: 'No máximo 60 caracteres',
      emissor: 'Só renda fixa tem emissor',
      'lancamento.quantidade': 'Aqui a quantidade é um número inteiro',
      'lancamento.preco': 'Informe o preço de cada unidade',
      'lancamento.data': 'A data não pode ser depois de hoje',
      'cotacao.valor': 'O preço precisa ser maior que zero',
    });
  });

  it('o identificador da classe é obrigatório (código, tipo ou nome)', () => {
    expect(detalhes(() => acao({ codigo: '  ' }))).toEqual({ codigo: 'Informe o código (ex.: ABCD3)' });
    expect(
      detalhes(() =>
        Investimento.criar({ id: 'i', subscriberId: 's', dados: { classe: 'tesouro' }, hoje: HOJE, agora }),
      ),
    ).toEqual({ subtipo: 'Escolha o título' });
    expect(
      detalhes(() => Investimento.criar({ id: 'i', subscriberId: 's', dados: { classe: 'fundo' }, hoje: HOJE, agora })),
    ).toEqual({ nome: 'Dê um nome pra esse investimento' });
  });

  it('data depois de hoje (no fuso do produto, que vem de fora) → 400 no campo da operação e no da cotação', () => {
    expect(
      detalhes(() =>
        Investimento.criar({
          id: 'i',
          subscriberId: 's',
          dados: { classe: 'acao', codigo: 'ABCD3' },
          lancamento: { id: 'l', dados: { ...COMPRA, data: '2026-09-18' } },
          cotacao: { data: '2026-09-18', valor: 30 },
          hoje: HOJE,
          agora,
        }),
      ),
    ).toEqual({ 'lancamento.data': 'A data não pode ser depois de hoje', 'cotacao.data': 'A data não pode ser depois de hoje' });
  });

  it('data que nem existe recebe a mensagem do formato, não a de "depois de hoje"', () => {
    expect(detalhes(() => acao({}, { ...COMPRA, data: '17/09/2026' }))).toEqual({ 'lancamento.data': 'Data inválida' });
    expect(detalhes(() => acao({}, { ...COMPRA, data: '2026-02-30' }))).toEqual({ 'lancamento.data': 'Data inválida' });
  });

  it('classe fora do catálogo → 400 só na classe (a operação depende dela e nem é conferida)', () => {
    expect(detalhes(() => acao({ classe: 'poupanca' as never }, { ...COMPRA, quantidade: 1.5 }))).toEqual({
      classe: 'Escolha o tipo de investimento',
    });
  });

  it('a primeira operação precisa ser uma compra: 422 com a frase do motor no campo da operação', () => {
    const erro = erroDe(BusinessRuleError, () => acao({}, { tipo: 'venda', data: '2026-09-01', quantidade: 1, preco: 10 }));
    expect(erro.message).toBe('Não há compra até 01/09/2026. Registre a compra antes.');
    expect(erro.details).toEqual({ 'lancamento.data': 'Não há compra até 01/09/2026. Registre a compra antes.' });

    // no modo valor, a compra se chama aplicação
    expect(
      erroDe(BusinessRuleError, () =>
        Investimento.criar({
          id: 'i',
          subscriberId: 's',
          dados: { classe: 'outro', nome: 'Cofrinho' },
          lancamento: { id: 'l', dados: { tipo: 'provento', data: '2026-09-03', valor: 2 } },
          hoje: HOJE,
          agora,
        }),
      ).message,
    ).toBe('Não há aplicação até 03/09/2026. Registre a aplicação antes.');
  });
});

describe('alterar', () => {
  it('undefined fica como está, null limpa, e o motor normaliza; atualizadoEm é a hora recebida', () => {
    const investimento = acao({ nome: 'Empresa de teste' });
    investimento.alterar({ codigo: ' wxyz4 ', nome: null }, HOJE, depois);
    const snap = investimento.toSnapshot();
    expect(snap).toMatchObject({ codigo: 'WXYZ4', criadoEm: agora, atualizadoEm: depois, versao: 0 });
    expect('nome' in snap).toBe(false);
    expect(snap.lancamentos).toHaveLength(1);
  });

  it('troca a classe dentro do mesmo modo e mantém as operações (Ações → FIIs, CDB → Tesouro)', () => {
    const investimento = acao();
    investimento.alterar({ classe: 'fii', codigo: 'ABCD11' }, HOJE, depois);
    expect(investimento.toSnapshot()).toMatchObject({ classe: 'fii', codigo: 'ABCD11', lancamentos: [{ id: 'l-1' }] });

    const rendaFixa = cdb();
    rendaFixa.alterar({ classe: 'tesouro', subtipo: 'selic', emissor: null, indexador: 'selic', taxa: null }, HOJE, depois);
    expect(rendaFixa.toSnapshot()).toMatchObject({ classe: 'tesouro', subtipo: 'selic', indexador: 'selic' });
    expect('emissor' in rendaFixa.toSnapshot()).toBe(false);
  });

  it('de um modo pro outro → 422 com a frase do contrato, e nada muda', () => {
    const investimento = acao();
    semMudar(investimento, () => investimento.alterar({ classe: 'renda_fixa' }, HOJE, depois));
    const erro = erroDe(BusinessRuleError, () => investimento.alterar({ classe: 'renda_fixa', subtipo: 'cdb' }, HOJE, depois));
    expect(erro.message).toBe(
      'Não dá pra trocar Ações por Renda fixa: o jeito de registrar é outro. Crie um investimento novo.',
    );
    expect(erroDe(BusinessRuleError, () => cdb().alterar({ classe: 'cripto' }, HOJE, depois)).message).toBe(
      'Não dá pra trocar Renda fixa por Criptomoedas: o jeito de registrar é outro. Crie um investimento novo.',
    );
  });

  it('operação que não cabe na classe nova (cripto com fração → ação) → 422 com a frase, e nada muda', () => {
    const cripto = Investimento.criar({
      id: 'inv-9',
      subscriberId: 'sub-1',
      dados: { classe: 'cripto', codigo: 'ABC' },
      lancamento: { id: 'l-1', dados: { tipo: 'compra', data: '2026-09-01', quantidade: 0.5, preco: 100 } },
      hoje: HOJE,
      agora,
    });
    const erro = erroDe(BusinessRuleError, () => cripto.alterar({ classe: 'acao' }, HOJE, depois));
    expect(erro.message).toBe(
      'Não dá pra trocar Criptomoedas por Ações: a operação de 01/09/2026 não cabe em Ações. Aqui a quantidade é um número inteiro.',
    );
    expect(erro.details).toEqual({ classe: erro.message });
    semMudar(cripto, () => cripto.alterar({ classe: 'acao' }, HOJE, depois));
  });

  it('dados inválidos → 400 com todas as mensagens, e nada muda (nem o que veio certo junto)', () => {
    const rendaFixa = cdb();
    const antes = rendaFixa.toSnapshot();
    expect(detalhes(() => rendaFixa.alterar({ nome: 'Reserva', taxa: null, emissor: 'x'.repeat(61) }, HOJE, depois))).toEqual({
      taxa: 'Informe a taxa contratada',
      emissor: 'No máximo 60 caracteres',
    });
    expect(rendaFixa.toSnapshot()).toEqual(antes);
  });

  it('trocar nome ou código nunca é barrado pelas operações — nem por dado antigo que não fecharia mais', () => {
    const antigo = Investimento.restaurar({
      ...acao().toSnapshot(),
      lancamentos: [{ id: 'v-1', tipo: 'venda', data: '2026-09-01', quantidade: 1, preco: 10, criadoEm: agora }],
    });
    antigo.alterar({ nome: 'Renomeado', codigo: 'WXYZ4' }, HOJE, depois);
    expect(antigo.toSnapshot()).toMatchObject({ nome: 'Renomeado', codigo: 'WXYZ4' });
  });

  it('classe fora do catálogo → 400 na classe', () => {
    expect(detalhes(() => acao().alterar({ classe: 'poupanca' as never }, HOJE, depois))).toEqual({
      classe: 'Escolha o tipo de investimento',
    });
  });

  it('ignora chaves extras: id, dono, versão e datas de criação não mudam', () => {
    const investimento = acao();
    investimento.alterar(
      { nome: 'Outro nome', id: 'x', subscriberId: 'invasor', versao: 99, criadoEm: new Date(0), lancamentos: [] } as never,
      HOJE,
      depois,
    );
    expect(investimento.toSnapshot()).toMatchObject({
      id: 'inv-1',
      subscriberId: 'sub-1',
      versao: 0,
      criadoEm: agora,
      nome: 'Outro nome',
      lancamentos: [{ id: 'l-1' }],
    });
  });
});

describe('registrarLancamento', () => {
  it('põe a operação na ordem do motor: no mesmo dia compra → venda → provento, seja qual for o id', () => {
    const investimento = acao();
    investimento.registrarLancamento('l-2', { tipo: 'provento', data: '2026-09-10', valor: 8.5 }, HOJE, depois);
    investimento.registrarLancamento('l-3', { tipo: 'venda', data: '2026-09-10', quantidade: 2, preco: 35 }, HOJE, depois);
    investimento.registrarLancamento('l-4', { tipo: 'compra', data: '2026-09-10', quantidade: 1, preco: 34 }, HOJE, depois);
    expect(investimento.lancamentos.map((l) => l.id)).toEqual(['l-1', 'l-4', 'l-3', 'l-2']);
    expect(investimento.lancamentos[3]).toEqual({ id: 'l-2', tipo: 'provento', data: '2026-09-10', valor: 8.5, criadoEm: depois });
    expect(investimento.atualizadoEm).toEqual(depois);
  });

  it('venda maior que a posição → 422 com a frase do motor no campo quantidade, e nada muda', () => {
    const investimento = acao();
    const venda: DadosDoLancamento = { tipo: 'venda', data: '2026-09-15', quantidade: 11, preco: 35 };
    const erro = erroDe(BusinessRuleError, () => investimento.registrarLancamento('l-2', venda, HOJE, depois));
    expect(erro.message).toBe('Em 15/09/2026 você tinha 10 e a venda é de 11.');
    expect(erro.details).toEqual({ quantidade: 'Em 15/09/2026 você tinha 10 e a venda é de 11.' });
    semMudar(investimento, () => investimento.registrarLancamento('l-2', venda, HOJE, depois));
  });

  it('venda antes da primeira compra, ou depois de vender tudo → 422', () => {
    const investimento = acao();
    expect(
      erroDe(BusinessRuleError, () =>
        investimento.registrarLancamento('l-2', { tipo: 'venda', data: '2026-08-31', quantidade: 1, preco: 30 }, HOJE, depois),
      ).message,
    ).toBe('Não há compra até 31/08/2026. Registre a compra antes.');

    investimento.registrarLancamento('l-3', { tipo: 'venda', data: '2026-09-05', quantidade: 10, preco: 33 }, HOJE, depois);
    expect(
      erroDe(BusinessRuleError, () =>
        investimento.registrarLancamento('l-4', { tipo: 'venda', data: '2026-09-06', quantidade: 1, preco: 33 }, HOJE, depois),
      ).message,
    ).toBe('Em 06/09/2026 você não tinha nada desse investimento pra vender.');
  });

  it('o que cada tipo aceita é do motor: provento de ação é em reais, sem quantidade nem taxa', () => {
    expect(
      detalhes(() =>
        acao().registrarLancamento('l-2', { tipo: 'provento', data: '2026-09-10', quantidade: 3, custos: 1 }, HOJE, depois),
      ),
    ).toEqual({
      valor: 'Informe quanto você recebeu',
      quantidade: 'Aqui não tem quantidade: informe o valor em reais',
      custos: 'Provento não tem taxa',
    });
    expect(
      detalhes(() => cdb().registrarLancamento('a-2', { tipo: 'venda', data: '2026-09-10' }, HOJE, depois)),
    ).toEqual({ valor: 'Informe quanto você resgatou' });
  });

  it('data depois de hoje → 400 no campo data (sem prefixo fora da criação)', () => {
    expect(detalhes(() => acao().registrarLancamento('l-2', { ...COMPRA, data: '2026-09-18' }, HOJE, depois))).toEqual({
      data: 'A data não pode ser depois de hoje',
    });
  });

  it(`no limite de ${MAX_LANCAMENTOS} operações → 422`, () => {
    const base = acao().toSnapshot();
    const cheio = Investimento.restaurar({
      ...base,
      lancamentos: Array.from({ length: MAX_LANCAMENTOS }, (_, i): LancamentoProps => ({ ...base.lancamentos[0]!, id: `c-${i}` })),
    });
    const erro = erroDe(BusinessRuleError, () =>
      cheio.registrarLancamento('l-novo', { tipo: 'provento', data: '2026-09-10', valor: 1 }, HOJE, depois),
    );
    expect(erro.message).toBe('Esse investimento chegou no limite de 1.000 operações.');
  });

  it('id repetido é defeito de quem chamou (o id vem do gerador), não erro da pessoa', () => {
    expect(() => acao().registrarLancamento('l-1', { tipo: 'provento', data: '2026-09-10', valor: 1 }, HOJE, depois)).toThrow(
      'já existe',
    );
  });
});

describe('substituirLancamento', () => {
  it('troca a operação inteira (o que não veio some), mantém o id e a data de criação, e reordena', () => {
    const investimento = acao();
    investimento.registrarLancamento('l-2', { tipo: 'compra', data: '2026-09-05', quantidade: 1, preco: 33 }, HOJE, depois);
    const maisTarde = new Date('2026-09-17T14:00:00.000Z');
    investimento.substituirLancamento('l-1', { tipo: 'compra', data: '2026-09-08', quantidade: 3, preco: 31 }, HOJE, maisTarde);

    // a compra de 01/09 passou pra 08/09: agora vem depois da de 05/09; e os custos que não vieram sumiram
    expect(investimento.lancamentos.map((l) => l.id)).toEqual(['l-2', 'l-1']);
    expect(investimento.lancamentos[1]).toEqual({ id: 'l-1', tipo: 'compra', data: '2026-09-08', quantidade: 3, preco: 31, criadoEm: agora });
    expect(investimento.atualizadoEm).toEqual(maisTarde);
  });

  it('operação que não é deste investimento → 404 "Operação não encontrada."', () => {
    const erro = erroDe(NotFoundError, () => acao().substituirLancamento('nao-existe', COMPRA, HOJE, depois));
    expect(erro.message).toBe('Operação não encontrada.');
  });

  it('troca que quebra a sequência (a compra encolhe abaixo da venda de depois) → 422, e nada muda', () => {
    const investimento = acao();
    investimento.registrarLancamento('l-2', { tipo: 'venda', data: '2026-09-10', quantidade: 8, preco: 35 }, HOJE, depois);
    const menor: DadosDoLancamento = { ...COMPRA, quantidade: 5 };
    expect(erroDe(BusinessRuleError, () => investimento.substituirLancamento('l-1', menor, HOJE, depois)).message).toBe(
      'Em 10/09/2026 você tinha 5 e a venda é de 8.',
    );
    semMudar(investimento, () => investimento.substituirLancamento('l-1', menor, HOJE, depois));
  });

  it('dado inválido → 400 com as mensagens do motor', () => {
    expect(detalhes(() => acao().substituirLancamento('l-1', { tipo: 'compra', data: '2026-09-01' }, HOJE, depois))).toEqual({
      quantidade: 'Informe a quantidade',
      preco: 'Informe o preço de cada unidade',
    });
  });
});

describe('removerLancamento', () => {
  it('apaga a operação', () => {
    const investimento = acao();
    investimento.registrarLancamento('l-2', { tipo: 'provento', data: '2026-09-10', valor: 8.5 }, HOJE, depois);
    investimento.removerLancamento('l-2', depois);
    expect(investimento.lancamentos.map((l) => l.id)).toEqual(['l-1']);
  });

  it('a compra que sustenta uma venda de depois não sai: 422 "Não dá pra apagar essa operação. …", e nada muda', () => {
    const investimento = acao();
    investimento.registrarLancamento('l-2', { tipo: 'venda', data: '2026-09-10', quantidade: 2, preco: 35 }, HOJE, depois);
    const erro = erroDe(BusinessRuleError, () => investimento.removerLancamento('l-1', depois));
    expect(erro.message).toBe('Não dá pra apagar essa operação. Não há compra até 10/09/2026. Registre a compra antes.');
    expect(erro.details).toEqual({ data: 'Não há compra até 10/09/2026. Registre a compra antes.' });
    semMudar(investimento, () => investimento.removerLancamento('l-1', depois));

    // com duas compras, a que sobra não cobre a venda
    investimento.registrarLancamento('l-3', { tipo: 'compra', data: '2026-09-05', quantidade: 5, preco: 33 }, HOJE, depois);
    investimento.registrarLancamento('l-4', { tipo: 'venda', data: '2026-09-11', quantidade: 12, preco: 36 }, HOJE, depois);
    expect(erroDe(BusinessRuleError, () => investimento.removerLancamento('l-3', depois)).message).toBe(
      'Não dá pra apagar essa operação. Em 11/09/2026 você tinha 8 e a venda é de 12.',
    );
  });

  it('operação que não é deste investimento → 404', () => {
    expect(erroDe(NotFoundError, () => acao().removerLancamento('nao-existe', depois)).message).toBe('Operação não encontrada.');
  });
});

describe('definirCotacao / removerCotacao', () => {
  it('uma por dia: cria ou troca a daquele dia, sempre em ordem de data', () => {
    const investimento = acao();
    investimento.definirCotacao('2026-09-10', 33, HOJE, depois);
    investimento.definirCotacao('2026-09-05', 31, HOJE, depois);
    investimento.definirCotacao('2026-09-10', 34.12345678, HOJE, depois);
    expect(investimento.cotacoes).toEqual([
      { data: '2026-09-05', valor: 31 },
      { data: '2026-09-10', valor: 34.12345678 },
    ]);
    expect(investimento.atualizadoEm).toEqual(depois);
  });

  it('cotas: o preço de uma unidade (positivo, até 8 casas); valor: o saldo (zero vale, 2 casas)', () => {
    expect(detalhes(() => acao().definirCotacao('2026-09-10', 0, HOJE, depois))).toEqual({
      valor: 'O preço precisa ser maior que zero',
    });
    expect(detalhes(() => acao().definirCotacao('2026-09-10', 0.123456789, HOJE, depois))).toEqual({
      valor: 'No máximo 8 casas decimais',
    });
    const rendaFixa = cdb();
    rendaFixa.definirCotacao('2026-09-10', 0, HOJE, depois);
    expect(rendaFixa.cotacoes).toEqual([{ data: '2026-09-10', valor: 0 }]);
    expect(detalhes(() => rendaFixa.definirCotacao('2026-09-11', 10.005, HOJE, depois))).toEqual({
      valor: 'No máximo 2 casas decimais',
    });
  });

  it('data depois de hoje, data que não existe e antes de 1970 → 400 no campo data; os dois campos juntos', () => {
    expect(detalhes(() => acao().definirCotacao('2026-09-18', 30, HOJE, depois))).toEqual({
      data: 'A data não pode ser depois de hoje',
    });
    expect(detalhes(() => acao().definirCotacao('2026-02-30', 30, HOJE, depois))).toEqual({ data: 'Data inválida' });
    expect(detalhes(() => acao().definirCotacao('1969-12-31', 30, HOJE, depois))).toEqual({
      data: 'Confere a data? Está antes de 1970',
    });
    expect(detalhes(() => acao().definirCotacao('2026-09-18', -1, HOJE, depois))).toEqual({
      data: 'A data não pode ser depois de hoje',
      valor: 'O preço precisa ser maior que zero',
    });
  });

  it(`no limite de ${MAX_COTACOES} cotações, dia novo → 422; trocar a de um dia que já tem continua valendo`, () => {
    const dias = Array.from({ length: MAX_COTACOES }, (_, i) => new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10));
    const cheio = Investimento.restaurar({ ...acao().toSnapshot(), cotacoes: dias.map((data) => ({ data, valor: 30 })) });

    const erro = erroDe(BusinessRuleError, () => cheio.definirCotacao('2026-09-17', 35, HOJE, depois));
    expect(erro.message).toBe('Esse investimento chegou no limite de 1.000 cotações. Apague uma antiga pra registrar outra.');
    cheio.definirCotacao(dias[0]!, 31, HOJE, depois);
    expect(cheio.cotacoes[0]).toEqual({ data: dias[0], valor: 31 });
  });

  it('removerCotacao apaga a do dia; dia sem cotação → 404 "Cotação não encontrada."', () => {
    const investimento = acao();
    investimento.definirCotacao('2026-09-10', 33, HOJE, depois);
    investimento.removerCotacao('2026-09-10', depois);
    expect(investimento.cotacoes).toEqual([]);
    expect(erroDe(NotFoundError, () => investimento.removerCotacao('2026-09-10', depois)).message).toBe('Cotação não encontrada.');
  });
});

describe('cópias', () => {
  it('restaurar reconstrói sem validar e guarda cópia: mexer nas props de origem não altera o investimento', () => {
    const props: InvestimentoProps = { ...acao().toSnapshot(), versao: 7 };
    const investimento = Investimento.restaurar(props);
    props.lancamentos[0]!.quantidade = 999;
    props.criadoEm.setFullYear(1990);
    expect(investimento.lancamentos[0]!.quantidade).toBe(10);
    expect(investimento.criadoEm).toEqual(agora);
    expect(investimento.versao).toBe(7);
  });

  it('toSnapshot e os getters devolvem cópias: mexer nelas (datas inclusive) não altera o investimento', () => {
    const investimento = acao();
    const snap = investimento.toSnapshot();
    snap.lancamentos[0]!.preco = 1;
    snap.criadoEm.setFullYear(1990);
    (investimento.lancamentos as LancamentoProps[])[0]!.preco = 2;
    investimento.criadoEm.setFullYear(1991);
    investimento.atualizadoEm.setFullYear(1992);
    expect(investimento.toSnapshot()).toEqual(acao().toSnapshot());
  });

  it('as mudanças nunca mexem na versão: quem sobe é o repositório, na gravação', () => {
    const investimento = Investimento.restaurar({ ...acao().toSnapshot(), versao: 3 });
    investimento.alterar({ nome: 'Novo' }, HOJE, depois);
    investimento.registrarLancamento('l-2', { tipo: 'provento', data: '2026-09-10', valor: 1 }, HOJE, depois);
    investimento.definirCotacao('2026-09-10', 33, HOJE, depois);
    expect(investimento.versao).toBe(3);
  });
});
