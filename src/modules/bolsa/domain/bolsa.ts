import { dataNoFuso, somarDias } from '../../../shared/motor/datas';
import type { AcaoDaBrapi, DadosDaAcao } from '../../../shared/motor/dados-da-acao';

/*
  Os números públicos das ações da B3, guardados pro alerta de ações. Dado
  PÚBLICO, de ninguém: não entra na exportação LGPD nem na exclusão de conta.

  A fonte (brapi.dev) tem cota: 1.000 pedidos por mês no plano gratuito, e o
  site gasta a mesma cota na calculadora. Por isso nada aqui pede ação por
  ação todo dia:
  - um pedido por dia útil traz o FECHAMENTO de todas as ações (a lista);
  - os FUNDAMENTOS (P/L, ROE, dívida, DY) mudam com o balanço, a cada três
    meses: cada ação líquida é buscada uma vez por mês, num rodízio, e a busca
    traz junto as velas dos últimos 3 meses;
  - a ANÁLISE do dia junta os dois: a última resposta da brapi pra ação, com o
    preço de hoje e as velas guardadas no lugar, passa pela MESMA tradução da
    calculadora (dadosDaBrapi, do motor). O que depende do preço (P/L, DY,
    variação de 1 ano) é refeito com o preço de hoje.

  Diferença conhecida pra calculadora: os fundamentos podem ter até um mês, e
  a variação de 1 ano e a faixa de 52 semanas andam a partir da última busca
  (a janela anda até um mês atrasada). Nos dias que vieram só da lista, a
  mínima e a máxima do dia são o próprio fechamento.
*/

export const REGRAS_DA_BOLSA = {
  /**
   * Volume financeiro médio por pregão (fechamento × quantidade negociada)
   * abaixo disso fica fora do alerta: ação que quase ninguém negocia tem preço
   * que pula com uma ordem só. Em 10/12/2026, R$ 1 milhão deixava 161 das 360
   * ações da lista.
   */
  volumeMinimo: 1_000_000,
  /** a média do volume usa até este tanto de pregões guardados (um mês de bolsa) */
  pregoesDoVolume: 21,
  /** fundamentos com mais que isso voltam pra fila do rodízio */
  diasDosFundamentos: 30,
  /** teto de ações buscadas por dia: o primeiro mês "esquenta" aos poucos */
  fundamentosPorDia: 20,
  /** os preços guardados: os 3 meses da maior janela das velas, com folga */
  diasGuardados: 120,
  /**
   * Na lista, se pelo menos esta parte das ações tem o MESMO fechamento do
   * último pregão guardado, a bolsa não abriu (feriado da B3 que não é
   * nacional, como 24 e 31/12): o dia não vira pregão.
   */
  parteIgualSemPregao: 0.9,
  /** com menos ações que isso em comum, não dá pra dizer que não houve pregão */
  minimoParaCompararPregoes: 20,
} as const;

/** Preços guardados com no máximo estas casas (DECIMAL(18,6)): o banco nunca arredonda calado. */
export const CASAS_PRECO = 6;
/** CDI e IPCA guardados com no máximo estas casas (DECIMAL(8,4)). */
export const CASAS_JUROS = 4;

/** ação ou unit da B3 (final 3, 4, 5, 6, 7, 8 ou 11); fracionário, direito e recibo ficam de fora */
const CODIGO_DE_ACAO = /^[A-Z][A-Z0-9]{3}(3|4|5|6|7|8|11)$/;

export function ehCodigoDeAcao(codigo: string): boolean {
  return CODIGO_DE_ACAO.test(codigo);
}

export interface CotacaoDiaria {
  codigo: string;
  /** o pregão, "AAAA-MM-DD" */
  data: string;
  fechamento: number;
  /** null no dia que veio só da lista (ela só traz o fechamento) */
  minima: number | null;
  maxima: number | null;
  /** corrigido por proventos e desdobramentos (só nas velas da busca da ação) */
  fechamentoAjustado: number | null;
  /** quantidade de ações negociadas */
  volume: number | null;
}

/** Uma linha da lista da bolsa: todas as ações, num pedido só. */
export interface ItemDaLista {
  codigo: string;
  nome: string | null;
  fechamento: number;
  volume: number | null;
}

export interface FundamentosDaAcao {
  codigo: string;
  /** a última resposta da brapi pra ação, SEM as velas (que viram CotacaoDiaria) */
  acao: AcaoDaBrapi;
  buscadoEm: Date;
}

/** O que a calculadora preencheria hoje pra ação. */
export interface AnaliseDaAcao {
  codigo: string;
  /** o pregão */
  data: string;
  dados: DadosDaAcao;
}

/** As réguas da renda fixa do dia, em % (CDI ao ano, IPCA de 12 meses); null = a fonte não respondeu. */
export interface JurosDoDia {
  cdi: number | null;
  ipca: number | null;
}

