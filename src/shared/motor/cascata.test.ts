/*
  GERADO a partir de dindinFrontend/src/domain/cascata.test.ts — NÃO EDITE AQUI.
  Altere no frontend e rode `yarn motor:sync` no backend.
*/

import { describe, expect, it } from "vitest";
import { arredondar, formatBRL } from "./format";
import {
  MARGEM_MINIMA_CORTE,
  MULTIPLICADOR_RESERVA,
  PROPORCAO_APORTE,
  proporcaoAporte,
} from "./config";
import { gerarPlano } from "./motor";
import { RITMOS } from "./schema";
import type { Degrau, Destino, Perfil, Plano, Ritmo } from "./types";
/** Açúcar dos testes: um gasto fixo único, pra cenários que só olham o total. */
const gastos = (valor: number) => (valor > 0 ? [{ categoria: "mercado", valor }] : []);


/*
  A cascata, cenário a cenário, na pele da persona (18–30, começando a trabalhar).
  Cada teste afirma degrau, aporte, livre, alocações (destino E valor) e a
  palavra-chave da decisão. Regra protegida:
    01 dívida cara → 03 dívida média → 04 metas
  Um degrau só recebe quando o anterior está satisfeito. Excedente ≤ 0 = corte.
  O fôlego (00) e a reserva (02) saíram da cascata em 26/11/2026: nenhum plano
  para neles, e a reserva vira só sugestão (Plano.reservaSugerida).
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

const perfil = (over: Partial<Perfil> = {}): Perfil => ({ ...base, ...over });

const somaAlocacoes = (p: Plano) => p.alocacoes.reduce((acc, a) => acc + a.valor, 0);
const destinos = (p: Plano) => p.alocacoes.map((a) => a.destino);

/** o primeiro degrau insatisfeito é quem recebe primeiro (0 e 2 saíram da cascata: nunca acontecem) */
const DESTINO_DO_DEGRAU: Partial<Record<Degrau, Destino>> = {
  1: "divida_cara",
  3: "divida_media",
  4: "metas",
};
const ORDEM_CASCATA: Destino[] = ["divida_cara", "divida_media", "metas"];

/**
 * O aporte esperado, recalculado à mão a partir da especificação: o ritmo pede
 * uma fração do excedente e o piso do que fica livre segura o pedido. Escrito
 * de novo aqui de propósito — se o teste chamasse a função do motor, provaria
 * só que ela é igual a si mesma.
 */
function aporteEsperado(p: Plano): number {
  const sugerido = p.resumo.excedente * proporcaoAporte(p.perfil.ritmo, p.degrau);
  const tetoPeloLivre = Math.max(0, p.resumo.excedente - p.resumo.renda * MARGEM_MINIMA_CORTE);
  const teto = Math.max(tetoPeloLivre, p.resumo.excedente * PROPORCAO_APORTE.equilibrado[p.degrau]);
  return Math.min(sugerido, teto);
}

/**
 * O aporte vai em reais inteiros, arredondado pra baixo: a tela mostra dinheiro
 * sem centavos, e só assim aporte + livre exibidos fecham no excedente exibido.
 */
const emReais = (v: number) => Math.floor(arredondar(v) + 1e-6);

/** invariantes que valem pra qualquer plano com excedente > 0 */
function esperarInvariantes(p: Plano) {
  expect(p.modoCorte).toBe(false);
  expect(p.corte).toBeNull();
  // só os degraus da cascata de hoje
  expect([1, 3, 4]).toContain(p.degrau);
  // aporte é o excedente × proporção (com piso), em reais inteiros arredondados pra baixo
  expect(Number.isInteger(p.aporte)).toBe(true);
  expect(p.aporte).toBe(emReais(aporteEsperado(p)));
  // o piso nunca faz guardar menos do que o equilibrado guardaria neste degrau (a menos do real cortado)
  const equilibrado = p.resumo.excedente * PROPORCAO_APORTE.equilibrado[p.degrau];
  const pedido = p.resumo.excedente * proporcaoAporte(p.perfil.ritmo, p.degrau);
  expect(p.aporte).toBeGreaterThanOrEqual(emReais(Math.min(pedido, equilibrado)));
  // e nunca faz guardar MAIS do que o ritmo pediu
  expect(p.aporte).toBeLessThanOrEqual(pedido + 0.0051);
  // sobra pelo menos a margem mínima da renda, ou o que o equilibrado deixaria
  const livreDoEquilibrado = p.resumo.excedente - equilibrado;
  expect(p.livre).toBeGreaterThanOrEqual(
    Math.min(p.resumo.renda * MARGEM_MINIMA_CORTE, livreDoEquilibrado) - 0.0051,
  );
  expect(Math.abs(p.aporte + p.livre - p.resumo.excedente)).toBeLessThanOrEqual(0.01);
  expect(Math.abs(somaAlocacoes(p) - p.aporte)).toBeLessThanOrEqual(0.01);
  expect(p.alocacoes.length).toBeGreaterThan(0);
  expect(p.alocacoes[0].destino).toBe(DESTINO_DO_DEGRAU[p.degrau]);
  for (const a of p.alocacoes) expect(a.valor).toBeGreaterThan(0);
  // destinos em ordem estrita da cascata, sem repetição
  const idx = destinos(p).map((d) => ORDEM_CASCATA.indexOf(d));
  for (let i = 1; i < idx.length; i++) expect(idx[i]).toBeGreaterThan(idx[i - 1]);
}

