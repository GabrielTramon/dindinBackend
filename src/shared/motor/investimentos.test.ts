/*
  GERADO a partir de dindinFrontend/src/domain/investimentos.test.ts — NÃO EDITE AQUI.
  Altere no frontend e rode `yarn motor:sync` no backend.
*/

import { describe, expect, it } from "vitest";
import {
  CATALOGO_CLASSES,
  CLASSES_INVESTIMENTO,
  SUBTIPOS,
  conferirSequencia,
  cotacaoSchemaDe,
  dadosInvestimentoSchema,
  detalheDoInvestimento,
  dinheiroDoLancamento,
  emOrdem,
  erroDeDataNoFuturo,
  formatarPreco,
  formatarQuantidade,
  lancamentoSchemaDe,
  posicaoAte,
  textoDaRentabilidade,
  tituloDoInvestimento,
  type Lancamento,
} from "./investimentos";

/** as mensagens por campo, como o servidor devolve em `details` */
function erros(resultado: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) {
  const mapa: Record<string, string> = {};
  for (const issue of resultado.error?.issues ?? []) {
    const chave = issue.path.map(String).join(".");
    mapa[chave] ??= issue.message;
  }
  return mapa;
}

let id = 0;
const l = (dados: Omit<Lancamento, "id">): Lancamento => ({ id: `l${String(++id).padStart(4, "0")}`, ...dados });

describe("catálogo", () => {
  it("toda classe tem uma entrada, e o modo combina com o que identifica o investimento", () => {
    expect(CATALOGO_CLASSES.map((c) => c.slug)).toEqual([...CLASSES_INVESTIMENTO]);
    for (const c of CATALOGO_CLASSES) {
      expect(c.identificador === "codigo", c.slug).toBe(c.modo === "cotas");
      if (c.identificador === "codigo") expect(c.exemploCodigo, c.slug).toBeTruthy();
      if (c.identificador === "subtipo") expect(SUBTIPOS[c.slug]?.length, c.slug).toBeGreaterThan(0);
    }
    expect(CATALOGO_CLASSES.filter((c) => c.indexavel).map((c) => c.slug)).toEqual(["tesouro", "renda_fixa", "outro"]);
  });

  it("todo título do Tesouro diz como rende", () => {
    for (const s of SUBTIPOS.tesouro ?? []) expect(s.indexador, s.slug).toBeDefined();
  });
});