export interface Varredura extends JurosDoDia {
  /** o dia útil */
  data: string;
  /** pedidos feitos à fonte nesse dia */
  pedidos: number;
  /** null: a varredura do dia não terminou */
  concluidaEm: Date | null;
}

const numero = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function arredondar(valor: number, casas: number): number {
  const fator = 10 ** casas;
  const r = Math.round(valor * fator) / fator;
  return Object.is(r, -0) ? 0 : r;
}

const preco = (v: unknown): number | null => {
  const n = numero(v);
  return n !== null && n > 0 ? arredondar(n, CASAS_PRECO) : null;
};

const volume = (v: unknown): number | null => {
  const n = numero(v);
  return n !== null && n >= 0 ? Math.round(n) : null;
};

/** A lista → os fechamentos do pregão: só ações, com preço; código repetido vale o primeiro. */
export function cotacoesDaLista(itens: readonly ItemDaLista[], data: string): CotacaoDiaria[] {
  const porCodigo = new Map<string, CotacaoDiaria>();
  for (const item of itens) {
    const fechamento = preco(item.fechamento);
    if (!ehCodigoDeAcao(item.codigo) || fechamento === null || porCodigo.has(item.codigo)) continue;
    porCodigo.set(item.codigo, {
      codigo: item.codigo,
      data,
      fechamento,
      minima: null,
      maxima: null,
      fechamentoAjustado: null,
      volume: volume(item.volume),
    });
  }
  return [...porCodigo.values()].sort((a, b) => a.codigo.localeCompare(b.codigo));
}

/**
 * A bolsa não abriu: quase todas as ações têm o mesmo fechamento do último
 * pregão guardado (a brapi repete o último preço em feriado da B3).
 */
export function semPregao(hoje: readonly CotacaoDiaria[], anterior: readonly CotacaoDiaria[]): boolean {
  const antes = new Map(anterior.map((c) => [c.codigo, c.fechamento]));
  let comparadas = 0;
  let iguais = 0;
  for (const c of hoje) {
    const fechamento = antes.get(c.codigo);
    if (fechamento === undefined) continue;
    comparadas++;
    if (fechamento === c.fechamento) iguais++;
  }
  return comparadas >= REGRAS_DA_BOLSA.minimoParaCompararPregoes && iguais / comparadas >= REGRAS_DA_BOLSA.parteIgualSemPregao;
}

/** Média do volume financeiro dos últimos pregões da ação (as cotações dela, em qualquer ordem); null sem volume. */
export function volumeFinanceiroMedio(cotacoes: readonly CotacaoDiaria[]): number | null {
  const comVolume = cotacoes
    .filter((c) => c.volume !== null)
    .sort((a, b) => (a.data < b.data ? 1 : a.data > b.data ? -1 : 0))
    .slice(0, REGRAS_DA_BOLSA.pregoesDoVolume);
  if (comVolume.length === 0) return null;
  return comVolume.reduce((s, c) => s + c.fechamento * (c.volume as number), 0) / comVolume.length;
}

/** As cotações agrupadas por código, cada lista em ordem de data. */
export function porCodigo(cotacoes: readonly CotacaoDiaria[]): Map<string, CotacaoDiaria[]> {
  const grupos = new Map<string, CotacaoDiaria[]>();
  for (const c of cotacoes) {
    const lista = grupos.get(c.codigo);
    if (lista) lista.push(c);
    else grupos.set(c.codigo, [c]);
  }
  for (const lista of grupos.values()) lista.sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));
  return grupos;
}

/** Os códigos do pregão de hoje com volume financeiro médio de pelo menos REGRAS_DA_BOLSA.volumeMinimo, em ordem. */
export function universoLiquido(hoje: readonly CotacaoDiaria[], historico: Map<string, CotacaoDiaria[]>): string[] {
  return hoje
    .filter((c) => (volumeFinanceiroMedio(historico.get(c.codigo) ?? [c]) ?? 0) >= REGRAS_DA_BOLSA.volumeMinimo)
    .map((c) => c.codigo)
    .sort();
}

/**
 * A fila do rodízio: primeiro quem nunca foi buscado (por código), depois quem
 * passou de REGRAS_DA_BOLSA.diasDosFundamentos, do mais antigo pro mais novo.
 */
export function filaDeFundamentos(universo: readonly string[], buscadosEm: Map<string, Date>, agora: Date): string[] {
  const limite = agora.getTime() - REGRAS_DA_BOLSA.diasDosFundamentos * 86_400_000;
  const nunca = universo.filter((c) => !buscadosEm.has(c)).sort();
  const vencidos = universo
    .filter((c) => {
      const em = buscadosEm.get(c);
      return em !== undefined && em.getTime() <= limite;
    })
    .sort((a, b) => buscadosEm.get(a)!.getTime() - buscadosEm.get(b)!.getTime() || a.localeCompare(b));
  return [...nunca, ...vencidos];
}

/** A resposta da brapi sem as velas: o que fica em FundamentosDaAcao. */
export function semVelas(acao: AcaoDaBrapi): AcaoDaBrapi {
  const copia = structuredClone(acao);
  delete copia.historicalDataPrice;
  return copia;
}

