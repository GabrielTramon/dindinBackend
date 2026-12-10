/*
  GERADO a partir de dindinFrontend/src/domain/investimentos.ts — NÃO EDITE AQUI.
  Altere no frontend e rode `yarn motor:sync` no backend.
*/

import { z } from "zod";
import { arredondar, formatBRL } from "./format";
import { DATA_MINIMA, diaDoCalendario, formatarData } from "./datas";

/*
  Os investimentos da pessoa: o que ela tem, como entrou e saiu (compras,
  vendas, proventos) e quanto vale (a cotação ou o saldo que ela informa). Só
  existe com conta — decisão do dono em 26/11/2026: os dados moram na API, e
  este arquivo é a regra dos dois lados (o backend copia pro motor e valida com
  ele, com as mesmas mensagens da tela).

  Dois jeitos de acompanhar um investimento — o `modo` da classe:
  - cotas: quantidade × preço. Ações, FIIs, ETFs, BDRs, exterior e cripto. A
    pessoa registra compras e vendas (quantas unidades, o preço de cada uma e
    as taxas da operação). Venda nunca passa do que ela tinha naquele dia.
  - valor: o dinheiro que entrou e saiu, em reais. Tesouro, renda fixa, fundos,
    previdência e outros. A pessoa registra aplicações e resgates; o valor de
    hoje sai da taxa contratada (renda fixa e Tesouro) ou do saldo que ela
    informa (carteira.ts).

  Proventos (dividendos, JCP, rendimentos, juros pagos) entram nos dois modos,
  em reais: o que caiu na conta.

  O app só registra o que a pessoa conta: nunca sugere ativo, taxa, banco ou
  corretora. Por isso os exemplos de código são de mentira (ABCD3).
*/

// ── catálogo ─────────────────────────────────────────────────────────────────

/** Slug publicado não muda: já está gravado no banco de quem usou. */
export const CLASSES_INVESTIMENTO = [
  "acao",
  "fii",
  "etf",
  "bdr",
  "exterior",
  "cripto",
  "tesouro",
  "renda_fixa",
  "fundo",
  "previdencia",
  "outro",
] as const;
export type ClasseInvestimento = (typeof CLASSES_INVESTIMENTO)[number];

/** cotas: quantidade × preço; valor: o dinheiro aplicado e o saldo */
export type ModoInvestimento = "cotas" | "valor";

/** Como a renda fixa rende: taxa fixa, um percentual do CDI, ou Selic/IPCA mais um adicional ao ano. */
export const INDEXADORES = ["prefixado", "cdi", "selic", "ipca"] as const;
export type Indexador = (typeof INDEXADORES)[number];

/**
 * Em que dias a taxa rende (pedido do dono, 27/11/2026: "perguntar se rende
 * todos os dias, se é só dia útil"). "uteis": segunda a sexta, sem feriado —
 * o comum em CDB, LCI, LCA e Tesouro (base 252). "corridos": todo dia, fim de
 * semana e feriado também (base 365) — o rendimento do ano é o mesmo, só cai
 * espalhado pelos dias. Ausente = dias úteis (o que já estava gravado não muda).
 */
export const DIAS_QUE_RENDE = ["uteis", "corridos"] as const;
export type DiasQueRende = (typeof DIAS_QUE_RENDE)[number];

export const TIPOS_LANCAMENTO = ["compra", "venda", "provento"] as const;
export type TipoLancamento = (typeof TIPOS_LANCAMENTO)[number];

export interface ClasseCatalogo {
  slug: ClasseInvestimento;
  /** como título de seção: "Ações" */
  nome: string;
  /** um só: "Ação" */
  singular: string;
  /** a frase curta embaixo do nome, na hora de escolher */
  descricao: string;
  modo: ModoInvestimento;
  /** nome do componente do lucide-react (components/investimentos/icone-classe.tsx) */
  icone: string;
  /** o que identifica o investimento na tela, e por isso é obrigatório */
  identificador: "codigo" | "subtipo" | "nome";
  /** casas decimais da quantidade (só cotas): 0 = só unidades inteiras */
  casasQuantidade: number;
  /** aceita indexador, taxa e vencimento */
  indexavel: boolean;
  /** exemplo de código que não é de ninguém, pro campo vazio */
  exemploCodigo?: string;
}

