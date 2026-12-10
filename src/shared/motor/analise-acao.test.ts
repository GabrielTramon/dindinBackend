/*
  GERADO a partir de dindinFrontend/src/domain/analise-acao.test.ts — NÃO EDITE AQUI.
  Altere no frontend e rode `yarn motor:sync` no backend.
*/

import { describe, expect, it } from "vitest";
import {
  analisarAcao,
  conferirEntrada,
  fatorDosFundamentos,
  inteirosQueSomam,
  juroReal,
  lucroNaNota,
  motivoSemLucro,
  pontosDaDivida,
  PERIODOS_DE_ANOS,
  PERIODOS_DO_PRECO,
  REGUA,
  pontosDaTendencia,
  pontosDoDesconto,
  pontosDoDY,
  pontosDoPL,
  pontosDoROE,
  posicaoNaFaixa,
  reguaDaVez,
  vereditoDaNota,
  type EntradaAnalise,
  type HistoricoDoLucro,
} from "./analise-acao";

/** ABCD3 (de mentira), foco em dividendos: o primeiro exemplo do plano */
const ABCD3: EntradaAnalise = {
  objetivo: "dividendos",
  bancoOuSeguradora: false,
  periodo: "1a",
  precoAtual: 22,
  minima: 20,
  maxima: 30,
  pl: 8,
  roe: 18,
  dividaEbitda: 1.8,
  dy: 7,
};

/** EFGH (de mentira), foco em valorização/EUA: empresa boa, mas cara e perto da máxima */
const EFGH: EntradaAnalise = {
  objetivo: "valorizacao",
  bancoOuSeguradora: false,
  periodo: "1a",
  precoAtual: 180,
  minima: 120,
  maxima: 200,
  valorizacao: 12,
  pl: 30,
  roe: 25,
  dividaEbitda: 0.5,
};

describe("P/L", () => {
  it.each([
    [-3, 0],
    [0, 0],
    [3, 20],
    [5, 25],
    [10, 25],
    [15, 25],
    [20, 20],
    [30, 10],
    [40, 0],
    [80, 0],
  ])("P/L %s vale %s", (pl, pontos) => {
    expect(pontosDoPL(pl)).toBeCloseTo(pontos, 9);
  });
});

describe("ROE", () => {
  it.each([
    [-5, 0],
    [0, 0],
    [9, 15],
    [15, 25],
    [50, 25],
  ])("ROE %s%% vale %s", (roe, pontos) => {
    expect(pontosDoROE(roe)).toBeCloseTo(pontos, 9);
  });
});

