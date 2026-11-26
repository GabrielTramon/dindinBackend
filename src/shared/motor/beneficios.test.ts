/*
  GERADO a partir de dindinFrontend/src/domain/beneficios.test.ts — NÃO EDITE AQUI.
  Altere no frontend e rode `yarn motor:sync` no backend.
*/

import { describe, expect, it } from "vitest";
import {
  aplicarBeneficios,
  beneficiosSemGasto,
  descontoDoValeTransporte,
  nomeDoBeneficio,
  quemPaga,
  siglaDoVale,
  tiposDeVale,
  valorDoBeneficio,
} from "./beneficios";
import { gerarPlano } from "./motor";
import { brutoParaLiquido } from "./renda";
import { validarPerfil } from "./schema";
import type { Perfil } from "./types";

/*
  Vale não é dinheiro na conta: entra no plano só até o valor dos gastos fixos
  que ele paga. O resto fica no cartão e nunca vira reserva.
*/

const base: Perfil = {
  rendaMensal: 2500,
  tipoRenda: "clt",
  idade: 22,
  moradia: "pais",
  custoMoradia: 0,
  gastosFixos: [
    { categoria: "mercado", valor: 300 },
    { categoria: "transporte_publico", valor: 200 },
    { categoria: "internet", valor: 100 },
  ],
  dividas: [],
  guardado: 0,
};

describe("aplicarBeneficios", () => {
  it("sem vale, nada muda", () => {
    const nada = { total: 0, pagaGastos: 0, semUso: 0, pagamentos: [] };
    expect(aplicarBeneficios(undefined, base.gastosFixos)).toEqual(nada);
    expect(aplicarBeneficios([], base.gastosFixos)).toEqual(nada);
  });

  it("o vale paga até o valor do gasto: R$ 800 de VR com R$ 300 de mercado pagam 300", () => {
    expect(aplicarBeneficios([{ tipo: "refeicao", valor: 800 }], base.gastosFixos)).toEqual({
      total: 800,
      pagaGastos: 300,
      semUso: 500,
      pagamentos: [{ indice: 0, tipo: "refeicao", valor: 300 }],
    });
  });

  it("VR não paga internet nem transporte", () => {
    const gastos = [
      { categoria: "internet", valor: 100 },
      { categoria: "transporte_publico", valor: 200 },
    ];
    expect(aplicarBeneficios([{ tipo: "refeicao", valor: 500 }], gastos).pagaGastos).toBe(0);
  });

  it("VR e VA pagam comida juntos: cada um começa pelo seu e cobre o outro", () => {
    const gastos = [
      { categoria: "refeicao", valor: 300 },
      { categoria: "mercado", valor: 600 },
    ];
    // VR 500 paga a refeição (300) e 200 de mercado; VA 400 paga os outros 400 do mercado
    const r = aplicarBeneficios(
      [
        { tipo: "alimentacao", valor: 400 },
        { tipo: "refeicao", valor: 500 },
      ],
      gastos,
    );
    expect(r).toEqual({
      total: 900,
      pagaGastos: 900,
      semUso: 0,
      pagamentos: [
        { indice: 0, tipo: "refeicao", valor: 300 },
        { indice: 1, tipo: "refeicao", valor: 200 },
        { indice: 1, tipo: "alimentacao", valor: 400 },
      ],
    });
  });

  it("VT paga transporte público e, se sobrar, combustível", () => {
    const gastos = [
      { categoria: "combustivel", valor: 150 },
      { categoria: "transporte_publico", valor: 100 },
      { categoria: "mercado", valor: 400 },
    ];
    expect(aplicarBeneficios([{ tipo: "transporte", valor: 300 }], gastos)).toEqual({
      total: 300,
      pagaGastos: 250,
      semUso: 50,
      pagamentos: [
        { indice: 1, tipo: "transporte", valor: 100 },
        { indice: 0, tipo: "transporte", valor: 150 },
      ],
    });
  });

  it("'outro' paga só o que os vales de antes não pagaram, qualquer que seja a ordem da lista", () => {
    const beneficios = [
      { tipo: "outro" as const, nome: "Home office", valor: 1000 },
      { tipo: "refeicao" as const, valor: 250 },
    ];
    // o VR paga 250 do mercado; o outro paga os 50 que faltam do mercado + transporte + internet
    expect(aplicarBeneficios(beneficios, base.gastosFixos)).toEqual({
      total: 1250,
      pagaGastos: 600,
      semUso: 650,
      pagamentos: [
        { indice: 0, tipo: "refeicao", valor: 250 },
        { indice: 0, tipo: "outro", valor: 50 },
        { indice: 1, tipo: "outro", valor: 200 },
        { indice: 2, tipo: "outro", valor: 100 },
      ],
    });
  });

  it("vale estranho (negativo, NaN, zero) conta como nada", () => {
    const r = aplicarBeneficios(
      [
        { tipo: "refeicao", valor: -300 },
        { tipo: "alimentacao", valor: Number.NaN },
        { tipo: "transporte", valor: 0 },
      ],
      base.gastosFixos,
    );
    expect(r).toEqual({ total: 0, pagaGastos: 0, semUso: 0, pagamentos: [] });
  });

  it("dois vales do mesmo tipo somam", () => {
    expect(
      valorDoBeneficio(
        [
          { tipo: "transporte", valor: 120 },
          { tipo: "transporte", valor: 80 },
          { tipo: "refeicao", valor: 500 },
        ],
        "transporte",
      ),
    ).toBe(200);
  });
});

