import { beforeEach, describe, expect, it } from 'vitest';
import { FixedClock } from '../../../shared/infra/in-memory/doubles';
import type { AcaoDaBrapi } from '../../../shared/motor/dados-da-acao';
import type { ItemDaLista } from '../domain/bolsa';
import {
  createBolsaModule,
  InMemoryBolsaRepository,
  InMemoryFonteDaBolsa,
  InMemoryFonteDeJuros,
  SemFonteDaBolsa,
  type AtualizarBolsaConfig,
} from '../infra';

/** quinta-feira, 10/12/2026, 19h em São Paulo: depois do fechamento */
const DEPOIS_DO_FECHAMENTO = '2026-12-10T22:00:00.000Z';
const DIA = 86_400_000;

/** uma ação com R$ 2 milhões por dia (passa no volume mínimo) */
const liquida = (codigo: string, fechamento = 20): ItemDaLista => ({ codigo, nome: codigo, fechamento, volume: 2_000_000 / fechamento });

function respostaDaBrapi(codigo: string, preco: number, agora = new Date(DEPOIS_DO_FECHAMENTO)): AcaoDaBrapi {
  const fim = Math.floor(agora.getTime() / 1000);
  return {
    symbol: codigo,
    longName: `Empresa ${codigo}`,
    regularMarketPrice: preco,
    fiftyTwoWeekLow: preco * 0.7,
    fiftyTwoWeekHigh: preco * 1.3,
    priceEarnings: 8,
    historicalDataPrice: Array.from({ length: 92 }, (_, i) => {
      const close = preco + ((91 - i) % 4) - 1.5;
      return { date: fim - (91 - i) * 86_400, low: close - 0.5, high: close + 0.5, close, adjustedClose: close };
    }),
    summaryProfile: { industry: 'Utilities' },
    defaultKeyStatistics: { trailingPE: 8, dividendYield: 0.07, '52WeekChange': 0.1 },
    financialData: { returnOnEquity: 0.19, totalDebt: 100, totalCash: 50, ebitda: 100 },
  };
}

let clock: FixedClock;
let bolsa: InMemoryBolsaRepository;
let fonte: InMemoryFonteDaBolsa;
let juros: InMemoryFonteDeJuros;
let logs: Array<{ message: string; context: Record<string, unknown> }>;

function atualizar(config: Partial<AtualizarBolsaConfig> = {}, outraFonte = fonte) {
  return createBolsaModule({
    bolsa,
    fonte: outraFonte,
    fonteDeJuros: juros,
    clock,
    config: { cotaMensal: 450, ...config },
    logger: { warn: (message, context) => logs.push({ message, context }) },
  }).atualizar.execute();
}

beforeEach(() => {
  clock = new FixedClock(DEPOIS_DO_FECHAMENTO);
  bolsa = new InMemoryBolsaRepository();
  fonte = new InMemoryFonteDaBolsa(
    [liquida('WEGE3', 40), liquida('VALE3', 60), { codigo: 'POUC3', nome: null, fechamento: 5, volume: 100 }],
    { WEGE3: respostaDaBrapi('WEGE3', 40), VALE3: respostaDaBrapi('VALE3', 60), POUC3: respostaDaBrapi('POUC3', 5) },
  );
  juros = new InMemoryFonteDeJuros({ cdi: 14.9, ipca: 4.46 });
  logs = [];
});

