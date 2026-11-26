/*
  GERADO a partir de dindinFrontend/src/domain/datas.ts — NÃO EDITE AQUI.
  Altere no frontend e rode `yarn motor:sync` no backend.
*/

/*
  Datas de calendário como texto "AAAA-MM-DD" — o formato dos investimentos.
  Uma compra é de um DIA, não de um instante: sem hora e sem fuso, a data que
  a pessoa digitou é a que volta, em qualquer aparelho.

  As contas usam o número do dia desde 1970-01-01 em UTC, que não sofre com
  horário de verão nem com o fuso de quem abre a página.

  Puro: "hoje" sempre vem de fora (dataNoFuso recebe o instante).
*/

const RE_DATA = /^(\d{4})-(\d{2})-(\d{2})$/;
const RE_MES = /^(\d{4})-(\d{2})$/;
const MS_DIA = 86_400_000;

/** A data mais antiga que um investimento aceita: antes disso é erro de digitação. */
export const DATA_MINIMA = "1970-01-01";

/** O fuso do produto: o "hoje" de quem usa o dindin. */
export const FUSO_BRASIL = "America/Sao_Paulo";

const MESES_CURTOS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"] as const;

/** "2026-11-26" → dias desde 1970-01-01; null quando a data não existe ("2026-02-30", "26/11/2026"). */
export function diaDoCalendario(data: string): number | null {
  const m = RE_DATA.exec(data);
  if (!m) return null;
  const ano = Number(m[1]);
  const mes = Number(m[2]);
  const dia = Number(m[3]);
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return null;
  const ms = Date.UTC(ano, mes - 1, dia);
  const d = new Date(ms);
  // Date.UTC aceita 30 de fevereiro e vira 2 de março: a volta tem de bater
  if (d.getUTCFullYear() !== ano || d.getUTCMonth() !== mes - 1 || d.getUTCDate() !== dia) return null;
  return Math.round(ms / MS_DIA);
}

export function ehDataValida(data: string): boolean {
  return diaDoCalendario(data) !== null;
}

/** Dias desde 1970-01-01 → "AAAA-MM-DD". */
export function dataDoDia(dia: number): string {
  return new Date(dia * MS_DIA).toISOString().slice(0, 10);
}

function dia(data: string): number {
  const n = diaDoCalendario(data);
  if (n === null) throw new Error(`Data inválida: ${data}`);
  return n;
}

/** Quantos dias de `de` até `ate` (negativo quando `ate` vem antes). */
export function diasEntre(de: string, ate: string): number {
  return dia(ate) - dia(de);
}

export function somarDias(data: string, dias: number): string {
  return dataDoDia(dia(data) + dias);
}

/** "2026-11-26" → "2026-11" */
export function mesDaData(data: string): string {
  return data.slice(0, 7);
}

function partesDoMes(mes: string): [number, number] {
  const m = RE_MES.exec(mes);
  if (!m) throw new Error(`Mês inválido: ${mes}`);
  return [Number(m[1]), Number(m[2])];
}

/** "2026-11" + 3 → "2027-02" (aceita negativo) */
export function somarMeses(mes: string, n: number): string {
  const [ano, m] = partesDoMes(mes);
  const total = ano * 12 + (m - 1) + n;
  const novoAno = Math.floor(total / 12);
  const novoMes = total - novoAno * 12 + 1;
  return `${String(novoAno).padStart(4, "0")}-${String(novoMes).padStart(2, "0")}`;
}

/** Quantos dias tem o mês ("2028-02" → 29). */
export function diasNoMes(mes: string): number {
  const [ano, m] = partesDoMes(mes);
  return new Date(Date.UTC(ano, m, 0)).getUTCDate();
}

/** O último dia do mês: "2026-02" → "2026-02-28". */
export function fimDoMes(mes: string): string {
  return `${mes}-${String(diasNoMes(mes)).padStart(2, "0")}`;
}

/** Os meses de `de` até `ate`, os dois inclusive: ("2026-10", "2026-12") → 3 meses. Vazio se `ate` vem antes. */
export function mesesEntre(de: string, ate: string): string[] {
  const meses: string[] = [];
  for (let mes = de; mes <= ate; mes = somarMeses(mes, 1)) meses.push(mes);
  return meses;
}

/** "2026-11-26" → "26/11/2026" */
export function formatarData(data: string): string {
  const m = RE_DATA.exec(data);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : data;
}

/** "2026-11" → "nov/26"; com `anoCompleto`, "nov/2026" */
export function formatarMes(mes: string, opts: { anoCompleto?: boolean } = {}): string {
  const [ano, m] = partesDoMes(mes);
  const nome = MESES_CURTOS[m - 1];
  return `${nome}/${opts.anoCompleto ? ano : String(ano).slice(-2)}`;
}

/**
 * A data do calendário num fuso, para um instante: às 23h30 de São Paulo
 * (02h30 UTC do dia seguinte) ainda é hoje aqui. `agora` vem de fora — o
 * domínio nunca lê o relógio.
 */
export function dataNoFuso(agora: Date, fuso: string = FUSO_BRASIL): string {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: fuso,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(agora);
  const parte = (tipo: Intl.DateTimeFormatPartTypes) => partes.find((p) => p.type === tipo)?.value ?? "";
  return `${parte("year")}-${parte("month")}-${parte("day")}`;
}
