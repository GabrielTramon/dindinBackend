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

  O lucro ao longo dos anos (a DRE anual e a trimestral) vai na forma mais
  completa do pedido. Em 10/12/2026 o plano da chave do dono aceitava, mas
  pode ser recurso de período de teste: se a brapi passar a recusar, a busca
  cai pra forma seguinte e só o histórico some (a nota avisa).

  Não importa nada do site (nem @/lib, nem next).
*/

import type { HistoricoDoLucro } from "./analise-acao";

export type PeriodoDaFaixa = "30d" | "3m" | "1a";

export interface FaixaDoPeriodo {
  minima: number;
  maxima: number;
  /** quanto o preço andou no período, em % (já conta os proventos pagos nele) */
  valorizacao: number | null;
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

interface VelaDaBrapi {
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

function numero(valor: unknown): number | null {
  return typeof valor === "number" && Number.isFinite(valor) ? valor : null;
}

function arredondar(valor: number, casas: number): number {
  const fator = 10 ** casas;
  const r = Math.round(valor * fator) / fator;
  return Object.is(r, -0) ? 0 : r;
}

function faixaDasVelas(velas: readonly VelaDaBrapi[], preco: number, desde: number): FaixaDoPeriodo | null {
  const janela = velas
    .filter((v) => numero(v.date) !== null && (v.date as number) * 1000 >= desde)
    .sort((a, b) => (a.date as number) - (b.date as number));
  const primeira = janela[0];
  // histórico que começa bem depois do início do período não cobre o período
  if (!primeira || (primeira.date as number) * 1000 > desde + FOLGA_DA_JANELA) return null;

  const minimas = janela.map((v) => numero(v.low) ?? numero(v.close)).filter((n): n is number => n !== null && n > 0);
  const maximas = janela.map((v) => numero(v.high) ?? numero(v.close)).filter((n): n is number => n !== null && n > 0);
  if (minimas.length === 0 || maximas.length === 0) return null;

  // o fechamento ajustado (proventos e desdobramentos) conversa com o preço de hoje
  const base = numero(primeira.adjustedClose) ?? numero(primeira.close);
  return {
    // o preço de agora entra na faixa: a vela de hoje pode ainda não ter chegado
    minima: arredondar(Math.min(...minimas, preco), 2),
    maxima: arredondar(Math.max(...maximas, preco), 2),
    valorizacao: base !== null && base > 0 ? arredondar((preco / base - 1) * 100, 1) : null,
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

/** A resposta da brapi → os números da calculadora; null se nem preço veio. */
export function dadosDaBrapi(acao: AcaoDaBrapi, codigo: string, agora: Date): DadosDaAcao | null {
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

/** da mais completa pra mais simples: o plano que recusar uma parte cai pra próxima */
export const FORMAS_DO_PEDIDO: readonly string[] = [
  `${HISTORICO}&${MODULOS_COM_LUCRO}`,
  `${HISTORICO}&${MODULOS}`,
  MODULOS,
  HISTORICO,
  "",
];