describe("dados do investimento", () => {
  it("ação: o código é obrigatório e sai aparado e em maiúsculas", () => {
    expect(erros(dadosInvestimentoSchema.safeParse({ classe: "acao" }))).toEqual({ codigo: "Informe o código (ex.: ABCD3)" });
    const ok = dadosInvestimentoSchema.parse({ classe: "acao", codigo: "  abcd3 ", nome: "  Empresa   do   exemplo " });
    expect(ok).toEqual({ classe: "acao", codigo: "ABCD3", nome: "Empresa do exemplo" });
    expect(erros(dadosInvestimentoSchema.safeParse({ classe: "acao", codigo: "AB CD" }))).toEqual({
      codigo: "Use só letras, números, ponto ou traço",
    });
  });

  it("ação não aceita o que é de renda fixa", () => {
    const r = dadosInvestimentoSchema.safeParse({
      classe: "acao",
      codigo: "ABCD3",
      subtipo: "cdb",
      emissor: "Banco",
      indexador: "cdi",
      taxa: 1,
      vencimento: "2030-01-01",
    });
    expect(Object.keys(erros(r)).sort()).toEqual(["emissor", "indexador", "subtipo", "taxa", "vencimento"]);
  });

  it("texto só de espaços vale como vazio: o fundo sem nome pede o nome", () => {
    expect(erros(dadosInvestimentoSchema.safeParse({ classe: "fundo", nome: "    " }))).toEqual({
      nome: "Dê um nome pra esse investimento",
    });
  });

  it("Tesouro: o título é obrigatório e o indexador tem de ser o do título", () => {
    expect(erros(dadosInvestimentoSchema.safeParse({ classe: "tesouro" }))).toMatchObject({ subtipo: "Escolha o título" });
    expect(
      erros(dadosInvestimentoSchema.safeParse({ classe: "tesouro", subtipo: "ipca", indexador: "cdi", taxa: 1 })),
    ).toMatchObject({ indexador: "Tesouro IPCA+ rende pelo IPCA" });
    expect(
      dadosInvestimentoSchema.safeParse({ classe: "tesouro", subtipo: "ipca", indexador: "ipca", taxa: 0.0621, vencimento: "2035-05-15" })
        .success,
    ).toBe(true);
  });

  it("Tesouro Selic pode vir sem o adicional; os outros pedem a taxa", () => {
    expect(dadosInvestimentoSchema.safeParse({ classe: "tesouro", subtipo: "selic", indexador: "selic" }).success).toBe(true);
    expect(erros(dadosInvestimentoSchema.safeParse({ classe: "tesouro", subtipo: "prefixado", indexador: "prefixado" }))).toEqual({
      taxa: "Informe a taxa contratada",
    });
  });

  it("renda fixa: a faixa da taxa depende do indexador, com até 6 casas", () => {
    const base = { classe: "renda_fixa", subtipo: "cdb" } as const;
    expect(dadosInvestimentoSchema.safeParse({ ...base, indexador: "cdi", taxa: 1.1 }).success).toBe(true);
    expect(erros(dadosInvestimentoSchema.safeParse({ ...base, indexador: "cdi", taxa: 3.5 }))).toEqual({
      taxa: "Informe entre 1% e 300% do CDI",
    });
    expect(erros(dadosInvestimentoSchema.safeParse({ ...base, indexador: "prefixado", taxa: 0 }))).toEqual({
      taxa: "A taxa vai de 0,01% a 100% ao ano",
    });
    expect(erros(dadosInvestimentoSchema.safeParse({ ...base, indexador: "prefixado", taxa: 0.1234567 }))).toEqual({
      taxa: "No máximo 6 casas decimais",
    });
    expect(erros(dadosInvestimentoSchema.safeParse({ ...base, taxa: 0.12 }))).toEqual({ indexador: "Escolha como rende" });
  });

  it("renda fixa sem indexador vale (o saldo vem do extrato); poupança não aceita taxa", () => {
    expect(dadosInvestimentoSchema.safeParse({ classe: "renda_fixa", subtipo: "lci", emissor: "Banco do exemplo" }).success).toBe(true);
    expect(dadosInvestimentoSchema.safeParse({ classe: "renda_fixa", subtipo: "poupanca" }).success).toBe(true);
    expect(
      erros(dadosInvestimentoSchema.safeParse({ classe: "renda_fixa", subtipo: "poupanca", indexador: "prefixado", taxa: 0.06 })),
    ).toEqual({ indexador: "A poupança não tem taxa contratada: informe o saldo do extrato" });
  });

  it("em que dias rende: só com taxa, e o Tesouro é sempre dia útil", () => {
    const conta = { classe: "renda_fixa", subtipo: "conta", indexador: "cdi", taxa: 1 } as const;
    expect(dadosInvestimentoSchema.parse({ ...conta, rendeEm: "corridos" })).toMatchObject({ rendeEm: "corridos" });
    expect(dadosInvestimentoSchema.parse({ ...conta, rendeEm: "uteis" })).toMatchObject({ rendeEm: "uteis" });
    // sem a resposta, vale dia útil (o que já estava gravado não muda)
    expect(dadosInvestimentoSchema.parse(conta).rendeEm).toBeUndefined();
    expect(erros(dadosInvestimentoSchema.safeParse({ ...conta, rendeEm: "semana" }))).toEqual({ rendeEm: "Escolha em que dias rende" });
    expect(erros(dadosInvestimentoSchema.safeParse({ classe: "renda_fixa", subtipo: "cdb", rendeEm: "corridos" }))).toEqual({
      rendeEm: "Escolha como rende antes",
    });
    expect(
      erros(dadosInvestimentoSchema.safeParse({ classe: "tesouro", subtipo: "selic", indexador: "selic", rendeEm: "corridos" })),
    ).toEqual({ rendeEm: "O Tesouro rende só nos dias úteis" });
    expect(dadosInvestimentoSchema.safeParse({ classe: "tesouro", subtipo: "selic", indexador: "selic", rendeEm: "uteis" }).success).toBe(true);
    expect(erros(dadosInvestimentoSchema.safeParse({ classe: "fundo", nome: "Fundo", rendeEm: "uteis" }))).toEqual({
      rendeEm: "Esse tipo de investimento não tem taxa contratada",
    });
    expect(
      erros(dadosInvestimentoSchema.safeParse({ classe: "renda_fixa", subtipo: "poupanca", rendeEm: "corridos" })),
    ).toEqual({ indexador: "A poupança não tem taxa contratada: informe o saldo do extrato" });
  });

  it("outros: pode ter taxa (uma conta que rende % do CDI) ou ficar no saldo", () => {
    expect(dadosInvestimentoSchema.safeParse({ classe: "outro", nome: "Dinheiro na conta" }).success).toBe(true);
    expect(
      dadosInvestimentoSchema.safeParse({ classe: "outro", nome: "Dinheiro na conta", indexador: "cdi", taxa: 1, rendeEm: "corridos" }).success,
    ).toBe(true);
    expect(erros(dadosInvestimentoSchema.safeParse({ classe: "outro", nome: "Conta", indexador: "cdi" }))).toEqual({
      taxa: "Informe a taxa contratada",
    });
  });

  it("subtipo fora da lista e classe desconhecida são recusados", () => {
    expect(erros(dadosInvestimentoSchema.safeParse({ classe: "renda_fixa", subtipo: "xyz" }))).toEqual({
      subtipo: "Escolha um dos tipos da lista",
    });
    expect(erros(dadosInvestimentoSchema.safeParse({ classe: "imovel" }))).toEqual({ classe: "Escolha o tipo de investimento" });
  });
});

