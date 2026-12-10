/*
  GERADO a partir de dindinFrontend/src/domain/dados-da-acao.ts — NÃO EDITE AQUI.
  Altere no frontend e rode `yarn motor:sync` no backend.
*/

/*
  A resposta da brapi.dev → os números da calculadora de análise de ações
  (DadosDaAcao), e as formas do pedido. Pura: o site usa na busca pelo código
  (src/lib/cotacao-b3.ts faz o pedido e reexporta tudo daqui), e o backend, no
  alerta de ações, roda a MESMA tradução sobre os números que guardou — por
  isso mora no src/domain e vai pro motor com `yarn motor:sync`.

  Um pedido por ação: o preço de agora, as velas diárias dos últimos 3 meses
  (dão a mínima, a máxima e a valorização de 30 dias e 3 meses) e os módulos
  de fundamentos. O "1 ano" vem da faixa de 52 semanas que a cotação já traz:
  o plano gratuito da brapi só dá 3 meses de histórico. Os números chegam como
  a calculadora usa: porcentagem em pontos (18 = 18%), arredondados.

  Os períodos de anos (5 anos, 10 anos e "tudo", desde o primeiro pregão que a
  fonte tem) vêm de um SEGUNDO pedido, a série semanal mais longa que o plano
  aceita (FORMAS_DO_HISTORICO). Em 10/12/2026 a chave do dono aceitava a série
  desde 2000; no plano gratuito ele é recusado, e os períodos de anos ficam
  vazios. dadosDaBrapi recebe essas velas à parte: o alerta do backend não
  faz esse pedido e continua só com 30 dias, 3 meses e 1 ano.

  O lucro ao longo dos anos (a DRE anual e a trimestral) vai na forma mais
  completa do pedido. Em 10/12/2026 o plano da chave do dono aceitava, mas
  pode ser recurso de período de teste: se a brapi passar a recusar, a busca
  cai pra forma seguinte e só o histórico some (a nota avisa).

  Não importa nada do site (nem @/lib, nem next).
*/

import type { HistoricoDoLucro, PeriodoDoPreco } from "./analise-acao";

export type PeriodoDaFaixa = PeriodoDoPreco;

export interface FaixaDoPeriodo {
  minima: number;
  maxima: number;
  /**
   * quanto o preço andou no período, em % (já conta os proventos pagos nele);
   * nos períodos de anos (5a, 10a, tudo), a média ao ano
   */
  valorizacao: number | null;
  /** nos períodos de anos: o primeiro pregão da faixa ("AAAA-MM-DD"), o "desde" do "tudo" */
  desde?: string;
}

export interface DadosDaAcao {
  codigo: string;
  nome: string | null;
  preco: number;
  /** quando a bolsa registrou esse preço (ISO) */
  precoEm: string | null;
  periodos: Partial<Record<PeriodoDaFaixa, FaixaDoPeriodo>>;
  pl: number | null;
  /** % */
  roe: number | null;
  /** (dívida total − caixa) ÷ EBITDA */
  dividaEbitda: number | null;
  /** % dos últimos 12 meses */
  dy: number | null;
  /** pelo ramo que a brapi informa; null = a resposta não disse */
  bancoOuSeguradora: boolean | null;
  /** o lucro líquido de cada ano e dos últimos 12 meses; null = a resposta não trouxe */
  lucros: HistoricoDoLucro | null;
}

/** "petr4", " PETR4.SA ", "PETR4F" (fracionário) → "PETR4"; null se não parece código da B3 */
export function normalizarCodigo(texto: string): string | null {
  const limpo = texto
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "")
    .replace(/\.SA$/, "");
  const achado = /^([A-Z][A-Z0-9]{3}\d{1,2})F?$/.exec(limpo);
  return achado ? achado[1] : null;
}

/* ---------- a resposta da brapi (só o que a calculadora lê) ---------- */

/** uma linha da DRE (anual ou trimestral): só o que o histórico do lucro lê */
interface LinhaDaDre {
  type?: string | null;
  endDate?: string | null;
  netIncome?: number | null;
}

export interface VelaDaBrapi {
  date?: number | null;
  high?: number | null;
  low?: number | null;
  close?: number | null;
  adjustedClose?: number | null;
}