describe("cascata — cenários da persona", () => {
  it("salário mínimo morando com os pais, sem dívida, sem nada guardado → degrau 4, sem fôlego na frente", () => {
    const p = gerarPlano(perfil({ rendaMensal: 1600, gastosFixos: gastos(600) }));
    expect(p.resumo.custoTotal).toBe(600);
    expect(p.resumo.excedente).toBe(1000);
    expect(p.degrau).toBe(4);
    expect(p.aporte).toBe(200);
    expect(p.livre).toBe(800);
    expect(p.alocacoes).toEqual([expect.objectContaining({ destino: "metas", valor: 200 })]);
    expect(p.decisao.titulo.toLowerCase()).toContain("meta");
    // a reserva fica como sugestão: 3 meses do custo, nada guardado fora da meta
    expect(p.reservaSugerida).toEqual({ multiplicador: 3, alvo: 1800, foraDaMeta: 0, coberta: false });
    esperarInvariantes(p);
  });

  it("rotativo alto → degrau 1, 100% do aporte pra dívida", () => {
    const p = gerarPlano(
      perfil({
        rendaMensal: 3000,
        moradia: "aluguel",
        custoMoradia: 1000,
        gastosFixos: gastos(800),
        dividas: [{ tipo: "rotativo", saldo: 4000 }],
        guardado: 1000,
      }),
    );
    expect(p.resumo.excedente).toBe(1200);
    expect(p.degrau).toBe(1);
    // com dívida cara o equilibrado guarda 40% do que sobra
    expect(p.aporte).toBe(480);
    expect(p.livre).toBe(720);
    expect(p.alocacoes).toEqual([expect.objectContaining({ destino: "divida_cara", valor: 480 })]);
    expect(p.decisao.titulo.toLowerCase()).toContain("quitar");
    expect(p.decisao.titulo).toContain("rotativo");
    // R$ 480 não vencem os ~R$ 596 de juros do mês: no equilibrado não zera, e o plano diz que o acelerado zera
    expect(p.dividas.jurosMensaisCaras).toBeGreaterThan(p.aporte);
    expect(p.dividas.mesesParaQuitarCaras).toBeNull();
    expect(p.diagnosticoCaras).toMatchObject({ ritmoQueResolve: "acelerado", mesesNoRitmoQueResolve: 13 });
    esperarInvariantes(p);
  });

  it("rotativo SEM nada guardado → degrau 1 direto: nada espera um fôlego, tudo vai pra dívida", () => {
    const p = gerarPlano(
      perfil({
        rendaMensal: 3000,
        moradia: "aluguel",
        custoMoradia: 1000,
        gastosFixos: gastos(800),
        dividas: [{ tipo: "rotativo", saldo: 1000 }],
        guardado: 0,
      }),
    );
    expect(p.degrau).toBe(1);
    expect(p.aporte).toBe(480);
    expect(p.livre).toBe(720);
    expect(p.alocacoes).toEqual([expect.objectContaining({ destino: "divida_cara", valor: 480 })]);
    expect(destinos(p)).not.toContain("folego");
    expect(destinos(p)).not.toContain("reserva");
    expect(p.decisao.titulo).toContain("rotativo");
    expect(p.dividas.mesesParaQuitarCaras).toBe(3);
    esperarInvariantes(p);
  });

  it.each([
    ["pj", 6],
    ["informal", 6],
    ["clt", 3],
  ] as const)("%s → reserva sugerida de %i meses, sem virar degrau", (tipoRenda, mult) => {
    const p = gerarPlano(perfil({ tipoRenda, guardado: 1000 }));
    expect(MULTIPLICADOR_RESERVA[tipoRenda]).toBe(mult);
    expect(p.reservaSugerida).toEqual({
      multiplicador: mult,
      alvo: mult * p.resumo.custoTotal,
      foraDaMeta: 1000,
      coberta: false,
    });
    expect(p.degrau).toBe(4);
    expect(p.alocacoes[0].destino).toBe("metas");
    expect(p.decisao.titulo.toLowerCase()).toContain("meta");
    esperarInvariantes(p);
  });

  it("mora com os pais e sobra muito, tudo resolvido → degrau 4, alocação metas", () => {
    const p = gerarPlano(perfil({ guardado: 10000 }));
    expect(p.reservaSugerida.coberta).toBe(true);
    expect(p.degrau).toBe(4);
    expect(p.aporte).toBe(320);
    expect(p.livre).toBe(1280);
    expect(p.alocacoes).toEqual([expect.objectContaining({ destino: "metas", valor: 320 })]);
    expect(p.decisao.titulo.toLowerCase()).toContain("meta");
    esperarInvariantes(p);
  });

  describe("excedente negativo → modo corte", () => {
    it("aporte 0, livre 0, sem alocações, sem renegociar nem moradia quando não se aplicam", () => {
      const p = gerarPlano(perfil({ rendaMensal: 1500, gastosFixos: gastos(1700) }));
      expect(p.modoCorte).toBe(true);
      expect(p.aporte).toBe(0);
      expect(p.livre).toBe(0);
      expect(p.alocacoes).toEqual([]);
      expect(p.corte).not.toBeNull();
      expect(p.corte!.deficit).toBe(200);
      expect(p.corte!.metaCorte).toBe(200 + 1500 * MARGEM_MINIMA_CORTE);
      const s = p.corte!.sugestoes;
      expect(s.some((t) => t.includes("Renegociar"))).toBe(false);
      expect(s.some((t) => t.includes("Moradia"))).toBe(false);
      // com gastos separados, a sugestão nomeia onde o dinheiro está indo
      expect(s.some((t) => t.includes("Onde o dinheiro está indo"))).toBe(true);
      expect(p.corte!.metaTexto).toContain("Meta do mês");
    });

    it("sem nenhum gasto fixo informado, cai no conselho genérico de assinaturas", () => {
      const p = gerarPlano(
        perfil({ rendaMensal: 1500, moradia: "aluguel", custoMoradia: 1600, gastosFixos: [] }),
      );
      expect(p.modoCorte).toBe(true);
      expect(p.corte!.sugestoes.some((t) => t.includes("assinaturas"))).toBe(true);
      expect(p.corte!.sugestoes.some((t) => t.includes("Onde o dinheiro está indo"))).toBe(false);
    });

    it("nomeia os maiores gastos, do maior pro menor, e quantifica o corte do primeiro", () => {
      const p = gerarPlano(
        perfil({
          rendaMensal: 2000,
          gastosFixos: [
            { categoria: "academia", valor: 150 },
            { categoria: "mercado", valor: 900 },
            { categoria: "streaming", valor: 60 },
            { categoria: "celular", valor: 1000 },
          ],
        }),
      );
      expect(p.modoCorte).toBe(true);
      const s = p.corte!.sugestoes.find((t) => t.includes("Onde o dinheiro está indo"))!;
      // só os 3 maiores: celular 1000, mercado 900, academia 150 — streaming fica de fora
      expect(s).toContain("Celular");
      expect(s).toContain("Mercado");
      expect(s).toContain("Academia");
      expect(s).not.toContain("Streaming");
      expect(s.indexOf("Celular")).toBeLessThan(s.indexOf("Mercado"));
      // um quinto do maior
      expect(s).toContain(formatBRL(200));
    });

    it("gasto de categoria livre entra pelo nome que a pessoa deu", () => {
      const p = gerarPlano(
        perfil({
          rendaMensal: 1000,
          gastosFixos: [{ categoria: "outro", nome: "Mensalidade do clube", valor: 1200 }],
        }),
      );
      expect(p.corte!.sugestoes.some((t) => t.includes("Mensalidade do clube"))).toBe(true);
    });

    it("com dívida cara e aluguel acima de 30% da renda, sugere renegociar (primeiro) e moradia", () => {
      const p = gerarPlano(
        perfil({
          rendaMensal: 2000,
          moradia: "aluguel",
          custoMoradia: 900, // 45%
          gastosFixos: gastos(1200),
          dividas: [{ tipo: "rotativo", saldo: 3000 }],
        }),
      );
      expect(p.modoCorte).toBe(true);
      expect(p.corte!.deficit).toBe(100);
      const s = p.corte!.sugestoes;
      expect(s[0]).toContain("Renegociar");
      expect(s[0]).toContain("rotativo");
      expect(s[1]).toContain("Moradia");
      expect(s[1]).toContain("45%");
      expect(s.some((t) => t.includes("Onde o dinheiro está indo"))).toBe(true);
      expect(p.corte!.metaTexto).toContain("Meta do mês");
    });

    it("aluguel em exatamente 30% da renda não vira sugestão de moradia", () => {
      const p = gerarPlano(
        perfil({ rendaMensal: 2000, moradia: "aluguel", custoMoradia: 600, gastosFixos: gastos(1500) }),
      );
      expect(p.modoCorte).toBe(true);
      expect(p.corte!.sugestoes.some((t) => t.includes("Moradia"))).toBe(false);
    });

    it("dívida média em modo corte não gera sugestão de renegociar", () => {
      const p = gerarPlano(
        perfil({
          rendaMensal: 2000,
          gastosFixos: gastos(1800),
          dividas: [{ tipo: "financiamento", saldo: 20000, parcela: 400 }],
        }),
      );
      expect(p.modoCorte).toBe(true);
      expect(p.dividas.caras).toHaveLength(0);
      expect(p.corte!.sugestoes.some((t) => t.includes("Renegociar"))).toBe(false);
    });
  });

  it("excedente exatamente zero → modo corte", () => {
    const p = gerarPlano(perfil({ rendaMensal: 2000, gastosFixos: gastos(2000) }));
    expect(p.resumo.excedente).toBe(0);
    expect(p.modoCorte).toBe(true);
    expect(p.aporte).toBe(0);
    expect(p.livre).toBe(0);
    expect(p.alocacoes).toEqual([]);
    expect(p.corte!.deficit).toBe(0);
    expect(p.corte!.metaCorte).toBe(2000 * MARGEM_MINIMA_CORTE);
  });

  it("dívida maior que a renda anual com aporte pequeno → mesesParaQuitarCaras null e passo 'Renegociar'", () => {
    const p = gerarPlano(
      perfil({ rendaMensal: 2000, dividas: [{ tipo: "rotativo", saldo: 30000 }], guardado: 1000 }),
    );
    expect(p.degrau).toBe(1);
    expect(p.aporte).toBe(440);
    expect(p.dividas.jurosMensaisCaras).toBeGreaterThan(p.aporte);
    expect(p.dividas.mesesParaQuitarCaras).toBeNull();
    expect(p.proximosPassos.some((t) => t.includes("Renegociar"))).toBe(true);
    esperarInvariantes(p);
  });

  it("duas dívidas caras: ordenadas por taxa e a decisão fala da mais cara", () => {
    const p = gerarPlano(
      perfil({
        dividas: [
          { tipo: "cheque_especial", saldo: 2000 },
          { tipo: "rotativo", saldo: 1000 },
        ],
        guardado: 1000,
      }),
    );
    expect(p.degrau).toBe(1);
    expect(p.dividas.caras.map((d) => d.tipo)).toEqual(["rotativo", "cheque_especial"]);
    expect(p.dividas.caras[0].taxaAnual).toBeGreaterThan(p.dividas.caras[1].taxaAnual);
    expect(p.dividas.totalCaras).toBe(3000);
    expect(p.decisao.titulo).toContain("rotativo");
    expect(p.decisao.titulo).not.toContain("cheque");
    expect(p.alocacoes).toEqual([expect.objectContaining({ destino: "divida_cara", valor: 640 })]);
    expect(p.alocacoes[0].titulo).toBe("Dívidas caras");
    expect(p.alocacoes[0].descricao).toContain("rotativo");
    expect(p.proximosPassos.some((t) => t.includes("maior taxa primeiro"))).toBe(true);
    esperarInvariantes(p);
  });

  it("só financiamento → degrau 3, alocação divida_media, mesesParaQuitarMedias número", () => {
    const p = gerarPlano(
      perfil({ dividas: [{ tipo: "financiamento", saldo: 15000, parcela: 500 }], guardado: 10000 }),
    );
    expect(p.resumo.custoTotal).toBe(1400);
    expect(p.dividas.caras).toHaveLength(0);
    expect(p.dividas.medias).toHaveLength(1);
    expect(p.degrau).toBe(3);
    expect(p.aporte).toBe(220);
    expect(p.livre).toBe(880);
    expect(p.alocacoes).toEqual([expect.objectContaining({ destino: "divida_media", valor: 220 })]);
    expect(typeof p.dividas.mesesParaQuitarMedias).toBe("number");
    expect(p.dividas.mesesParaQuitarMedias!).toBeGreaterThan(0);
    expect(p.dividas.mesesParaQuitarCaras).toBeNull();
    expect(p.decisao.titulo.toLowerCase()).toContain("antecipar");
    esperarInvariantes(p);
  });

  it("financiamento com pouco guardado → degrau 3 também: a reserva não passa na frente da dívida média", () => {
    const p = gerarPlano(
      perfil({ dividas: [{ tipo: "financiamento", saldo: 15000, parcela: 500 }], guardado: 2000 }),
    );
    expect(p.reservaSugerida).toEqual({ multiplicador: 3, alvo: 4200, foraDaMeta: 2000, coberta: false });
    expect(p.dividas.medias).toHaveLength(1);
    expect(p.degrau).toBe(3);
    expect(p.aporte).toBe(220);
    expect(p.alocacoes).toEqual([expect.objectContaining({ destino: "divida_media", valor: 220 })]);
    expect(destinos(p)).not.toContain("reserva");
    expect(p.decisao.titulo.toLowerCase()).toContain("antecipar");
    esperarInvariantes(p);
  });

  it("dívida com taxaAnual abaixo da taxa livre de risco → barata, não muda o degrau", () => {
    const p = gerarPlano(
      perfil({ dividas: [{ tipo: "outra", saldo: 5000, taxaAnual: 0.05 }], guardado: 10000 }),
    );
    expect(p.dividas.baratas).toHaveLength(1);
    expect(p.dividas.baratas[0].classe).toBe("barata");
    expect(p.dividas.caras).toHaveLength(0);
    expect(p.dividas.medias).toHaveLength(0);
    expect(p.degrau).toBe(4);
    expect(p.alocacoes).toEqual([expect.objectContaining({ destino: "metas" })]);
    esperarInvariantes(p);
  });

  it("taxaAnual informada como 0 é respeitada (não cai no padrão do tipo)", () => {
    const p = gerarPlano(
      perfil({ dividas: [{ tipo: "rotativo", saldo: 500, taxaAnual: 0 }], guardado: 10000 }),
    );
    expect(p.dividas.avaliadas[0].taxaAnual).toBe(0);
    expect(p.dividas.avaliadas[0].classe).toBe("barata");
    expect(p.dividas.avaliadas[0].jurosMensais).toBe(0);
    expect(p.degrau).toBe(4);
  });

  it("custos zero (pais, fixo 0, sem dívida) → reserva sugerida 0 e já coberta, nada quebra", () => {
    const p = gerarPlano(perfil({ rendaMensal: 1600, gastosFixos: gastos(0) }));
    expect(p.resumo.custoTotal).toBe(0);
    expect(p.resumo.taxaExcedente).toBe(1);
    expect(p.reservaSugerida).toEqual({ multiplicador: 3, alvo: 0, foraDaMeta: 0, coberta: true });
    expect(p.degrau).toBe(4);
    expect(p.aporte).toBe(320);
    expect(p.alocacoes).toEqual([expect.objectContaining({ destino: "metas", valor: 320 })]);
    for (const v of [p.aporte, p.livre, p.reservaSugerida.alvo, p.reservaSugerida.foraDaMeta]) {
      expect(Number.isFinite(v)).toBe(true);
    }
    for (const t of [p.decisao.titulo, p.decisao.texto, ...p.proximosPassos]) {
      expect(t).not.toMatch(/NaN|Infinity|undefined/);
    }
    esperarInvariantes(p);
  });

  it("guardado enorme → reserva sugerida coberta, degrau 4", () => {
    const p = gerarPlano(perfil({ guardado: 1_000_000 }));
    expect(p.reservaSugerida).toEqual({ multiplicador: 3, alvo: 2700, foraDaMeta: 1_000_000, coberta: true });
    expect(p.degrau).toBe(4);
    esperarInvariantes(p);
  });

  it("sem dívida, o aporte inteiro vai pras metas: nenhum pedaço fica preso em fôlego ou reserva", () => {
    // custoTotal 300: antes o aporte se dividia em fôlego, reserva e metas
    const p = gerarPlano(perfil({ rendaMensal: 3000, gastosFixos: gastos(300) }));
    expect(p.degrau).toBe(4);
    expect(p.aporte).toBe(540);
    expect(p.alocacoes.map((a) => [a.destino, a.valor])).toEqual([["metas", 540]]);
    expect(p.reservaSugerida).toMatchObject({ alvo: 900, coberta: false });
    esperarInvariantes(p);
  });

  describe("reservaSugerida", () => {
    it("o guardado não muda o prazo da dívida cara: a reserva não espera nem é esperada", () => {
      const semNada = gerarPlano(perfil({ dividas: [{ tipo: "rotativo", saldo: 3000 }], guardado: 0 }));
      const comReserva = gerarPlano(perfil({ dividas: [{ tipo: "rotativo", saldo: 3000 }], guardado: 5000 }));
      expect(semNada.degrau).toBe(1);
      expect(comReserva.degrau).toBe(1);
      expect(semNada.aporte).toBe(comReserva.aporte);
      expect(semNada.dividas.mesesParaQuitarCaras).toBe(9);
      expect(comReserva.dividas.mesesParaQuitarCaras).toBe(9);
      expect(semNada.reservaSugerida.coberta).toBe(false);
      expect(comReserva.reservaSugerida.coberta).toBe(true);
    });

    it("com dívida cara na frente, a sugestão é a mesma de quem não deve (sem parcela, o custo é o mesmo)", () => {
      const comCara = gerarPlano(perfil({ dividas: [{ tipo: "rotativo", saldo: 3000 }], guardado: 1000 }));
      const semDivida = gerarPlano(perfil({ guardado: 1000 }));
      expect(comCara.reservaSugerida).toEqual(semDivida.reservaSugerida);
      expect(destinos(comCara)).toEqual(["divida_cara"]);
    });
  });

  it("parcelas informadas entram em custoTotal e reduzem o excedente", () => {
    const sem = gerarPlano(perfil());
    const com = gerarPlano(
      perfil({ dividas: [{ tipo: "financiamento", saldo: 10000, parcela: 400 }] }),
    );
    expect(sem.resumo.parcelas).toBe(0);
    expect(com.resumo.parcelas).toBe(400);
    expect(com.resumo.custoTotal).toBe(sem.resumo.custoTotal + 400);
    expect(com.resumo.excedente).toBe(sem.resumo.excedente - 400);
    // a parcela também sobe a reserva sugerida (custo total inclui parcela)
    expect(com.reservaSugerida.alvo).toBe(3 * 1300);
  });

  it("parcela de dívida com saldo zero é ignorada", () => {
    const p = gerarPlano(perfil({ dividas: [{ tipo: "financiamento", saldo: 0, parcela: 400 }] }));
    expect(p.resumo.parcelas).toBe(0);
    expect(p.dividas.avaliadas).toHaveLength(0);
  });

  it("determinismo: duas chamadas com a mesma entrada → toEqual", () => {
    const entrada = perfil({
      rendaMensal: 3100,
      moradia: "dividido",
      custoMoradia: 700,
      gastosFixos: gastos(950),
      dividas: [
        { tipo: "rotativo", saldo: 1200 },
        { tipo: "financiamento", saldo: 9000, parcela: 350 },
      ],
      guardado: 800,
    });
    expect(gerarPlano(entrada)).toEqual(gerarPlano(entrada));
    expect(gerarPlano(entrada)).toEqual(gerarPlano(structuredClone(entrada)));
  });

  it("gerarPlano não muta o perfil de entrada", () => {
    const entrada = perfil({
      dividas: [
        { tipo: "rotativo", saldo: 1000 },
        { tipo: "financiamento", saldo: 5000 },
      ],
    });
    const copia = structuredClone(entrada);
    gerarPlano(entrada);
    expect(entrada).toEqual(copia);
  });

  it("opção taxaLivreRisco muda a classificação: 15% é média com 0.12 e barata com 0.16", () => {
    const entrada = perfil({
      dividas: [{ tipo: "outra", saldo: 5000, taxaAnual: 0.15 }],
      guardado: 10000,
    });
    const media = gerarPlano(entrada, { taxaLivreRisco: 0.12 });
    const barata = gerarPlano(entrada, { taxaLivreRisco: 0.16 });
    expect(media.dividas.avaliadas[0].classe).toBe("media");
    expect(media.degrau).toBe(3);
    expect(media.alocacoes[0].destino).toBe("divida_media");
    expect(barata.dividas.avaliadas[0].classe).toBe("barata");
    expect(barata.degrau).toBe(4);
    expect(barata.alocacoes[0].destino).toBe("metas");
  });
});