describe("lançamentos", () => {
  it("compra de ação: quantidade inteira e preço; o valor em reais é recusado", () => {
    const acao = lancamentoSchemaDe("acao");
    expect(acao.safeParse({ tipo: "compra", data: "2026-03-10", quantidade: 10, preco: 32.15, custos: 4.9 }).success).toBe(true);
    expect(erros(acao.safeParse({ tipo: "compra", data: "2026-03-10" }))).toEqual({
      quantidade: "Informe a quantidade",
      preco: "Informe o preço de cada unidade",
    });
    expect(erros(acao.safeParse({ tipo: "compra", data: "2026-03-10", quantidade: 1.5, preco: 10 }))).toEqual({
      quantidade: "Aqui a quantidade é um número inteiro",
    });
    expect(erros(acao.safeParse({ tipo: "compra", data: "2026-03-10", quantidade: 1, preco: 10, valor: 10 }))).toEqual({
      valor: "Na compra e na venda, informe a quantidade e o preço",
    });
  });

  it("cripto aceita fração até 8 casas, e preço de fração de centavo", () => {
    const cripto = lancamentoSchemaDe("cripto");
    expect(cripto.safeParse({ tipo: "compra", data: "2026-03-10", quantidade: 0.00012345, preco: 0.00001234 }).success).toBe(true);
    expect(erros(cripto.safeParse({ tipo: "compra", data: "2026-03-10", quantidade: 0.000000001, preco: 1 }))).toEqual({
      quantidade: "No máximo 8 casas decimais",
    });
  });

  it("provento é em reais, sem quantidade nem taxa", () => {
    const fii = lancamentoSchemaDe("fii");
    expect(fii.safeParse({ tipo: "provento", data: "2026-03-10", valor: 12.34 }).success).toBe(true);
    expect(erros(fii.safeParse({ tipo: "provento", data: "2026-03-10", quantidade: 1, custos: 1 }))).toEqual({
      valor: "Informe quanto você recebeu",
      quantidade: "Aqui não tem quantidade: informe o valor em reais",
      custos: "Provento não tem taxa",
    });
  });

  it("aplicação e resgate de renda fixa são em reais", () => {
    const rf = lancamentoSchemaDe("renda_fixa");
    expect(rf.safeParse({ tipo: "compra", data: "2026-03-10", valor: 1000 }).success).toBe(true);
    expect(erros(rf.safeParse({ tipo: "compra", data: "2026-03-10" }))).toEqual({ valor: "Informe quanto você aplicou" });
    expect(erros(rf.safeParse({ tipo: "venda", data: "2026-03-10", quantidade: 2 }))).toEqual({
      valor: "Informe quanto você resgatou",
      quantidade: "Aqui não tem quantidade: informe o valor em reais",
    });
    expect(erros(rf.safeParse({ tipo: "compra", data: "2026-03-10", valor: 10.005 }))).toEqual({
      valor: "No máximo 2 casas decimais",
    });
  });

  it("data inválida, antes de 1970 ou total acima de R$ 1 bilhão", () => {
    const acao = lancamentoSchemaDe("acao");
    expect(erros(acao.safeParse({ tipo: "compra", data: "2026-02-30", quantidade: 1, preco: 1 }))).toEqual({ data: "Data inválida" });
    expect(erros(acao.safeParse({ tipo: "compra", data: "1969-12-31", quantidade: 1, preco: 1 }))).toEqual({
      data: "Confere a data? Está antes de 1970",
    });
    expect(erros(acao.safeParse({ tipo: "compra", data: "2026-03-10", quantidade: 1_000_000, preco: 2000 }))).toEqual({
      quantidade: "Confere a quantidade e o preço? O total passa de R$ 1 bilhão",
    });
  });

  it("nada depois de hoje", () => {
    expect(erroDeDataNoFuturo("2026-11-27", "2026-11-26")).toBe("A data não pode ser depois de hoje");
    expect(erroDeDataNoFuturo("2026-11-26", "2026-11-26")).toBeNull();
  });

  it("cotação: preço positivo nas cotas; saldo pode ser zero no modo valor", () => {
    expect(cotacaoSchemaDe("acao").safeParse({ data: "2026-03-10", valor: 0 }).success).toBe(false);
    expect(cotacaoSchemaDe("previdencia").safeParse({ data: "2026-03-10", valor: 0 }).success).toBe(true);
    expect(erros(cotacaoSchemaDe("previdencia").safeParse({ data: "2026-03-10", valor: -1 }))).toEqual({
      valor: "O saldo não pode ser negativo",
    });
  });
});