describe("a renda fixa na régua (CDI e juro real)", () => {
  it.each([
    [-5, 0],
    [0, 0],
    [6.825, 6.25], // metade do CDI: um quarto do pilar
    [13.65, 12.5], // igual ao CDI: metade
    [16.15, 18.75], // meio caminho do prêmio
    [18.65, 25], // CDI + 5: cheio
    [40, 25],
  ])("com CDI de 13,65%%, ROE %s%% vale %s", (roe, pontos) => {
    expect(pontosDoROE(roe, 13.65)).toBeCloseTo(pontos, 9);
  });

  it("sem CDI (ou com CDI zero), o ROE volta pra régua fixa de 15%", () => {
    expect(pontosDoROE(9)).toBeCloseTo(15, 9);
    expect(pontosDoROE(9, 0)).toBeCloseTo(15, 9);
  });

  it("juro real: o CDI descontada a inflação, composto (não a subtração)", () => {
    expect(juroReal(13.65, 4.63)).toBeCloseTo(8.62085, 4);
    expect(juroReal(10, 0)).toBeCloseTo(10, 9);
    expect(juroReal(4, 5)).toBeLessThan(0);
  });

  it("o DY é medido pelo juro real quando há CDI e inflação", () => {
    expect(pontosDoDY(4.3104, 8.6208)).toBeCloseTo(6.25, 9);
    expect(pontosDoDY(9, 8.6208)).toBeCloseTo(12.5, 9);
    // sem régua informada, a fixa de 6%
    expect(pontosDoDY(3)).toBeCloseTo(6.25, 9);
  });

  it("reguaDaVez: a renda fixa quando dá, a régua fixa quando falta", () => {
    expect(reguaDaVez({ cdi: 13.65, ipca: 4.63 })).toEqual({
      cdi: 13.65,
      roeCheioEm: 18.65,
      juroReal: expect.closeTo(8.62085, 4),
      dyCheioEm: expect.closeTo(8.62085, 4),
    });
    expect(reguaDaVez({})).toEqual({ cdi: null, roeCheioEm: 15, juroReal: null, dyCheioEm: 6 });
    // só o CDI: o ROE usa ele, o DY volta pra fixa
    expect(reguaDaVez({ cdi: 13.65 })).toEqual({ cdi: 13.65, roeCheioEm: 18.65, juroReal: null, dyCheioEm: 6 });
    // inflação acima do CDI: sem juro real pra comparar, o DY volta pra fixa
    expect(reguaDaVez({ cdi: 4, ipca: 5 })).toMatchObject({ juroReal: null, dyCheioEm: 6 });
  });

  it("analisarAcao usa a régua da vez: ROE abaixo do CDI e DY abaixo do juro real pesam mais", () => {
    const fixa = analisarAcao(ABCD3)!;
    const hoje = analisarAcao({ ...ABCD3, cdi: 13.65, ipca: 4.63 })!;
    // ROE 18%: cheio na régua fixa; com CDI de 13,65%, 12,5 + 12,5 × 4,35/5
    expect(fixa.pilares[2].pontos).toBe(25);
    expect(hoje.pilares[2].pontos).toBeCloseTo(12.5 + 12.5 * (4.35 / 5), 9);
    // DY 7%: cheio na fixa; abaixo do juro real de 8,62%
    expect(fixa.saude[1].pontos).toBe(12.5);
    expect(hoje.saude[1].pontos).toBeCloseTo(12.5 * (7 / juroReal(13.65, 4.63)), 9);
    expect(hoje.nota).toBeLessThan(fixa.nota);
    expect(hoje.regua).toMatchObject({ cdi: 13.65, roeCheioEm: 18.65 });
  });

  it("CDI zero ou negativo é erro de campo; vazio só volta a régua fixa", () => {
    expect(conferirEntrada({ ...ABCD3, cdi: 0 }).erros).toEqual({ cdi: "Precisa ser maior que zero." });
    expect(analisarAcao({ ...ABCD3, cdi: -1 })).toBeNull();
    expect(conferirEntrada({ ...ABCD3, cdi: undefined, ipca: undefined }).erros).toEqual({});
  });
});

/** lucros em bilhões, do ano `de` em diante, e os 12 meses até `ate` */
function historico(de: number, lucros: number[], doze?: { ate: string; lucro: number }): HistoricoDoLucro {
  return {
    anos: lucros.map((l, i) => ({ ano: de + i, lucro: l * 1e9 })),
    ultimos12Meses: doze ? { ate: doze.ate, lucro: doze.lucro * 1e9 } : null,
  };
}

