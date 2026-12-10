/*
  GERADO a partir de dindinFrontend/src/domain/carteira.ts — NÃO EDITE AQUI.
  Altere no frontend e rode `yarn motor:sync` no backend.
*/

import { arredondar } from "./format";
import { diaDoCalendario, diasNoMes, fimDoMes, mesDaData, mesesEntre, somarDias, somarMeses } from "./datas";
import { numeroDeDiasUteis } from "./dias-uteis";
import {
  emOrdem,
  modoDaClasse,
  posicaoAte,
  type ClasseInvestimento,
  type Cotacao,
  type Indexador,
  type Investimento,
  type Lancamento,
  type ModoInvestimento,
  type Posicao,
} from "./investimentos";

/*
  A carteira avaliada num dia: quanto vale cada investimento, quanto foi
  aplicado e quanto rendeu — e a carteira inteira (o resumo, a divisão por
  tipo e a evolução mês a mês dos gráficos).

  De onde sai o valor de um investimento num dia (FonteDoValor):
  - cotas: o preço mais recente que se conhece até o dia — a cotação que a
    pessoa informou ou o da última compra/venda, o que for mais novo. A
    carteira nunca mostra um ativo valendo zero só porque o preço não foi
    atualizado; a tela avisa que é o preço da operação.
  - valor: o último saldo informado até o dia, mais o que entrou e saiu depois
    dele, tudo corrido pela taxa contratada quando existe — prefixado sempre;
    CDI, Selic e IPCA quando os índices oficiais vêm junto (`Indices`). Sem
    taxa nem saldo, vale o aplicado, sem rendimento, e a tela pede o saldo.

  A taxa corre como um "nível": nivel(b) / nivel(a) é quanto R$ 1 posto em `a`
  vira em `b`. Prefixado: (1 + taxa)^(dias úteis / 252). CDI: o produto de
  (1 + CDI do dia × percentual) de cada dia útil. Selic: (1 + Selic do dia) ×
  o adicional na base 252. IPCA: o índice do mês (proporcional aos dias do mês
  corrente) × o adicional na base 252. Depois do último dado publicado, o CDI e
  a Selic seguem com a última taxa; o IPCA para no último mês publicado.

  Quem rende TODO DIA (`rendeEm: "corridos"`) troca a contagem: prefixado e
  adicional na base 365 de dias corridos, e a taxa de cada dia útil do CDI e da
  Selic espalhada pelos dias corridos até o próximo dado ((1 + taxa)^(252/365)
  por dia). No ano dá o mesmo; muda o dia em que o dinheiro cresce.

  Valores brutos: nada aqui desconta imposto de renda, come-cotas ou taxa de
  custódia. A renda fixa é "na curva" (pela taxa contratada), não a preço de
  mercado.
*/

// ── índices oficiais ─────────────────────────────────────────────────────────

export interface PontoIndice {
  /** CDI e Selic: o dia útil; IPCA: o primeiro dia do mês ("2026-10-01") */
  data: string;
  /** a taxa do período, em fração: ao dia (CDI, Selic) ou ao mês (IPCA) */
  valor: number;
}

/** As séries que a renda fixa pós-fixada precisa, em ordem de data. Ausente = não dá pra calcular por ela. */
export interface Indices {
  cdi?: readonly PontoIndice[];
  selic?: readonly PontoIndice[];
  ipca?: readonly PontoIndice[];
}

/**
 * Desde quando a carteira precisa dos índices: a data mais antiga (operação ou
 * saldo) dos investimentos que rendem por CDI, Selic ou IPCA. null quando
 * nenhum precisa — o prefixado se calcula sozinho.
 */
export function inicioDosIndices(investimentos: readonly Investimento[]): string | null {
  let inicio: string | null = null;
  for (const inv of investimentos) {
    if (inv.indexador === undefined || inv.indexador === "prefixado") continue;
    for (const data of [...inv.lancamentos.map((l) => l.data), ...inv.cotacoes.map((c) => c.data)]) {
      if (inicio === null || data < inicio) inicio = data;
    }
  }
  return inicio;
}