export const CATALOGO_CLASSES: readonly ClasseCatalogo[] = [
  {
    slug: "acao",
    nome: "Ações",
    singular: "Ação",
    descricao: "Empresas listadas na bolsa",
    modo: "cotas",
    icone: "ChartCandlestick",
    identificador: "codigo",
    casasQuantidade: 0,
    indexavel: false,
    exemploCodigo: "ABCD3",
  },
  {
    slug: "fii",
    nome: "Fundos imobiliários",
    singular: "Fundo imobiliário",
    descricao: "Cotas de fundos de imóveis na bolsa",
    modo: "cotas",
    icone: "Building",
    identificador: "codigo",
    casasQuantidade: 0,
    indexavel: false,
    exemploCodigo: "ABCD11",
  },
  {
    slug: "etf",
    nome: "ETFs",
    singular: "ETF",
    descricao: "Fundos que seguem um índice",
    modo: "cotas",
    icone: "Layers",
    identificador: "codigo",
    casasQuantidade: 0,
    indexavel: false,
    exemploCodigo: "ABCD11",
  },
  {
    slug: "bdr",
    nome: "BDRs",
    singular: "BDR",
    descricao: "Empresas de fora, negociadas aqui",
    modo: "cotas",
    icone: "Globe",
    identificador: "codigo",
    casasQuantidade: 0,
    indexavel: false,
    exemploCodigo: "ABCD34",
  },
  {
    slug: "exterior",
    nome: "Exterior",
    singular: "Ativo no exterior",
    descricao: "Ações e fundos fora do Brasil, em reais",
    modo: "cotas",
    icone: "Earth",
    identificador: "codigo",
    casasQuantidade: 6,
    indexavel: false,
    exemploCodigo: "ABCD",
  },
  {
    slug: "cripto",
    nome: "Criptomoedas",
    singular: "Criptomoeda",
    descricao: "Moedas digitais, com fração",
    modo: "cotas",
    icone: "Coins",
    identificador: "codigo",
    casasQuantidade: 8,
    indexavel: false,
    exemploCodigo: "ABC",
  },
  {
    slug: "tesouro",
    nome: "Tesouro Direto",
    singular: "Título do Tesouro",
    descricao: "Títulos públicos: Selic, Prefixado, IPCA+",
    modo: "valor",
    icone: "Landmark",
    identificador: "subtipo",
    casasQuantidade: 0,
    indexavel: true,
  },
  {
    slug: "renda_fixa",
    nome: "Renda fixa",
    singular: "Renda fixa",
    descricao: "CDB, LCI, LCA, debêntures e outros",
    modo: "valor",
    icone: "Percent",
    identificador: "subtipo",
    casasQuantidade: 0,
    indexavel: true,
  },
  {
    slug: "fundo",
    nome: "Fundos",
    singular: "Fundo",
    descricao: "Fundos de investimento",
    modo: "valor",
    icone: "Briefcase",
    identificador: "nome",
    casasQuantidade: 0,
    indexavel: false,
  },
  {
    slug: "previdencia",
    nome: "Previdência",
    singular: "Previdência",
    descricao: "PGBL e VGBL",
    modo: "valor",
    icone: "Umbrella",
    identificador: "nome",
    casasQuantidade: 0,
    indexavel: false,
  },
  {
    slug: "outro",
    nome: "Outros",
    singular: "Outro investimento",
    descricao: "O que não está na lista",
    modo: "valor",
    icone: "Tag",
    identificador: "nome",
    casasQuantidade: 0,
    // pode ter taxa (uma conta que rende % do CDI); sem ela, vale o saldo informado
    indexavel: true,
  },
];

export function classeDoCatalogo(slug: ClasseInvestimento): ClasseCatalogo {
  const classe = CATALOGO_CLASSES.find((c) => c.slug === slug);
  if (!classe) throw new Error(`Classe de investimento desconhecida: ${slug}`);
  return classe;
}

export function modoDaClasse(slug: ClasseInvestimento): ModoInvestimento {
  return classeDoCatalogo(slug).modo;
}

export interface SubtipoCatalogo {
  slug: string;
  nome: string;
  /** Tesouro: o indexador vem com o título */
  indexador?: Indexador;
}

/** Os tipos dentro de uma classe. Classe fora daqui não tem subtipo. */
export const SUBTIPOS: Partial<Record<ClasseInvestimento, readonly SubtipoCatalogo[]>> = {
  tesouro: [
    { slug: "selic", nome: "Tesouro Selic", indexador: "selic" },
    { slug: "prefixado", nome: "Tesouro Prefixado", indexador: "prefixado" },
    { slug: "ipca", nome: "Tesouro IPCA+", indexador: "ipca" },
    { slug: "renda_mais", nome: "Tesouro Renda+", indexador: "ipca" },
    { slug: "educa_mais", nome: "Tesouro Educa+", indexador: "ipca" },
  ],
  renda_fixa: [
    { slug: "cdb", nome: "CDB" },
    // o dinheiro parado na conta que rende um % do CDI (por dentro, quase sempre um CDB ou RDB)
    { slug: "conta", nome: "Conta que rende" },
    { slug: "lci", nome: "LCI" },
    { slug: "lca", nome: "LCA" },
    { slug: "lc", nome: "LC" },
    { slug: "rdb", nome: "RDB" },
    { slug: "cri", nome: "CRI" },
    { slug: "cra", nome: "CRA" },
    { slug: "debenture", nome: "Debênture" },
    { slug: "poupanca", nome: "Poupança" },
    { slug: "outro", nome: "Outro título" },
  ],
  fundo: [
    { slug: "renda_fixa", nome: "Renda fixa" },
    { slug: "multimercado", nome: "Multimercado" },
    { slug: "acoes", nome: "Ações" },
    { slug: "cambial", nome: "Cambial" },
    { slug: "outro", nome: "Outro" },
  ],
  previdencia: [
    { slug: "pgbl", nome: "PGBL" },
    { slug: "vgbl", nome: "VGBL" },
  ],
};