describe("o lucro ao longo dos anos", () => {
  it("agora são os 12 meses que vão além do último ano; a média, os 5 anos fechados antes", () => {
    // o caso do BBAS3 em 10/12/2026: 14,1 bi contra a média de 25,7 bi
    const l = lucroNaNota(historico(2020, [13.3, 19.7, 29.8, 33.2, 29.2, 16.8], { ate: "2026-09-30", lucro: 14.1 }))!;
    expect(l.agora).toEqual({ ano: 2026, ate: "2026-09-30", lucro: 14.1e9 });
    expect(l.base.map((a) => a.ano)).toEqual([2021, 2022, 2023, 2024, 2025]);
    expect(l.media).toBeCloseTo(25.74e9, -6);
    expect(l.razao).toBeCloseTo(0.5478, 4);
    expect(l.rumo).toBe("caindo");
    expect(l.fator).toBeCloseTo(0.5478, 4);
  });

  it("sem os 12 meses (ou com eles no mesmo ano fechado), agora é o último ano e a média, os 5 antes dele", () => {
    const semDoze = lucroNaNota(historico(2019, [10, 10, 10, 10, 10, 12]))!;
    expect(semDoze.agora).toEqual({ ano: 2024, ate: null, lucro: 12e9 });
    expect(semDoze.base.map((a) => a.ano)).toEqual([2019, 2020, 2021, 2022, 2023]);
    expect(semDoze.rumo).toBe("subindo");

    const dozeDoAno = lucroNaNota(historico(2019, [10, 10, 10, 10, 10, 12], { ate: "2024-12-31", lucro: 12 }))!;
    expect(dozeDoAno.agora.ate).toBeNull();
  });

  it("o nome do rumo: 10% pra cima ou pra baixo da média é estável", () => {
    const rumo = (agora: number) => lucroNaNota(historico(2021, [10, 10, 10, 10, 10], { ate: "2026-09-30", lucro: agora }))!.rumo;
    expect(rumo(11)).toBe("subindo");
    expect(rumo(10.5)).toBe("estavel");
    expect(rumo(9)).toBe("estavel");
    expect(rumo(8.9)).toBe("caindo");
  });

  it("acima da média nada sobe; abaixo, o P/L vale a mesma proporção; prejuízo agora zera", () => {
    const fator = (agora: number) => lucroNaNota(historico(2021, [10, 10, 10, 10, 10], { ate: "2026-09-30", lucro: agora }))!.fator;
    expect(fator(30)).toBe(1);
    expect(fator(10)).toBe(1);
    expect(fator(7)).toBeCloseTo(0.7, 9);
    expect(fator(0)).toBe(0);
    expect(fator(-2)).toBe(0);
    expect(lucroNaNota(historico(2021, [10, 10, 10, 10, 10], { ate: "2026-09-30", lucro: -2 }))!.rumo).toBe("prejuizo");
  });

  it("cada ano com prejuízo na média tira a parte dele; média negativa zera", () => {
    const umPrejuizo = lucroNaNota(historico(2021, [10, -5, 10, 10, 10], { ate: "2026-09-30", lucro: 10 }))!;
    expect(umPrejuizo.anosComPrejuizo).toBe(1);
    expect(umPrejuizo.fator).toBeCloseTo(0.8, 9);

    const mediaNegativa = lucroNaNota(historico(2021, [-10, -5, 1, 1, 1], { ate: "2026-09-30", lucro: 3 }))!;
    expect(mediaNegativa.rumo).toBe("sem-media");
    expect(mediaNegativa.razao).toBeNull();
    expect(mediaNegativa.fator).toBe(0);
  });

  it("o ano que fica abaixo da metade da média é marcado (lucro que oscila)", () => {
    // PETR4: 107, 189, 125, 37 e 111 bi
    const l = lucroNaNota(historico(2021, [107.3, 189, 125.2, 37, 110.6], { ate: "2026-09-30", lucro: 140.7 }))!;
    expect(l.piorAno).toEqual({ ano: 2024, lucro: 37e9 });
    expect(lucroNaNota(historico(2021, [10, 9, 11, 10, 8], { ate: "2026-09-30", lucro: 10 }))!.piorAno).toBeNull();
  });

  it("histórico que não veio ou curto (menos de 3 anos na média) fica fora", () => {
    expect(lucroNaNota(undefined)).toBeNull();
    expect(motivoSemLucro(undefined)).toBe("sem-historico");
    expect(motivoSemLucro({ anos: [], ultimos12Meses: null })).toBe("sem-historico");
    const curto = historico(2024, [10, 12], { ate: "2026-09-30", lucro: 5 });
    expect(lucroNaNota(curto)).toBeNull();
    expect(motivoSemLucro(curto)).toBe("curto");
    expect(motivoSemLucro(historico(2023, [10, 12, 11], { ate: "2026-09-30", lucro: 5 }))).toBeNull();
  });

  it("na nota: o lucro caindo freia o P/L e, por ele, o desconto; sem histórico, tudo como antes", () => {
    const sem = analisarAcao(ABCD3)!;
    const caindo = analisarAcao({ ...ABCD3, lucros: historico(2021, [10, 10, 10, 10, 10], { ate: "2026-09-30", lucro: 6 }) })!;
    const subindo = analisarAcao({ ...ABCD3, lucros: historico(2021, [10, 10, 10, 10, 10], { ate: "2026-09-30", lucro: 15 }) })!;

    expect(sem.lucro).toBeNull();
    expect(sem.lucroFora).toBe("sem-historico");
    expect(subindo.nota).toBe(sem.nota);
    expect(subindo.lucroFora).toBeNull();

    expect(caindo.pilares[1].pontos).toBeCloseTo(25 * 0.6, 9);
    // fator dos fundamentos: (15 + 25) ÷ 50 = 0,8; a posição 0,8 → 25 × 0,8 × 0,8
    expect(caindo.pilares[0].pontos).toBeCloseTo(25 * 0.8 * 0.8, 9);
    expect(caindo.nota).toBeLessThan(sem.nota);
  });
});

