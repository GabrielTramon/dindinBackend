/*
  GERADO a partir de dindinFrontend/src/domain/motor.test.ts — NÃO EDITE AQUI.
  Altere no frontend e rode `yarn motor:sync` no backend.
*/

import { describe, expect, it } from "vitest";
import { avaliarDividas, gerarPlano, simularQuitacao, taxaMensal } from "./motor";
import { RITMOS } from "./schema";
import type { Perfil } from "./types";
/** Açúcar dos testes: um gasto fixo único, pra cenários que só olham o total. */
const gastos = (valor: number) => (valor > 0 ? [{ categoria: "mercado", valor }] : []);


/*
  Teste de fumaça do motor. Cenários da persona (18–30, começando a trabalhar).
  A suíte completa com os 12 cenários do roteiro vive em cascata.test.ts.
*/

const base: Perfil = {
  rendaMensal: 2500,
  tipoRenda: "clt",
  idade: 22,
  moradia: "pais",
  custoMoradia: 0,
  gastosFixos: gastos(900),
  dividas: [],
  guardado: 0,
};

describe("taxaMensal", () => {
  it("converte 12% a.a. em ~0,95% a.m.", () => {
    expect(taxaMensal(0.12)).toBeCloseTo(0.009489, 5);
  });
});

describe("avaliarDividas", () => {
  it("classifica e ordena da mais cara pra mais barata", () => {
    const [primeira, segunda] = avaliarDividas([
      { tipo: "financiamento", saldo: 10000 },
      { tipo: "rotativo", saldo: 500 },
    ]);
    expect(primeira.tipo).toBe("rotativo");
    expect(primeira.classe).toBe("cara");
    expect(segunda.classe).toBe("media");
  });

  it("ignora dívida com saldo zero", () => {
    expect(avaliarDividas([{ tipo: "rotativo", saldo: 0 }])).toHaveLength(0);
  });
});

describe("simularQuitacao", () => {
  it("quita um rotativo pequeno em poucos meses", () => {
    const [d] = avaliarDividas([{ tipo: "rotativo", saldo: 2000 }]);
    const meses = simularQuitacao([d], 840);
    expect(meses).not.toBeNull();
    expect(meses!).toBeGreaterThan(0);
    expect(meses!).toBeLessThanOrEqual(6);
  });

  it("devolve null quando o aporte não cobre os juros", () => {
    const [d] = avaliarDividas([{ tipo: "rotativo", saldo: 20000 }]);
    expect(simularQuitacao([d], 100)).toBeNull();
  });
});

