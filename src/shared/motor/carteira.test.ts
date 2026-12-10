/*
  GERADO a partir de dindinFrontend/src/domain/carteira.test.ts — NÃO EDITE AQUI.
  Altere no frontend e rode `yarn motor:sync` no backend.
*/

import { describe, expect, it } from "vitest";
import {
  avaliarInvestimento,
  balancoDoPeriodo,
  evolucaoDaCarteira,
  inicioDosIndices,
  maioresPosicoes,
  porcentagensInteiras,
  resumoDaCarteira,
  type AvaliacaoInvestimento,
  type PontoIndice,
} from "./carteira";
import { diasEntre, somarDias } from "./datas";
import { diasUteisEntre, ehDiaUtil } from "./dias-uteis";
import type { Investimento, Lancamento } from "./investimentos";

let id = 0;
const l = (dados: Omit<Lancamento, "id">): Lancamento => ({ id: `l${String(++id).padStart(4, "0")}`, ...dados });
const inv = (dados: Partial<Investimento> & Pick<Investimento, "classe">): Investimento => ({
  id: `i${++id}`,
  lancamentos: [],
  cotacoes: [],
  ...dados,
});

/** a série de um índice diário com a mesma taxa em todo dia útil de `de` a `ate` */
function serieDiaria(de: string, ate: string, taxa: number): PontoIndice[] {
  const pontos: PontoIndice[] = [];
  for (let d = de; d <= ate; d = somarDias(d, 1)) if (ehDiaUtil(d)) pontos.push({ data: d, valor: taxa });
  return pontos;
}

/** o dia em que se completam `n` dias úteis desde `de` */
function depoisDeDiasUteis(de: string, n: number): string {
  let d = de;
  while (diasUteisEntre(de, d) < n) d = somarDias(d, 1);
  return d;
}

const centavo = (v: number) => Math.round(v * 100) / 100;

describe("cotas: o preço mais novo que se conhece", () => {
  const acao = inv({
    classe: "acao",
    codigo: "ABCD3",
    lancamentos: [l({ tipo: "compra", data: "2026-01-10", quantidade: 10, preco: 20 })],
  });

  it("sem cotação, vale o preço da compra — nunca zero", () => {
    expect(avaliarInvestimento(acao, "2026-01-31")).toMatchObject({
      valor: 200,
      fonte: "operacao",
      dataDaFonte: "2026-01-10",
      preco: 20,
      variacao: 0,
    });
  });

  it("com cotação mais nova, vale a cotação", () => {
    const comCotacao = { ...acao, cotacoes: [{ data: "2026-02-01", valor: 25 }] };
    expect(avaliarInvestimento(comCotacao, "2026-02-15")).toMatchObject({
      valor: 250,
      fonte: "cotacao",
      dataDaFonte: "2026-02-01",
      variacao: 50,
      variacaoPct: 0.25,
      resultado: 50,
    });
    // uma compra depois da cotação é um preço mais novo
    const novaCompra = { ...comCotacao, lancamentos: [...acao.lancamentos, l({ tipo: "compra", data: "2026-03-01", quantidade: 10, preco: 30 })] };
    expect(avaliarInvestimento(novaCompra, "2026-03-10")).toMatchObject({ valor: 600, fonte: "operacao", preco: 30, variacao: 100 });
  });

  it("vendeu tudo: encerrado, valendo zero, com o resultado do que já realizou", () => {
    const encerrada = {
      ...acao,
      lancamentos: [...acao.lancamentos, l({ tipo: "venda", data: "2026-04-01", quantidade: 10, preco: 26 }), l({ tipo: "provento", data: "2026-04-20", valor: 3 })],
    };
    expect(avaliarInvestimento(encerrada, "2026-05-01")).toMatchObject({ valor: 0, encerrado: true, resultado: 63 });
  });
});