export interface AcaoDaBrapi {
  symbol?: string | null;
  longName?: string | null;
  shortName?: string | null;
  regularMarketPrice?: number | null;
  regularMarketTime?: string | null;
  fiftyTwoWeekLow?: number | null;
  fiftyTwoWeekHigh?: number | null;
  priceEarnings?: number | null;
  earningsPerShare?: number | null;
  historicalDataPrice?: VelaDaBrapi[] | null;
  summaryProfile?: { industry?: string | null; industryKey?: string | null } | null;
  defaultKeyStatistics?: {
    trailingPE?: number | null;
    dividendYield?: number | null;
    "52WeekChange"?: number | null;
  } | null;
  financialData?: {
    returnOnEquity?: number | null;
    totalDebt?: number | null;
    totalCash?: number | null;
    ebitda?: number | null;
  } | null;
  incomeStatementHistory?: LinhaDaDre[] | null;
  incomeStatementHistoryQuarterly?: LinhaDaDre[] | null;
}

const DIA = 86_400_000;
/** a janela começa com até uma semana de folga (feriado, ação que não negociou) */
const FOLGA_DA_JANELA = 7 * DIA;
const JANELA: Record<"30d" | "3m", number> = { "30d": 30 * DIA, "3m": 91 * DIA };
const ANO = 365.25 * DIA;
/** os períodos de anos com começo fixo; o "tudo" começa na primeira vela */
const ANOS_DA_JANELA: Record<"5a" | "10a", number> = { "5a": 5, "10a": 10 };
/** nas velas semanais (ou mensais), a primeira pode começar até um mês depois do início da janela */
const FOLGA_DOS_ANOS = 31 * DIA;

function numero(valor: unknown): number | null {
  return typeof valor === "number" && Number.isFinite(valor) ? valor : null;
}

function arredondar(valor: number, casas: number): number {
  const fator = 10 ** casas;
  const r = Math.round(valor * fator) / fator;
  return Object.is(r, -0) ? 0 : r;
}

/** as velas com data de `desde` (ms) em diante, da mais antiga pra mais nova */
function velasDesde(velas: readonly VelaDaBrapi[], desde: number): VelaDaBrapi[] {
  return velas
    .filter((v) => numero(v.date) !== null && (v.date as number) * 1000 >= desde)
    .sort((a, b) => (a.date as number) - (b.date as number));
}

/** a mínima e a máxima das velas, com o preço de agora dentro (a vela de hoje pode ainda não ter chegado) */
function extremos(janela: readonly VelaDaBrapi[], preco: number): { minima: number; maxima: number } | null {
  // reduce, não Math.min(...): a série de anos tem mais de mil velas
  let minima = preco;
  let maxima = preco;
  let achou = false;
  for (const v of janela) {
    const baixa = numero(v.low) ?? numero(v.close);
    const alta = numero(v.high) ?? numero(v.close);
    if (baixa !== null && baixa > 0) {
      minima = Math.min(minima, baixa);
      achou = true;
    }
    if (alta !== null && alta > 0) maxima = Math.max(maxima, alta);
  }
  return achou ? { minima: arredondar(minima, 2), maxima: arredondar(maxima, 2) } : null;
}

/** o fechamento ajustado (proventos e desdobramentos) conversa com o preço de hoje */
function baseDaValorizacao(primeira: VelaDaBrapi): number | null {
  const base = numero(primeira.adjustedClose) ?? numero(primeira.close);
  return base !== null && base > 0 ? base : null;
}

function faixaDasVelas(velas: readonly VelaDaBrapi[], preco: number, desde: number): FaixaDoPeriodo | null {
  const janela = velasDesde(velas, desde);
  const primeira = janela[0];
  // histórico que começa bem depois do início do período não cobre o período
  if (!primeira || (primeira.date as number) * 1000 > desde + FOLGA_DA_JANELA) return null;
  const faixa = extremos(janela, preco);
  if (!faixa) return null;
  const base = baseDaValorizacao(primeira);
  return { ...faixa, valorizacao: base === null ? null : arredondar((preco / base - 1) * 100, 1) };
}

/** menos que isso de série não dá média ao ano que preste (o "tudo" de quem estreou na bolsa há meses) */
const ANOS_MINIMOS_DA_SERIE = 1;

/**
 * Um período de anos: a mínima e a máxima de todas as velas da janela e a
 * valorização média ao ano, do primeiro fechamento ajustado até o preço de
 * agora. `anos` null = "tudo", desde a primeira vela.
 */