describe("a sequência das operações", () => {
  it("no mesmo dia, compras antes de vendas e proventos por último", () => {
    const ordem = emOrdem([
      l({ tipo: "provento", data: "2026-03-10", valor: 1 }),
      l({ tipo: "venda", data: "2026-03-10", quantidade: 1, preco: 1 }),
      l({ tipo: "compra", data: "2026-03-10", quantidade: 1, preco: 1 }),
      l({ tipo: "compra", data: "2026-01-02", quantidade: 1, preco: 1 }),
    ]).map((x) => `${x.data} ${x.tipo}`);
    expect(ordem).toEqual(["2026-01-02 compra", "2026-03-10 compra", "2026-03-10 venda", "2026-03-10 provento"]);
  });

  it("venda maior que a posição naquele dia aponta a venda e diz quanto tinha", () => {
    const venda = l({ tipo: "venda", data: "2025-03-10", quantidade: 15, preco: 30 });
    const problema = conferirSequencia("acao", [
      l({ tipo: "compra", data: "2025-01-10", quantidade: 10, preco: 20 }),
      venda,
      // comprar depois não conserta a venda de antes
      l({ tipo: "compra", data: "2025-04-01", quantidade: 10, preco: 20 }),
    ]);
    expect(problema).toEqual({
      lancamentoId: venda.id,
      campo: "quantidade",
      mensagem: "Em 10/03/2025 você tinha 10 e a venda é de 15.",
    });
  });

  it("comprar e vender no mesmo dia vale; provento depois de vender tudo também", () => {
    expect(
      conferirSequencia("acao", [
        l({ tipo: "compra", data: "2025-01-10", quantidade: 10, preco: 20 }),
        l({ tipo: "venda", data: "2025-01-10", quantidade: 10, preco: 21 }),
        l({ tipo: "provento", data: "2025-02-15", valor: 3.2 }),
      ]),
    ).toBeNull();
  });

  it("venda ou provento antes de qualquer compra: registre a compra antes", () => {
    const provento = l({ tipo: "provento", data: "2025-01-05", valor: 1 });
    expect(conferirSequencia("fii", [provento, l({ tipo: "compra", data: "2025-01-10", quantidade: 1, preco: 10 })])).toEqual({
      lancamentoId: provento.id,
      campo: "data",
      mensagem: "Não há compra até 05/01/2025. Registre a compra antes.",
    });
    const resgate = l({ tipo: "venda", data: "2025-01-05", valor: 100 });
    expect(conferirSequencia("renda_fixa", [resgate])?.mensagem).toBe("Não há aplicação até 05/01/2025. Registre a aplicação antes.");
  });

  it("frações de cripto que somam exatamente o que tem não esbarram no ponto flutuante", () => {
    expect(
      conferirSequencia("cripto", [
        l({ tipo: "compra", data: "2025-01-10", quantidade: 0.1, preco: 1 }),
        l({ tipo: "compra", data: "2025-01-11", quantidade: 0.2, preco: 1 }),
        l({ tipo: "venda", data: "2025-01-12", quantidade: 0.3, preco: 1 }),
      ]),
    ).toBeNull();
  });
});