describe("valor: taxa contratada e saldo informado", () => {
  it("prefixado a 12% ao ano: 252 dias úteis depois, R$ 1.000 viram R$ 1.120", () => {
    const aplicado = "2025-01-06";
    const umAnoUtil = depoisDeDiasUteis(aplicado, 252);
    const cdb = inv({
      classe: "renda_fixa",
      subtipo: "cdb",
      indexador: "prefixado",
      taxa: 0.12,
      lancamentos: [l({ tipo: "compra", data: aplicado, valor: 1000 })],
    });
    expect(avaliarInvestimento(cdb, umAnoUtil)).toMatchObject({ valor: 1120, fonte: "taxa", variacao: 120, semIndice: null });
    // no dia da aplicação ainda não rendeu nada
    expect(avaliarInvestimento(cdb, aplicado).valor).toBe(1000);
  });

  it("prefixado com resgate: cada fluxo corre pela taxa desde o seu dia", () => {
    const cdb = inv({
      classe: "renda_fixa",
      subtipo: "cdb",
      indexador: "prefixado",
      taxa: 0.1,
      lancamentos: [l({ tipo: "compra", data: "2025-01-06", valor: 1000 }), l({ tipo: "venda", data: "2025-07-01", valor: 500 })],
    });
    const fator = (de: string, ate: string) => 1.1 ** (diasUteisEntre(de, ate) / 252);
    const esperado = 1000 * fator("2025-01-06", "2026-01-05") - 500 * fator("2025-07-01", "2026-01-05");
    expect(avaliarInvestimento(cdb, "2026-01-05").valor).toBeCloseTo(centavo(esperado), 2);
  });

  it("saldo informado: vale o saldo mais o que entrou depois (sem taxa)", () => {
    const fundo = inv({
      classe: "fundo",
      nome: "Fundo",
      lancamentos: [l({ tipo: "compra", data: "2026-01-10", valor: 1000 }), l({ tipo: "compra", data: "2026-03-15", valor: 500 })],
      cotacoes: [{ data: "2026-03-01", valor: 1100 }],
    });
    expect(avaliarInvestimento(fundo, "2026-04-01")).toMatchObject({
      valor: 1600,
      fonte: "saldo",
      dataDaFonte: "2026-03-01",
      variacao: 100,
    });
    // antes do saldo, sem taxa: vale o aplicado, e a tela pede o saldo
    expect(avaliarInvestimento(fundo, "2026-02-01")).toMatchObject({ valor: 1000, fonte: "aplicado" });
  });

  it("prefixado com saldo informado: o saldo vira a nova base, corrida pela taxa", () => {
    const cdb = inv({
      classe: "renda_fixa",
      subtipo: "cdb",
      indexador: "prefixado",
      taxa: 0.12,
      lancamentos: [l({ tipo: "compra", data: "2025-01-06", valor: 1000 })],
      cotacoes: [{ data: "2025-07-01", valor: 1050 }],
    });
    const esperado = 1050 * 1.12 ** (diasUteisEntre("2025-07-01", "2026-01-05") / 252);
    expect(avaliarInvestimento(cdb, "2026-01-05")).toMatchObject({ fonte: "saldo", dataDaFonte: "2025-07-01" });
    expect(avaliarInvestimento(cdb, "2026-01-05").valor).toBeCloseTo(centavo(esperado), 2);
  });

  it("prefixado que rende todo dia: base 365 de dias corridos, e cresce no fim de semana", () => {
    const aplicado = "2025-01-06";
    const conta = inv({
      classe: "renda_fixa",
      subtipo: "conta",
      indexador: "prefixado",
      taxa: 0.12,
      rendeEm: "corridos",
      lancamentos: [l({ tipo: "compra", data: aplicado, valor: 1000 })],
    });
    expect(avaliarInvestimento(conta, somarDias(aplicado, 365))).toMatchObject({ valor: 1120, fonte: "taxa" });
    // sexta 10/01, sábado 11, domingo 12: rende os três
    const sexta = avaliarInvestimento(conta, "2025-01-10").valor;
    const domingo = avaliarInvestimento(conta, "2025-01-12").valor;
    expect(domingo).toBeGreaterThan(avaliarInvestimento(conta, "2025-01-11").valor);
    expect(domingo).toBeCloseTo(centavo(1000 * 1.12 ** (diasEntre(aplicado, "2025-01-12") / 365)), 2);
    expect(sexta).toBeCloseTo(centavo(1000 * 1.12 ** (4 / 365)), 2);
    // em dias úteis, o fim de semana não rende
    const uteis = { ...conta, rendeEm: "uteis" as const };
    expect(avaliarInvestimento(uteis, "2025-01-12").valor).toBe(avaliarInvestimento(uteis, "2025-01-11").valor);
  });

  it("resgatou tudo (saldo zero no dia): encerrado, com o ganho no realizado", () => {
    const fundo = inv({
      classe: "fundo",
      nome: "Fundo",
      lancamentos: [l({ tipo: "compra", data: "2026-01-10", valor: 1000 }), l({ tipo: "venda", data: "2026-05-10", valor: 1200 })],
      cotacoes: [{ data: "2026-05-10", valor: 0 }],
    });
    expect(avaliarInvestimento(fundo, "2026-06-01")).toMatchObject({ valor: 0, encerrado: true, resultado: 200 });
  });
});

