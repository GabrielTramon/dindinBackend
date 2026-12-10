/*
  GERADO a partir de dindinFrontend/src/domain/analise-acao.ts — NÃO EDITE AQUI.
  Altere no frontend e rode `yarn motor:sync` no backend.
*/

/*
  A nota da calculadora de análise de ações (/calculadoras/analise-de-acoes):
  quatro pilares de 25 pontos (desconto de preço, P/L, ROE e saúde financeira)
  somados numa nota de 0 a 100, e o veredito que sai dela.

  Mora no src/domain desde 10/12/2026: o alerta de ações do backend (o e-mail
  com as ações que entraram numa faixa de nota) dá a MESMA nota, e o
  `yarn motor:sync` do backend leva este arquivo pra lá. Pura e testada
  (analise-acao.test.ts). O site continua importando pelo caminho de antes,
  components/calculadoras/analise-acao/nota.ts, que só reexporta daqui.

  As réguas ficam em REGUA, num literal só, com o porquê de cada número. O
  pedido do dono (10/12/2026) definiu o que vale nota cheia e o que zera; o
  meio do caminho (as linhas retas entre um e outro, as faixas do veredito)
  foi proposta aceita no mesmo dia.

  Porcentagens chegam como a pessoa digita (18 = 18%), não como fração.

  A renda fixa entra na régua (pedido do dono, 10/12/2026: "o CDI"): com o CDI
  de hoje, o ROE é comparado com ele, e o DY com o juro real (o CDI descontada
  a inflação de 12 meses). Sem esses números, as réguas fixas do pedido
  original (ROE 15%, DY 6%). Ver reguaDaVez.

  E o lucro ao longo dos anos (mesmo pedido): o P/L é uma foto dos últimos 12
  meses, e P/L baixo com lucro caindo é a armadilha mais comum. Com o
  histórico (a busca traz, quando a fonte tem), o lucro de agora é comparado
  com a média dos 5 anos fechados anteriores: abaixo dela, o P/L vale na
  mesma proporção; ano com prejuízo na média tira a parte dele. O lucro nunca
  SOBE o P/L, só freia. Sem histórico, o P/L vale como está e a tela avisa.
  Ver lucroNaNota.

  Os períodos de anos (pedido do dono, 10/12/2026: "10 anos e toda a
  história"): além de 30 dias, 3 meses e 1 ano, o preço pode ser olhado em 5
  anos, 10 anos ou desde o primeiro pregão que a fonte tem ("tudo"). Neles a
  valorização é a MÉDIA AO ANO, não o total: o "tudo" de uma empresa tem 26
  anos e o de outra, 4, e só a média ao ano compara as duas. Ver
  PERIODOS_DE_ANOS e REGUA.tendencia.

  Não importa nada do site (nem @/lib, nem next): o motor do backend não tem
  nenhum dos dois.
*/

export type Objetivo = "dividendos" | "valorizacao";
export type PeriodoDoPreco = "30d" | "3m" | "1a" | "5a" | "10a" | "tudo";
export type ChavePilar = "desconto" | "preco" | "eficiencia" | "saude";
export type Veredito = "evitar" | "aguardar" | "boa";

export interface EntradaAnalise {
  objetivo: Objetivo;
  /** banco ou seguradora: a dívida é a matéria-prima do negócio e sai da nota */
  bancoOuSeguradora: boolean;
  periodo: PeriodoDoPreco;
  precoAtual?: number;
  minima?: number;
  maxima?: number;
  /** quanto o preço subiu (ou caiu, negativo) no período, em %; nos períodos de anos, a média AO ANO */
  valorizacao?: number;
  pl?: number;
  /** em % */
  roe?: number;
  /** dívida líquida ÷ EBITDA; negativa = mais caixa que dívida */
  dividaEbitda?: number;
  /** dividend yield, em % */
  dy?: number;
  /** CDI de hoje, em % ao ano: a régua do ROE */
  cdi?: number;
  /** inflação (IPCA) dos últimos 12 meses, em %: com o CDI, dá o juro real, a régua do DY */
  ipca?: number;
  /** o lucro ao longo dos anos (a busca traz, quando a fonte tem): freia o P/L se estiver caindo */
  lucros?: HistoricoDoLucro;
}