/** nivel(b) / nivel(a) = o fator de `a` até `b`; null quando o índice não cobre o dia */
type Nivel = (data: string) => number | null;

/** quantas datas da lista (em ordem) vêm antes de `data` */
function quantasAntes(datas: readonly string[], data: string): number {
  let lo = 0;
  let hi = datas.length;
  while (lo < hi) {
    const meio = (lo + hi) >> 1;
    if (datas[meio]! < data) lo = meio + 1;
    else hi = meio;
  }
  return lo;
}

function emOrdemDeData(serie: readonly PontoIndice[]): PontoIndice[] {
  return [...serie].sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));
}

/**
 * Nível de uma série diária: o produto de (1 + efetiva(taxa do dia)) de cada dia
 * antes de `data`. Antes do primeiro dado, não se sabe (null); depois do último,
 * os dias úteis que faltam seguem a última taxa publicada.
 */
function nivelDiario(serie: readonly PontoIndice[] | undefined, efetiva: (taxaDoDia: number) => number): Nivel | null {
  if (!serie || serie.length === 0) return null;
  const pontos = emOrdemDeData(serie);
  const datas = pontos.map((p) => p.data);
  const logs = new Float64Array(pontos.length + 1);
  pontos.forEach((p, i) => {
    logs[i + 1] = logs[i]! + Math.log1p(efetiva(p.valor));
  });
  const primeira = datas[0]!;
  const ultima = datas[datas.length - 1]!;
  const logDaUltima = Math.log1p(efetiva(pontos[pontos.length - 1]!.valor));
  const uteisAteAUltima = numeroDeDiasUteis(ultima);
  return (data) => {
    if (data < primeira) return null;
    if (data <= ultima) return Math.exp(logs[quantasAntes(datas, data)]!);
    // o dia da última já está nos logs; faltam os dias úteis depois dela e antes de `data`
    const faltam = Math.max(0, numeroDeDiasUteis(data) - uteisAteAUltima - 1);
    return Math.exp(logs[pontos.length]! + logDaUltima * faltam);
  };
}

/**
 * Nível do IPCA: o produto dos meses fechados antes do mês da data, e o mês da
 * data proporcional aos dias que já passaram. Mês sem IPCA publicado não cresce
 * (a conta para no último mês publicado, sem chutar inflação).
 */
function nivelMensal(serie: readonly PontoIndice[] | undefined): Nivel | null {
  if (!serie || serie.length === 0) return null;
  const pontos = emOrdemDeData(serie);
  const meses = pontos.map((p) => mesDaData(p.data));
  const logs = new Float64Array(pontos.length + 1);
  pontos.forEach((p, i) => {
    logs[i + 1] = logs[i]! + Math.log1p(p.valor);
  });
  return (data) => {
    const mes = mesDaData(data);
    if (mes < meses[0]!) return null;
    const k = quantasAntes(meses, mes);
    let log = logs[k]!;
    if (k < pontos.length && meses[k] === mes) {
      const fracao = (Number(data.slice(8, 10)) - 1) / diasNoMes(mes);
      log += Math.log1p(pontos[k]!.valor) * fracao;
    }
    return Math.exp(log);
  };
}

/** (1 + taxa ao ano) na base 252, a partir de um dia de referência (números menores, conta mais precisa). */
function nivelNaBase252(taxaAoAno: number, referencia: number): (data: string) => number {
  const porDiaUtil = Math.log1p(taxaAoAno) / 252;
  return (data) => Math.exp(porDiaUtil * (numeroDeDiasUteis(data) - referencia));
}

/** dias corridos desde 1970-01-01 (a data já foi validada) */
function diaCorrido(data: string): number {
  const dia = diaDoCalendario(data);
  if (dia === null) throw new Error(`Data inválida: ${data}`);
  return dia;
}

/** (1 + taxa ao ano) na base 365: rende todo dia, fim de semana e feriado também. */
function nivelNaBase365(taxaAoAno: number, referencia: number): (data: string) => number {
  const porDia = Math.log1p(taxaAoAno) / 365;
  return (data) => Math.exp(porDia * (diaCorrido(data) - referencia));
}