describe("desconto", () => {
  it("1 na mínima, 0 na máxima, 0,5 no meio", () => {
    expect(posicaoNaFaixa(20, 20, 30)).toBe(1);
    expect(posicaoNaFaixa(30, 20, 30)).toBe(0);
    expect(posicaoNaFaixa(25, 20, 30)).toBe(0.5);
  });

  it("fora da faixa fica no limite", () => {
    expect(posicaoNaFaixa(15, 20, 30)).toBe(1);
    expect(posicaoNaFaixa(40, 20, 30)).toBe(0);
  });

  it("mínima igual à máxima fica no meio", () => {
    expect(posicaoNaFaixa(20, 20, 20)).toBe(0.5);
  });

  it("vale inteiro só com P/L e ROE cheios; com os dois zerados, nada", () => {
    expect(pontosDoDesconto(1, fatorDosFundamentos(25, 25))).toBe(25);
    expect(pontosDoDesconto(1, fatorDosFundamentos(0, 25))).toBe(12.5);
    expect(pontosDoDesconto(1, fatorDosFundamentos(0, 0))).toBe(0);
  });
});

describe("saúde", () => {
  it.each([
    [-1, 12.5],
    [0, 12.5],
    [2.5, 12.5],
    [3.25, 6.25],
    [4, 0],
    [6, 0],
  ])("dívida %sx vale %s", (divida, pontos) => {
    expect(pontosDaDivida(divida)).toBeCloseTo(pontos, 9);
  });

  it.each([
    [0, 0],
    [3, 6.25],
    [6, 12.5],
    [15, 12.5],
  ])("DY %s%% vale %s", (dy, pontos) => {
    expect(pontosDoDY(dy)).toBeCloseTo(pontos, 9);
  });

  it("a régua da tendência acompanha o tamanho do período", () => {
    expect(pontosDaTendencia(0, "1a")).toBe(6.25);
    expect(pontosDaTendencia(20, "1a")).toBe(12.5);
    expect(pontosDaTendencia(-20, "1a")).toBe(0);
    expect(pontosDaTendencia(10, "1a")).toBeCloseTo(9.375, 9);
    // os mesmos 10% valem a metade cheia em 3 meses e em 30 dias
    expect(pontosDaTendencia(10, "3m")).toBe(12.5);
    expect(pontosDaTendencia(5, "30d")).toBe(12.5);
    expect(pontosDaTendencia(-5, "30d")).toBe(0);
  });

  it("nos períodos de anos a valorização é ao ano, na régua de ±15% ao ano", () => {
    for (const p of ["5a", "10a", "tudo"] as const) {
      expect(PERIODOS_DE_ANOS.has(p)).toBe(true);
      expect(pontosDaTendencia(15, p)).toBe(12.5);
      expect(pontosDaTendencia(0, p)).toBe(6.25);
      expect(pontosDaTendencia(-15, p)).toBe(0);
      expect(pontosDaTendencia(7.5, p)).toBeCloseTo(9.375, 9);
    }
    expect([...PERIODOS_DE_ANOS].sort()).toEqual(["10a", "5a", "tudo"]);
    // toda escolha de período tem régua
    expect(PERIODOS_DO_PRECO.every((p) => REGUA.tendencia[p] > 0)).toBe(true);
  });
});

