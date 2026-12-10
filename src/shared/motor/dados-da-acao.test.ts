/*
  GERADO a partir de dindinFrontend/src/domain/dados-da-acao.test.ts — NÃO EDITE AQUI.
  Altere no frontend e rode `yarn motor:sync` no backend.
*/

import { describe, expect, it } from "vitest";
import { dadosDaBrapi, FORMAS_DO_PEDIDO, historicoDoLucro, normalizarCodigo, type AcaoDaBrapi } from "./dados-da-acao";

// códigos de mentira, como em todo exemplo do site
const AGORA = new Date(Date.UTC(2026, 11, 10, 15, 0, 0));
const DIA_S = 86_400;

/** uma vela por dia, de `dias` atrás até hoje; o fechamento sobe 0,10 por dia a partir de 30 */
function velas(dias: number) {
  const hoje = AGORA.getTime() / 1000;
  return Array.from({ length: dias + 1 }, (_, i) => {
    const atras = dias - i;
    const close = 30 + (92 - atras) * 0.1;
    return { date: hoje - atras * DIA_S, open: close, high: close + 0.5, low: close - 0.5, close, adjustedClose: close };
  });
}

function acao(extra: Partial<AcaoDaBrapi> = {}): AcaoDaBrapi {
  return {
    symbol: "ABCD3",
    longName: "Empresa Abcd SA",
    shortName: "ABCD3",
    regularMarketPrice: 40,
    regularMarketTime: "2026-12-10T14:00:30.000Z",
    fiftyTwoWeekLow: 25,
    fiftyTwoWeekHigh: 45,
    priceEarnings: 8.04,
    earningsPerShare: 4.97,
    historicalDataPrice: velas(92),
    summaryProfile: { industry: "Petróleo e Gás Integrado" },
    defaultKeyStatistics: { trailingPE: 8.1, dividendYield: 0.0812, "52WeekChange": 0.2 },
    financialData: { returnOnEquity: 0.27822, totalDebt: 300, totalCash: 50, ebitda: 100 },
    ...extra,
  };
}
describe("normalizarCodigo", () => {
  it("aceita o código como a corretora mostra, em qualquer caixa", () => {
    expect(normalizarCodigo(" abcd3 ")).toBe("ABCD3");
    expect(normalizarCodigo("ABCD11")).toBe("ABCD11");
    expect(normalizarCodigo("A1BC34")).toBe("A1BC34");
  });

  it("tira o .SA e o F do fracionário", () => {
    expect(normalizarCodigo("abcd3.sa")).toBe("ABCD3");
    expect(normalizarCodigo("ABCD3F")).toBe("ABCD3");
  });

  it("recusa o que não é código da B3", () => {
    for (const texto of ["", "ABC3", "1BCD3", "ABCD", "ABCD123", "AB-CD3", "WXYZ", "ABCD3FF"]) {
      expect(normalizarCodigo(texto), texto).toBeNull();
    }
  });
});