/**
 * Nível de uma série diária pra quem rende TODO DIA: a taxa de cada dia útil,
 * levada ao ano (252) e trazida pro dia corrido (365), vale pra ele e pros dias
 * sem dado até o próximo — o CDI de sexta rende o sábado e o domingo. No ano, dá
 * o mesmo que render só nos dias úteis; muda só em que dia o dinheiro cresce.
 * Depois do último dado, segue a última taxa, como em `nivelDiario`.
 */
function nivelDiarioCorrido(serie: readonly PontoIndice[] | undefined, efetiva: (taxaDoDia: number) => number): Nivel | null {
  if (!serie || serie.length === 0) return null;
  const pontos = emOrdemDeData(serie);
  const datas = pontos.map((p) => p.data);
  const dias = datas.map(diaCorrido);
  const porDia = pontos.map((p) => (Math.log1p(efetiva(p.valor)) * 252) / 365);
  // o nível no começo do dia de cada ponto
  const logs = new Float64Array(pontos.length);
  for (let i = 1; i < pontos.length; i++) logs[i] = logs[i - 1]! + porDia[i - 1]! * (dias[i]! - dias[i - 1]!);
  const primeira = datas[0]!;
  return (data) => {
    if (data < primeira) return null;
    // o último ponto antes de `data`: é a taxa dele que rende os dias até `data`
    const i = quantasAntes(datas, data) - 1;
    if (i < 0) return 1;
    return Math.exp(logs[i]! + porDia[i]! * (diaCorrido(data) - dias[i]!));
  };
}

interface NivelDoInvestimento {
  nivel: Nivel | null;
  /** o índice que faltou pra calcular pela taxa */
  semIndice: Indexador | null;
}

/** `primeira`: a data mais antiga do investimento, a referência das contas na base 252/365 */
function nivelDoInvestimento(inv: Investimento, indices: Indices, primeira: string | undefined): NivelDoInvestimento {
  if (inv.indexador === undefined) return { nivel: null, semIndice: null };
  const taxa = inv.taxa ?? 0;
  const todoDia = inv.rendeEm === "corridos";
  const naBase = todoDia
    ? (t: number) => nivelNaBase365(t, primeira ? diaCorrido(primeira) : 0)
    : (t: number) => nivelNaBase252(t, primeira ? numeroDeDiasUteis(primeira) : 0);
  const diario = todoDia ? nivelDiarioCorrido : nivelDiario;
  switch (inv.indexador) {
    case "prefixado":
      return { nivel: naBase(taxa), semIndice: null };
    case "cdi": {
      const cdi = diario(indices.cdi, (r) => r * taxa);
      return cdi ? { nivel: cdi, semIndice: null } : { nivel: null, semIndice: "cdi" };
    }
    case "selic":
    case "ipca": {
      // o IPCA já corre pelos dias corridos do mês; o adicional segue a contagem escolhida
      const indice = inv.indexador === "selic" ? diario(indices.selic, (r) => r) : nivelMensal(indices.ipca);
      if (!indice) return { nivel: null, semIndice: inv.indexador };
      const adicional = naBase(taxa);
      return {
        nivel: (data) => {
          const n = indice(data);
          return n === null ? null : n * adicional(data);
        },
        semIndice: null,
      };
    }
  }
}

// ── um investimento num dia ──────────────────────────────────────────────────

export type FonteDoValor =
  /** cotas: a cotação que a pessoa informou */
  | "cotacao"
  /** cotas: o preço da última compra ou venda (sem cotação mais nova) */
  | "operacao"
  /** valor: calculado pela taxa contratada, desde as aplicações */
  | "taxa"
  /** valor: o último saldo informado, mais o que entrou e saiu depois (e a taxa, quando há) */
  | "saldo"
  /** valor: sem taxa nem saldo, o que foi aplicado, sem rendimento */
  | "aplicado";

