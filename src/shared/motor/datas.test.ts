/*
  GERADO a partir de dindinFrontend/src/domain/datas.test.ts — NÃO EDITE AQUI.
  Altere no frontend e rode `yarn motor:sync` no backend.
*/

import { describe, expect, it } from "vitest";
import {
  dataDoDia,
  dataNoFuso,
  diaDoCalendario,
  diasEntre,
  diasNoMes,
  ehDataValida,
  fimDoMes,
  formatarData,
  formatarMes,
  mesDaData,
  mesesEntre,
  somarDias,
  somarMeses,
} from "./datas";

describe("datas de calendário", () => {
  it("1970-01-01 é o dia 0 e a volta dá a mesma data", () => {
    expect(diaDoCalendario("1970-01-01")).toBe(0);
    for (const data of ["1999-12-31", "2024-02-29", "2026-11-26", "2060-05-15", "1969-07-20"]) {
      expect(dataDoDia(diaDoCalendario(data)!)).toBe(data);
    }
  });

  it("data que não existe ou fora do formato é recusada", () => {
    for (const data of ["2026-02-30", "2023-02-29", "2026-13-01", "2026-00-10", "26/11/2026", "2026-1-5", ""]) {
      expect(ehDataValida(data), data).toBe(false);
    }
    expect(ehDataValida("2024-02-29")).toBe(true);
  });

  it("conta dias entre datas e soma dias", () => {
    expect(diasEntre("2026-11-26", "2026-12-25")).toBe(29);
    expect(diasEntre("2026-12-25", "2026-11-26")).toBe(-29);
    expect(somarDias("2026-12-31", 1)).toBe("2027-01-01");
    expect(somarDias("2024-03-01", -1)).toBe("2024-02-29");
  });

  it("meses: soma pra frente e pra trás atravessando o ano, último dia e a lista entre dois meses", () => {
    expect(mesDaData("2026-11-26")).toBe("2026-11");
    expect(somarMeses("2026-11", 3)).toBe("2027-02");
    expect(somarMeses("2026-01", -1)).toBe("2025-12");
    expect(somarMeses("2026-01", -13)).toBe("2024-12");
    expect(diasNoMes("2028-02")).toBe(29);
    expect(fimDoMes("2026-02")).toBe("2026-02-28");
    expect(fimDoMes("2026-12")).toBe("2026-12-31");
    expect(mesesEntre("2026-10", "2027-01")).toEqual(["2026-10", "2026-11", "2026-12", "2027-01"]);
    expect(mesesEntre("2026-12", "2026-10")).toEqual([]);
  });

  it("formata como a tela mostra", () => {
    expect(formatarData("2026-11-26")).toBe("26/11/2026");
    expect(formatarMes("2026-11")).toBe("nov/26");
    expect(formatarMes("2026-03", { anoCompleto: true })).toBe("mar/2026");
  });

  it("o hoje é o do Brasil: 23h30 em São Paulo ainda é o mesmo dia, mesmo já sendo amanhã em UTC", () => {
    expect(dataNoFuso(new Date("2026-11-27T02:30:00.000Z"))).toBe("2026-11-26");
    expect(dataNoFuso(new Date("2026-11-27T03:30:00.000Z"))).toBe("2026-11-27");
    expect(dataNoFuso(new Date("2026-11-27T02:30:00.000Z"), "UTC")).toBe("2026-11-27");
  });
});
