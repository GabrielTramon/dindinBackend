import { describe, expect, it } from 'vitest';
import { dadosDaBrapi, type AcaoDaBrapi } from '../../../shared/motor/dados-da-acao';
import {
  acaoDoDia,
  cotacoesDaLista,
  ehCodigoDeAcao,
  filaDeFundamentos,
  jurosParaGuardar,
  porCodigo,
  REGRAS_DA_BOLSA,
  semPregao,
  semVelas,
  universoLiquido,
  velasDaBrapi,
  volumeFinanceiroMedio,
  type CotacaoDiaria,
} from './bolsa';

const c = (codigo: string, data: string, fechamento: number, volume: number | null = null): CotacaoDiaria => ({
  codigo,
  data,
  fechamento,
  minima: null,
  maxima: null,
  fechamentoAjustado: null,
  volume,
});

describe('códigos e lista', () => {
  it('ação e unit entram; fracionário, direito, recibo e ETF de final 11 com letra errada não', () => {
    expect(['PETR4', 'VALE3', 'TAEE11', 'BBDC3', 'ELET6', 'CMIG4'].every(ehCodigoDeAcao)).toBe(true);
    expect(['PETR4F', 'MGLU1', 'ITUB9', 'BOVA', 'petr4'].some(ehCodigoDeAcao)).toBe(false);
  });

  it('cotacoesDaLista: só ações com preço, 6 casas, volume inteiro, código repetido vale o primeiro, em ordem', () => {
    const lista = cotacoesDaLista(
      [
        { codigo: 'WEGE3', nome: 'WEG', fechamento: 40.1234567, volume: 1000.4 },
        { codigo: 'PETR4F', nome: null, fechamento: 41, volume: 10 },
        { codigo: 'ABEV3', nome: null, fechamento: 0, volume: 10 },
        { codigo: 'BBAS3', nome: null, fechamento: 15.6, volume: null },
        { codigo: 'WEGE3', nome: null, fechamento: 99, volume: 1 },
      ],
      '2026-12-10',
    );
    expect(lista).toEqual([c('BBAS3', '2026-12-10', 15.6), c('WEGE3', '2026-12-10', 40.123457, 1000)]);
  });
});

describe('pregão e liquidez', () => {
  const muitas = (data: string, preco: (i: number) => number) =>
    Array.from({ length: 40 }, (_, i) => c(`AAAA${(i % 7) + 3}`.replace('AAAA', `A${String(i).padStart(3, '0')}`), data, preco(i)));

  it('semPregao: 90% ou mais com o mesmo fechamento do último pregão = a bolsa não abriu', () => {
    const ontem = muitas('2026-12-23', (i) => 10 + i);
    expect(semPregao(muitas('2026-12-24', (i) => 10 + i), ontem)).toBe(true);
    // dia normal: a maioria mexeu
    expect(semPregao(muitas('2026-12-22', (i) => (i % 3 === 0 ? 10 + i : 11 + i)), ontem)).toBe(false);
    // poucas em comum (primeiro dia, histórico vazio): não dá pra afirmar
    expect(semPregao(muitas('2026-12-24', (i) => 10 + i), [])).toBe(false);
  });

  it('volume financeiro médio: fechamento × quantidade, só nos pregões com volume, dos 21 mais novos', () => {
    expect(volumeFinanceiroMedio([c('X', '2026-12-09', 10, 100), c('X', '2026-12-10', 20, null), c('X', '2026-12-08', 10, 300)])).toBe(2000);
    expect(volumeFinanceiroMedio([c('X', '2026-12-10', 20, null)])).toBeNull();

    const velhos = Array.from({ length: 30 }, (_, i) => c('X', `2026-10-${String(i + 1).padStart(2, '0')}`, 1, 0));
    const novos = Array.from({ length: REGRAS_DA_BOLSA.pregoesDoVolume }, (_, i) => c('X', `2026-11-${String(i + 1).padStart(2, '0')}`, 1, 100));
    expect(volumeFinanceiroMedio([...velhos, ...novos])).toBe(100);
  });

  it('universo: média de pelo menos R$ 1 milhão; sem histórico, vale o dia', () => {
    const hoje = [c('LIQD3', '2026-12-10', 10, 200_000), c('POUC3', '2026-12-10', 10, 99_999), c('NOVA3', '2026-12-10', 2, 500_000)];
    const historico = porCodigo([
      ...hoje,
      c('LIQD3', '2026-12-09', 10, 0),
      c('POUC3', '2026-12-09', 10, 100_001),
    ]);
    // LIQD3: (2 mi + 0) / 2 = 1 mi; POUC3: (999.990 + 1.000.010) / 2 = 1 mi; NOVA3: 1 mi (só hoje)
    expect(universoLiquido(hoje, historico)).toEqual(['LIQD3', 'NOVA3', 'POUC3']);
    expect(universoLiquido([c('POUC3', '2026-12-10', 10, 99_999)], new Map())).toEqual([]);
  });
});

describe('rodízio dos fundamentos', () => {
  const agora = new Date('2026-12-10T22:00:00.000Z');
  const diasAtras = (n: number) => new Date(agora.getTime() - n * 86_400_000);

  it('primeiro quem nunca foi buscado (por código), depois quem passou de 30 dias, do mais antigo; o resto espera', () => {
    const buscados = new Map([
      ['VALE3', diasAtras(31)],
      ['ITUB4', diasAtras(45)],
      ['WEGE3', diasAtras(29)],
      ['BBAS3', diasAtras(30)],
    ]);
    expect(filaDeFundamentos(['WEGE3', 'VALE3', 'PETR4', 'ITUB4', 'BBAS3', 'ABEV3'], buscados, agora)).toEqual([
      'ABEV3',
      'PETR4',
      'ITUB4',
      'VALE3',
      'BBAS3',
    ]);
  });
});