export interface AvaliacaoInvestimento {
  investimento: Investimento;
  modo: ModoInvestimento;
  /** o dia da avaliação */
  data: string;
  posicao: Posicao;
  /** quanto vale no dia, em reais (no centavo) */
  valor: number;
  fonte: FonteDoValor;
  /** a data da cotação, da operação ou do saldo usado; null quando é taxa ou aplicado */
  dataDaFonte: string | null;
  /** cotas: o preço de uma unidade usado; null no modo valor */
  preco: number | null;
  /** valor − aplicado: quanto o que está lá ganhou (ou perdeu) */
  variacao: number;
  /** variacao / aplicado; null sem aplicado */
  variacaoPct: number | null;
  /** tudo junto: variação + realizado + proventos */
  resultado: number;
  /** já teve operação e não tem mais nada lá */
  encerrado: boolean;
  /** o índice que faltou pra calcular pela taxa (a tela avisa); null quando não faltou nada */
  semIndice: Indexador | null;
}

/** Um investimento pronto pra ser avaliado em vários dias: as operações em ordem e o nível da taxa. */
interface Preparado {
  inv: Investimento;
  modo: ModoInvestimento;
  ordenados: Lancamento[];
  cotacoes: Cotacao[];
  nivel: Nivel | null;
  semIndice: Indexador | null;
}

function preparar(inv: Investimento, indices: Indices): Preparado {
  const ordenados = emOrdem(inv.lancamentos);
  const cotacoes = [...inv.cotacoes].sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));
  const modo = modoDaClasse(inv.classe);
  const primeira = ordenados[0]?.data ?? cotacoes[0]?.data;
  const { nivel, semIndice } = modo === "valor" ? nivelDoInvestimento(inv, indices, primeira) : { nivel: null, semIndice: null };
  return { inv, modo, ordenados, cotacoes, nivel, semIndice };
}

function ultimaAte<T extends { data: string }>(lista: readonly T[], data: string, aceita: (item: T) => boolean = () => true): T | null {
  for (let i = lista.length - 1; i >= 0; i--) {
    const item = lista[i]!;
    if (item.data <= data && aceita(item)) return item;
  }
  return null;
}

/** o que entra (+) e sai (−) do investimento no modo valor; as taxas vão pra corretora, não saem dele */
function fluxo(l: Lancamento): number {
  const valor = l.valor ?? 0;
  return l.tipo === "compra" ? valor : -valor;
}

function avaliarPreparado(p: Preparado, data: string): AvaliacaoInvestimento {
  const posicao = posicaoAte(p.inv.classe, p.ordenados, data);
  let valor = 0;
  let fonte: FonteDoValor;
  let dataDaFonte: string | null = null;
  let preco: number | null = null;
  let semIndice: Indexador | null = null;

  if (p.modo === "cotas") {
    const cotacao = ultimaAte(p.cotacoes, data);
    const operacao = ultimaAte(p.ordenados, data, (l) => l.tipo !== "provento" && l.preco !== undefined);
    // o preço mais novo que se conhece; empate fica com a cotação
    if (cotacao && (!operacao || cotacao.data >= operacao.data)) {
      preco = cotacao.valor;
      fonte = "cotacao";
      dataDaFonte = cotacao.data;
    } else if (operacao) {
      preco = operacao.preco ?? 0;
      fonte = "operacao";
      dataDaFonte = operacao.data;
    } else {
      fonte = "operacao";
    }
    valor = preco === null ? 0 : arredondar(posicao.quantidade * preco);
  } else {
    const saldo = ultimaAte(p.cotacoes, data);
    const depois = p.ordenados.filter((l) => l.data <= data && (!saldo || l.data > saldo.data));
    let calculado: number | null = null;
    if (p.nivel) {
      const noDia = p.nivel(data);
      const naBase = saldo ? p.nivel(saldo.data) : 1;
      if (noDia !== null && naBase !== null) {
        let soma = saldo ? saldo.valor / naBase : 0;
        for (const l of depois) {
          const n = p.nivel(l.data);
          if (n === null) {
            soma = Number.NaN;
            break;
          }
          soma += fluxo(l) / n;
        }
        if (Number.isFinite(soma)) calculado = noDia * soma;
      }
      // o índice não cobre todas as datas: cai pra conta sem taxa e avisa
      if (calculado === null) semIndice = p.inv.indexador ?? null;
    } else {
      semIndice = p.semIndice;
    }
    if (calculado === null) calculado = (saldo?.valor ?? 0) + depois.reduce((s, l) => s + fluxo(l), 0);
    valor = Math.max(0, arredondar(calculado));
    if (saldo) {
      fonte = "saldo";
      dataDaFonte = saldo.data;
    } else {
      fonte = p.nivel && semIndice === null ? "taxa" : "aplicado";
    }
  }

  const variacao = arredondar(valor - posicao.aplicado);
  const teveOperacao = posicao.inicio !== null;
  return {
    investimento: p.inv,
    modo: p.modo,
    data,
    posicao,
    valor,
    fonte,
    dataDaFonte,
    preco,
    variacao,
    variacaoPct: posicao.aplicado > 0 ? variacao / posicao.aplicado : null,
    resultado: arredondar(variacao + posicao.realizado + posicao.proventos),
    encerrado: teveOperacao && (p.modo === "cotas" ? posicao.quantidade === 0 : valor === 0),
    semIndice,
  };
}