describe("índices oficiais", () => {
  const cdi = serieDiaria("2026-01-02", "2026-03-31", 0.0004);

  it("110% do CDI: cada dia útil rende 1,1 × o CDI do dia", () => {
    const cdb = inv({
      classe: "renda_fixa",
      subtipo: "cdb",
      indexador: "cdi",
      taxa: 1.1,
      lancamentos: [l({ tipo: "compra", data: "2026-01-05", valor: 1000 })],
    });
    const du = diasUteisEntre("2026-01-05", "2026-03-02");
    expect(avaliarInvestimento(cdb, "2026-03-02", { cdi })).toMatchObject({ fonte: "taxa", semIndice: null });
    expect(avaliarInvestimento(cdb, "2026-03-02", { cdi }).valor).toBeCloseTo(centavo(1000 * 1.00044 ** du), 2);
    // depois do último dado publicado, segue a última taxa
    const duDepois = diasUteisEntre("2026-01-05", "2026-04-15");
    expect(avaliarInvestimento(cdb, "2026-04-15", { cdi }).valor).toBeCloseTo(centavo(1000 * 1.00044 ** duDepois), 2);
  });

  it("100% do CDI todo dia: a taxa do dia útil vira a do dia corrido ((1 + CDI)^(252/365)) e cobre o fim de semana", () => {
    const conta = inv({
      classe: "renda_fixa",
      subtipo: "conta",
      indexador: "cdi",
      taxa: 1,
      rendeEm: "corridos",
      lancamentos: [l({ tipo: "compra", data: "2026-01-05", valor: 1000 })],
    });
    const porDia = 1.0004 ** (252 / 365);
    expect(avaliarInvestimento(conta, "2026-03-02", { cdi })).toMatchObject({ fonte: "taxa", semIndice: null });
    expect(avaliarInvestimento(conta, "2026-03-02", { cdi }).valor).toBeCloseTo(centavo(1000 * porDia ** diasEntre("2026-01-05", "2026-03-02")), 2);
    // o sábado e o domingo rendem com o CDI de sexta
    const sabado = avaliarInvestimento(conta, "2026-01-10", { cdi }).valor;
    const domingo = avaliarInvestimento(conta, "2026-01-11", { cdi }).valor;
    expect(domingo).toBeGreaterThan(sabado);
    // depois do último dado publicado, segue a última taxa, dia a dia
    expect(avaliarInvestimento(conta, "2026-04-15", { cdi }).valor).toBeCloseTo(centavo(1000 * porDia ** diasEntre("2026-01-05", "2026-04-15")), 2);
    // em dias úteis, o mesmo título não rende no domingo
    const uteis = { ...conta, rendeEm: undefined };
    expect(avaliarInvestimento(uteis, "2026-01-11", { cdi }).valor).toBe(avaliarInvestimento(uteis, "2026-01-10", { cdi }).valor);
  });

  it("sem o CDI (ou com ele começando depois da aplicação): vale o aplicado e avisa o índice que faltou", () => {
    const cdb = inv({
      classe: "renda_fixa",
      subtipo: "cdb",
      indexador: "cdi",
      taxa: 1,
      lancamentos: [l({ tipo: "compra", data: "2026-01-05", valor: 1000 })],
    });
    expect(avaliarInvestimento(cdb, "2026-03-02")).toMatchObject({ valor: 1000, fonte: "aplicado", semIndice: "cdi" });
    const tarde = serieDiaria("2026-02-02", "2026-03-31", 0.0004);
    expect(avaliarInvestimento(cdb, "2026-03-02", { cdi: tarde })).toMatchObject({ valor: 1000, semIndice: "cdi" });
  });

  it("Tesouro Selic com adicional: Selic do dia × o adicional na base 252", () => {
    const selic = serieDiaria("2026-01-02", "2026-03-31", 0.0004);
    const titulo = inv({
      classe: "tesouro",
      subtipo: "selic",
      indexador: "selic",
      taxa: 0.001,
      lancamentos: [l({ tipo: "compra", data: "2026-01-05", valor: 1000 })],
    });
    const du = diasUteisEntre("2026-01-05", "2026-03-02");
    expect(avaliarInvestimento(titulo, "2026-03-02", { selic }).valor).toBeCloseTo(centavo(1000 * 1.0004 ** du * 1.001 ** (du / 252)), 2);
  });

  it("IPCA + 6%: os meses fechados inteiros, o corrente proporcional, e para no último mês publicado", () => {
    const ipca = [
      { data: "2026-01-01", valor: 0.005 },
      { data: "2026-02-01", valor: 0.004 },
    ];
    const titulo = inv({
      classe: "tesouro",
      subtipo: "ipca",
      indexador: "ipca",
      taxa: 0.06,
      lancamentos: [l({ tipo: "compra", data: "2026-01-01", valor: 1000 })],
    });
    const real = (ate: string) => 1.06 ** (diasUteisEntre("2026-01-01", ate) / 252);
    // 15/02: janeiro inteiro e metade de fevereiro (14 de 28 dias)
    expect(avaliarInvestimento(titulo, "2026-02-15", { ipca }).valor).toBeCloseTo(centavo(1000 * 1.005 * 1.004 ** 0.5 * real("2026-02-15")), 2);
    // abril: março ainda não publicado, então o IPCA para em fevereiro; o adicional continua
    expect(avaliarInvestimento(titulo, "2026-04-10", { ipca }).valor).toBeCloseTo(centavo(1000 * 1.005 * 1.004 * real("2026-04-10")), 2);
  });
});