/** O lucro líquido da empresa ao longo do tempo, em reais (na moeda dos balanços). */
export interface HistoricoDoLucro {
  /** cada ano fechado, do mais antigo pro mais novo, sem ano repetido */
  anos: { ano: number; lucro: number }[];
  /** a soma dos 4 últimos trimestres, quando eles vão além do último ano fechado; `ate` = "AAAA-MM-DD", o fim do trimestre mais novo */
  ultimos12Meses: { ate: string; lucro: number } | null;
}

export type RumoDoLucro = "subindo" | "estavel" | "caindo" | "prejuizo" | "sem-media";

/** O que o histórico do lucro disse e quanto o P/L valeu por ele. */
export interface LucroNaNota {
  /** o lucro de agora: os últimos 12 meses ou, sem eles, o último ano fechado */
  agora: { ano: number; ate: string | null; lucro: number };
  /** os anos da média: até 5, os mais novos antes de "agora" */
  base: { ano: number; lucro: number }[];
  media: number;
  /** agora ÷ média; null quando a média não é positiva */
  razao: number | null;
  anosComPrejuizo: number;
  /** o pior ano da base, quando ele fica abaixo de REGUA.lucro.oscila da média (e acima de zero) */
  piorAno: { ano: number; lucro: number } | null;
  rumo: RumoDoLucro;
  /** de 0 a 1: quanto dos pontos do P/L vale */
  fator: number;
}

export type CampoAnalise = "precoAtual" | "minima" | "maxima" | "valorizacao" | "pl" | "roe" | "dividaEbitda" | "dy";
/** os campos da renda fixa: não são da ação (a busca e o "Limpar" não mexem neles) */
export type CampoDaRegua = "cdi" | "ipca";

/** do mais curto pro mais longo, como toda escolha de período do site */
export const PERIODOS_DO_PRECO: readonly PeriodoDoPreco[] = ["30d", "3m", "1a", "5a", "10a", "tudo"];

/** os períodos de anos: a valorização deles é a média ao ano (ver o cabeçalho) */
export const PERIODOS_DE_ANOS: ReadonlySet<PeriodoDoPreco> = new Set(["5a", "10a", "tudo"]);

export const REGUA = {
  /** cada um dos 4 pilares vale isto; a nota vai de 0 a 100 */
  maximoPorPilar: 25,
  pl: {
    /** a faixa do pedido: P/L entre 5 e 15 leva a nota cheia */
    ideal: { de: 5, ate: 15 },
    /**
     * Abaixo de 5 a ação parece baratíssima, mas é onde mora o lucro que não se
     * repete (a venda de um prédio, um crédito tributário). Leva quase tudo, com
     * alerta: barato demais não pode valer mais que o razoável.
     */
    abaixoDoIdeal: 20,
    /** acima de 15 perde 1 ponto por unidade: P/L 20 = 20, 30 = 10, 40 = 0 */
    zeraEm: 40,
  },
  roe: {
    /** sem o CDI, o pedido: ROE acima de 15% leva a nota cheia; de 0 a 15, linha reta */
    cheioEm: 15,
    /**
     * Com o CDI: ROE igual ao CDI vale a metade (a empresa só empata com a
     * renda fixa, que não tem o risco da bolsa) e o CDI mais estes pontos vale
     * tudo; de 0 ao CDI e do CDI ao cheio, linhas retas. 5 pontos é o prêmio
     * que se costuma pedir pra trocar a renda fixa pela bolsa.
     */
    premioSobreOCdi: 5,
    /** acima disso o ROE costuma vir de patrimônio pequeno ou de lucro pontual */
    alertaAcima: 40,
  },
  /** a saúde é a soma de duas metades (dívida + DY, ou dívida + tendência) */
  divida: {
    /** o pedido: dívida abaixo de 2,5x o EBITDA é saudável */
    cheioAte: 2.5,
    /** de 2,5x a 4x cai em linha reta; 4x é onde o mercado costuma ver aperto */
    zeraEm: 4,
  },
  dy: {
    /**
     * Sem o juro real, o pedido: DY acima de 6% leva a metade cheia; de 0 a 6,
     * linha reta. Com o CDI e a inflação, o cheio é o juro real: o dividendo
     * costuma crescer com a inflação, junto com o lucro, e o CDI não; então a
     * comparação justa é com o CDI descontada a inflação, não com ele inteiro.
     */
    cheioEm: 6,
    /** acima disso costuma ser dividendo extraordinário ou preço que despencou */
    alertaAcima: 12,
  },
  /**
   * Tendência (foco em valorização): a valorização do período numa régua do
   * tamanho do período. Subir 10% em 30 dias é muito mais que subir 10% em um
   * ano. Com +escala, metade cheia; com −escala, zero; parado, a metade da metade.
   *
   * Nos períodos de anos a valorização é a média ao ano, e a régua, ±15% ao
   * ano: subir 15% ao ano por 10 anos é quadruplicar, cair 15% ao ano é perder
   * 80%. Mais estreita que a de 1 ano porque a média de muitos anos oscila
   * menos que um ano sozinho.
   */
  tendencia: { "30d": 5, "3m": 10, "1a": 20, "5a": 15, "10a": 15, tudo: 15 } satisfies Record<PeriodoDoPreco, number>,
  /**
   * O lucro ao longo dos anos: o de agora contra a média dos anos fechados
   * anteriores. Abaixo da média, o P/L vale a mesma proporção (lucro 30% abaixo,
   * P/L a 70%); cada ano com prejuízo na média tira 1/anos. Acima, nada sobe.
   */
  lucro: {
    /** quantos anos fechados entram na média, no máximo */
    anosNaMedia: 5,
    /** com menos anos que isso, o histórico é curto demais pra dizer o rumo: fica fora da nota */
    anosMinimos: 3,
    /** até 10% acima ou abaixo da média é "estável" (só o nome; a conta é a proporção) */
    estavel: 0.1,
    /** 50% acima da média ou mais: alerta de lucro fora da curva (pode ser pontual) */
    foraDaCurva: 1.5,
    /** um ano abaixo da metade da média: alerta de lucro que oscila (empresa de ciclo) */
    oscila: 0.5,
  },
  /**
   * Com o corte em 65, empresa com prejuízo (P/L ou ROE ≤ 0) nunca chega a
   * "Boa oportunidade": o máximo dela é 62,5 (o pilar zerado, o desconto pela
   * metade e os outros dois cheios). Há teste.
   */
  veredito: { aguardarDesde: 40, boaDesde: 65 },
} as const;