/** Quanto o investimento vale em `data` e quanto rendeu até lá. */
export function avaliarInvestimento(inv: Investimento, data: string, indices: Indices = {}): AvaliacaoInvestimento {
  return avaliarPreparado(preparar(inv, indices), data);
}

// ── a carteira ───────────────────────────────────────────────────────────────

export interface FatiaCarteira {
  classe: ClasseInvestimento;
  valor: number;
  /** do patrimônio, em fração (0,25 = 25%) */
  fracao: number;
  /** quantos investimentos com valor */
  investimentos: number;
}

export interface ResumoCarteira {
  hoje: string;
  /** todos os investimentos, na ordem recebida (encerrados inclusive) */
  avaliacoes: AvaliacaoInvestimento[];
  /** quanto tudo vale hoje */
  patrimonio: number;
  /** o custo do que ainda está lá */
  aplicado: number;
  /** patrimônio − aplicado */
  variacao: number;
  variacaoPct: number | null;
  /** ganho que já virou dinheiro, nas vendas e nos resgates */
  realizado: number;
  /** todos os proventos */
  proventos: number;
  /** os proventos dos últimos 12 meses (este mês e os 11 de antes) */
  proventos12m: number;
  /** variação + realizado + proventos */
  resultado: number;
  /** todo o dinheiro que já entrou */
  totalAplicado: number;
  /** resultado / totalAplicado; null sem aplicação */
  retornoPct: number | null;
  /** classes com valor, da maior pra menor */
  porClasse: FatiaCarteira[];
  /** investimentos com alguma coisa hoje */
  ativos: number;
  /** quantos estão avaliados pelo preço da operação ou pelo aplicado (sem cotação ou saldo) */
  desatualizados: number;
  /** índices que faltaram pra calcular a renda fixa pela taxa */
  semIndice: Indexador[];
}

/** O mês de 12 meses atrás: os proventos de depois dele são "dos últimos 12 meses". */
function inicioDos12Meses(hoje: string): string {
  return somarMeses(mesDaData(hoje), -11);
}