describe("a posição", () => {
  const operacoes = [
    l({ tipo: "compra", data: "2025-01-10", quantidade: 10, preco: 20, custos: 5 }),
    l({ tipo: "compra", data: "2025-02-10", quantidade: 10, preco: 30 }),
    l({ tipo: "provento", data: "2025-02-20", valor: 4.5 }),
    l({ tipo: "venda", data: "2025-03-10", quantidade: 5, preco: 40, custos: 2 }),
  ];

  it("preço médio ponderado com as taxas; a venda tira o custo médio e o resto vira realizado", () => {
    expect(posicaoAte("acao", operacoes)).toEqual({
      quantidade: 15,
      aplicado: 378.75,
      precoMedio: 25.25,
      realizado: 71.75, // (5 × 40 − 2) − 5 × 25,25
      proventos: 4.5,
      totalAplicado: 505,
      totalResgatado: 198,
      inicio: "2025-01-10",
    });
  });

  it("`ate` corta no dia (inclusive)", () => {
    expect(posicaoAte("acao", operacoes, "2025-02-10")).toMatchObject({ quantidade: 20, aplicado: 505, precoMedio: 25.25, proventos: 0 });
    expect(posicaoAte("acao", operacoes, "2024-12-31")).toMatchObject({ quantidade: 0, aplicado: 0, precoMedio: null, inicio: null });
  });

  it("vender tudo zera a posição e o preço médio", () => {
    const tudo = [...operacoes, l({ tipo: "venda", data: "2025-04-10", quantidade: 15, preco: 20 })];
    expect(posicaoAte("acao", tudo)).toMatchObject({ quantidade: 0, aplicado: 0, precoMedio: null, realizado: 71.75 - 78.75 });
  });

  it("modo valor: o resgate devolve primeiro o aplicado; o que passa disso é realizado", () => {
    const fluxo = [
      l({ tipo: "compra", data: "2025-01-10", valor: 1000 }),
      l({ tipo: "venda", data: "2025-06-10", valor: 300 }),
    ];
    expect(posicaoAte("renda_fixa", fluxo)).toMatchObject({ aplicado: 700, realizado: 0, quantidade: 0, precoMedio: null });
    const resgateTotal = [...fluxo, l({ tipo: "venda", data: "2025-12-10", valor: 1000 })];
    expect(posicaoAte("renda_fixa", resgateTotal)).toMatchObject({ aplicado: 0, realizado: 300, totalResgatado: 1300 });
  });

  it("o dinheiro de cada operação: compra com taxas, venda sem elas", () => {
    expect(dinheiroDoLancamento("acao", operacoes[0]!)).toBe(205);
    expect(dinheiroDoLancamento("acao", operacoes[3]!)).toBe(198);
    expect(dinheiroDoLancamento("acao", operacoes[2]!)).toBe(4.5);
    expect(dinheiroDoLancamento("renda_fixa", l({ tipo: "compra", data: "2025-01-10", valor: 1000, custos: 3 }))).toBe(1003);
  });
});