const METADE = REGUA.maximoPorPilar / 2;

const limitar = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** P/L → 0 a 25. Negativo (prejuízo) ou zero zera. */
export function pontosDoPL(pl: number): number {
  const { ideal, abaixoDoIdeal, zeraEm } = REGUA.pl;
  if (pl <= 0) return 0;
  if (pl < ideal.de) return abaixoDoIdeal;
  if (pl <= ideal.ate) return REGUA.maximoPorPilar;
  return REGUA.maximoPorPilar * limitar((zeraEm - pl) / (zeraEm - ideal.ate), 0, 1);
}

/**
 * ROE (em %) → 0 a 25. Com o CDI: de 0 ao CDI vai até a metade, e do CDI ao
 * CDI + prêmio, até o cheio. Sem ele, linha reta até a régua fixa.
 */
export function pontosDoROE(roe: number, cdi?: number): number {
  if (roe <= 0) return 0;
  if (cdi === undefined || cdi <= 0) return REGUA.maximoPorPilar * Math.min(1, roe / REGUA.roe.cheioEm);
  if (roe <= cdi) return METADE * (roe / cdi);
  return METADE + METADE * Math.min(1, (roe - cdi) / REGUA.roe.premioSobreOCdi);
}

/**
 * O histórico → o rumo do lucro e quanto o P/L vale por ele. null quando não
 * há o que comparar: sem anos fechados antes de "agora", ou menos que
 * REGUA.lucro.anosMinimos deles (a tela diz qual, por `motivoSemLucro`).
 */