/** A carteira inteira avaliada em `hoje`. */
export function resumoDaCarteira(investimentos: readonly Investimento[], hoje: string, indices: Indices = {}): ResumoCarteira {
  const avaliacoes = investimentos.map((inv) => avaliarInvestimento(inv, hoje, indices));
  const desde = inicioDos12Meses(hoje);
  const soma = (f: (a: AvaliacaoInvestimento) => number) => arredondar(avaliacoes.reduce((s, a) => s + f(a), 0));

  const patrimonio = soma((a) => a.valor);
  const aplicado = soma((a) => a.posicao.aplicado);
  const variacao = arredondar(patrimonio - aplicado);
  const realizado = soma((a) => a.posicao.realizado);
  const proventos = soma((a) => a.posicao.proventos);
  const totalAplicado = soma((a) => a.posicao.totalAplicado);
  const resultado = arredondar(variacao + realizado + proventos);
  const proventos12m = arredondar(
    investimentos.reduce(
      (s, inv) =>
        s +
        inv.lancamentos
          .filter((l) => l.tipo === "provento" && l.data <= hoje && mesDaData(l.data) >= desde)
          .reduce((t, l) => t + (l.valor ?? 0), 0),
      0,
    ),
  );

  const porClasseMapa = new Map<ClasseInvestimento, { valor: number; investimentos: number }>();
  for (const a of avaliacoes) {
    if (a.valor <= 0) continue;
    const atual = porClasseMapa.get(a.investimento.classe) ?? { valor: 0, investimentos: 0 };
    porClasseMapa.set(a.investimento.classe, { valor: atual.valor + a.valor, investimentos: atual.investimentos + 1 });
  }
  const porClasse = [...porClasseMapa.entries()]
    .map(([classe, { valor, investimentos: n }]) => ({
      classe,
      valor: arredondar(valor),
      fracao: patrimonio > 0 ? valor / patrimonio : 0,
      investimentos: n,
    }))
    .sort((a, b) => b.valor - a.valor);

  const comAlgo = avaliacoes.filter((a) => !a.encerrado && (a.valor > 0 || a.posicao.quantidade > 0));
  return {
    hoje,
    avaliacoes,
    patrimonio,
    aplicado,
    variacao,
    variacaoPct: aplicado > 0 ? variacao / aplicado : null,
    realizado,
    proventos,
    proventos12m,
    resultado,
    totalAplicado,
    retornoPct: totalAplicado > 0 ? resultado / totalAplicado : null,
    porClasse,
    ativos: comAlgo.length,
    desatualizados: comAlgo.filter((a) => a.fonte === "operacao" || a.fonte === "aplicado").length,
    semIndice: [...new Set(avaliacoes.map((a) => a.semIndice).filter((i): i is Indexador => i !== null))],
  };
}

// ── mês a mês ────────────────────────────────────────────────────────────────

interface Movimentos {
  aportes: number;
  resgates: number;
  proventos: number;
}

/** soma a operação no que entrou (compra com as taxas), saiu (venda sem as taxas) ou caiu de provento — sem arredondar */
function somarMovimento(m: Movimentos, modo: ModoInvestimento, l: Lancamento): void {
  const custos = l.custos ?? 0;
  const bruto = modo === "cotas" && l.tipo !== "provento" ? (l.quantidade ?? 0) * (l.preco ?? 0) : (l.valor ?? 0);
  if (l.tipo === "compra") m.aportes += bruto + custos;
  else if (l.tipo === "venda") m.resgates += bruto - custos;
  else m.proventos += bruto;
}

export interface MesDaCarteira {
  /** "2026-11" */
  mes: string;
  /** o dia em que o mês foi avaliado: o último dia dele, ou hoje no mês corrente */
  data: string;
  aplicado: number;
  patrimonio: number;
  /** o dinheiro que entrou no mês: compras (com taxas) e aplicações */
  aportes: number;
  /** o dinheiro que saiu no mês: vendas (sem as taxas) e resgates */
  resgates: number;
  /** os proventos do mês */
  proventos: number;
}

/**
 * A carteira no fim de cada mês, do mês da primeira operação até o de hoje:
 * quanto estava aplicado, quanto valia, e o que entrou e saiu no mês. O
 * patrimônio de um mês passado usa o preço que se conhecia até ele.
 */