describe("pago com: a escolha da pessoa em cada gasto", () => {
  it("o gasto marcado com um vale é pago por ele, mesmo fora do que o vale paga sozinho", () => {
    // VR não paga internet no automático; marcada "pago com VR", paga
    const gastos = [
      { categoria: "internet", valor: 100, pagoCom: "refeicao" as const },
      { categoria: "transporte_publico", valor: 200 },
    ];
    const r = aplicarBeneficios([{ tipo: "refeicao", valor: 500 }], gastos);
    expect(r).toEqual({
      total: 500,
      pagaGastos: 100,
      semUso: 400,
      pagamentos: [{ indice: 0, tipo: "refeicao", valor: 100 }],
    });
  });

  it("a escolha vem antes do automático: o vale paga primeiro o gasto marcado", () => {
    // VR 400: paga a academia marcada (150) e só então o mercado sem escolha (250 de 300)
    const gastos = [
      { categoria: "mercado", valor: 300 },
      { categoria: "academia", valor: 150, pagoCom: "refeicao" as const },
    ];
    const r = aplicarBeneficios([{ tipo: "refeicao", valor: 400 }], gastos);
    expect(r.pagaGastos).toBe(400);
    expect(r.pagamentos).toEqual([
      { indice: 1, tipo: "refeicao", valor: 150 },
      { indice: 0, tipo: "refeicao", valor: 250 },
    ]);
  });

  it("o vale marcado paga só até o saldo dele", () => {
    const gastos = [{ categoria: "outro", nome: "Escola", valor: 900, pagoCom: "outro" as const }];
    const vales = [{ tipo: "outro" as const, nome: "Auxílio creche", valor: 600 }];
    const r = aplicarBeneficios(vales, gastos);
    expect(r).toEqual({
      total: 600,
      pagaGastos: 600,
      semUso: 0,
      pagamentos: [{ indice: 0, tipo: "outro", valor: 600 }],
    });
  });

  it("'salário' tira o gasto do automático: nenhum vale encosta nele", () => {
    const gastos = [
      { categoria: "mercado", valor: 300, pagoCom: "salario" as const },
      { categoria: "refeicao", valor: 200 },
    ];
    const r = aplicarBeneficios([{ tipo: "refeicao", valor: 800 }], gastos);
    expect(r).toEqual({
      total: 800,
      pagaGastos: 200,
      semUso: 600,
      pagamentos: [{ indice: 1, tipo: "refeicao", valor: 200 }],
    });
  });

  it("marcado com um vale que a pessoa não tem: não paga nada (fica no salário)", () => {
    const gastos = [{ categoria: "transporte_publico", valor: 200, pagoCom: "transporte" as const }];
    const r = aplicarBeneficios([{ tipo: "refeicao", valor: 500 }], gastos);
    expect(r).toEqual({ total: 500, pagaGastos: 0, semUso: 500, pagamentos: [] });
  });

  it("o plano soma no excedente o que o vale marcado paga", () => {
    const comVale = { ...base, beneficios: [{ tipo: "refeicao" as const, valor: 500 }] };
    const automatico = gerarPlano(comVale);
    const marcado = gerarPlano({
      ...comVale,
      gastosFixos: base.gastosFixos.map((g) => (g.categoria === "internet" ? { ...g, pagoCom: "refeicao" as const } : g)),
    });
    // automático: o VR paga os 300 do mercado; marcado: a internet (100) primeiro, depois os 300 do mercado
    expect(automatico.resumo.beneficios).toBe(300);
    expect(marcado.resumo.beneficios).toBe(400);
    expect(marcado.resumo.excedente).toBe(automatico.resumo.excedente + 100);
    expect(marcado.resumo.custoTotal).toBe(automatico.resumo.custoTotal);
  });
});

