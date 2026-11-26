/*
  GERADO a partir de dindinFrontend/src/domain/caminho.test.ts — NÃO EDITE AQUI.
  Altere no frontend e rode `yarn motor:sync` no backend.
*/

import { describe, expect, it } from "vitest";
import { LIMIAR_DIVIDA_CARA, proporcaoAporte } from "./config";
import { avaliarDividas, gerarPlano, simularQuitacao } from "./motor";
import { RITMOS } from "./schema";
import type { Perfil } from "./types";
/** Açúcar dos testes: um gasto fixo único, pra cenários que só olham o total. */
const gastos = (valor: number) => (valor > 0 ? [{ categoria: "mercado", valor }] : []);


/*
  As projeções seguem o caminho da cascata, não só o mês atual.
  "Nesse ritmo" quer dizer "seguindo o plano": se hoje o aporte vai pra dívida
  cara, a dívida média é projetada com o ritmo que ela recebe depois. Desde
  26/11/2026 não há fôlego nem reserva no caminho: cara → média → meta.
*/

const base: Perfil = {
  rendaMensal: 3000,
  tipoRenda: "clt",
  idade: 24,
  moradia: "aluguel",
  custoMoradia: 1000,
  gastosFixos: gastos(800),
  dividas: [],
  guardado: 0,
};

describe("projeção da dívida cara sem nada guardado", () => {
  it("a dívida recebe o aporte desde o primeiro mês: nada espera um fôlego", () => {
    // excedente 1200; com dívida cara o equilibrado guarda 40%: 480 por mês na dívida
    const p = gerarPlano({ ...base, dividas: [{ tipo: "rotativo", saldo: 2000 }] });
    expect(p.degrau).toBe(1);
    expect(p.alocacoes).toEqual([expect.objectContaining({ destino: "divida_cara", valor: 480 })]);
    expect(p.dividas.mesesParaQuitarCaras).toBe(simularQuitacao(p.dividas.caras, 480));
    expect(p.dividas.mesesParaQuitarCaras).toBe(7);
    expect(p.proximosPassos.some((t) => t.includes("não é opcional"))).toBe(false);
    // uma dívida só: o verbo concorda com ela
    expect(p.proximosPassos.some((t) => t.includes("o rotativo do cartão zera em"))).toBe(true);
  });

  it("o guardado não muda o prazo da dívida: com ou sem ele, o mesmo", () => {
    const semNada = gerarPlano({ ...base, dividas: [{ tipo: "rotativo", saldo: 2000 }] });
    const comGuardado = gerarPlano({
      ...base,
      dividas: [{ tipo: "rotativo", saldo: 2000 }],
      guardado: 1000,
    });
    expect(semNada.degrau).toBe(1);
    expect(comGuardado.degrau).toBe(1);
    expect(semNada.dividas.mesesParaQuitarCaras).toBe(comGuardado.dividas.mesesParaQuitarCaras);
  });

  it("continua null quando nem o ritmo de regime cobre os juros", () => {
    const p = gerarPlano({ ...base, dividas: [{ tipo: "rotativo", saldo: 40000 }] });
    expect(p.degrau).toBe(1);
    expect(p.dividas.mesesParaQuitarCaras).toBeNull();
    expect(p.proximosPassos.some((t) => t.includes("não é opcional"))).toBe(true);
  });
});

describe("projeção em modo corte", () => {
  it("em modo corte não há projeção", () => {
    const p = gerarPlano({ ...base, gastosFixos: gastos(2500), dividas: [{ tipo: "rotativo", saldo: 500 }] });
    expect(p.modoCorte).toBe(true);
    expect(p.dividas.mesesParaQuitarCaras).toBeNull();
    expect(p.dividas.mesesParaQuitarMedias).toBeNull();
  });
});