describe("a carteira", () => {
  const hoje = "2026-11-26";
  const acao = inv({
    classe: "acao",
    codigo: "ABCD3",
    lancamentos: [
      l({ tipo: "compra", data: "2025-01-10", quantidade: 10, preco: 20 }),
      l({ tipo: "provento", data: "2025-06-10", valor: 7 }),
      l({ tipo: "provento", data: "2026-02-15", valor: 5 }),
    ],
    cotacoes: [{ data: "2026-02-01", valor: 25 }],
  });
  const cdb = inv({
    classe: "renda_fixa",
    subtipo: "cdb",
    indexador: "prefixado",
    taxa: 0.1,
    lancamentos: [l({ tipo: "compra", data: "2025-11-26", valor: 1000 })],
  });
  const fundo = inv({ classe: "fundo", nome: "Fundo", lancamentos: [l({ tipo: "compra", data: "2026-01-10", valor: 500 })] });

  it("soma tudo, separa os proventos dos últimos 12 meses e conta quem está sem preço atualizado", () => {
    const r = resumoDaCarteira([acao, cdb, fundo], hoje);
    const valorDoCdb = centavo(1000 * 1.1 ** (diasUteisEntre("2025-11-26", hoje) / 252));
    expect(r.patrimonio).toBeCloseTo(250 + valorDoCdb + 500, 2);
    expect(r).toMatchObject({ aplicado: 1700, proventos: 12, proventos12m: 5, totalAplicado: 1700, ativos: 3, desatualizados: 1 });
    expect(r.variacao).toBeCloseTo(r.patrimonio - 1700, 2);
    expect(r.resultado).toBeCloseTo(r.variacao + 12, 2);
    expect(r.retornoPct).toBeCloseTo(r.resultado / 1700, 6);
  });

  it("divide por tipo, do maior pro menor, e as fatias fecham o patrimônio", () => {
    const r = resumoDaCarteira([acao, cdb, fundo], hoje);
    expect(r.porClasse.map((f) => f.classe)).toEqual(["renda_fixa", "fundo", "acao"]);
    expect(r.porClasse.reduce((s, f) => s + f.fracao, 0)).toBeCloseTo(1, 10);
  });

  it("carteira vazia não divide por zero", () => {
    expect(resumoDaCarteira([], hoje)).toMatchObject({ patrimonio: 0, variacaoPct: null, retornoPct: null, porClasse: [], ativos: 0 });
  });

  it("mês a mês: cada mês usa o preço que se conhecia até ele", () => {
    const papel = inv({
      classe: "acao",
      codigo: "ABCD3",
      lancamentos: [
        l({ tipo: "compra", data: "2026-01-10", quantidade: 10, preco: 20 }),
        l({ tipo: "venda", data: "2026-04-10", quantidade: 5, preco: 30, custos: 1 }),
      ],
      cotacoes: [{ data: "2026-03-05", valor: 25 }],
    });
    expect(evolucaoDaCarteira([papel], "2026-04-20")).toEqual([
      { mes: "2026-01", data: "2026-01-31", aplicado: 200, patrimonio: 200, aportes: 200, resgates: 0, proventos: 0 },
      { mes: "2026-02", data: "2026-02-28", aplicado: 200, patrimonio: 200, aportes: 0, resgates: 0, proventos: 0 },
      { mes: "2026-03", data: "2026-03-31", aplicado: 200, patrimonio: 250, aportes: 0, resgates: 0, proventos: 0 },
      { mes: "2026-04", data: "2026-04-20", aplicado: 100, patrimonio: 150, aportes: 0, resgates: 149, proventos: 0 },
    ]);
  });

  it("sem operação nenhuma, não há mês pra mostrar", () => {
    expect(evolucaoDaCarteira([inv({ classe: "acao", codigo: "ABCD3" })], hoje)).toEqual([]);
  });
});