describe("quemPaga", () => {
  const vales = [
    { tipo: "refeicao" as const, valor: 500 },
    { tipo: "alimentacao" as const, valor: 200 },
  ];
  const gastos = [
    { categoria: "mercado", valor: 600 },
    { categoria: "internet", valor: 100, pagoCom: "alimentacao" as const },
    { categoria: "refeicao", valor: 150, pagoCom: "salario" as const },
    { categoria: "academia", valor: 90 },
    { categoria: "celular", valor: 50, pagoCom: "transporte" as const },
  ];
  const { pagamentos } = aplicarBeneficios(vales, gastos);

  it("a escolha da pessoa, quando o vale dela existe", () => {
    expect(quemPaga(gastos[1], 1, vales, pagamentos)).toBe("alimentacao");
    expect(quemPaga(gastos[2], 2, vales, pagamentos)).toBe("salario");
  });

  it("um vale escolhido que ela não tem vira salário", () => {
    expect(quemPaga(gastos[4], 4, vales, pagamentos)).toBe("salario");
  });

  it("sem escolha: o vale que mais paga o gasto no automático", () => {
    // mercado 600: o VR paga 500 (a refeição está no salário), o VA os 100 que sobraram da internet
    expect(pagamentos.filter((p) => p.indice === 0)).toEqual([
      { indice: 0, tipo: "refeicao", valor: 500 },
      { indice: 0, tipo: "alimentacao", valor: 100 },
    ]);
    expect(quemPaga(gastos[0], 0, vales, pagamentos)).toBe("refeicao");
  });

  it("sem escolha e sem vale pagando: o salário", () => {
    expect(quemPaga(gastos[3], 3, vales, pagamentos)).toBe("salario");
  });
});

describe("tiposDeVale e siglaDoVale", () => {
  it("os tipos com valor, na ordem do catálogo, sem repetir", () => {
    expect(
      tiposDeVale([
        { tipo: "transporte", valor: 100 },
        { tipo: "outro", valor: 50 },
        { tipo: "refeicao", valor: 0 },
        { tipo: "transporte", valor: 80 },
        { tipo: "alimentacao", valor: 300 },
      ]),
    ).toEqual(["alimentacao", "transporte", "outro"]);
    expect(tiposDeVale(undefined)).toEqual([]);
  });

  it("VR, VA, VT e o nome que a pessoa deu ao 'outro'", () => {
    expect(siglaDoVale("refeicao")).toBe("VR");
    expect(siglaDoVale("alimentacao")).toBe("VA");
    expect(siglaDoVale("transporte")).toBe("VT");
    expect(siglaDoVale("outro", [{ tipo: "outro", nome: "Home office" }])).toBe("Home office");
    expect(siglaDoVale("outro")).toBe("Outro vale");
  });
});

describe("beneficiosSemGasto", () => {
  const vr = [{ tipo: "refeicao" as const, valor: 500 }];

  it("o VR sem comida na lista não acha gasto", () => {
    expect(beneficiosSemGasto(vr, [{ categoria: "internet" }]).map((b) => b.tipo)).toEqual(["refeicao"]);
    expect(beneficiosSemGasto(vr, [{ categoria: "mercado" }])).toEqual([]);
  });

  it("um gasto marcado com o vale conta como gasto dele", () => {
    expect(beneficiosSemGasto(vr, [{ categoria: "internet", pagoCom: "refeicao" }])).toEqual([]);
  });

  it("o mercado marcado 'salário' não conta pro VR", () => {
    expect(beneficiosSemGasto(vr, [{ categoria: "mercado", pagoCom: "salario" }]).map((b) => b.tipo)).toEqual([
      "refeicao",
    ]);
  });

  it("o mercado marcado com outro vale também não conta pro VR", () => {
    const vales = [...vr, { tipo: "alimentacao" as const, valor: 300 }];
    expect(beneficiosSemGasto(vales, [{ categoria: "mercado", pagoCom: "alimentacao" }]).map((b) => b.tipo)).toEqual([
      "refeicao",
    ]);
  });
});