/** Poupança não tem taxa contratada: o saldo vem do extrato. */
export const SUBTIPO_SEM_TAXA = "poupanca";

export function subtipoDe(classe: ClasseInvestimento, subtipo: string | undefined): SubtipoCatalogo | undefined {
  return subtipo === undefined ? undefined : SUBTIPOS[classe]?.find((s) => s.slug === subtipo);
}

/** "em dias úteis", "todo dia": completa "Rende 100% do CDI …" */
export const NOME_DIAS_QUE_RENDE: Record<DiasQueRende, string> = {
  uteis: "em dias úteis",
  corridos: "todo dia",
};

export const NOME_INDEXADOR: Record<Indexador, string> = {
  prefixado: "Prefixado",
  cdi: "CDI",
  selic: "Selic",
  ipca: "IPCA",
};

/** "rende pelo CDI", "rende pela Selic": o artigo muda com o índice */
const RENDE_PELO: Record<Indexador, string> = {
  prefixado: "pela taxa fixa",
  cdi: "pelo CDI",
  selic: "pela Selic",
  ipca: "pelo IPCA",
};

/** O nome de cada lançamento muda com o modo: compra de ação, aplicação de CDB. */
export const NOME_LANCAMENTO: Record<ModoInvestimento, Record<TipoLancamento, string>> = {
  cotas: { compra: "Compra", venda: "Venda", provento: "Provento" },
  valor: { compra: "Aplicação", venda: "Resgate", provento: "Rendimento recebido" },
};

// ── os dados ─────────────────────────────────────────────────────────────────

/** Uma operação. Datas em "AAAA-MM-DD": é de um dia, não de um instante. */
export interface Lancamento {
  id: string;
  tipo: TipoLancamento;
  data: string;
  /** cotas, compra e venda: quantas unidades */
  quantidade?: number;
  /** cotas, compra e venda: o preço de UMA unidade, em reais */
  preco?: number;
  /** valor (aplicação e resgate) e proventos dos dois modos: quanto entrou ou saiu, em reais */
  valor?: number;
  /** compra e venda: as taxas da operação (corretagem, emolumentos), em reais */
  custos?: number;
}

/** O preço de uma unidade (cotas) ou o saldo inteiro (valor) num dia. Uma por dia. */
export interface Cotacao {
  data: string;
  valor: number;
}

export interface Investimento {
  id: string;
  classe: ClasseInvestimento;
  /** o código de negociação, em maiúsculas (cotas) */
  codigo?: string;
  /** como a pessoa chama ("Fundo da empresa", "Reserva no banco") */
  nome?: string;
  /** o tipo dentro da classe (SUBTIPOS): CDB, Tesouro IPCA+, VGBL… */
  subtipo?: string;
  /** quem emitiu, como a pessoa digitou (renda fixa) */
  emissor?: string;
  indexador?: Indexador;
  /**
   * Em fração. prefixado: ao ano (0,125 = 12,5% a.a.); cdi: o percentual do CDI
   * (1,1 = 110% do CDI); selic e ipca: o adicional ao ano (0,06 = IPCA + 6%).
   */
  taxa?: number;
  /** em que dias a taxa rende; ausente = dias úteis */
  rendeEm?: DiasQueRende;
  vencimento?: string;
  lancamentos: Lancamento[];
  cotacoes: Cotacao[];
}

// ── limites ──────────────────────────────────────────────────────────────────

/** Por pessoa, encerrados inclusive: protege a tela e a API de listas sem fim. */
export const MAX_INVESTIMENTOS = 150;
/** Por investimento: 20 anos de proventos mensais e ainda sobra. */
export const MAX_LANCAMENTOS = 1000;
/** Por investimento, uma por dia. */
export const MAX_COTACOES = 1000;
/** R$ 1 bilhão: acima disso é erro de digitação. */
export const MAX_VALOR_INVESTIMENTO = 1_000_000_000;
export const MAX_QUANTIDADE = 1_000_000_000_000;
export const MAX_PRECO = 1_000_000_000;
/** cripto barata vale frações de centavo */
export const CASAS_PRECO = 8;
export const CASAS_TAXA = 6;
export const TAMANHO_MAXIMO_TEXTO = 60;
export const TAMANHO_MAXIMO_CODIGO = 12;
/** folga do ponto flutuante nas quantidades (8 casas) */
const EPSILON_QUANTIDADE = 1e-9;