describe("gerarPlano — cascata", () => {
  it("mora com os pais, sem dívida, sem nada guardado → degrau 4: sem fôlego nem reserva na frente", () => {
    const p = gerarPlano(base);
    expect(p.modoCorte).toBe(false);
    expect(p.resumo.excedente).toBe(1600);
    expect(p.degrau).toBe(4);
    // equilibrado sem dívida: 20% do que sobra
    expect(p.aporte).toBe(320);
    expect(p.livre).toBe(1280);
    expect(p.alocacoes).toEqual([expect.objectContaining({ destino: "metas", valor: 320 })]);
    expect(p.decisao.titulo).toContain("meta");
  });

  it("rotativo → degrau 1, 100% do aporte na dívida", () => {
    const p = gerarPlano({
      ...base,
      rendaMensal: 3000,
      moradia: "aluguel",
      custoMoradia: 1000,
      gastosFixos: gastos(800),
      dividas: [{ tipo: "rotativo", saldo: 2000 }],
      guardado: 1000,
    });
    expect(p.degrau).toBe(1);
    // excedente 1.200; com dívida cara o equilibrado guarda 40%
    expect(p.aporte).toBe(480);
    expect(p.alocacoes).toHaveLength(1);
    expect(p.alocacoes[0].destino).toBe("divida_cara");
    expect(p.dividas.mesesParaQuitarCaras).not.toBeNull();
    expect(p.decisao.titulo).toContain("rotativo");
  });

  it("custos maiores que a renda → modo corte, aporte zero", () => {
    const p = gerarPlano({ ...base, rendaMensal: 1500, gastosFixos: gastos(1700) });
    expect(p.modoCorte).toBe(true);
    expect(p.aporte).toBe(0);
    expect(p.livre).toBe(0);
    expect(p.alocacoes).toHaveLength(0);
    expect(p.corte?.deficit).toBe(200);
    expect(p.corte?.metaCorte).toBe(350);
  });

  it("autônomo: a reserva sugerida é de 6 meses, e não segura o plano", () => {
    const p = gerarPlano({ ...base, tipoRenda: "pj", guardado: 5000 });
    expect(p.reservaSugerida).toEqual({ multiplicador: 6, alvo: 5400, foraDaMeta: 5000, coberta: false });
    expect(p.degrau).toBe(4);
  });

  it("só financiamento, sem nada guardado → degrau 3 (não espera reserva)", () => {
    const p = gerarPlano({
      ...base,
      dividas: [{ tipo: "financiamento", saldo: 15000, parcela: 500 }],
      guardado: 0,
    });
    expect(p.dividas.medias).toHaveLength(1);
    expect(p.dividas.caras).toHaveLength(0);
    expect(p.degrau).toBe(3);
    expect(p.alocacoes[0].destino).toBe("divida_media");
  });

  it("tudo resolvido → degrau 4, aporte vai pra metas", () => {
    const p = gerarPlano({ ...base, guardado: 10000 });
    expect(p.degrau).toBe(4);
    expect(p.alocacoes[0].destino).toBe("metas");
    expect(p.decisao.titulo).toContain("meta");
  });

  it("nenhum plano tem degrau 0 ou 2, nem dinheiro indo pra fôlego ou reserva", () => {
    const perfis: Perfil[] = [
      base,
      { ...base, guardado: 0, gastosFixos: [] },
      { ...base, tipoRenda: "informal", guardado: 100 },
      { ...base, tipoRenda: "pj", rendaMensal: 8000, guardado: 0 },
      { ...base, dividas: [{ tipo: "rotativo", saldo: 3000 }], guardado: 0 },
      { ...base, dividas: [{ tipo: "financiamento", saldo: 20000, parcela: 400 }], guardado: 0 },
      { ...base, dividas: [{ tipo: "emprestimo", saldo: 5000, parcela: 300 }], guardado: 50000 },
      { ...base, rendaMensal: 900 },
    ];
    for (const perfil of perfis) {
      for (const ritmo of RITMOS) {
        const p = gerarPlano({ ...perfil, ritmo });
        expect(p.degrau).not.toBe(0);
        expect(p.degrau).not.toBe(2);
        expect(p.alocacoes.map((a) => a.destino)).not.toContain("folego");
        expect(p.alocacoes.map((a) => a.destino)).not.toContain("reserva");
        expect("folego" in p).toBe(false);
        expect("reserva" in p).toBe(false);
      }
    }
  });
});

describe("gerarPlano — reserva sugerida", () => {
  it("CLT: 3 meses do custo total", () => {
    const p = gerarPlano({ ...base, guardado: 1000 });
    expect(p.reservaSugerida).toEqual({ multiplicador: 3, alvo: 2700, foraDaMeta: 1000, coberta: false });
  });

  it("PJ e informal: 6 meses", () => {
    for (const tipoRenda of ["pj", "informal"] as const) {
      const p = gerarPlano({ ...base, tipoRenda });
      expect(p.reservaSugerida.multiplicador).toBe(6);
      expect(p.reservaSugerida.alvo).toBe(6 * p.resumo.custoTotal);
    }
  });

  it("o alvo conta a moradia e as parcelas (o custo total)", () => {
    const p = gerarPlano({
      ...base,
      moradia: "aluguel",
      custoMoradia: 700,
      dividas: [{ tipo: "financiamento", saldo: 10000, parcela: 400 }],
    });
    expect(p.resumo.custoTotal).toBe(2000);
    expect(p.reservaSugerida.alvo).toBe(6000);
  });

  it("coberta quando o que está fora da meta chega no alvo", () => {
    expect(gerarPlano({ ...base, guardado: 2700 }).reservaSugerida.coberta).toBe(true);
    expect(gerarPlano({ ...base, guardado: 2699 }).reservaSugerida.coberta).toBe(false);
  });

  it("o que foi pra meta não conta como fora dela", () => {
    const p = gerarPlano({
      ...base,
      guardado: 5000,
      meta: { tipo: "viagem", valorAlvo: 10000, guardados: [{ id: "a", nome: "Já guardado", valor: 4000 }] },
    });
    expect(p.guardadoNaMeta).toBe(4000);
    expect(p.reservaSugerida.foraDaMeta).toBe(1000);
    expect(p.reservaSugerida.coberta).toBe(false);
  });

  it("é só sugestão: guardar mais ou menos não muda o degrau nem o aporte", () => {
    const sem = gerarPlano({ ...base, guardado: 0 });
    const com = gerarPlano({ ...base, guardado: 100000 });
    expect(com.degrau).toBe(sem.degrau);
    expect(com.aporte).toBe(sem.aporte);
    expect(com.reservaSugerida.coberta).toBe(true);
  });
});