describe("os vales no plano", () => {
  it("a parte que paga gasto soma no excedente; o custo continua cheio", () => {
    const sem = gerarPlano(base);
    const com = gerarPlano({ ...base, beneficios: [{ tipo: "refeicao", valor: 800 }] });
    expect(com.resumo.custoTotal).toBe(sem.resumo.custoTotal);
    expect(com.resumo.beneficios).toBe(300);
    expect(com.resumo.excedente).toBe(sem.resumo.excedente + 300);
    expect(com.beneficios).toMatchObject({ total: 800, pagaGastos: 300, semUso: 500 });
  });

  it("a reserva é medida pelo custo cheio: quem perde o emprego perde o vale junto", () => {
    const sem = gerarPlano(base);
    const com = gerarPlano({ ...base, beneficios: [{ tipo: "refeicao", valor: 300 }] });
    // a reserva sugerida: 3 meses (CLT) do custo cheio de R$ 600, com ou sem vale
    expect(com.reservaSugerida.alvo).toBe(sem.reservaSugerida.alvo);
    expect(com.reservaSugerida.alvo).toBe(1800);
  });

  it("o que fica no cartão nunca vira aporte", () => {
    // sem gasto de comida na lista, o VR não paga nada: o plano é o mesmo de sem vale
    const semComida = { ...base, gastosFixos: [{ categoria: "internet", valor: 100 }] };
    const sem = gerarPlano(semComida);
    const com = gerarPlano({ ...semComida, beneficios: [{ tipo: "refeicao", valor: 1000 }] });
    expect(com.aporte).toBe(sem.aporte);
    expect(com.resumo.excedente).toBe(sem.resumo.excedente);
    expect(com.beneficios.semUso).toBe(1000);
  });

  it("vale que paga gasto pode tirar o plano do modo corte", () => {
    const apertado = { ...base, rendaMensal: 550 };
    expect(gerarPlano(apertado).modoCorte).toBe(true);
    const comVale = gerarPlano({
      ...apertado,
      beneficios: [
        { tipo: "alimentacao", valor: 300 },
        { tipo: "transporte", valor: 200 },
      ],
    });
    expect(comVale.modoCorte).toBe(false);
    expect(comVale.resumo.excedente).toBe(450);
  });
});

describe("desconto do vale-transporte", () => {
  it("é 6% do bruto, nunca mais que o próprio vale", () => {
    expect(descontoDoValeTransporte(3000, 400)).toBe(180);
    expect(descontoDoValeTransporte(3000, 100)).toBe(100);
    expect(descontoDoValeTransporte(0, 100)).toBe(0);
    expect(descontoDoValeTransporte(3000, Number.NaN)).toBe(0);
  });

  it("sai do líquido de quem informou o VT, sem mexer em INSS e IRRF", () => {
    const sem = brutoParaLiquido(3000);
    const com = brutoParaLiquido(3000, {}, { valeTransporte: 400 });
    expect(com.inss).toBe(sem.inss);
    expect(com.irrf).toBe(sem.irrf);
    expect(com.valeTransporte).toBe(180);
    expect(com.liquido).toBe(Math.round((sem.liquido - 180) * 100) / 100);
  });

  it("sem VT, o holerite tem a forma de sempre (sem a chave)", () => {
    expect("valeTransporte" in brutoParaLiquido(3000)).toBe(false);
    expect("valeTransporte" in brutoParaLiquido(3000, {}, { valeTransporte: 0 })).toBe(false);
  });
});

describe("schema dos vales", () => {
  const perfil = (beneficios: unknown) => validarPerfil({ ...base, beneficios });

  it("aceita os vales do catálogo e o 'outro' com nome", () => {
    expect(
      perfil([
        { tipo: "refeicao", valor: 600 },
        { tipo: "outro", nome: "Home office", valor: 100 },
      ]).ok,
    ).toBe(true);
  });

  it("'outro' sem nome, valor zero e tipo desconhecido não passam", () => {
    expect(perfil([{ tipo: "outro", valor: 100 }]).ok).toBe(false);
    expect(perfil([{ tipo: "outro", nome: "   ", valor: 100 }]).ok).toBe(false);
    expect(perfil([{ tipo: "refeicao", valor: 0 }]).ok).toBe(false);
    expect(perfil([{ tipo: "gympass", valor: 100 }]).ok).toBe(false);
  });

  it("perfil sem vale continua valendo (campo opcional, sem default)", () => {
    const r = validarPerfil(base);
    expect(r.ok).toBe(true);
    if (r.ok) expect("beneficios" in r.perfil).toBe(false);
  });
});

describe("nomeDoBeneficio", () => {
  it("usa o nome do catálogo, ou o que a pessoa deu ao 'outro'", () => {
    expect(nomeDoBeneficio({ tipo: "transporte" })).toBe("Vale-transporte");
    expect(nomeDoBeneficio({ tipo: "outro", nome: " Auxílio creche " })).toBe("Auxílio creche");
    expect(nomeDoBeneficio({ tipo: "outro", nome: "" })).toBe("Outro benefício");
  });
});