describe("como aparece na tela", () => {
  it("a rentabilidade contratada em palavras", () => {
    expect(textoDaRentabilidade({ indexador: "cdi", taxa: 1.1 })).toBe("110% do CDI");
    expect(textoDaRentabilidade({ indexador: "prefixado", taxa: 0.125 })).toBe("12,5% ao ano");
    expect(textoDaRentabilidade({ indexador: "ipca", taxa: 0.062 })).toBe("IPCA + 6,2% ao ano");
    expect(textoDaRentabilidade({ indexador: "selic" })).toBe("Selic");
    expect(textoDaRentabilidade({ indexador: "selic", taxa: -0.0005 })).toBe("Selic − 0,05% ao ano");
    expect(textoDaRentabilidade({})).toBeNull();
    // todo dia aparece; dia útil é o comum e não se repete
    expect(textoDaRentabilidade({ indexador: "cdi", taxa: 1, rendeEm: "corridos" })).toBe("100% do CDI, todo dia");
    expect(textoDaRentabilidade({ indexador: "cdi", taxa: 1, rendeEm: "uteis" })).toBe("100% do CDI");
    expect(textoDaRentabilidade({ indexador: "selic", rendeEm: "corridos" })).toBe("Selic, todo dia");
  });

  it("título e detalhe de cada jeito de investimento", () => {
    expect(tituloDoInvestimento({ classe: "acao", codigo: "ABCD3" })).toBe("ABCD3");
    expect(detalheDoInvestimento({ classe: "acao", codigo: "ABCD3" })).toBe("Ação");
    expect(detalheDoInvestimento({ classe: "acao", codigo: "ABCD3", nome: "Empresa" })).toBe("Empresa");

    const tesouro = { classe: "tesouro", subtipo: "ipca", indexador: "ipca", taxa: 0.0621, vencimento: "2035-05-15" } as const;
    expect(tituloDoInvestimento(tesouro)).toBe("Tesouro IPCA+ 2035");
    expect(detalheDoInvestimento(tesouro)).toBe("IPCA + 6,21% ao ano · vence em 15/05/2035");

    const cdb = { classe: "renda_fixa", subtipo: "cdb", emissor: "Banco do exemplo", indexador: "cdi", taxa: 1.1 } as const;
    expect(tituloDoInvestimento(cdb)).toBe("CDB · Banco do exemplo");
    expect(detalheDoInvestimento(cdb)).toBe("110% do CDI");
    expect(tituloDoInvestimento({ ...cdb, nome: "Reserva" })).toBe("Reserva");
    expect(detalheDoInvestimento({ ...cdb, nome: "Reserva" })).toBe("CDB · 110% do CDI");

    expect(tituloDoInvestimento({ classe: "previdencia", nome: "Previdência da empresa", subtipo: "vgbl" })).toBe("Previdência da empresa");
    expect(detalheDoInvestimento({ classe: "previdencia", nome: "Previdência da empresa", subtipo: "vgbl" })).toBe("VGBL");
    expect(detalheDoInvestimento({ classe: "outro", nome: "Coleção" })).toBe("Outro investimento");
  });

  it("quantidade com as casas da classe e preço com as casas que precisar", () => {
    expect(formatarQuantidade(1500, "acao")).toBe("1.500");
    expect(formatarQuantidade(0.00512345, "cripto")).toBe("0,00512345");
    const semEspacoDuro = (s: string) => s.replace(/ /g, " ");
    expect(semEspacoDuro(formatarPreco(32.5))).toBe("R$ 32,50");
    expect(semEspacoDuro(formatarPreco(0.00001234))).toBe("R$ 0,00001234");
  });
});