/** As velas da busca da ação → cotações (no fuso de São Paulo, até hoje, uma por dia). */
export function velasDaBrapi(codigo: string, acao: AcaoDaBrapi, hoje: string): CotacaoDiaria[] {
  const porData = new Map<string, CotacaoDiaria>();
  for (const vela of acao.historicalDataPrice ?? []) {
    const segundos = numero(vela.date);
    const fechamento = preco(vela.close);
    if (segundos === null || fechamento === null) continue;
    const data = dataNoFuso(new Date(segundos * 1000));
    if (data > hoje || porData.has(data)) continue;
    porData.set(data, {
      codigo,
      data,
      fechamento,
      minima: preco(vela.low),
      maxima: preco(vela.high),
      fechamentoAjustado: preco(vela.adjustedClose),
      volume: volume((vela as { volume?: unknown }).volume),
    });
  }
  return [...porData.values()].sort((a, b) => (a.data < b.data ? -1 : 1));
}

/** meio-dia em São Paulo do pregão, em segundos: o formato das velas da brapi */
function segundosDoPregao(data: string): number {
  return Date.parse(`${data}T15:00:00Z`) / 1000;
}

/**
 * A ação "como a brapi responderia hoje": a última resposta guardada, com o
 * preço de hoje, as velas guardadas (as da busca + os fechamentos da lista) e
 * o que depende do preço refeito com ele — P/L e DY pela razão entre o preço
 * de hoje e o da busca (o lucro e o dividendo por ação não mudaram), a faixa
 * de 52 semanas alargada pelos preços de depois da busca, e a variação de 1
 * ano a partir do preço de um ano antes da busca.
 */
export function acaoDoDia(
  fundamentos: FundamentosDaAcao,
  cotacoes: readonly CotacaoDiaria[],
  precoDeHoje: number,
  agora: Date,
): AcaoDaBrapi {
  const base = fundamentos.acao;
  const precoNaBusca = numero(base.regularMarketPrice);
  const razao = precoNaBusca !== null && precoNaBusca > 0 ? precoDeHoje / precoNaBusca : 1;
  const vezes = (v: unknown) => {
    const n = numero(v);
    return n === null ? null : n * razao;
  };
  const dividido = (v: unknown) => {
    const n = numero(v);
    return n === null ? null : n / razao;
  };

  const desdeABusca = cotacoes.filter((c) => Date.parse(`${c.data}T23:59:59Z`) >= fundamentos.buscadoEm.getTime() - 86_400_000);
  const minimas = desdeABusca.map((c) => c.minima ?? c.fechamento);
  const maximas = desdeABusca.map((c) => c.maxima ?? c.fechamento);
  const minima52 = numero(base.fiftyTwoWeekLow);
  const maxima52 = numero(base.fiftyTwoWeekHigh);
  const variacao52 = numero(base.defaultKeyStatistics?.['52WeekChange']);

  return {
    ...structuredClone(base),
    regularMarketPrice: precoDeHoje,
    regularMarketTime: agora.toISOString(),
    fiftyTwoWeekLow: minima52 === null ? null : Math.min(minima52, precoDeHoje, ...minimas),
    fiftyTwoWeekHigh: maxima52 === null ? null : Math.max(maxima52, precoDeHoje, ...maximas),
    priceEarnings: vezes(base.priceEarnings),
    defaultKeyStatistics:
      base.defaultKeyStatistics == null
        ? base.defaultKeyStatistics
        : {
            ...structuredClone(base.defaultKeyStatistics),
            trailingPE: vezes(base.defaultKeyStatistics.trailingPE),
            dividendYield: dividido(base.defaultKeyStatistics.dividendYield),
            '52WeekChange': variacao52 === null ? null : (1 + variacao52) * razao - 1,
          },
    historicalDataPrice: cotacoes.map((c) => ({
      date: segundosDoPregao(c.data),
      low: c.minima ?? c.fechamento,
      high: c.maxima ?? c.fechamento,
      close: c.fechamento,
      adjustedClose: c.fechamentoAjustado ?? c.fechamento,
    })),
  };
}

/** O que a fonte dos juros devolveu, pronto pra guardar: número plausível em CASAS_JUROS casas, ou null. */
export function jurosParaGuardar(juros: JurosDoDia): JurosDoDia {
  const conferido = (v: unknown, minimo: number) => {
    const n = numero(v);
    // CDI zero ou negativo e IPCA de -50% pra baixo não são régua, são erro da fonte
    return n !== null && n > minimo && n < 100 ? arredondar(n, CASAS_JUROS) : null;
  };
  return { cdi: conferido(juros.cdi, 0), ipca: conferido(juros.ipca, -50) };
}

/** O primeiro dia dos preços que ficam guardados. */
export function inicioDoGuardado(hoje: string): string {
  return somarDias(hoje, -REGRAS_DA_BOLSA.diasGuardados);
}