interface LimiteTaxa {
  min: number;
  /** o mínimo vale? (0% ao ano não é uma taxa; Selic + 0% é) */
  minInclusivo: boolean;
  max: number;
  mensagem: string;
}

export const LIMITES_TAXA: Record<Indexador, LimiteTaxa> = {
  prefixado: { min: 0, minInclusivo: false, max: 1, mensagem: "A taxa vai de 0,01% a 100% ao ano" },
  cdi: { min: 0, minInclusivo: false, max: 3, mensagem: "Informe entre 1% e 300% do CDI" },
  selic: { min: -0.05, minInclusivo: true, max: 0.3, mensagem: "O adicional vai de −5% a 30% ao ano" },
  ipca: { min: -0.05, minInclusivo: true, max: 0.5, mensagem: "O adicional vai de −5% a 50% ao ano" },
};

/**
 * No máximo `casas` casas decimais. Sem multiplicar: 19,99 × 100 dá
 * 1998,9999999999998 em ponto flutuante. toFixed arredonda e só volta igual
 * quando o número já tinha no máximo essas casas.
 */
export function casasNoMaximo(valor: number, casas: number): boolean {
  return Number.isFinite(valor) && Number(valor.toFixed(casas)) === valor;
}

// ── validação ────────────────────────────────────────────────────────────────

/** "AAAA-MM-DD", que existe e não é de antes de 1970. "Não depois de hoje" é `erroDeDataNoFuturo`. */
export const dataSchema = z.string({ error: "Informe a data" }).superRefine((data, ctx) => {
  if (diaDoCalendario(data) === null) ctx.addIssue({ code: "custom", message: "Data inválida" });
  else if (data < DATA_MINIMA) ctx.addIssue({ code: "custom", message: "Confere a data? Está antes de 1970" });
});

/** O que ainda não aconteceu não entra na carteira. Devolve a mensagem, ou null quando está tudo certo. */
export function erroDeDataNoFuturo(data: string, hoje: string): string | null {
  return data > hoje ? "A data não pode ser depois de hoje" : null;
}

/** Texto livre: aparado, espaços repetidos juntados, vazio = ausente. */
function textoOpcional(max: number) {
  return z
    .string({ error: "Informe um texto" })
    .trim()
    .max(max, { error: `No máximo ${max} caracteres` })
    .transform((texto) => texto.replace(/\s+/g, " "))
    .transform((texto) => (texto === "" ? undefined : texto))
    .optional();
}

const codigoSchema = z
  .string({ error: "Informe o código" })
  .trim()
  .toUpperCase()
  .max(TAMANHO_MAXIMO_CODIGO, { error: `No máximo ${TAMANHO_MAXIMO_CODIGO} caracteres` })
  .regex(/^(?:[A-Z0-9][A-Z0-9.-]*)?$/, { error: "Use só letras, números, ponto ou traço" })
  .transform((codigo) => (codigo === "" ? undefined : codigo))
  .optional();

/**
 * Os dados de um investimento (sem as operações). As regras que dependem da
 * classe — o identificador obrigatório, o que cada classe aceita, a faixa da
 * taxa — ficam no superRefine, com o caminho do campo em cada mensagem.
 */