export function lucroNaNota(h: HistoricoDoLucro | undefined): LucroNaNota | null {
  if (!h || h.anos.length === 0) return null;
  const { anosNaMedia, anosMinimos, estavel, oscila } = REGUA.lucro;
  const ultimoAno = h.anos[h.anos.length - 1]!;
  // agora: os 12 meses quando vão além do último ano fechado (set/2026 depois de 2025); senão, o último ano
  const doze = h.ultimos12Meses;
  const anoDosDoze = doze ? Number(doze.ate.slice(0, 4)) : 0;
  const agora =
    doze && anoDosDoze > ultimoAno.ano
      ? { ano: anoDosDoze, ate: doze.ate, lucro: doze.lucro }
      : { ano: ultimoAno.ano, ate: null, lucro: ultimoAno.lucro };
  const base = h.anos.filter((a) => a.ano < agora.ano).slice(-anosNaMedia);
  if (base.length < anosMinimos) return null;

  const media = base.reduce((s, a) => s + a.lucro, 0) / base.length;
  const anosComPrejuizo = base.filter((a) => a.lucro <= 0).length;
  const pior = base.reduce((p, a) => (a.lucro < p.lucro ? a : p), base[0]!);
  const piorAno = media > 0 && pior.lucro > 0 && pior.lucro < oscila * media ? pior : null;

  if (agora.lucro <= 0) {
    return { agora, base, media, razao: media > 0 ? agora.lucro / media : null, anosComPrejuizo, piorAno, rumo: "prejuizo", fator: 0 };
  }
  if (media <= 0) {
    // na soma dos anos, prejuízo: o lucro de agora ainda não tem histórico que o sustente
    return { agora, base, media, razao: null, anosComPrejuizo, piorAno, rumo: "sem-media", fator: 0 };
  }
  const razao = agora.lucro / media;
  const rumo: RumoDoLucro = razao >= 1 + estavel ? "subindo" : razao >= 1 - estavel ? "estavel" : "caindo";
  const fator = Math.min(1, razao) * (1 - anosComPrejuizo / base.length);
  return { agora, base, media, razao, anosComPrejuizo, piorAno, rumo, fator };
}

/** Por que o histórico ficou fora da nota: não veio, ou veio curto. null quando entrou. */
export function motivoSemLucro(h: HistoricoDoLucro | undefined): "sem-historico" | "curto" | null {
  if (!h || h.anos.length === 0) return "sem-historico";
  return lucroNaNota(h) ? null : "curto";
}

/** CDI e inflação (em %) → o juro real, em %: (1 + CDI) ÷ (1 + inflação) − 1 */
export function juroReal(cdi: number, ipca: number): number {
  return ((1 + cdi / 100) / (1 + ipca / 100) - 1) * 100;
}

/** As réguas do ROE e do DY desta conta: as da renda fixa de hoje ou as fixas. */
export interface ReguaDaVez {
  /** null: sem o CDI, a régua do ROE é a fixa */
  cdi: number | null;
  /** o ROE que leva a nota cheia: CDI + prêmio, ou a régua fixa */
  roeCheioEm: number;
  /** null: sem CDI e inflação (ou com juro real de zero pra baixo), a régua do DY é a fixa */
  juroReal: number | null;
  /** o DY que leva a metade cheia: o juro real, ou a régua fixa */
  dyCheioEm: number;
}

export function reguaDaVez(e: Pick<EntradaAnalise, "cdi" | "ipca">): ReguaDaVez {
  const cdi = e.cdi !== undefined && e.cdi > 0 ? e.cdi : null;
  // juro real de zero pra baixo (inflação acima do CDI) não serve de régua: qualquer DY passaria
  const real = cdi !== null && e.ipca !== undefined ? juroReal(cdi, e.ipca) : null;
  const juro = real !== null && real > 0 ? real : null;
  return {
    cdi,
    roeCheioEm: cdi === null ? REGUA.roe.cheioEm : cdi + REGUA.roe.premioSobreOCdi,
    juroReal: juro,
    dyCheioEm: juro ?? REGUA.dy.cheioEm,
  };
}

/**
 * Onde o preço está entre a máxima e a mínima do período: 1 na mínima, 0 na
 * máxima. Fora da faixa, fica no limite. Mínima igual à máxima não diz nada:
 * fica no meio.
 */
export function posicaoNaFaixa(atual: number, minima: number, maxima: number): number {
  if (maxima <= minima) return 0.5;
  return limitar((maxima - atual) / (maxima - minima), 0, 1);
}

/**
 * Desconto → 0 a 25. "Desde que os fundamentos sejam bons": a posição na faixa
 * vale inteira só com P/L e ROE cheios, e na proporção deles abaixo disso. Ação
 * barata com prejuízo não ganha ponto por estar barata.
 */
export function pontosDoDesconto(posicao: number, fatorFundamentos: number): number {
  return REGUA.maximoPorPilar * posicao * fatorFundamentos;
}

/** (P/L + ROE) ÷ 50: de 0 a 1, o quanto os fundamentos sustentam o desconto */
export function fatorDosFundamentos(pontosPL: number, pontosROE: number): number {
  return (pontosPL + pontosROE) / (2 * REGUA.maximoPorPilar);
}