describe("dadosDaBrapi", () => {
  it("traduz a resposta completa pros números da calculadora", () => {
    expect(dadosDaBrapi(acao(), "ABCD3", AGORA)).toEqual({
      codigo: "ABCD3",
      nome: "Empresa Abcd SA",
      preco: 40,
      precoEm: "2026-12-10T14:00:30.000Z",
      periodos: {
        // 30 dias: da vela de 30 dias atrás (36,20) até hoje; o preço de agora (40) passa da máxima das velas
        "30d": { minima: 35.7, maxima: 40, valorizacao: 10.5 },
        // 3 meses: 91 dias, a primeira vela fecha em 30,10
        "3m": { minima: 29.6, maxima: 40, valorizacao: 32.9 },
        // 1 ano: a faixa de 52 semanas e a variação dela
        "1a": { minima: 25, maxima: 45, valorizacao: 20 },
      },
      pl: 8,
      roe: 27.8,
      dividaEbitda: 2.5,
      dy: 8.1,
      bancoOuSeguradora: false,
      // a resposta de base não traz a DRE: sem histórico do lucro
      lucros: null,
    });
  });

  it("a valorização parte do fechamento ajustado (proventos pagos no período contam)", () => {
    const comProvento = velas(92).map((v) => (v.date <= AGORA.getTime() / 1000 - 10 * DIA_S ? { ...v, adjustedClose: v.close - 1 } : v));
    const dados = dadosDaBrapi(acao({ historicalDataPrice: comProvento }), "ABCD3", AGORA);
    // base de 30 dias: 36,20 ajustado pra 35,20 → 40 / 35,2 − 1 = 13,6%
    expect(dados?.periodos["30d"]?.valorizacao).toBe(13.6);
    // a faixa é a do preço negociado, sem ajuste
    expect(dados?.periodos["30d"]?.minima).toBe(35.7);
  });

  it("empresa com prejuízo: a brapi não manda o P/L e a conta com o lucro por ação dá o negativo", () => {
    const dados = dadosDaBrapi(
      acao({ priceEarnings: null, earningsPerShare: -0.5, defaultKeyStatistics: { trailingPE: null } }),
      "ABCD3",
      AGORA,
    );
    expect(dados?.pl).toBe(-80);
  });

  it("banco e seguradora vêm marcados pelo ramo, e a dívida fica vazia sem EBITDA", () => {
    const banco = dadosDaBrapi(
      acao({
        summaryProfile: { industry: "Bancos Diversificados" },
        financialData: { returnOnEquity: 0.2, totalDebt: null, totalCash: null, ebitda: null },
      }),
      "EFGH4",
      AGORA,
    );
    expect(banco?.bancoOuSeguradora).toBe(true);
    expect(banco?.dividaEbitda).toBeNull();
    expect(dadosDaBrapi(acao({ summaryProfile: { industry: "Seguradoras" } }), "EFGH3", AGORA)?.bancoOuSeguradora).toBe(
      true,
    );
    expect(dadosDaBrapi(acao({ summaryProfile: { industryKey: "bancos-diversificados" } }), "EFGH3", AGORA)?.bancoOuSeguradora).toBe(
      true,
    );
  });

  it("dívida: caixa maior que a dívida dá negativo; EBITDA zero ou negativo não dá conta", () => {
    expect(dadosDaBrapi(acao({ financialData: { totalDebt: 50, totalCash: 150, ebitda: 40 } }), "ABCD3", AGORA)?.dividaEbitda).toBe(
      -2.5,
    );
    expect(dadosDaBrapi(acao({ financialData: { totalDebt: 50, totalCash: 10, ebitda: -5 } }), "ABCD3", AGORA)?.dividaEbitda).toBeNull();
    // sem caixa informado, a dívida conta inteira
    expect(dadosDaBrapi(acao({ financialData: { totalDebt: 90, ebitda: 30 } }), "ABCD3", AGORA)?.dividaEbitda).toBe(3);
  });

  it("só com a cotação (plano sem histórico nem módulos): o ano vem da faixa de 52 semanas e o resto fica vazio", () => {
    const dados = dadosDaBrapi(
      acao({ historicalDataPrice: undefined, summaryProfile: undefined, defaultKeyStatistics: undefined, financialData: undefined }),
      "ABCD3",
      AGORA,
    );
    expect(dados?.periodos).toEqual({ "1a": { minima: 25, maxima: 45, valorizacao: null } });
    expect(dados).toMatchObject({ pl: 8, roe: null, dividaEbitda: null, dy: null, bancoOuSeguradora: null });
  });

  it("histórico que não cobre o período não inventa a faixa", () => {
    const dados = dadosDaBrapi(acao({ historicalDataPrice: velas(20) }), "ABCD3", AGORA);
    expect(dados?.periodos["30d"]).toBeUndefined();
    expect(dados?.periodos["3m"]).toBeUndefined();
    // com uma semana de folga (feriado, dia sem negócio), a janela vale
    expect(dadosDaBrapi(acao({ historicalDataPrice: velas(25) }), "ABCD3", AGORA)?.periodos["30d"]).toBeDefined();
  });

  describe("os períodos de anos (a série semanal do segundo pedido)", () => {
    const ANO_S = 365.25 * DIA_S;
    /**
     * uma vela por semana, de `anos` atrás até hoje: o ajustado vai de `base`
     * a 40 (o preço de agora) em linha reta; o fechamento é ele + 1, a mínima
     * `minima` na primeira semana e a máxima 60 na do meio
     */
    function semanais(anos: number, { base = 10, minima = 5 } = {}) {
      const hoje = AGORA.getTime() / 1000;
      const n = Math.floor((anos * ANO_S) / (7 * DIA_S));
      return Array.from({ length: n + 1 }, (_, i) => {
        const ajustado = base + ((40 - base) * i) / n;
        return {
          date: hoje - (n - i) * 7 * DIA_S,
          close: ajustado + 1,
          adjustedClose: ajustado,
          low: i === 0 ? minima : ajustado,
          high: i === Math.floor(n / 2) ? 60 : ajustado + 1,
        };
      });
    }

    it("5 anos, 10 anos e tudo: a mínima e a máxima da janela e a valorização MÉDIA AO ANO", () => {
      const p = dadosDaBrapi(acao(), "ABCD3", AGORA, semanais(20))!.periodos;
      expect(Object.keys(p).sort()).toEqual(["10a", "1a", "30d", "3m", "5a", "tudo"]);
      // de 10 a 40 em 20 anos: 4x, 7,2% ao ano
      expect(p.tudo).toEqual({ minima: 5, maxima: 60, valorizacao: 7.2, desde: "2006-12-14" });
      // as janelas de 5 e 10 anos começam no meio da reta: o ajustado de lá é a base
      expect(p["10a"]?.valorizacao).toBeCloseTo((Math.pow(40 / 25, 1 / 10) - 1) * 100, 0);
      expect(p["10a"]?.minima).toBeCloseTo(25, 0);
      // a máxima de 60 foi há pouco mais de 10 anos: só o tudo a vê
      expect(p["10a"]?.maxima).toBeCloseTo(41, 0);
      expect(p["5a"]?.maxima).toBeCloseTo(41, 0);
      // o de 1 ano continua o das 52 semanas
      expect(p["1a"]).toEqual({ minima: 25, maxima: 45, valorizacao: 20 });
    });

    it("queda vira média ao ano negativa", () => {
      const p = dadosDaBrapi(acao(), "ABCD3", AGORA, semanais(10, { base: 80, minima: 70 }))!.periodos;
      // de 80 a 40 em 10 anos: -6,7% ao ano
      expect(p["10a"]?.valorizacao).toBe(-6.7);
      expect(p.tudo?.valorizacao).toBe(-6.7);
    });

    it("série que não cobre a janela não inventa o período; o tudo vale desde 1 ano de bolsa", () => {
      const seis = dadosDaBrapi(acao(), "ABCD3", AGORA, semanais(6))!.periodos;
      expect(seis["5a"]).toBeDefined();
      expect(seis["10a"]).toBeUndefined();
      expect(seis.tudo?.desde).toBe("2020-12-10");

      // estreou na bolsa há 8 meses: nem 5 anos nem a média ao ano do tudo
      const nova = dadosDaBrapi(acao(), "ABCD3", AGORA, semanais(0.7))!.periodos;
      expect(nova["5a"]).toBeUndefined();
      expect(nova.tudo).toBeUndefined();
    });

    it("sem a série (o alerta do backend, o plano gratuito), só os períodos de antes", () => {
      for (const sem of [undefined, null, []]) {
        expect(Object.keys(dadosDaBrapi(acao(), "ABCD3", AGORA, sem)!.periodos).sort()).toEqual(["1a", "30d", "3m"]);
      }
    });
  });

  it("sem preço não há o que mostrar", () => {
    expect(dadosDaBrapi(acao({ regularMarketPrice: null }), "ABCD3", AGORA)).toBeNull();
    expect(dadosDaBrapi(acao({ regularMarketPrice: 0 }), "ABCD3", AGORA)).toBeNull();
  });

  it("nome igual ao código não é nome", () => {
    expect(dadosDaBrapi(acao({ longName: null, shortName: "ABCD3" }), "ABCD3", AGORA)?.nome).toBeNull();
  });
});