describe("o balanço de um período", () => {
  const hoje = "2026-11-27";
  // valia R$ 1.100 em 30/09, R$ 950 em 31/10, e pagou R$ 20 em outubro: prejuízo de R$ 130
  const acao = inv({
    classe: "acao",
    codigo: "ABCD3",
    lancamentos: [l({ tipo: "compra", data: "2026-09-10", quantidade: 100, preco: 10 }), l({ tipo: "provento", data: "2026-10-15", valor: 20 })],
    cotacoes: [
      { data: "2026-09-30", valor: 11 },
      { data: "2026-10-31", valor: 9.5 },
    ],
  });
  // começou dentro de outubro
  const cdb = inv({
    classe: "renda_fixa",
    subtipo: "cdb",
    indexador: "prefixado",
    taxa: 0.12,
    lancamentos: [l({ tipo: "compra", data: "2026-10-05", valor: 1000 })],
  });
  // sem preço novo desde a compra: só o provento conta
  const parada = inv({
    classe: "fii",
    codigo: "ABCD11",
    lancamentos: [l({ tipo: "compra", data: "2026-08-03", quantidade: 10, preco: 100 }), l({ tipo: "provento", data: "2026-10-10", valor: 8 })],
  });
  // vendida em junho: não aparece em outubro
  const vendida = inv({
    classe: "acao",
    codigo: "WXYZ3",
    lancamentos: [l({ tipo: "compra", data: "2026-05-04", quantidade: 10, preco: 20 }), l({ tipo: "venda", data: "2026-06-01", quantidade: 10, preco: 25 })],
  });
  const todos = [acao, cdb, parada, vendida];

  it("começou com, terminou com, e o lucro ou prejuízo de cada um", () => {
    const b = balancoDoPeriodo(todos, "2026-10-01", "2026-10-31");
    const finalCdb = centavo(1000 * 1.12 ** (diasUteisEntre("2026-10-05", "2026-10-31") / 252));
    expect(b.diaInicial).toBe("2026-09-30");
    expect(b.itens.map((i) => i.investimento.id)).toEqual([acao.id, cdb.id, parada.id]);
    expect(b.itens[0]).toMatchObject({ inicial: 1100, final: 950, aportes: 0, proventos: 20, resultado: -130, semPrecoNovo: false });
    expect(b.itens[0]!.resultadoPct).toBeCloseTo(-130 / 1100, 10);
    expect(b.itens[1]).toMatchObject({ inicial: 0, aportes: 1000, final: finalCdb, resultado: centavo(finalCdb - 1000), semPrecoNovo: false });
    expect(b.itens[2]).toMatchObject({ inicial: 1000, final: 1000, proventos: 8, resultado: 8, semPrecoNovo: true });
    expect(b).toMatchObject({ inicial: 2100, final: centavo(950 + finalCdb + 1000), aportes: 1000, resgates: 0, proventos: 28 });
    expect(b.resultado).toBeCloseTo(-130 + (finalCdb - 1000) + 8, 2);
    // a valorização é o resultado sem os proventos, que saíram pra conta
    expect(b.valorizacao).toBeCloseTo(b.resultado - 28, 2);
    expect(b.resultadoPct).toBeCloseTo(b.resultado / 3100, 10);
  });

  it("um mês bate com a evolução mês a mês: o mesmo começo, o mesmo fim e o mesmo movimento", () => {
    const evolucao = evolucaoDaCarteira(todos, hoje);
    for (const [antes, mes, de, ate] of [
      ["2026-09", "2026-10", "2026-10-01", "2026-10-31"],
      ["2026-10", "2026-11", "2026-11-01", hoje],
      ["2026-05", "2026-06", "2026-06-01", "2026-06-30"],
    ] as const) {
      const m = evolucao.find((e) => e.mes === mes)!;
      const b = balancoDoPeriodo(todos, de, ate);
      expect(b.inicial, mes).toBe(evolucao.find((e) => e.mes === antes)!.patrimonio);
      expect(b.final, mes).toBe(m.patrimonio);
      expect([b.aportes, b.resgates, b.proventos], mes).toEqual([m.aportes, m.resgates, m.proventos]);
    }
  });

  it("a venda no período entra no lucro, e a soma dos investimentos fecha com o total", () => {
    const junho = balancoDoPeriodo(todos, "2026-06-01", "2026-06-30");
    const venda = junho.itens.find((i) => i.investimento.id === vendida.id)!;
    // valia 10 × R$ 20 em 31/05, vendeu por R$ 250
    expect(venda).toMatchObject({ inicial: 200, resgates: 250, final: 0, resultado: 50, semPrecoNovo: false });
    const ano = balancoDoPeriodo(todos, "2026-01-01", hoje);
    expect(ano.inicial).toBe(0);
    expect(ano.itens.reduce((s, i) => s + i.resultado, 0)).toBeCloseTo(ano.resultado, 1);
    // no ano, o resultado é o ganho total de tudo o que entrou nele
    expect(ano.resultado).toBeCloseTo(resumoDaCarteira(todos, hoje).resultado, 1);
  });

  it("nada antes do primeiro investimento", () => {
    const b = balancoDoPeriodo(todos, "2026-01-01", "2026-01-31");
    expect(b).toMatchObject({ inicial: 0, final: 0, resultado: 0, resultadoPct: null, itens: [] });
  });
});