/** Dívida líquida/EBITDA → 0 a 12,5 (uma metade da saúde). */
export function pontosDaDivida(divida: number): number {
  const { cheioAte, zeraEm } = REGUA.divida;
  if (divida <= cheioAte) return METADE;
  return METADE * limitar((zeraEm - divida) / (zeraEm - cheioAte), 0, 1);
}

/** DY (em %) → 0 a 12,5 (a outra metade, no foco em dividendos). `cheioEm`: o juro real ou a régua fixa. */
export function pontosDoDY(dy: number, cheioEm: number = REGUA.dy.cheioEm): number {
  if (dy <= 0) return 0;
  return METADE * Math.min(1, dy / cheioEm);
}

/** Valorização do período (em %; nos períodos de anos, ao ano) → 0 a 12,5 (a outra metade, no foco em valorização). */
export function pontosDaTendencia(valorizacao: number, periodo: PeriodoDoPreco): number {
  const escala = REGUA.tendencia[periodo];
  return METADE * limitar((valorizacao + escala) / (2 * escala), 0, 1);
}

export function vereditoDaNota(nota: number): Veredito {
  if (nota >= REGUA.veredito.boaDesde) return "boa";
  if (nota >= REGUA.veredito.aguardarDesde) return "aguardar";
  return "evitar";
}

export interface ConferenciaDaEntrada {
  /** os campos obrigatórios ainda vazios, na ordem da tela */
  faltam: CampoAnalise[];
  /** campo → o que está errado nele */
  erros: Partial<Record<CampoAnalise | CampoDaRegua, string>>;
}

/** sem eles não há nota: os outros campos, vazios, só zeram a parte deles */
export const CAMPOS_OBRIGATORIOS = ["precoAtual", "minima", "maxima", "pl", "roe"] as const satisfies readonly CampoAnalise[];

export function conferirEntrada(e: EntradaAnalise): ConferenciaDaEntrada {
  const faltam: CampoAnalise[] = CAMPOS_OBRIGATORIOS.filter((c) => e[c] === undefined);
  const erros: ConferenciaDaEntrada["erros"] = {};
  for (const c of ["precoAtual", "minima", "maxima"] as const) {
    const v = e[c];
    if (v !== undefined && v <= 0) erros[c] = "Precisa ser maior que zero.";
  }
  if (!erros.minima && !erros.maxima && e.minima !== undefined && e.maxima !== undefined && e.minima > e.maxima) {
    erros.maxima = "A máxima precisa ser igual ou maior que a mínima.";
  }
  if (e.dy !== undefined && e.dy < 0) erros.dy = "O DY não pode ser negativo.";
  // vazio vale (volta a régua fixa); zero não: a régua do ROE divide pelo CDI
  if (e.cdi !== undefined && e.cdi <= 0) erros.cdi = "Precisa ser maior que zero.";
  if (e.ipca !== undefined && e.ipca <= -100) erros.ipca = "Precisa ser maior que -100%.";
  return { faltam, erros };
}

export interface ParteDaSaude {
  chave: "divida" | "dy" | "tendencia";
  pontos: number;
  maximo: number;
  /** o campo ficou vazio: a parte vale 0 */
  vazia: boolean;
}

export interface PilarDaNota {
  chave: ChavePilar;
  /** a conta exata (é ela que dá o tamanho da barra) */
  pontos: number;
  /** inteiro; os quatro somam exatamente a nota */
  pontosNaTela: number;
  maximo: number;
}

export interface ResultadoAnalise {
  /** inteiro de 0 a 100 */
  nota: number;
  veredito: Veredito;
  /** na ordem da tela: desconto, P/L, ROE, saúde */
  pilares: PilarDaNota[];
  /** as partes da saúde: dívida + DY/tendência, ou só uma delas (banco) */
  saude: ParteDaSaude[];
  /** 1 na mínima, 0 na máxima */
  posicao: number;
  fatorFundamentos: number;
  /** o preço digitado ficou fora da faixa e a conta usou o limite */
  precoForaDaFaixa: "abaixo" | "acima" | null;
  /** mínima igual à máxima: a posição ficou no meio */
  faixaSemAmplitude: boolean;
  /** as réguas do ROE e do DY que a conta usou */
  regua: ReguaDaVez;
  /** o histórico do lucro e o freio no P/L; null quando ficou fora (ver `lucroFora`) */
  lucro: LucroNaNota | null;
  /** por que o histórico ficou fora da nota; null quando entrou */
  lucroFora: "sem-historico" | "curto" | null;
}