function faixaDeAnos(velas: readonly VelaDaBrapi[], preco: number, agora: number, anos: number | null): FaixaDoPeriodo | null {
  const desde = anos === null ? -Infinity : agora - anos * ANO;
  const janela = velasDesde(velas, desde);
  const primeira = janela[0];
  if (!primeira) return null;
  const inicio = (primeira.date as number) * 1000;
  if (anos !== null && inicio > desde + FOLGA_DOS_ANOS) return null;
  const duracao = (agora - inicio) / ANO;
  if (duracao < ANOS_MINIMOS_DA_SERIE) return null;
  const faixa = extremos(janela, preco);
  if (!faixa) return null;
  const base = baseDaValorizacao(primeira);
  return {
    ...faixa,
    valorizacao: base === null ? null : arredondar(((preco / base) ** (1 / duracao) - 1) * 100, 1),
    desde: new Date(inicio).toISOString().slice(0, 10),
  };
}

function faixaDoAno(acao: AcaoDaBrapi, preco: number): FaixaDoPeriodo | null {
  const minima = numero(acao.fiftyTwoWeekLow);
  const maxima = numero(acao.fiftyTwoWeekHigh);
  if (minima === null || maxima === null || minima <= 0 || maxima < minima) return null;
  const variacao = numero(acao.defaultKeyStatistics?.["52WeekChange"]);
  return {
    minima: arredondar(Math.min(minima, preco), 2),
    maxima: arredondar(Math.max(maxima, preco), 2),
    valorizacao: variacao === null ? null : arredondar(variacao * 100, 1),
  };
}

function plDaAcao(acao: AcaoDaBrapi, preco: number): number | null {
  const pronto = numero(acao.priceEarnings) ?? numero(acao.defaultKeyStatistics?.trailingPE);
  if (pronto !== null) return arredondar(pronto, 1);
  // com prejuízo a brapi não manda o P/L: a conta com o lucro por ação dá o negativo
  const lpa = numero(acao.earningsPerShare);
  return lpa === null || lpa === 0 ? null : arredondar(preco / lpa, 1);
}

function dividaDaAcao(acao: AcaoDaBrapi): number | null {
  const divida = numero(acao.financialData?.totalDebt);
  const ebitda = numero(acao.financialData?.ebitda);
  // EBITDA zero ou negativo: a razão não diz nada
  if (divida === null || ebitda === null || ebitda <= 0) return null;
  const caixa = numero(acao.financialData?.totalCash) ?? 0;
  return arredondar((divida - caixa) / ebitda, 2);
}

function ehBancoOuSeguradora(acao: AcaoDaBrapi): boolean | null {
  const ramo = acao.summaryProfile?.industry ?? acao.summaryProfile?.industryKey;
  if (!ramo) return null;
  return /banc|segur/i.test(ramo);
}

/** quantos anos fechados o histórico guarda: os 5 da média e o último, quando ele é o "agora" */
const ANOS_NO_HISTORICO = 6;