export const dadosInvestimentoSchema = z
  .object({
    classe: z.enum(CLASSES_INVESTIMENTO, { error: "Escolha o tipo de investimento" }),
    codigo: codigoSchema,
    nome: textoOpcional(TAMANHO_MAXIMO_TEXTO),
    subtipo: textoOpcional(30),
    emissor: textoOpcional(TAMANHO_MAXIMO_TEXTO),
    indexador: z.enum(INDEXADORES, { error: "Escolha como rende" }).optional(),
    taxa: z.number({ error: "Informe a taxa como número" }).optional(),
    rendeEm: z.enum(DIAS_QUE_RENDE, { error: "Escolha em que dias rende" }).optional(),
    vencimento: dataSchema.optional(),
  })
  .superRefine((d, ctx) => {
    const erro = (campo: string, message: string) => ctx.addIssue({ code: "custom", message, path: [campo] });
    const c = classeDoCatalogo(d.classe);

    if (c.identificador === "codigo" && d.codigo === undefined) erro("codigo", `Informe o código (ex.: ${c.exemploCodigo})`);
    if (c.identificador === "subtipo" && d.subtipo === undefined) {
      erro("subtipo", d.classe === "tesouro" ? "Escolha o título" : "Escolha o tipo");
    }
    if (c.identificador === "nome" && d.nome === undefined) erro("nome", "Dê um nome pra esse investimento");

    if (d.codigo !== undefined && c.modo !== "cotas") erro("codigo", "Esse tipo de investimento não tem código");
    const subtipos = SUBTIPOS[d.classe];
    if (d.subtipo !== undefined) {
      if (!subtipos) erro("subtipo", "Esse tipo de investimento não se divide em tipos");
      else if (!subtipos.some((s) => s.slug === d.subtipo)) erro("subtipo", "Escolha um dos tipos da lista");
    }
    if (d.emissor !== undefined && d.classe !== "renda_fixa") erro("emissor", "Só renda fixa tem emissor");

    if (!c.indexavel) {
      if (d.indexador !== undefined) erro("indexador", "Esse tipo de investimento não tem taxa contratada");
      if (d.taxa !== undefined) erro("taxa", "Esse tipo de investimento não tem taxa contratada");
      if (d.rendeEm !== undefined) erro("rendeEm", "Esse tipo de investimento não tem taxa contratada");
      if (d.vencimento !== undefined) erro("vencimento", "Esse tipo de investimento não tem vencimento");
      return;
    }

    const sub = subtipoDe(d.classe, d.subtipo);
    if (sub?.indexador !== undefined && d.indexador !== sub.indexador) {
      erro("indexador", `${sub.nome} rende ${RENDE_PELO[sub.indexador]}`);
    }
    if (d.subtipo === SUBTIPO_SEM_TAXA && (d.indexador !== undefined || d.taxa !== undefined || d.rendeEm !== undefined)) {
      erro("indexador", "A poupança não tem taxa contratada: informe o saldo do extrato");
      return;
    }
    if (d.rendeEm !== undefined && d.indexador === undefined) erro("rendeEm", "Escolha como rende antes");
    // título público rende por dia útil, sempre (é a regra do Tesouro)
    if (d.rendeEm === "corridos" && d.classe === "tesouro") erro("rendeEm", "O Tesouro rende só nos dias úteis");
    // Selic + 0% é o caso comum (e quem não sabe o adicional deixa vazio); as outras pedem a taxa
    if (d.indexador !== undefined && d.indexador !== "selic" && d.taxa === undefined) erro("taxa", "Informe a taxa contratada");
    if (d.taxa !== undefined && d.indexador === undefined) erro("indexador", "Escolha como rende");
    if (d.taxa !== undefined && d.indexador !== undefined) {
      const limite = LIMITES_TAXA[d.indexador];
      const acimaDoMinimo = limite.minInclusivo ? d.taxa >= limite.min : d.taxa > limite.min;
      if (!acimaDoMinimo || d.taxa > limite.max) erro("taxa", limite.mensagem);
      else if (!casasNoMaximo(d.taxa, CASAS_TAXA)) erro("taxa", `No máximo ${CASAS_TAXA} casas decimais`);
    }
  });

export type DadosInvestimento = z.output<typeof dadosInvestimentoSchema>;

const quantidadeSchema = z
  .number({ error: "Informe a quantidade" })
  .positive({ error: "A quantidade precisa ser maior que zero" })
  .max(MAX_QUANTIDADE, { error: "Confere a quantidade? Está muito alta" });

const precoSchema = z
  .number({ error: "Informe o preço" })
  .positive({ error: "O preço precisa ser maior que zero" })
  .max(MAX_PRECO, { error: "Confere o preço? Está muito alto" })
  .refine((v) => casasNoMaximo(v, CASAS_PRECO), { error: `No máximo ${CASAS_PRECO} casas decimais` });

const dinheiroSchema = z
  .number({ error: "Informe o valor em reais" })
  .positive({ error: "O valor precisa ser maior que zero" })
  .max(MAX_VALOR_INVESTIMENTO, { error: "Confere esse valor? Está muito alto" })
  .refine((v) => casasNoMaximo(v, 2), { error: "No máximo 2 casas decimais" });

const custosSchema = z
  .number({ error: "Informe as taxas em reais" })
  .nonnegative({ error: "As taxas não podem ser negativas" })
  .max(MAX_VALOR_INVESTIMENTO, { error: "Confere esse valor? Está muito alto" })
  .refine((v) => casasNoMaximo(v, 2), { error: "No máximo 2 casas decimais" });

/** A frase de "falta o valor", que muda com o que aconteceu. */
function faltaOValor(modo: ModoInvestimento, tipo: TipoLancamento): string {
  if (tipo === "provento") return "Informe quanto você recebeu";
  if (modo === "valor") return tipo === "compra" ? "Informe quanto você aplicou" : "Informe quanto você resgatou";
  return "Informe o valor";
}