describe("veredito", () => {
  it.each([
    [0, "evitar"],
    [39, "evitar"],
    [40, "aguardar"],
    [64, "aguardar"],
    [65, "boa"],
    [100, "boa"],
  ] as const)("nota %s → %s", (nota, veredito) => {
    expect(vereditoDaNota(nota)).toBe(veredito);
  });
});

describe("analisarAcao", () => {
  it("ABCD3: 20 + 25 + 25 + 25 = 95, Boa oportunidade", () => {
    const r = analisarAcao(ABCD3);
    expect(r).not.toBeNull();
    expect(r!.pilares.map((p) => p.pontosNaTela)).toEqual([20, 25, 25, 25]);
    expect(r!.nota).toBe(95);
    expect(r!.veredito).toBe("boa");
    expect(r!.saude.map((p) => p.chave)).toEqual(["divida", "dy"]);
  });

  it("EFGH: 4 + 10 + 25 + 22,5 ≈ 62, Aguardar", () => {
    const r = analisarAcao(EFGH)!;
    expect(r.pilares[0].pontos).toBeCloseTo(4.375, 9);
    expect(r.pilares[1].pontos).toBeCloseTo(10, 9);
    expect(r.pilares[3].pontos).toBeCloseTo(22.5, 9);
    expect(r.nota).toBe(62);
    expect(r.veredito).toBe("aguardar");
    expect(r.saude.map((p) => p.chave)).toEqual(["divida", "tendencia"]);
  });

  it("empresa com prejuízo nunca chega a Boa oportunidade, com o resto todo perfeito", () => {
    for (const objetivo of ["dividendos", "valorizacao"] as const) {
      for (const banco of [false, true]) {
        // com e sem a renda fixa na régua (CDI baixo deixa o ROE e o DY cheios mais fácil)
        for (const renda of [{}, { cdi: 13.65, ipca: 4.63 }, { cdi: 2, ipca: 0 }]) {
          for (const [pl, roe] of [
            [-5, 30],
            [0, 30],
            [8, -10],
            [8, 0],
            [-5, -10],
          ]) {
            const r = analisarAcao({
              objetivo,
              bancoOuSeguradora: banco,
              periodo: "1a",
              precoAtual: 10,
              minima: 10,
              maxima: 20,
              valorizacao: 50,
              pl,
              roe,
              dividaEbitda: -1,
              dy: 20,
              ...renda,
            })!;
            expect(r.nota).toBeLessThanOrEqual(63);
            expect(r.veredito).not.toBe("boa");
          }
        }
      }
    }
  });

  it("banco ou seguradora: a dívida sai e a outra parte vale o pilar inteiro", () => {
    const r = analisarAcao({ ...ABCD3, bancoOuSeguradora: true, dividaEbitda: 12, dy: 3 })!;
    expect(r.saude).toEqual([{ chave: "dy", pontos: 12.5, maximo: 25, vazia: false }]);
    expect(r.pilares[3].pontos).toBe(12.5);

    const v = analisarAcao({ ...EFGH, bancoOuSeguradora: true, valorizacao: 20 })!;
    expect(v.saude).toEqual([{ chave: "tendencia", pontos: 25, maximo: 25, vazia: false }]);
  });

  it("campo opcional vazio vale 0 e nunca sobe a nota", () => {
    const semDivida = analisarAcao({ ...ABCD3, dividaEbitda: undefined })!;
    expect(semDivida.saude[0]).toEqual({ chave: "divida", pontos: 0, maximo: 12.5, vazia: true });
    expect(semDivida.nota).toBe(83);

    const semDY = analisarAcao({ ...ABCD3, dy: undefined })!;
    expect(semDY.saude[1]).toMatchObject({ chave: "dy", pontos: 0, vazia: true });

    const semTendencia = analisarAcao({ ...EFGH, valorizacao: undefined })!;
    expect(semTendencia.saude[1]).toMatchObject({ chave: "tendencia", pontos: 0, vazia: true });
  });

  it("o foco decide se o DY ou a valorização contam", () => {
    const dividendos = analisarAcao({ ...ABCD3, valorizacao: -50 })!;
    expect(dividendos.nota).toBe(95);
    const valorizacao = analisarAcao({ ...EFGH, dy: 15 })!;
    expect(valorizacao.nota).toBe(62);
  });

  it("preço fora da faixa e faixa sem amplitude são avisados", () => {
    expect(analisarAcao({ ...ABCD3, precoAtual: 18 })!.precoForaDaFaixa).toBe("abaixo");
    expect(analisarAcao({ ...ABCD3, precoAtual: 35 })!.precoForaDaFaixa).toBe("acima");
    const plana = analisarAcao({ ...ABCD3, minima: 22, maxima: 22 })!;
    expect(plana.faixaSemAmplitude).toBe(true);
    expect(plana.posicao).toBe(0.5);
    expect(plana.precoForaDaFaixa).toBeNull();
  });

  it("os pilares na tela são inteiros e somam a nota, em qualquer combinação", () => {
    const valores = [-3, 0, 3, 7.3, 12.9, 17, 22.4, 33, 51];
    for (const pl of valores) {
      for (const roe of valores) {
        for (const atual of [20, 21.7, 24.4, 27.9, 30]) {
          for (const divida of [undefined, -1, 1.1, 2.9, 3.7, 5]) {
            for (const objetivo of ["dividendos", "valorizacao"] as const) {
              const r = analisarAcao({
                objetivo,
                bancoOuSeguradora: false,
                periodo: "3m",
                precoAtual: atual,
                minima: 20,
                maxima: 30,
                valorizacao: 3.3,
                pl,
                roe,
                dividaEbitda: divida,
                dy: 4.1,
              })!;
              const soma = r.pilares.reduce((s, p) => s + p.pontosNaTela, 0);
              expect(soma).toBe(r.nota);
              for (const p of r.pilares) {
                expect(Number.isInteger(p.pontosNaTela)).toBe(true);
                expect(p.pontosNaTela).toBeGreaterThanOrEqual(0);
                expect(p.pontosNaTela).toBeLessThanOrEqual(25);
                expect(Math.abs(p.pontosNaTela - p.pontos)).toBeLessThan(1);
              }
              expect(r.nota).toBeGreaterThanOrEqual(0);
              expect(r.nota).toBeLessThanOrEqual(100);
            }
          }
        }
      }
    }
  });

  it("sem os campos obrigatórios não há nota", () => {
    expect(analisarAcao({ ...ABCD3, pl: undefined })).toBeNull();
    expect(analisarAcao({ ...ABCD3, minima: 40 })).toBeNull();
  });
});