export function evolucaoDaCarteira(investimentos: readonly Investimento[], hoje: string, indices: Indices = {}): MesDaCarteira[] {
  const preparados = investimentos.map((inv) => preparar(inv, indices));
  const primeira = preparados
    .map((p) => p.ordenados[0]?.data)
    .filter((d): d is string => d !== undefined && d <= hoje)
    .sort()[0];
  if (!primeira) return [];

  const mesDeHoje = mesDaData(hoje);
  const movimentos = new Map<string, Movimentos>();
  for (const p of preparados) {
    for (const l of p.ordenados) {
      if (l.data > hoje) continue;
      const mes = mesDaData(l.data);
      const m = movimentos.get(mes) ?? { aportes: 0, resgates: 0, proventos: 0 };
      somarMovimento(m, p.modo, l);
      movimentos.set(mes, m);
    }
  }

  return mesesEntre(mesDaData(primeira), mesDeHoje).map((mes) => {
    const data = mes === mesDeHoje ? hoje : fimDoMes(mes);
    let aplicado = 0;
    let patrimonio = 0;
    for (const p of preparados) {
      if (!p.ordenados[0] || p.ordenados[0].data > data) continue;
      const a = avaliarPreparado(p, data);
      aplicado += a.posicao.aplicado;
      patrimonio += a.valor;
    }
    const m = movimentos.get(mes);
    return {
      mes,
      data,
      aplicado: arredondar(aplicado),
      patrimonio: arredondar(patrimonio),
      aportes: arredondar(m?.aportes ?? 0),
      resgates: arredondar(m?.resgates ?? 0),
      proventos: arredondar(m?.proventos ?? 0),
    };
  });
}

// ── o balanço de um período ──────────────────────────────────────────────────

/*
  Pedido do dono (27/11/2026): "comecei o mês com X e terminei com Y, ou seja,
  teve lucro de tanto em tais coisas e prejuízo em tanto em tais coisas", por
  mês, semestre e ano. A conta é a do "Rendeu" dos filtros, investimento por
  investimento: resultado = vale no fim − valia antes − o que entrou + o que
  saiu + os proventos. Dinheiro posto não é lucro, dinheiro tirado não é
  prejuízo. O "valia antes" é o fim do dia anterior ao período — num mês, o
  último dia do mês de antes, o mesmo ponto da evolução mês a mês.
*/

export interface ResultadoNoPeriodo {
  investimento: Investimento;
  /** quanto valia no dia antes do período (0 quando começou dentro dele) */
  inicial: number;
  /** quanto vale no último dia do período */
  final: number;
  /** o que entrou no período: compras (com taxas) e aplicações */
  aportes: number;
  /** o que saiu: vendas (sem as taxas) e resgates */
  resgates: number;
  proventos: number;
  /** final − inicial − aportes + resgates + proventos: o lucro (positivo) ou o prejuízo (negativo) */
  resultado: number;
  /** resultado / (inicial + aportes); null sem base */
  resultadoPct: number | null;
  /**
   * O valor do fim não teve informação nova no período: o preço ou o saldo é de
   * antes dele, e nenhuma taxa corre. O resultado desse investimento só conta
   * proventos e vendas — a tela avisa, em vez de mostrar um "zero" que parece de verdade.
   */
  semPrecoNovo: boolean;
}

export interface BalancoDoPeriodo {
  /** o primeiro dia do período */
  de: string;
  /** o último dia (hoje, no período que ainda não acabou) */
  ate: string;
  /** o dia em que o "começou com" foi medido: o dia antes de `de` */
  diaInicial: string;
  inicial: number;
  final: number;
  aportes: number;
  resgates: number;
  proventos: number;
  /** final − inicial − aportes + resgates: o quanto o que estava lá valorizou (os proventos saíram pra conta) */
  valorizacao: number;
  /** valorizacao + proventos */
  resultado: number;
  /** resultado / (inicial + aportes); null sem base */
  resultadoPct: number | null;
  /** cada investimento que tinha algo ou mexeu no período, na ordem recebida */
  itens: ResultadoNoPeriodo[];
}