describe("cascata — invariantes em lote", () => {
  const cenarios: Perfil[] = [
    perfil({ rendaMensal: 1600, gastosFixos: gastos(600) }),
    perfil({
      rendaMensal: 3000,
      moradia: "aluguel",
      custoMoradia: 1000,
      gastosFixos: gastos(800),
      dividas: [{ tipo: "rotativo", saldo: 4000 }],
      guardado: 1000,
    }),
    perfil({
      rendaMensal: 3000,
      moradia: "aluguel",
      custoMoradia: 1000,
      gastosFixos: gastos(800),
      dividas: [{ tipo: "rotativo", saldo: 1000 }],
      guardado: 500,
    }),
    perfil({ tipoRenda: "pj", guardado: 1000 }),
    perfil({ tipoRenda: "informal" }),
    perfil({ guardado: 10000 }),
    perfil({ rendaMensal: 2000, dividas: [{ tipo: "rotativo", saldo: 30000 }], guardado: 1000 }),
    perfil({
      dividas: [
        { tipo: "cheque_especial", saldo: 2000 },
        { tipo: "rotativo", saldo: 1000 },
      ],
      guardado: 1000,
    }),
    perfil({ dividas: [{ tipo: "financiamento", saldo: 15000, parcela: 500 }], guardado: 10000 }),
    perfil({ dividas: [{ tipo: "financiamento", saldo: 15000, parcela: 500 }], guardado: 2000 }),
    perfil({ dividas: [{ tipo: "outra", saldo: 5000, taxaAnual: 0.05 }], guardado: 10000 }),
    perfil({ rendaMensal: 1600, gastosFixos: gastos(0) }),
    perfil({ guardado: 1_000_000 }),
    perfil({ rendaMensal: 3000, gastosFixos: gastos(300) }),
    perfil({ dividas: [{ tipo: "financiamento", saldo: 10000, parcela: 400 }] }),
    // aperto de verdade: sobra pouco em relação à renda. É onde o piso do
    // acelerado morde — sem cenário assim o piso nunca seria exercitado.
    perfil({ rendaMensal: 3000, moradia: "aluguel", custoMoradia: 1000, gastosFixos: gastos(850) }),
    perfil({
      rendaMensal: 4000,
      moradia: "aluguel",
      custoMoradia: 2000,
      gastosFixos: gastos(1500),
      guardado: 2000,
    }),
    // valores quebrados, pra estressar o arredondamento
    perfil({
      rendaMensal: 2333.33,
      moradia: "aluguel",
      custoMoradia: 777.77,
      gastosFixos: gastos(555.55),
      guardado: 123.45,
    }),
    perfil({
      rendaMensal: 1999.99,
      gastosFixos: gastos(666.67),
      dividas: [{ tipo: "emprestimo", saldo: 1234.56, parcela: 98.76 }],
      guardado: 1000.01,
    }),
    perfil({
      rendaMensal: 4100.1,
      gastosFixos: gastos(1000.03),
      dividas: [{ tipo: "financiamento", saldo: 9999.99, parcela: 333.33 }],
      guardado: 3500.5,
    }),
  ];

  /** gerador determinístico pra cobrir combinações que a lista à mão não cobre */
  function lcg(seed: number) {
    let s = seed >>> 0;
    return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 2 ** 32;
    };
  }
  const rnd = lcg(42);
  const entre = (a: number, b: number) => Math.round((a + (b - a) * rnd()) * 100) / 100;
  const tipos = ["rotativo", "cheque_especial", "emprestimo", "financiamento", "outra"] as const;
  const tiposRenda = ["clt", "pj", "informal"] as const;
  for (let k = 0; k < 60; k++) {
    const nDividas = Math.floor(rnd() * 4);
    cenarios.push(
      perfil({
        rendaMensal: entre(1200, 8000),
        tipoRenda: tiposRenda[Math.floor(rnd() * 3)],
        moradia: "aluguel",
        custoMoradia: entre(0, 2500),
        // gastos espalhados em categorias diferentes: exercita a soma e a ordenação
        gastosFixos: ["mercado", "academia", "celular", "internet"]
          .map((categoria) => ({ categoria, valor: entre(0, 700) }))
          .filter((g) => g.valor > 0),
        guardado: entre(0, 20000),
        dividas: Array.from({ length: nDividas }, () => ({
          tipo: tipos[Math.floor(rnd() * tipos.length)],
          saldo: entre(100, 30000),
          parcela: rnd() < 0.5 ? entre(0, 600) : undefined,
          taxaAnual: rnd() < 0.3 ? entre(0, 2) : undefined,
        })),
      }),
    );
  }

  it("com excedente > 0: soma das alocações === aporte, aporte + livre === excedente, ordem da cascata", () => {
    let comExcedente = 0;
    // os mesmos cenários pelos três ritmos: o ritmo muda o tamanho do passo,
    // nunca as invariantes
    for (const ritmo of RITMOS) {
      for (const c of cenarios) {
        const p = gerarPlano({ ...c, ritmo });
        expect(p.ritmo).toBe(ritmo);
        if (p.resumo.excedente <= 0) {
          expect(p.modoCorte).toBe(true);
          expect(p.aporte).toBe(0);
          expect(p.livre).toBe(0);
          expect(p.alocacoes).toEqual([]);
          expect(p.piso).toEqual({ sugerido: 0, teto: 0, mordeu: false });
          continue;
        }
        comExcedente++;
        esperarInvariantes(p);
      }
    }
    expect(comExcedente).toBeGreaterThan(60);
  });

  it("o degrau não depende do ritmo: a ordem da cascata é a mesma nos três", () => {
    for (const c of cenarios) {
      const [leve, equilibrado, acelerado] = RITMOS.map((ritmo) => gerarPlano({ ...c, ritmo }));
      expect(leve.degrau).toBe(equilibrado.degrau);
      expect(acelerado.degrau).toBe(equilibrado.degrau);
      expect(leve.modoCorte).toBe(equilibrado.modoCorte);
      expect(acelerado.modoCorte).toBe(equilibrado.modoCorte);
    }
  });

  it("degrau é o primeiro insatisfeito, na ordem cara → média → metas (nunca fôlego nem reserva)", () => {
    for (const c of cenarios) {
      const p = gerarPlano(c);
      const esperado: Degrau = p.dividas.caras.length > 0 ? 1 : p.dividas.medias.length > 0 ? 3 : 4;
      expect(p.degrau).toBe(esperado);
      // a reserva sugerida: multiplicador × custo, comparada com o que está fora da meta
      const { reservaSugerida: r } = p;
      expect(r.multiplicador).toBe(MULTIPLICADOR_RESERVA[c.tipoRenda]);
      expect(r.alvo).toBeCloseTo(r.multiplicador * p.resumo.custoTotal, 2);
      expect(r.foraDaMeta).toBeCloseTo(c.guardado - p.guardadoNaMeta, 2);
      expect(r.coberta).toBe(r.foraDaMeta >= r.alvo);
      // dívidas ordenadas da mais cara pra mais barata
      const taxas = p.dividas.avaliadas.map((d) => d.taxaAnual);
      for (let i = 1; i < taxas.length; i++) expect(taxas[i]).toBeLessThanOrEqual(taxas[i - 1]);
    }
  });

  /*
    O ritmo (leve · equilibrado · acelerado) muda só o tamanho do passo. O que
    estes testes protegem: quem não escolhe ritmo continua com o plano de
    sempre, e o acelerado não vira um plano que ninguém consegue seguir.
  */
  describe("ritmo", () => {
    const comExcedente = cenarios.filter((c) => gerarPlano(c).resumo.excedente > 0);

    it("perfil sem ritmo gera exatamente o plano do equilibrado", () => {
      for (const c of cenarios) {
        const semRitmo = gerarPlano(c);
        const equilibrado = gerarPlano({ ...c, ritmo: "equilibrado" });
        expect(semRitmo.ritmo).toBe("equilibrado");
        // só o perfil de entrada difere (um tem o campo ritmo, o outro não)
        expect({ ...semRitmo, perfil: null }).toEqual({ ...equilibrado, perfil: null });
      }
    });

    it("leve e equilibrado nunca são limitados pelo piso: aporte é a tabela, palavra por palavra", () => {
      for (const ritmo of ["leve", "equilibrado"] as const) {
        for (const c of comExcedente) {
          const p = gerarPlano({ ...c, ritmo });
          expect(p.piso.mordeu).toBe(false);
          expect(p.aporte).toBe(emReais(p.resumo.excedente * PROPORCAO_APORTE[ritmo][p.degrau]));
        }
      }
    });

    it("só o acelerado é limitado — e quando é, o plano diz o teto", () => {
      let mordidas = 0;
      for (const c of comExcedente) {
        const p = gerarPlano({ ...c, ritmo: "acelerado" });
        const pedido = emReais(p.resumo.excedente * PROPORCAO_APORTE.acelerado[p.degrau]);
        expect(p.piso.sugerido).toBe(pedido);
        if (!p.piso.mordeu) {
          expect(p.aporte).toBe(pedido);
          continue;
        }
        mordidas++;
        expect(p.aporte).toBe(p.piso.teto);
        expect(p.aporte).toBeLessThan(p.piso.sugerido);
        // o teto respeita a margem mínima da renda (ou o que o equilibrado deixaria livre)
        const livreDoEquilibrado =
          p.resumo.excedente * (1 - PROPORCAO_APORTE.equilibrado[p.degrau]);
        expect(p.livre).toBeGreaterThanOrEqual(
          Math.min(p.resumo.renda * MARGEM_MINIMA_CORTE, livreDoEquilibrado) - 0.01,
        );
      }
      // se ninguém fosse limitado, o piso seria código morto e o teste, decorativo
      expect(mordidas).toBeGreaterThan(0);
    });

    it("o acelerado nunca deixa menos de 10% da renda livre (renda 3.000, aluguel 1.000, fixo 800, rotativo 4.000, guardado 1.000)", () => {
      const cenario: Perfil = perfil({
        rendaMensal: 3000,
        moradia: "aluguel",
        custoMoradia: 1000,
        gastosFixos: gastos(800),
        dividas: [{ tipo: "rotativo", saldo: 4000 }],
        guardado: 1000,
      });
      for (const ritmo of RITMOS) {
        const p = gerarPlano({ ...cenario, ritmo });
        expect(p.resumo.excedente).toBe(1200);
        expect(p.degrau).toBe(1);
        expect(p.livre).toBeGreaterThanOrEqual(p.resumo.renda * MARGEM_MINIMA_CORTE);
      }
      // o mesmo cenário com R$ 500 a mais de gasto (sobra 700), onde o acelerado
      // pede 60% (R$ 420): o piso segura em R$ 400 e sobram exatamente os 10% da renda
      const apertado = gerarPlano({ ...cenario, gastosFixos: gastos(1300), ritmo: "acelerado" });
      expect(apertado.degrau).toBe(1);
      expect(apertado.piso.sugerido).toBe(420);
      expect(apertado.aporte).toBe(400);
      expect(apertado.livre).toBe(300);
      expect(apertado.livre).toBe(apertado.resumo.renda * MARGEM_MINIMA_CORTE);
    });

    it("o piso morde quando o acelerado passaria da margem: sobra de R$ 400 numa renda de R$ 3.000 e o teto aparece", () => {
      const p = gerarPlano(
        perfil({
          rendaMensal: 3000,
          moradia: "aluguel",
          custoMoradia: 1000,
          gastosFixos: gastos(1600),
          ritmo: "acelerado",
        }),
      );
      expect(p.resumo.excedente).toBe(400);
      expect(p.degrau).toBe(4);
      // 30% de 400 = 120, mas só cabe 400 − 300 (10% da renda) = 100
      expect(p.piso).toEqual({ sugerido: 120, teto: 100, mordeu: true });
      expect(p.aporte).toBe(100);
      expect(p.livre).toBe(300);
      esperarInvariantes(p);
    });

    /** null = "nunca, nesse ritmo": pro prazo, é o pior valor possível */
    const prazos = (p: Plano) =>
      [p.dividas.mesesParaQuitarCaras, p.dividas.mesesParaQuitarMedias].map((m) => (m === null ? Infinity : m));

    it("monotonicidade: acelerado nunca projeta prazo maior que equilibrado, nem equilibrado maior que leve", () => {
      for (const c of cenarios) {
        const por = (ritmo: Ritmo) => prazos(gerarPlano({ ...c, ritmo }));
        const leve = por("leve");
        const equilibrado = por("equilibrado");
        const acelerado = por("acelerado");
        for (let i = 0; i < leve.length; i++) {
          expect(equilibrado[i]).toBeLessThanOrEqual(leve[i]);
          expect(acelerado[i]).toBeLessThanOrEqual(equilibrado[i]);
        }
      }
    });

    it("o aporte também é monotônico: leve ≤ equilibrado ≤ acelerado", () => {
      for (const c of cenarios) {
        const [leve, equilibrado, acelerado] = RITMOS.map((ritmo) => gerarPlano({ ...c, ritmo }).aporte);
        expect(leve).toBeLessThanOrEqual(equilibrado);
        expect(equilibrado).toBeLessThanOrEqual(acelerado);
      }
    });
  });
});