/** "2025-12-31" ou "2025-12-31T00:00:00.000Z" → "2025-12-31"; null se não é data */
function diaDaDre(texto: unknown): string | null {
  const m = typeof texto === "string" ? /^(\d{4})-(\d{2})-(\d{2})/.exec(texto) : null;
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/** as linhas da DRE de um tipo, com data e lucro, da mais nova pra mais antiga, sem data repetida */
function linhasDaDre(linhas: readonly LinhaDaDre[] | null | undefined, tipo: "yearly" | "quarterly") {
  const porDia = new Map<string, number>();
  for (const l of linhas ?? []) {
    if (l.type && l.type !== tipo) continue;
    const dia = diaDaDre(l.endDate);
    const lucro = numero(l.netIncome);
    if (dia === null || lucro === null || porDia.has(dia)) continue;
    porDia.set(dia, lucro);
  }
  return [...porDia].map(([dia, lucro]) => ({ dia, lucro })).sort((a, b) => b.dia.localeCompare(a.dia));
}

const DIAS_DE_UM_TRIMESTRE = { de: 80, ate: 100 };

/**
 * A DRE anual e a trimestral → o lucro de cada ano fechado e o dos últimos 12
 * meses (os 4 trimestres mais novos, um colado no outro, indo além do último
 * ano fechado). null quando não veio nenhum ano.
 */
export function historicoDoLucro(acao: AcaoDaBrapi): HistoricoDoLucro | null {
  const porAno = new Map<number, number>();
  // da mais nova pra mais antiga: se um ano vier duas vezes, fica o balanço mais novo dele
  for (const { dia, lucro } of linhasDaDre(acao.incomeStatementHistory, "yearly")) {
    const ano = Number(dia.slice(0, 4));
    if (!porAno.has(ano)) porAno.set(ano, lucro);
  }
  if (porAno.size === 0) return null;
  const anos = [...porAno]
    .map(([ano, lucro]) => ({ ano, lucro }))
    .sort((a, b) => a.ano - b.ano)
    .slice(-ANOS_NO_HISTORICO);
  const ultimoAno = anos[anos.length - 1]!.ano;

  const trimestres = linhasDaDre(acao.incomeStatementHistoryQuarterly, "quarterly").slice(0, 4);
  // um trimestre colado no outro: sem buraco (balanço que faltou) e sem repetição
  const colados =
    trimestres.length === 4 &&
    trimestres.every((t, i) => {
      if (i === 0) return true;
      const dias = diasEntre(t.dia, trimestres[i - 1]!.dia);
      return dias >= DIAS_DE_UM_TRIMESTRE.de && dias <= DIAS_DE_UM_TRIMESTRE.ate;
    });
  const ultimos12Meses =
    colados && Number(trimestres[0]!.dia.slice(0, 4)) > ultimoAno
      ? { ate: trimestres[0]!.dia, lucro: trimestres.reduce((s, t) => s + t.lucro, 0) }
      : null;

  return { anos, ultimos12Meses };
}

/** dias de `de` até `ate` ("AAAA-MM-DD") */
function diasEntre(de: string, ate: string): number {
  return (Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / DIA;
}

/**
 * A resposta da brapi → os números da calculadora; null se nem preço veio.
 * `velasDosAnos`: a série longa do segundo pedido (FORMAS_DO_HISTORICO), que
 * dá os períodos de anos; sem ela, eles ficam de fora.
 */
export function dadosDaBrapi(
  acao: AcaoDaBrapi,
  codigo: string,
  agora: Date,
  velasDosAnos?: readonly VelaDaBrapi[] | null,
): DadosDaAcao | null {
  const preco = numero(acao.regularMarketPrice);
  if (preco === null || preco <= 0) return null;

  const velas = acao.historicalDataPrice ?? [];
  const periodos: Partial<Record<PeriodoDaFaixa, FaixaDoPeriodo>> = {};
  for (const p of ["30d", "3m"] as const) {
    const faixa = faixaDasVelas(velas, preco, agora.getTime() - JANELA[p]);
    if (faixa) periodos[p] = faixa;
  }
  const ano = faixaDoAno(acao, preco);
  if (ano) periodos["1a"] = ano;
  if (velasDosAnos && velasDosAnos.length > 0) {
    for (const p of ["5a", "10a"] as const) {
      const faixa = faixaDeAnos(velasDosAnos, preco, agora.getTime(), ANOS_DA_JANELA[p]);
      if (faixa) periodos[p] = faixa;
    }
    const tudo = faixaDeAnos(velasDosAnos, preco, agora.getTime(), null);
    if (tudo) periodos.tudo = tudo;
  }

  const roe = numero(acao.financialData?.returnOnEquity);
  const dy = numero(acao.defaultKeyStatistics?.dividendYield);
  const nome = acao.longName?.trim() || acao.shortName?.trim() || null;

  return {
    codigo,
    nome: nome === codigo ? null : nome,
    preco: arredondar(preco, 2),
    precoEm: acao.regularMarketTime ?? null,
    periodos,
    pl: plDaAcao(acao, preco),
    roe: roe === null ? null : arredondar(roe * 100, 1),
    dividaEbitda: dividaDaAcao(acao),
    dy: dy === null ? null : arredondar(dy * 100, 1),
    bancoOuSeguradora: ehBancoOuSeguradora(acao),
    lucros: historicoDoLucro(acao),
  };
}

/* ---------- o pedido ---------- */

export const BRAPI_URL = "https://brapi.dev/api/quote";

const MODULOS = "modules=summaryProfile,defaultKeyStatistics,financialData";
/** os mesmos módulos + a DRE anual e a trimestral (o lucro ao longo dos anos) */
const MODULOS_COM_LUCRO = `${MODULOS},incomeStatementHistory,incomeStatementHistoryQuarterly`;
const HISTORICO = "range=3mo&interval=1d";

/**
 * O segundo pedido, só com as velas: a série semanal mais longa que o plano
 * aceita (a primeira dá os períodos de anos e o gráfico de todos; a de 1 ano,
 * de planos que param nele, só o gráfico de 1 ano). O plano recusando as
 * duas, a busca segue sem elas.
 */
export const FORMAS_DO_HISTORICO: readonly string[] = ["range=max&interval=1wk", "range=1y&interval=1wk"];

/** da mais completa pra mais simples: o plano que recusar uma parte cai pra próxima */
export const FORMAS_DO_PEDIDO: readonly string[] = [
  `${HISTORICO}&${MODULOS_COM_LUCRO}`,
  `${HISTORICO}&${MODULOS}`,
  MODULOS,
  HISTORICO,
  "",
];