describe("gerarPlano — ritmo", () => {
  it("muda o tamanho do passo, não a ordem da cascata", () => {
    // excedente 1600 no degrau 4: 10%, 20% e 30%
    const porRitmo = RITMOS.map((ritmo) => gerarPlano({ ...base, ritmo }));
    expect(porRitmo.map((p) => p.aporte)).toEqual([160, 320, 480]);
    expect(porRitmo.map((p) => p.livre)).toEqual([1440, 1280, 1120]);
    for (const p of porRitmo) {
      expect(p.degrau).toBe(4);
      expect(p.alocacoes[0].destino).toBe("metas");
      expect(p.piso.mordeu).toBe(false);
    }
  });

  it("perfil sem ritmo é o equilibrado", () => {
    const p = gerarPlano(base);
    expect(p.ritmo).toBe("equilibrado");
    expect(p.aporte).toBe(320);
  });

  it("com dívida cara o ritmo guarda o dobro: equilibrado 40% contra 20% sem dívida", () => {
    // excedente 1.600 nos dois: o rotativo não tem parcela informada
    const comCara = gerarPlano({ ...base, dividas: [{ tipo: "rotativo", saldo: 3000 }] });
    const semDivida = gerarPlano(base);
    expect(comCara.resumo.excedente).toBe(1600);
    expect(comCara.degrau).toBe(1);
    expect(comCara.aporte).toBe(640);
    expect(semDivida.degrau).toBe(4);
    expect(semDivida.aporte).toBe(320);
  });

  it("a tabela por ritmo: 20/40/60% no degrau 1, 10/20/30% no 4", () => {
    const degrau1 = RITMOS.map((ritmo) => gerarPlano({ ...base, ritmo, dividas: [{ tipo: "rotativo", saldo: 3000 }] }));
    const degrau4 = RITMOS.map((ritmo) => gerarPlano({ ...base, ritmo }));
    expect(degrau1.map((p) => p.aporte)).toEqual([320, 640, 960]);
    expect(degrau4.map((p) => p.aporte)).toEqual([160, 320, 480]);
  });

  it("o piso segura o acelerado: nunca menos de 10% da renda livre", () => {
    // renda 3.000, excedente 400: o acelerado pediria 120 (30%), mas só cabe 400 − 300 = 100
    const apertado = { ...base, rendaMensal: 3000, gastosFixos: gastos(2600) };
    const acelerado = gerarPlano({ ...apertado, ritmo: "acelerado" });
    expect(acelerado.piso).toEqual({ sugerido: 120, teto: 100, mordeu: true });
    expect(acelerado.aporte).toBe(100);
    expect(acelerado.livre).toBe(300);
    // o equilibrado (80) fica abaixo do teto: o piso não morde
    const equilibrado = gerarPlano({ ...apertado, ritmo: "equilibrado" });
    expect(equilibrado.aporte).toBe(80);
    expect(equilibrado.piso.mordeu).toBe(false);
  });

  it("no degrau 1 o piso também segura o acelerado (60% passaria da margem)", () => {
    // renda 3.000, excedente 600: o acelerado pediria 360, o teto é max(600 − 300, 40% × 600) = 300
    const p = gerarPlano({
      ...base,
      rendaMensal: 3000,
      gastosFixos: gastos(2400),
      dividas: [{ tipo: "rotativo", saldo: 3000 }],
      ritmo: "acelerado",
    });
    expect(p.degrau).toBe(1);
    expect(p.piso).toEqual({ sugerido: 360, teto: 300, mordeu: true });
    expect(p.aporte).toBe(300);
  });
});