describe("historicoDoLucro (a DRE da brapi → o lucro de cada ano e dos 12 meses)", () => {
  const ano = (fim: string, lucro: number | null) => ({ type: "yearly", endDate: fim, netIncome: lucro });
  const tri = (fim: string, lucro: number | null) => ({ type: "quarterly", endDate: fim, netIncome: lucro });
  const ANOS = [2025, 2024, 2023, 2022, 2021, 2020, 2019, 2018].map((a, i) => ano(`${a}-12-31`, (10 - i) * 1e9));
  const TRIS = [tri("2026-09-30", 3e9), tri("2026-06-30", 2e9), tri("2026-03-31", 2e9), tri("2025-12-31", 1e9), tri("2025-09-30", 9e9)];

  it("os 6 anos mais novos, do mais antigo pro mais novo, e os 4 trimestres mais novos somados", () => {
    expect(historicoDoLucro(acao({ incomeStatementHistory: ANOS, incomeStatementHistoryQuarterly: TRIS }))).toEqual({
      anos: [
        { ano: 2020, lucro: 5e9 },
        { ano: 2021, lucro: 6e9 },
        { ano: 2022, lucro: 7e9 },
        { ano: 2023, lucro: 8e9 },
        { ano: 2024, lucro: 9e9 },
        { ano: 2025, lucro: 10e9 },
      ],
      ultimos12Meses: { ate: "2026-09-30", lucro: 8e9 },
    });
  });

  it("vai pra DadosDaAcao.lucros", () => {
    const dados = dadosDaBrapi(acao({ incomeStatementHistory: ANOS.slice(0, 3) }), "ABCD3", AGORA);
    expect(dados?.lucros?.anos.map((a) => a.ano)).toEqual([2023, 2024, 2025]);
  });

  it("os 12 meses só valem com 4 trimestres colados e indo além do último ano fechado", () => {
    // faltou o balanço de junho: buraco entre março e setembro
    const comBuraco = [TRIS[0], TRIS[2], TRIS[3], TRIS[4]];
    expect(historicoDoLucro(acao({ incomeStatementHistory: ANOS, incomeStatementHistoryQuarterly: comBuraco }))?.ultimos12Meses).toBeNull();
    // só 3 trimestres
    expect(historicoDoLucro(acao({ incomeStatementHistory: ANOS, incomeStatementHistoryQuarterly: TRIS.slice(0, 3) }))?.ultimos12Meses).toBeNull();
    // os 4 mais novos terminam no próprio ano fechado: são o ano, não "agora"
    expect(historicoDoLucro(acao({ incomeStatementHistory: ANOS, incomeStatementHistoryQuarterly: TRIS.slice(3) }))?.ultimos12Meses).toBeNull();
  });

  it("pula linha sem data, sem lucro ou do outro tipo, e ano repetido fica com o primeiro que veio", () => {
    const h = historicoDoLucro(
      acao({
        incomeStatementHistory: [
          ano("2025-12-31", 10e9),
          ano("2025-12-31T00:00:00.000Z", 99e9),
          ano("2024-12-31", null),
          { endDate: "2023-12-31", netIncome: 8e9 },
          tri("2022-12-31", 7e9),
          ano("abc", 1e9),
        ],
      }),
    );
    expect(h).toEqual({ anos: [{ ano: 2023, lucro: 8e9 }, { ano: 2025, lucro: 10e9 }], ultimos12Meses: null });
  });

  it("sem nenhum ano, não há histórico", () => {
    expect(historicoDoLucro(acao())).toBeNull();
    expect(historicoDoLucro(acao({ incomeStatementHistory: [], incomeStatementHistoryQuarterly: TRIS }))).toBeNull();
  });

  it("a forma mais completa do pedido leva a DRE anual e a trimestral; a seguinte é a de antes", () => {
    expect(FORMAS_DO_PEDIDO[0]).toContain("incomeStatementHistory,incomeStatementHistoryQuarterly");
    expect(FORMAS_DO_PEDIDO[0]).toContain("range=3mo&interval=1d");
    expect(FORMAS_DO_PEDIDO[1]).toBe("range=3mo&interval=1d&modules=summaryProfile,defaultKeyStatistics,financialData");
  });
});