describe("projeção da dívida média", () => {
  it("sem dívida cara na frente, recebe o ritmo do degrau 3 desde o primeiro mês (não espera reserva)", () => {
    const p = gerarPlano({
      ...base,
      guardado: 1000,
      dividas: [{ tipo: "financiamento", saldo: 6000, parcela: 300 }],
    });
    expect(p.degrau).toBe(3);
    // excedente 900 (a parcela sai do custo) × 20% = 180 por mês, mais a parcela
    expect(p.aporte).toBe(180);
    expect(p.dividas.mesesParaQuitarMedias).toBe(simularQuitacao(p.dividas.medias, 180));
    expect(p.dividas.mesesParaQuitarMedias).toBe(15);
  });

  it("não desiste durante a espera só porque a parcela ainda não cobre os juros", () => {
    const [d] = avaliarDividas([{ tipo: "financiamento", saldo: 6000, taxaAnual: 0.3, parcela: 100 }]);
    // juros ~2,2%/mês (≈ R$ 132) > parcela 100: sozinha, a dívida cresce.
    const meses = simularQuitacao([d], { extra: (m) => (m > 6 ? 800 : 0), regimeAPartirDe: 7 });
    expect(meses).not.toBeNull();
    expect(meses!).toBeGreaterThan(6);
  });
});

describe("o ritmo atravessa as projeções", () => {
  /** sobra pouca coisa em relação à renda: é onde o piso do acelerado morde */
  const apertado: Perfil = {
    ...base,
    rendaMensal: 4000,
    custoMoradia: 2000,
    gastosFixos: gastos(1500),
    guardado: 2000,
  };

  it("a projeção usa o aporte que o piso deixou, não o que o ritmo pediu", () => {
    // uma dívida média sem parcela: excedente 500, o acelerado pede 150 e o piso segura em 100
    const comMedia: Perfil = { ...apertado, dividas: [{ tipo: "financiamento", saldo: 3000 }] };
    const acelerado = gerarPlano({ ...comMedia, ritmo: "acelerado" });
    const equilibrado = gerarPlano({ ...comMedia, ritmo: "equilibrado" });
    expect(acelerado.degrau).toBe(3);
    expect(acelerado.piso.mordeu).toBe(true);
    expect(acelerado.aporte).toBe(100);
    expect(acelerado.aporte).toBe(equilibrado.aporte);
    // mesmo aporte efetivo, mesmo prazo. Se a projeção lesse a tabela do
    // acelerado em vez do aporte, a dívida zeraria antes no papel e o plano
    // estaria mentindo sobre o próprio número que mandou guardar.
    expect(acelerado.dividas.mesesParaQuitarMedias).toBe(simularQuitacao(acelerado.dividas.medias, 100));
    expect(acelerado.dividas.mesesParaQuitarMedias).toBe(equilibrado.dividas.mesesParaQuitarMedias);
  });

  it("no leve a dívida cara é projetada com o ritmo leve", () => {
    const comDivida = { ...base, dividas: [{ tipo: "rotativo", saldo: 1000 } as const] };
    const leve = gerarPlano({ ...comDivida, ritmo: "leve" });
    const acelerado = gerarPlano({ ...comDivida, ritmo: "acelerado" });
    expect(leve.degrau).toBe(1);
    expect(leve.aporte).toBe(240); // 1200 × 0,2
    expect(acelerado.aporte).toBe(720); // 1200 × 0,6, dentro da margem
    expect(leve.dividas.mesesParaQuitarCaras).toBe(simularQuitacao(leve.dividas.caras, 240));
    expect(leve.dividas.mesesParaQuitarCaras!).toBeGreaterThan(
      acelerado.dividas.mesesParaQuitarCaras!,
    );
  });

  it("quando o ritmo de hoje não quita mas outro quita, o plano diz qual e em quanto tempo", () => {
    const naoQuitaNoLeve: Perfil = {
      ...base,
      rendaMensal: 3194.76,
      custoMoradia: 0,
      moradia: "pais",
      gastosFixos: gastos(1181.38),
      // juros de ~R$ 660 por mês: o leve (R$ 402) não vence, o equilibrado (R$ 805) vence
      dividas: [{ tipo: "emprestimo", saldo: 12000, taxaAnual: 0.9 }],
      guardado: 1000,
    };
    const leve = gerarPlano({ ...naoQuitaNoLeve, ritmo: "leve" });
    const equilibrado = gerarPlano({ ...naoQuitaNoLeve, ritmo: "equilibrado" });
    expect(leve.degrau).toBe(1);
    expect(leve.dividas.mesesParaQuitarCaras).toBeNull();
    expect(equilibrado.dividas.mesesParaQuitarCaras).not.toBeNull();
    expect(leve.diagnosticoCaras).toEqual({
      motivo: "juros",
      ritmoQueResolve: "equilibrado",
      mesesNoRitmoQueResolve: equilibrado.dividas.mesesParaQuitarCaras,
      // um ritmo resolve: não há por que falar em guardar 100%
      guardandoTudo: null,
    });
    // o ritmo que resolve é o mais lento que resolve, não o mais rápido de todos
    expect(equilibrado.diagnosticoCaras).toBeNull();
  });

  it("quando nenhum ritmo quita, não há saída por ritmo", () => {
    const p = gerarPlano({ ...base, dividas: [{ tipo: "rotativo", saldo: 40000 }], ritmo: "leve" });
    expect(p.dividas.mesesParaQuitarCaras).toBeNull();
    expect(p.diagnosticoCaras).toEqual({
      motivo: "juros",
      ritmoQueResolve: null,
      mesesNoRitmoQueResolve: null,
      // nem guardando tudo o que sobra os 40 mil zeram
      guardandoTudo: null,
    });
    for (const ritmo of RITMOS) {
      expect(gerarPlano({ ...base, dividas: [{ tipo: "rotativo", saldo: 40000 }], ritmo })
        .dividas.mesesParaQuitarCaras).toBeNull();
    }
  });

  it("com prazo, sem dívida cara, ou em modo corte, não há diagnóstico", () => {
    expect(gerarPlano({ ...base, dividas: [{ tipo: "rotativo", saldo: 2000 }] }).diagnosticoCaras).toBeNull();
    expect(gerarPlano(base).diagnosticoCaras).toBeNull();
    // em corte o problema não é o ritmo: quem fala é o plano de corte
    const corte = gerarPlano({
      ...base,
      gastosFixos: gastos(2500),
      dividas: [{ tipo: "rotativo", saldo: 500 }],
    });
    expect(corte.modoCorte).toBe(true);
    expect(corte.diagnosticoCaras).toBeNull();
  });
});