/**
 * Uma operação de um investimento da classe. Na compra e na venda de cotas,
 * quantidade e preço; em todo o resto, o valor em reais. Campo que não existe
 * naquele caso é recusado (e não ignorado): o dado gravado fica sempre limpo.
 */
export function lancamentoSchemaDe(classe: ClasseInvestimento) {
  const c = classeDoCatalogo(classe);
  return z
    .object({
      tipo: z.enum(TIPOS_LANCAMENTO, { error: "Escolha o que aconteceu" }),
      data: dataSchema,
      quantidade: quantidadeSchema.optional(),
      preco: precoSchema.optional(),
      valor: dinheiroSchema.optional(),
      custos: custosSchema.optional(),
    })
    .superRefine((l, ctx) => {
      const erro = (campo: string, message: string) => ctx.addIssue({ code: "custom", message, path: [campo] });
      if (c.modo === "cotas" && l.tipo !== "provento") {
        if (l.quantidade === undefined) erro("quantidade", "Informe a quantidade");
        else if (!casasNoMaximo(l.quantidade, c.casasQuantidade)) {
          erro(
            "quantidade",
            c.casasQuantidade === 0 ? "Aqui a quantidade é um número inteiro" : `No máximo ${c.casasQuantidade} casas decimais`,
          );
        }
        if (l.preco === undefined) erro("preco", "Informe o preço de cada unidade");
        if (l.valor !== undefined) erro("valor", "Na compra e na venda, informe a quantidade e o preço");
        if (l.quantidade !== undefined && l.preco !== undefined && l.quantidade * l.preco > MAX_VALOR_INVESTIMENTO) {
          erro("quantidade", "Confere a quantidade e o preço? O total passa de R$ 1 bilhão");
        }
        return;
      }
      if (l.valor === undefined) erro("valor", faltaOValor(c.modo, l.tipo));
      if (l.quantidade !== undefined) erro("quantidade", "Aqui não tem quantidade: informe o valor em reais");
      if (l.preco !== undefined) erro("preco", "Aqui não tem preço por unidade: informe o valor em reais");
      if (l.tipo === "provento" && l.custos !== undefined) erro("custos", "Provento não tem taxa");
    });
}

export type DadosLancamento = z.output<ReturnType<typeof lancamentoSchemaDe>>;

/** O preço de uma unidade (cotas) ou o saldo (valor; zero vale, depois de resgatar tudo). */
export function cotacaoSchemaDe(classe: ClasseInvestimento) {
  const valor =
    modoDaClasse(classe) === "cotas"
      ? z
          .number({ error: "Informe o preço de uma unidade" })
          .positive({ error: "O preço precisa ser maior que zero" })
          .max(MAX_PRECO, { error: "Confere o preço? Está muito alto" })
          .refine((v) => casasNoMaximo(v, CASAS_PRECO), { error: `No máximo ${CASAS_PRECO} casas decimais` })
      : z
          .number({ error: "Informe o saldo" })
          .nonnegative({ error: "O saldo não pode ser negativo" })
          .max(MAX_VALOR_INVESTIMENTO, { error: "Confere esse valor? Está muito alto" })
          .refine((v) => casasNoMaximo(v, 2), { error: "No máximo 2 casas decimais" });
  return z.object({ data: dataSchema, valor });
}

// ── a sequência das operações ────────────────────────────────────────────────

/* No mesmo dia, compras antes de vendas (quem compra e vende no mesmo dia vende
   o que acabou de comprar) e proventos por último; o id desempata, pra ordem
   ser a mesma em qualquer lugar. */
const ORDEM_NO_DIA: Record<TipoLancamento, number> = { compra: 0, venda: 1, provento: 2 };