/** A nota, ou null enquanto falta campo obrigatório ou há erro (a tela diz qual). */
export function analisarAcao(e: EntradaAnalise): ResultadoAnalise | null {
  const { faltam, erros } = conferirEntrada(e);
  if (faltam.length > 0 || Object.keys(erros).length > 0) return null;
  // conferirEntrada garante os obrigatórios
  const atual = e.precoAtual as number;
  const minima = e.minima as number;
  const maxima = e.maxima as number;

  const regua = reguaDaVez(e);
  const lucro = lucroNaNota(e.lucros);
  // o lucro caindo freia o P/L (e, por ele, o fator do desconto); sem histórico, o P/L vale como está
  const pl = pontosDoPL(e.pl as number) * (lucro ? lucro.fator : 1);
  const roe = pontosDoROE(e.roe as number, regua.cdi ?? undefined);
  const fator = fatorDosFundamentos(pl, roe);
  const posicao = posicaoNaFaixa(atual, minima, maxima);
  const desconto = pontosDoDesconto(posicao, fator);

  const saude = partesDaSaude(e, regua);
  const pontosSaude = saude.reduce((s, p) => s + p.pontos, 0);

  const exatos = [desconto, pl, roe, pontosSaude];
  const nota = Math.round(exatos.reduce((s, v) => s + v, 0));
  const naTela = inteirosQueSomam(exatos, nota);
  const chaves: ChavePilar[] = ["desconto", "preco", "eficiencia", "saude"];

  return {
    nota,
    veredito: vereditoDaNota(nota),
    pilares: chaves.map((chave, i) => ({
      chave,
      pontos: exatos[i],
      pontosNaTela: naTela[i],
      maximo: REGUA.maximoPorPilar,
    })),
    saude,
    posicao,
    fatorFundamentos: fator,
    precoForaDaFaixa: maxima > minima ? (atual < minima ? "abaixo" : atual > maxima ? "acima" : null) : null,
    faixaSemAmplitude: maxima <= minima,
    regua,
    lucro,
    lucroFora: motivoSemLucro(e.lucros),
  };
}

/**
 * Saúde: a dívida é uma metade; a outra é o DY (dividendos) ou a tendência
 * (valorização). Banco ou seguradora tira a dívida, e a outra parte passa a
 * valer o pilar inteiro. Campo vazio vale 0 — falta de dado nunca sobe a nota.
 */
function partesDaSaude(e: EntradaAnalise, regua: ReguaDaVez): ParteDaSaude[] {
  const banco = e.bancoOuSeguradora;
  const maximoDaOutra = banco ? REGUA.maximoPorPilar : METADE;
  const escala = maximoDaOutra / METADE;

  const outra: ParteDaSaude =
    e.objetivo === "dividendos"
      ? {
          chave: "dy",
          pontos: e.dy === undefined ? 0 : pontosDoDY(e.dy, regua.dyCheioEm) * escala,
          maximo: maximoDaOutra,
          vazia: e.dy === undefined,
        }
      : {
          chave: "tendencia",
          pontos: e.valorizacao === undefined ? 0 : pontosDaTendencia(e.valorizacao, e.periodo) * escala,
          maximo: maximoDaOutra,
          vazia: e.valorizacao === undefined,
        };

  if (banco) return [outra];
  const divida: ParteDaSaude = {
    chave: "divida",
    pontos: e.dividaEbitda === undefined ? 0 : pontosDaDivida(e.dividaEbitda),
    maximo: METADE,
    vazia: e.dividaEbitda === undefined,
  };
  return [divida, outra];
}

/**
 * Arredonda cada valor pra inteiro de modo que a soma dê `total` (maior resto):
 * a nota e os pilares na tela fecham na conta de quem soma de cabeça.
 */
export function inteirosQueSomam(valores: number[], total: number): number[] {
  const pisos = valores.map((v) => Math.floor(v + 1e-9));
  let falta = total - pisos.reduce((s, v) => s + v, 0);
  const ordem = valores
    .map((v, i) => ({ i, resto: v - pisos[i] }))
    .sort((a, b) => b.resto - a.resto || a.i - b.i);
  const resultado = [...pisos];
  for (const { i } of ordem) {
    if (falta <= 0) break;
    resultado[i] += 1;
    falta -= 1;
  }
  return resultado;
}