describe("classificação e sobra de parcela", () => {
  it("dívida acima do limiar mas abaixo da taxa livre de risco é barata", () => {
    const [d] = avaliarDividas([{ tipo: "outra", saldo: 1000, taxaAnual: LIMIAR_DIVIDA_CARA + 0.02 }], LIMIAR_DIVIDA_CARA + 0.05);
    expect(d.classe).toBe("barata");
  });

  it("a sobra da parcela no mês em que a dívida zera reforça a próxima no mesmo mês", () => {
    // sem juros: A = 250 com parcela 100 (no mês 3 deve só 50: sobram 50), B = 50 sem parcela e sem extra.
    // Se a sobra só entrasse no mês seguinte, B zeraria no mês 4.
    const [a, b] = avaliarDividas([
      { tipo: "outra", saldo: 250, taxaAnual: 0, parcela: 100 },
      { tipo: "outra", saldo: 50, taxaAnual: 0 },
    ]);
    expect(simularQuitacao([a, b], 0)).toBe(3);
  });
});

describe("parcela maior que o saldo", () => {
  it("o motor limita a parcela ao saldo: ninguém paga por mês mais do que deve no total", () => {
    const [d] = avaliarDividas([{ tipo: "rotativo", saldo: 1000, parcela: 5000 }]);
    expect(d.parcela).toBe(1000);
    const p = gerarPlano({ ...base, dividas: [{ tipo: "rotativo", saldo: 1000, parcela: 5000 }] });
    expect(p.resumo.parcelas).toBe(1000);
  });

  it("parcela ausente continua ausente", () => {
    const [d] = avaliarDividas([{ tipo: "rotativo", saldo: 1000 }]);
    expect(d).not.toHaveProperty("parcela");
  });
});