describe("conferirEntrada", () => {
  it("lista os obrigatórios que faltam, na ordem da tela", () => {
    const { faltam } = conferirEntrada({ objetivo: "dividendos", bancoOuSeguradora: false, periodo: "1a", pl: 8 });
    expect(faltam).toEqual(["precoAtual", "minima", "maxima", "roe"]);
  });

  it("preço zero ou negativo, e mínima acima da máxima, são erros", () => {
    expect(conferirEntrada({ ...ABCD3, precoAtual: 0 }).erros.precoAtual).toBeDefined();
    expect(conferirEntrada({ ...ABCD3, minima: 31 }).erros.maxima).toBe("A máxima precisa ser igual ou maior que a mínima.");
    expect(conferirEntrada(ABCD3).erros).toEqual({});
  });
});

describe("inteirosQueSomam", () => {
  it("o maior resto leva a unidade que falta", () => {
    expect(inteirosQueSomam([4.375, 10, 25, 22.5], 62)).toEqual([4, 10, 25, 23]);
    expect(inteirosQueSomam([0.5, 0.5, 0.5, 0.5], 2)).toEqual([1, 1, 0, 0]);
    expect(inteirosQueSomam([25, 25, 25, 25], 100)).toEqual([25, 25, 25, 25]);
  });
});