/** As operações em ordem cronológica (uma cópia: a lista recebida não muda). */
export function emOrdem<T extends Pick<Lancamento, "id" | "tipo" | "data">>(lancamentos: readonly T[]): T[] {
  return [...lancamentos].sort(
    (a, b) =>
      (a.data < b.data ? -1 : a.data > b.data ? 1 : 0) ||
      ORDEM_NO_DIA[a.tipo] - ORDEM_NO_DIA[b.tipo] ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

export function formatarQuantidade(quantidade: number, classe: ClasseInvestimento): string {
  return quantidade.toLocaleString("pt-BR", { maximumFractionDigits: classeDoCatalogo(classe).casasQuantidade });
}

export interface ProblemaNaSequencia {
  /** a operação que não fecha */
  lancamentoId: string;
  campo: "quantidade" | "data";
  mensagem: string;
}

/**
 * As operações fazem sentido juntas? Venda e provento só depois de uma compra
 * (aplicação), e venda de cotas nunca passa do que a pessoa tinha naquele dia.
 * Devolve o primeiro problema, na ordem do tempo, ou null. Proventos podem vir
 * depois de vender tudo: o dividendo de quem tinha a ação na data com cai
 * depois.
 */
export function conferirSequencia(
  classe: ClasseInvestimento,
  lancamentos: readonly Lancamento[],
): ProblemaNaSequencia | null {
  const modo = modoDaClasse(classe);
  const compra = NOME_LANCAMENTO[modo].compra.toLowerCase();
  let quantidade = 0;
  let teveCompra = false;
  for (const l of emOrdem(lancamentos)) {
    if (l.tipo === "compra") {
      teveCompra = true;
      if (modo === "cotas") quantidade = arredondar(quantidade + (l.quantidade ?? 0), 8);
      continue;
    }
    if (!teveCompra) {
      return {
        lancamentoId: l.id,
        campo: "data",
        mensagem: `Não há ${compra} até ${formatarData(l.data)}. Registre a ${compra} antes.`,
      };
    }
    if (l.tipo === "venda" && modo === "cotas") {
      const vendida = l.quantidade ?? 0;
      if (vendida > quantidade + EPSILON_QUANTIDADE) {
        return {
          lancamentoId: l.id,
          campo: "quantidade",
          mensagem:
            quantidade <= 0
              ? `Em ${formatarData(l.data)} você não tinha nada desse investimento pra vender.`
              : `Em ${formatarData(l.data)} você tinha ${formatarQuantidade(quantidade, classe)} e a venda é de ${formatarQuantidade(vendida, classe)}.`,
        };
      }
      quantidade = Math.max(0, arredondar(quantidade - vendida, 8));
    }
  }
  return null;
}

// ── a posição ────────────────────────────────────────────────────────────────

export interface Posicao {
  /** cotas: quantas unidades ainda tem; valor: sempre 0 */
  quantidade: number;
  /**
   * Quanto do dinheiro posto ainda está lá (o custo do que sobrou). Cotas: pelo
   * preço médio, com as taxas. Valor: aplicações menos resgates, nunca negativo.
   */
  aplicado: number;
  /** cotas: o custo médio de uma unidade, com as taxas; null sem posição */
  precoMedio: number | null;
  /**
   * O ganho (ou a perda) que já virou dinheiro. Cotas: cada venda menos o custo
   * médio do que saiu. Valor: o que um resgate trouxe além de todo o aplicado.
   */
  realizado: number;
  /** a soma dos proventos */
  proventos: number;
  /** todo o dinheiro que já entrou: compras (com taxas) ou aplicações */
  totalAplicado: number;
  /** todo o dinheiro que já saiu: vendas (sem as taxas) ou resgates */
  totalResgatado: number;
  /** a data da primeira operação; null sem nenhuma */
  inicio: string | null;
}

/**
 * A posição depois de todas as operações até `ate` (inclusive; sem `ate`,
 * todas). Preço médio ponderado: a compra soma quantidade e custo; a venda tira
 * o custo médio do que saiu e o resto vira realizado — o preço médio não muda
 * com a venda. As contas correm sem arredondar; a saída sai no centavo.
 */
export function posicaoAte(classe: ClasseInvestimento, lancamentos: readonly Lancamento[], ate?: string): Posicao {
  const modo = modoDaClasse(classe);
  let quantidade = 0;
  let custo = 0;
  let realizado = 0;
  let proventos = 0;
  let totalAplicado = 0;
  let totalResgatado = 0;
  let inicio: string | null = null;

  for (const l of emOrdem(lancamentos)) {
    if (ate !== undefined && l.data > ate) break;
    inicio ??= l.data;
    const custos = l.custos ?? 0;

    if (l.tipo === "provento") {
      proventos += l.valor ?? 0;
      continue;
    }

    if (modo === "cotas") {
      const q = l.quantidade ?? 0;
      const p = l.preco ?? 0;
      if (l.tipo === "compra") {
        quantidade = arredondar(quantidade + q, 8);
        custo += q * p + custos;
        totalAplicado += q * p + custos;
      } else {
        // a sequência conferida nunca vende mais do que tem; o min protege dado antigo
        const vendida = Math.min(q, quantidade);
        const custoDoQueSaiu = quantidade > 0 ? custo * (vendida / quantidade) : 0;
        const recebido = q * p - custos;
        realizado += recebido - custoDoQueSaiu;
        totalResgatado += recebido;
        custo -= custoDoQueSaiu;
        quantidade = arredondar(quantidade - vendida, 8);
        if (quantidade <= EPSILON_QUANTIDADE) {
          quantidade = 0;
          custo = 0;
        }
      }
      continue;
    }

    const valor = l.valor ?? 0;
    if (l.tipo === "compra") {
      custo += valor + custos;
      totalAplicado += valor + custos;
    } else {
      const recebido = valor - custos;
      totalResgatado += recebido;
      // o resgate devolve primeiro o que foi aplicado; o que passa disso é ganho
      if (recebido > custo) {
        realizado += recebido - custo;
        custo = 0;
      } else {
        custo -= recebido;
      }
    }
  }

  return {
    quantidade,
    aplicado: arredondar(custo),
    precoMedio: modo === "cotas" && quantidade > 0 ? custo / quantidade : null,
    realizado: arredondar(realizado),
    proventos: arredondar(proventos),
    totalAplicado: arredondar(totalAplicado),
    totalResgatado: arredondar(totalResgatado),
    inicio,
  };
}

/** Quanto dinheiro a operação mexeu: o que saiu do bolso na compra, o que entrou na venda e no provento. */
export function dinheiroDoLancamento(classe: ClasseInvestimento, l: Lancamento): number {
  const custos = l.custos ?? 0;
  const bruto = modoDaClasse(classe) === "cotas" && l.tipo !== "provento" ? (l.quantidade ?? 0) * (l.preco ?? 0) : (l.valor ?? 0);
  if (l.tipo === "compra") return arredondar(bruto + custos);
  if (l.tipo === "venda") return arredondar(bruto - custos);
  return arredondar(bruto);
}

// ── como aparece na tela ─────────────────────────────────────────────────────

function pctCurto(fracao: number): string {
  return `${(fracao * 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;
}

/**
 * "110% do CDI", "12,5% ao ano", "IPCA + 6,2% ao ano", "Selic"; null sem taxa
 * contratada. Quem rende todo dia ganha ", todo dia" (dia útil é o comum e não
 * se repete em toda linha).
 */
export function textoDaRentabilidade(inv: Pick<Investimento, "indexador" | "taxa" | "rendeEm">): string | null {
  if (inv.indexador === undefined) return null;
  const taxa = inv.taxa ?? 0;
  const todoDia = inv.rendeEm === "corridos" ? `, ${NOME_DIAS_QUE_RENDE.corridos}` : "";
  switch (inv.indexador) {
    case "prefixado":
      return `${pctCurto(taxa)} ao ano${todoDia}`;
    case "cdi":
      return `${pctCurto(taxa)} do CDI${todoDia}`;
    case "selic":
    case "ipca": {
      const nome = NOME_INDEXADOR[inv.indexador];
      if (taxa === 0) return `${nome}${todoDia}`;
      return `${nome} ${taxa < 0 ? "−" : "+"} ${pctCurto(Math.abs(taxa))} ao ano${todoDia}`;
    }
  }
}

type Identidade = Pick<
  Investimento,
  "classe" | "codigo" | "nome" | "subtipo" | "emissor" | "indexador" | "taxa" | "rendeEm" | "vencimento"
>;

/** A linha de cima: o código ("ABCD3"), o nome que a pessoa deu, ou o tipo ("Tesouro IPCA+ 2035", "CDB · Emissor"). */
export function tituloDoInvestimento(inv: Identidade): string {
  const c = classeDoCatalogo(inv.classe);
  if (c.identificador === "codigo") return inv.codigo ?? c.singular;
  if (inv.nome) return inv.nome;
  const sub = subtipoDe(inv.classe, inv.subtipo);
  if (inv.classe === "tesouro") return [sub?.nome ?? c.singular, inv.vencimento?.slice(0, 4)].filter(Boolean).join(" ");
  if (inv.classe === "renda_fixa") return [sub?.nome ?? c.singular, inv.emissor].filter(Boolean).join(" · ");
  return sub?.nome ?? c.singular;
}

/** A linha de baixo: o que ajuda a reconhecer — o nome do ativo, a taxa, o vencimento. */
export function detalheDoInvestimento(inv: Identidade): string {
  const c = classeDoCatalogo(inv.classe);
  if (c.identificador === "codigo") return inv.nome ?? c.singular;
  const partes: string[] = [];
  // com nome próprio no título, o tipo (CDB, VGBL…) aparece aqui
  if (inv.nome) {
    const sub = subtipoDe(inv.classe, inv.subtipo);
    partes.push(sub?.nome ?? c.singular);
  }
  const rentabilidade = textoDaRentabilidade(inv);
  if (rentabilidade) partes.push(rentabilidade);
  if (inv.vencimento) partes.push(`vence em ${formatarData(inv.vencimento)}`);
  if (partes.length === 0) partes.push(c.nome);
  return partes.join(" · ");
}

const brlMiudo = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  minimumFractionDigits: 2,
  maximumFractionDigits: CASAS_PRECO,
});

/** Preço de uma unidade: com centavos; abaixo de R$ 1, as casas que precisar (cripto barata). */
export function formatarPreco(preco: number): string {
  return Math.abs(preco) >= 1 ? formatBRL(preco, { centavos: true }) : brlMiudo.format(preco);
}