describe('AtualizarBolsaUseCase', () => {
  it('dia útil: a lista, o rodízio só das líquidas, os juros e as análises do dia; a varredura fica concluída', async () => {
    const r = await atualizar();

    expect(r).toEqual({
      data: '2026-12-10',
      situacao: 'feita',
      pedidos: 3,
      pedidosNoMes: 3,
      acoesNaLista: 3,
      universo: 2,
      fundamentosBuscados: 2,
      fundamentosFalharam: 0,
      analises: 2,
      juros: { cdi: 14.9, ipca: 4.46 },
    });
    // a ilíquida nunca é buscada
    expect(fonte.pedidos).toEqual(['lista', 'VALE3', 'WEGE3']);
    expect((await bolsa.listarFundamentos()).map((f) => f.codigo)).toEqual(['VALE3', 'WEGE3']);
    expect((await bolsa.listarFundamentos())[0]!.acao).not.toHaveProperty('historicalDataPrice');

    const analises = await bolsa.listarAnalises();
    expect(analises.map((a) => [a.codigo, a.data, a.dados.preco])).toEqual([
      ['VALE3', '2026-12-10', 60],
      ['WEGE3', '2026-12-10', 40],
    ]);
    expect(analises[1]!.dados.periodos['3m']).toBeDefined();
    expect(await bolsa.buscarVarredura('2026-12-10')).toEqual({
      data: '2026-12-10',
      pedidos: 3,
      cdi: 14.9,
      ipca: 4.46,
      concluidaEm: new Date(DEPOIS_DO_FECHAMENTO),
    });
    // as velas da busca viraram preços guardados (3 meses), além do fechamento da lista
    expect((await bolsa.listarCotacoesDesde('2000-01-01')).filter((c) => c.codigo === 'WEGE3').length).toBeGreaterThan(60);
  });

  it('de novo no mesmo dia: "ja-feita", sem pedido nenhum', async () => {
    await atualizar();
    fonte.pedidos.length = 0;
    expect(await atualizar()).toMatchObject({ situacao: 'ja-feita', pedidos: 0, pedidosNoMes: 3 });
    expect(fonte.pedidos).toEqual([]);
  });

  it('no dia seguinte, o rodízio não busca de novo quem foi buscado há menos de um mês: um pedido só', async () => {
    await atualizar();
    clock.advance(DIA);
    fonte.lista = [liquida('WEGE3', 41), liquida('VALE3', 59)];
    fonte.pedidos.length = 0;

    const r = await atualizar();
    expect(r).toMatchObject({ situacao: 'feita', pedidos: 1, pedidosNoMes: 4, fundamentosBuscados: 0, analises: 2 });
    expect((await bolsa.listarAnalises()).map((a) => a.dados.preco)).toEqual([59, 41]);

    // 31 dias depois, os dois voltam pra fila
    clock.set('2027-01-11T22:00:00.000Z');
    fonte.pedidos.length = 0;
    await atualizar();
    expect(fonte.pedidos).toEqual(['lista', 'VALE3', 'WEGE3']);
  });

  it('fim de semana e feriado nacional: nada é pedido', async () => {
    clock.set('2026-12-12T22:00:00.000Z'); // sábado
    expect(await atualizar()).toMatchObject({ data: '2026-12-12', situacao: 'sem-pregao', pedidos: 0 });
    clock.set('2026-12-25T22:00:00.000Z'); // Natal
    expect(await atualizar()).toMatchObject({ situacao: 'sem-pregao', pedidos: 0 });
    expect(fonte.pedidos).toEqual([]);
  });

  it('a lista repetiu o último pregão (feriado só da B3): o dia não vira pregão e nada é gravado', async () => {
    // AAAA3, AAAB3, …: 30 códigos de ação
    const lista = Array.from({ length: 30 }, (_, i) => liquida(`AA${String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26))}3`, 10 + i));
    await bolsa.salvarCotacoes(
      lista.map((item) => ({ codigo: item.codigo, data: '2026-12-23', fechamento: item.fechamento, minima: null, maxima: null, fechamentoAjustado: null, volume: 1 })),
    );
    fonte.lista = lista;
    clock.set('2026-12-24T22:00:00.000Z');

    expect(await atualizar()).toMatchObject({ situacao: 'sem-pregao', pedidos: 1 });
    expect((await bolsa.listarCotacoesDesde('2026-12-24')).length).toBe(0);
    expect((await bolsa.buscarVarredura('2026-12-24'))?.concluidaEm).toBeNull();
  });

  it('sem fonte (sem token): nem começa', async () => {
    expect(await atualizar({}, new SemFonteDaBolsa() as unknown as InMemoryFonteDaBolsa)).toMatchObject({ situacao: 'sem-fonte', pedidos: 0 });
  });

  it('a lista não veio: conta o pedido, registra, não conclui — e a próxima execução tenta de novo', async () => {
    fonte.foraDoAr = 'falha';
    expect(await atualizar()).toMatchObject({ situacao: 'fonte-fora-do-ar', pedidos: 1 });
    expect(logs[0]).toEqual({ message: 'A lista da bolsa não veio', context: { motivo: 'falha', data: '2026-12-10' } });
    expect(await bolsa.ultimaVarreduraConcluida()).toBeNull();

    fonte.foraDoAr = null;
    expect(await atualizar()).toMatchObject({ situacao: 'feita', pedidos: 3, pedidosNoMes: 4 });
  });

  it('cota do mês: acabou antes da lista = nada; perto do fim, a lista e só o que couber no rodízio', async () => {
    await bolsa.registrarPedidos('2026-12-01', 450);
    expect(await atualizar()).toMatchObject({ situacao: 'cota-do-mes', pedidos: 0, pedidosNoMes: 450 });

    bolsa = new InMemoryBolsaRepository();
    await bolsa.registrarPedidos('2026-12-01', 448);
    const r = await atualizar();
    expect(r).toMatchObject({ situacao: 'feita', pedidos: 2, pedidosNoMes: 450, fundamentosBuscados: 1, analises: 1 });
  });

  it('o mês anterior não conta na cota', async () => {
    await bolsa.registrarPedidos('2026-11-30', 450);
    expect(await atualizar()).toMatchObject({ situacao: 'feita', pedidosNoMes: 3 });
  });

  it('teto por dia: o primeiro mês esquenta aos poucos, e o que ficou entra no dia seguinte', async () => {
    fonte.lista = [liquida('AAAA3'), liquida('BBBB3'), liquida('CCCC3')];
    fonte.acoes = new Map(['AAAA3', 'BBBB3', 'CCCC3'].map((c) => [c, respostaDaBrapi(c, 20)]));

    expect(await atualizar({ fundamentosPorDia: 2 })).toMatchObject({ fundamentosBuscados: 2, analises: 2 });
    clock.advance(DIA);
    fonte.pedidos.length = 0;
    expect(await atualizar({ fundamentosPorDia: 2 })).toMatchObject({ fundamentosBuscados: 1, analises: 3 });
    expect(fonte.pedidos).toEqual(['lista', 'CCCC3']);
  });

  it('a fonte não conhece a ação: guarda vazio e ela espera o mês, sem análise', async () => {
    fonte.acoes.delete('VALE3');
    expect(await atualizar()).toMatchObject({ fundamentosBuscados: 1, fundamentosFalharam: 1, analises: 2 });
    // a análise de VALE3 existe, mas sem fundamentos (P/L, ROE...) a nota não sai
    const vale = (await bolsa.listarAnalises()).find((a) => a.codigo === 'VALE3')!;
    expect(vale.dados.pl).toBeNull();

    clock.advance(DIA);
    fonte.pedidos.length = 0;
    await atualizar();
    expect(fonte.pedidos).toEqual(['lista']);
  });

  it('limite do plano no rodízio: para de buscar, mas as análises do que já tem saem', async () => {
    await atualizar({ fundamentosPorDia: 1 }); // VALE3 buscada
    clock.advance(DIA);
    fonte.foraDoAr = null;
    const buscar = fonte.buscar.bind(fonte);
    fonte.buscar = async (codigo) => ({ pedidos: 1, resultado: { tipo: 'fora-do-ar', motivo: 'limite' } });

    const r = await atualizar();
    expect(r).toMatchObject({ situacao: 'feita', fundamentosBuscados: 0, fundamentosFalharam: 1, analises: 1 });
    expect(logs).toContainEqual({ message: 'A busca da ação falhou', context: { codigo: 'WEGE3', motivo: 'limite', data: '2026-12-11' } });
    fonte.buscar = buscar;
  });

  it('a busca que tentou de novo (plano recusou uma forma) conta todos os pedidos', async () => {
    fonte.pedidosPorBusca = 2;
    expect(await atualizar()).toMatchObject({ pedidos: 5, pedidosNoMes: 5 });
  });

  it('os juros não vieram: a varredura conclui com a régua fixa (null), e o erro fica registrado', async () => {
    juros.buscar = async () => {
      throw new Error('Banco Central fora do ar');
    };
    expect(await atualizar()).toMatchObject({ situacao: 'feita', juros: { cdi: null, ipca: null } });
    expect(logs).toContainEqual({ message: 'Os juros do dia não vieram', context: { erro: 'Banco Central fora do ar' } });
  });

  it('apaga os preços de mais de 120 dias', async () => {
    await bolsa.salvarCotacoes([
      { codigo: 'WEGE3', data: '2026-08-11', fechamento: 1, minima: null, maxima: null, fechamentoAjustado: null, volume: null },
      { codigo: 'WEGE3', data: '2026-08-12', fechamento: 1, minima: null, maxima: null, fechamentoAjustado: null, volume: null },
    ]);
    await atualizar();
    const datas = (await bolsa.listarCotacoesDesde('2000-01-01')).map((c) => c.data);
    expect(datas).not.toContain('2026-08-11');
    expect(datas).toContain('2026-08-12');
  });
});