/*
  Quando a dívida cara zera, a parcela dela sai do orçamento: a sobra cresce e o
  aporte do passo seguinte (a dívida média) cresce junto. Projetar com a sobra
  apertada de hoje prometia anos a mais do que o plano de verdade leva.
*/
describe("depois da dívida cara, a dívida média usa a parcela liberada", () => {
  const comEmprestimo: Perfil = {
    rendaMensal: 3000,
    tipoRenda: "clt",
    idade: 24,
    moradia: "aluguel",
    custoMoradia: 800,
    gastosFixos: gastos(500),
    dividas: [{ tipo: "emprestimo", saldo: 5000, parcela: 1400 }],
    guardado: 1000,
  };

  it("sem parcela informada nada muda: depois das caras, a média recebe o aporte de hoje", () => {
    const p = gerarPlano({
      ...comEmprestimo,
      dividas: [
        { tipo: "rotativo", saldo: 1000 },
        { tipo: "financiamento", saldo: 6000 },
      ],
    });
    const caras = p.dividas.mesesParaQuitarCaras!;
    expect(caras).toBeGreaterThan(0);
    const aporte3 = Math.floor(p.resumo.excedente * proporcaoAporte("equilibrado", 3));
    const esperado = simularQuitacao(p.dividas.medias, {
      extra: (mes) => (mes > caras ? aporte3 : 0),
      regimeAPartirDe: caras + 1,
    });
    expect(esperado).not.toBeNull();
    expect(p.dividas.mesesParaQuitarMedias).toBe(esperado);
  });

  it("a dívida média começa a ser antecipada quando a cara zera, com a parcela da cara de volta", () => {
    const comMedia: Perfil = {
      ...comEmprestimo,
      dividas: [...comEmprestimo.dividas, { tipo: "financiamento", saldo: 20000, parcela: 600 }],
      rendaMensal: 3600,
    };
    const p = gerarPlano(comMedia);
    // excedente 300 hoje; 1.700 quando o empréstimo zera
    expect(p.resumo.excedente).toBe(300);
    expect(p.dividas.mesesParaQuitarCaras).toBe(4);
    const inicio = p.dividas.mesesParaQuitarCaras!;
    const excedenteDepois = p.resumo.excedente + 1400;
    // extra zero até a cara zerar (só a parcela), depois o aporte do degrau 3 sobre a sobra maior
    const aporte3 = Math.floor(excedenteDepois * proporcaoAporte("equilibrado", 3));
    const esperado = simularQuitacao(p.dividas.medias, {
      extra: (mes) => (mes > inicio ? aporte3 : 0),
      regimeAPartirDe: inicio + 1,
    });
    expect(esperado).not.toBeNull();
    expect(p.dividas.mesesParaQuitarMedias).toBe(esperado);
  });
});

/*
  Aporte em reais inteiros: a tela mostra dinheiro sem centavos, e "Separe
  R$ 578 … O que fica — R$ 1.073" somava um real a mais do que a sobra.
*/
describe("aporte + livre fecham no excedente exibido", () => {
  it("ritmo leve na meta (0,1 × 1.655 = 165,5): aporte 165, livre 1.490", () => {
    const p = gerarPlano({
      rendaMensal: 2500,
      tipoRenda: "clt",
      idade: 22,
      moradia: "pais",
      custoMoradia: 0,
      gastosFixos: gastos(845),
      dividas: [],
      guardado: 1000,
      ritmo: "leve",
    });
    expect(p.degrau).toBe(4);
    expect(p.resumo.excedente).toBe(1655);
    expect(p.aporte).toBe(165);
    expect(p.livre).toBe(1490);
    expect(p.proximosPassos[0]).toContain("Separe R$\u00a0165");
    // o passo n\u00e3o afirma quanto fica livre: os potes da pessoa mudam esse n\u00famero
    // (quem diz o valor \u00e9 o cart\u00e3o, que conhece os potes)
    expect(p.proximosPassos[0]).not.toContain("R$\u00a01.490");
  });

  it("em qualquer ritmo e renda com centavos, os valores arredondados somam o excedente arredondado", () => {
    for (const renda of [2345.67, 3194.76, 1999.99, 4200.5]) {
      for (const ritmo of RITMOS) {
        for (const guardado of [0, 1000, 20000]) {
          const p = gerarPlano({ ...base, rendaMensal: renda, ritmo, guardado });
          if (p.modoCorte) continue;
          expect(Number.isInteger(p.aporte)).toBe(true);
          expect(p.aporte + Math.round(p.livre)).toBe(Math.round(p.resumo.excedente));
          expect(p.livre).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });
});