describe('juros', () => {
  it('arredonda em 4 casas e descarta o que não é régua', () => {
    expect(jurosParaGuardar({ cdi: 14.90123, ipca: 4.46349 })).toEqual({ cdi: 14.9012, ipca: 4.4635 });
    expect(jurosParaGuardar({ cdi: 0, ipca: -60 })).toEqual({ cdi: null, ipca: null });
    expect(jurosParaGuardar({ cdi: Number.NaN, ipca: -1.2 })).toEqual({ cdi: null, ipca: -1.2 });
  });
});

/** a resposta da brapi de uma ação buscada em 10/11/2026 (preço 20), com velas diárias de 3 meses */
function respostaDaBrapi(): AcaoDaBrapi {
  const velas = [];
  const fim = Date.parse('2026-11-10T13:00:00Z') / 1000;
  for (let atras = 91; atras >= 0; atras--) {
    const close = 20 + (atras % 5) * 0.5;
    velas.push({ date: fim - atras * 86_400, low: close - 0.2, high: close + 0.2, close, adjustedClose: close - 0.1 });
  }
  return {
    symbol: 'TEST3',
    longName: 'Empresa Teste S.A.',
    regularMarketPrice: 20,
    regularMarketTime: '2026-11-10T20:00:00.000Z',
    fiftyTwoWeekLow: 15,
    fiftyTwoWeekHigh: 25,
    priceEarnings: 8,
    historicalDataPrice: velas,
    summaryProfile: { industry: 'Industrial Machinery' },
    defaultKeyStatistics: { trailingPE: 8, dividendYield: 0.06, '52WeekChange': 0.25 },
    financialData: { returnOnEquity: 0.2, totalDebt: 100, totalCash: 20, ebitda: 80 },
  };
}

describe('velas e ação do dia', () => {
  it('as velas viram cotações no dia de São Paulo, até hoje, com mínima, máxima e ajustado; sem velas, a resposta guarda o resto', () => {
    const acao = respostaDaBrapi();
    const velas = velasDaBrapi('TEST3', acao, '2026-11-09');
    expect(velas.at(-1)).toEqual({
      codigo: 'TEST3',
      data: '2026-11-09',
      fechamento: 20.5,
      minima: 20.3,
      maxima: 20.7,
      fechamentoAjustado: 20.4,
      volume: null,
    });
    expect(velas.every((v) => v.data <= '2026-11-09')).toBe(true);
    expect(semVelas(acao)).not.toHaveProperty('historicalDataPrice');
    expect(semVelas(acao).financialData).toEqual(acao.financialData);
  });

  it('no dia da busca, com o mesmo preço, a ação do dia dá a MESMA análise que a resposta da brapi', () => {
    const acao = respostaDaBrapi();
    const agora = new Date('2026-11-10T22:00:00.000Z');
    const fundamentos = { codigo: 'TEST3', acao: semVelas(acao), buscadoEm: agora };
    const doDia = acaoDoDia(fundamentos, velasDaBrapi('TEST3', acao, '2026-11-10'), 20, agora);

    const daBrapi = dadosDaBrapi(acao, 'TEST3', agora);
    const nossa = dadosDaBrapi(doDia, 'TEST3', agora);
    // o preço veio da mesma vela; a mínima/máxima e a valorização usam as mesmas velas guardadas
    expect({ ...nossa, precoEm: null }).toEqual({ ...daBrapi, precoEm: null });
  });

  it('um mês depois, com o preço 10% maior: P/L 10% maior, DY 10% menor, 1 ano refeito e a faixa alargada', () => {
    const acao = respostaDaBrapi();
    const buscadoEm = new Date('2026-11-10T22:00:00.000Z');
    const agora = new Date('2026-12-10T22:00:00.000Z');
    // depois da busca, um fechamento por dia (a lista), com um pico de 26 em 01/12
    const daLista: CotacaoDiaria[] = [];
    for (let d = new Date('2026-11-11T12:00:00Z'); d <= agora; d.setUTCDate(d.getUTCDate() + 1)) {
      const data = d.toISOString().slice(0, 10);
      daLista.push(c('TEST3', data, data === '2026-12-01' ? 26 : data === '2026-12-10' ? 22 : 21));
    }
    const guardadas = [...velasDaBrapi('TEST3', acao, '2026-11-10'), ...daLista];
    const doDia = acaoDoDia({ codigo: 'TEST3', acao: semVelas(acao), buscadoEm }, guardadas, 22, agora);

    expect(doDia.regularMarketPrice).toBe(22);
    expect(doDia.priceEarnings).toBeCloseTo(8.8, 10);
    expect(doDia.defaultKeyStatistics?.dividendYield).toBeCloseTo(0.06 / 1.1, 10);
    expect(doDia.defaultKeyStatistics?.['52WeekChange']).toBeCloseTo(1.25 * 1.1 - 1, 10);
    expect(doDia.fiftyTwoWeekHigh).toBe(26);
    expect(doDia.fiftyTwoWeekLow).toBe(15);

    const dados = dadosDaBrapi(doDia, 'TEST3', agora)!;
    expect(dados.preco).toBe(22);
    expect(dados.pl).toBe(8.8);
    expect(dados.dy).toBe(5.5);
    expect(dados.periodos['1a']).toEqual({ minima: 15, maxima: 26, valorizacao: 37.5 });
    // 30 dias: as velas guardadas desde 10/11 (com a da busca) + os dias da lista
    expect(dados.periodos['30d']?.maxima).toBe(26);
  });
});