/** O balanço da carteira de `de` a `ate` (inclusive): começou com, terminou com, e o resultado de cada investimento. */
export function balancoDoPeriodo(
  investimentos: readonly Investimento[],
  de: string,
  ate: string,
  indices: Indices = {},
): BalancoDoPeriodo {
  const diaInicial = somarDias(de, -1);
  const total: Movimentos = { aportes: 0, resgates: 0, proventos: 0 };
  let inicial = 0;
  let final = 0;
  const itens: ResultadoNoPeriodo[] = [];

  for (const inv of investimentos) {
    const p = preparar(inv, indices);
    const primeira = p.ordenados[0]?.data;
    if (primeira === undefined || primeira > ate) continue;
    const antes = primeira <= diaInicial ? avaliarPreparado(p, diaInicial).valor : 0;
    const fim = avaliarPreparado(p, ate);
    const m: Movimentos = { aportes: 0, resgates: 0, proventos: 0 };
    let mexeu = false;
    for (const l of p.ordenados) {
      if (l.data < de || l.data > ate) continue;
      somarMovimento(m, p.modo, l);
      mexeu = true;
    }
    if (antes === 0 && fim.valor === 0 && !mexeu) continue;

    total.aportes += m.aportes;
    total.resgates += m.resgates;
    total.proventos += m.proventos;
    inicial += antes;
    final += fim.valor;

    const aportes = arredondar(m.aportes);
    const resultado = arredondar(fim.valor - antes - m.aportes + m.resgates + m.proventos);
    const base = antes + aportes;
    const fonteVelha = fim.dataDaFonte === null || fim.dataDaFonte < de;
    const taxaCorre = inv.indexador !== undefined && fim.semIndice === null;
    const parado =
      p.modo === "cotas" ? fonteVelha : fim.fonte === "aplicado" || (fim.fonte === "saldo" && fonteVelha && !taxaCorre);
    itens.push({
      investimento: inv,
      inicial: antes,
      final: fim.valor,
      aportes,
      resgates: arredondar(m.resgates),
      proventos: arredondar(m.proventos),
      resultado,
      resultadoPct: base > 0 ? resultado / base : null,
      semPrecoNovo: fim.valor > 0 && parado,
    });
  }

  const aportes = arredondar(total.aportes);
  const resgates = arredondar(total.resgates);
  const proventos = arredondar(total.proventos);
  const valorizacao = arredondar(final - inicial - total.aportes + total.resgates);
  const resultado = arredondar(final - inicial - total.aportes + total.resgates + total.proventos);
  const base = inicial + aportes;
  return {
    de,
    ate,
    diaInicial,
    inicial: arredondar(inicial),
    final: arredondar(final),
    aportes,
    resgates,
    proventos,
    valorizacao,
    resultado,
    resultadoPct: base > 0 ? resultado / base : null,
    itens,
  };
}

// ── pra mostrar ──────────────────────────────────────────────────────────────

/**
 * Porcentagens inteiras que fecham em 100 (maior resto): 33,3 + 33,3 + 33,3
 * vira 34 + 33 + 33, não 33 + 33 + 33. Sem total, tudo zero.
 */
export function porcentagensInteiras(valores: readonly number[]): number[] {
  const total = valores.reduce((s, v) => s + Math.max(0, v), 0);
  if (total <= 0) return valores.map(() => 0);
  const exatos = valores.map((v) => (Math.max(0, v) / total) * 100);
  const inteiros = exatos.map(Math.floor);
  let faltam = 100 - inteiros.reduce((s, v) => s + v, 0);
  const porResto = exatos.map((v, i) => ({ i, resto: v - Math.floor(v) })).sort((a, b) => b.resto - a.resto || a.i - b.i);
  for (const { i } of porResto) {
    if (faltam <= 0) break;
    inteiros[i]! += 1;
    faltam -= 1;
  }
  return inteiros;
}

/** As maiores posições (por valor), as outras somadas num resto — pra fatia "Outros" do gráfico. */
export function maioresPosicoes(
  avaliacoes: readonly AvaliacaoInvestimento[],
  quantas: number,
): { maiores: AvaliacaoInvestimento[]; resto: { valor: number; investimentos: number } } {
  const comValor = avaliacoes.filter((a) => a.valor > 0).sort((a, b) => b.valor - a.valor);
  // se sobra só um, ele entra no lugar do "Outros" (uma fatia "Outros" com um item só não diz nada)
  const corte = comValor.length === quantas + 1 ? comValor.length : quantas;
  const resto = comValor.slice(corte);
  return {
    maiores: comValor.slice(0, corte),
    resto: { valor: arredondar(resto.reduce((s, a) => s + a.valor, 0)), investimentos: resto.length },
  };
}