describe("desde quando precisa dos índices", () => {
  it("a data mais antiga dos títulos por CDI, Selic ou IPCA; prefixado e cotas não contam", () => {
    const cdb = inv({ classe: "renda_fixa", subtipo: "cdb", indexador: "cdi", taxa: 1, lancamentos: [l({ tipo: "compra", data: "2025-03-10", valor: 1 })] });
    const ipca = inv({
      classe: "tesouro",
      subtipo: "ipca",
      indexador: "ipca",
      taxa: 0.06,
      lancamentos: [l({ tipo: "compra", data: "2025-06-01", valor: 1 })],
      cotacoes: [{ data: "2024-12-31", valor: 1 }],
    });
    const pre = inv({ classe: "renda_fixa", subtipo: "cdb", indexador: "prefixado", taxa: 0.1, lancamentos: [l({ tipo: "compra", data: "2020-01-02", valor: 1 })] });
    const acao = inv({ classe: "acao", codigo: "ABCD3", lancamentos: [l({ tipo: "compra", data: "2019-01-02", quantidade: 1, preco: 1 })] });
    expect(inicioDosIndices([cdb, ipca, pre, acao])).toBe("2024-12-31");
    expect(inicioDosIndices([pre, acao])).toBeNull();
  });
});

describe("pra mostrar", () => {
  it("porcentagens inteiras que fecham em 100", () => {
    expect(porcentagensInteiras([1, 1, 1])).toEqual([34, 33, 33]);
    expect(porcentagensInteiras([2, 1])).toEqual([67, 33]);
    expect(porcentagensInteiras([0, 0])).toEqual([0, 0]);
    for (const valores of [[3.3, 7.1, 9.9, 0.2], [1000, 1, 1], [5, 5, 5, 5, 5, 5, 5]]) {
      expect(porcentagensInteiras(valores).reduce((s, v) => s + v, 0)).toBe(100);
    }
  });

  it("as maiores posições e o resto somado; sobrando uma só, ela entra no lugar do resto", () => {
    const av = (valor: number) => ({ valor }) as AvaliacaoInvestimento;
    const cinco = [100, 500, 300, 200, 400].map(av);
    const { maiores, resto } = maioresPosicoes(cinco, 3);
    expect(maiores.map((a) => a.valor)).toEqual([500, 400, 300]);
    expect(resto).toEqual({ valor: 300, investimentos: 2 });
    expect(maioresPosicoes(cinco.slice(0, 4), 3).maiores).toHaveLength(4);
  });
});
