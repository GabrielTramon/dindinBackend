/*
  GERADO a partir de dindinFrontend/src/domain/dias-uteis.test.ts — NÃO EDITE AQUI.
  Altere no frontend e rode `yarn motor:sync` no backend.
*/

import { describe, expect, it } from "vitest";
import { somarDias } from "./datas";
import { diasUteisEntre, ehDiaUtil, feriadosNacionais, numeroDeDiasUteis } from "./dias-uteis";

describe("feriados nacionais", () => {
  it("2026: os fixos, o 20/11 e os móveis a partir da Páscoa (5/4)", () => {
    expect(feriadosNacionais(2026)).toEqual([
      "2026-01-01",
      "2026-02-16", // Carnaval, segunda
      "2026-02-17", // Carnaval, terça
      "2026-04-03", // Sexta-feira Santa
      "2026-04-21",
      "2026-05-01",
      "2026-06-04", // Corpus Christi
      "2026-09-07",
      "2026-10-12",
      "2026-11-02",
      "2026-11-15",
      "2026-11-20",
      "2026-12-25",
    ]);
  });

  it("os móveis de 2024 e 2025 caem nas datas certas", () => {
    expect(feriadosNacionais(2025)).toEqual(expect.arrayContaining(["2025-03-03", "2025-03-04", "2025-04-18", "2025-06-19"]));
    expect(feriadosNacionais(2024)).toEqual(expect.arrayContaining(["2024-02-12", "2024-02-13", "2024-03-29", "2024-05-30"]));
  });

  it("o 20 de novembro só é feriado nacional a partir de 2024", () => {
    expect(feriadosNacionais(2023)).not.toContain("2023-11-20");
    expect(feriadosNacionais(2024)).toContain("2024-11-20");
  });
});

describe("dias úteis", () => {
  it("fim de semana e feriado não são dia útil", () => {
    expect(ehDiaUtil("2026-11-26")).toBe(true); // quinta
    expect(ehDiaUtil("2026-11-28")).toBe(false); // sábado
    expect(ehDiaUtil("2026-11-29")).toBe(false); // domingo
    expect(ehDiaUtil("2026-11-20")).toBe(false); // Consciência Negra, sexta
    expect(ehDiaUtil("2026-02-17")).toBe(false); // terça de Carnaval
  });

  it("conta em [início, fim): o dia da aplicação conta, o do resgate não", () => {
    expect(diasUteisEntre("2026-11-23", "2026-11-24")).toBe(1); // segunda → terça
    expect(diasUteisEntre("2026-11-27", "2026-11-30")).toBe(1); // sexta → segunda: só a sexta
    expect(diasUteisEntre("2026-11-16", "2026-11-23")).toBe(4); // a sexta 20 é feriado
    expect(diasUteisEntre("2026-11-26", "2026-11-26")).toBe(0);
    expect(diasUteisEntre("2026-11-30", "2026-11-23")).toBe(-diasUteisEntre("2026-11-23", "2026-11-30"));
  });

  it("a contagem rápida bate com a de dia por dia, num ano inteiro", () => {
    for (const ano of [1999, 2024, 2026, 2035]) {
      let contados = 0;
      for (let d = `${ano}-01-01`; d < `${ano + 1}-01-01`; d = somarDias(d, 1)) if (ehDiaUtil(d)) contados++;
      const rapido = diasUteisEntre(`${ano}-01-01`, `${ano + 1}-01-01`);
      expect(rapido).toBe(contados);
      expect(rapido).toBeGreaterThanOrEqual(247);
      expect(rapido).toBeLessThanOrEqual(254);
    }
  });

  it("funciona antes de 1970 também (a contagem fica negativa e as diferenças continuam certas)", () => {
    expect(numeroDeDiasUteis("1970-01-01")).toBe(0);
    expect(numeroDeDiasUteis("1969-12-31")).toBe(-1);
    // 31/12/1969 foi quarta (útil); 1/1/1970 é feriado
    expect(diasUteisEntre("1969-12-31", "1970-01-02")).toBe(1);
  });
});
