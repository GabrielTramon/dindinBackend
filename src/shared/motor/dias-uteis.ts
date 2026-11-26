/*
  GERADO a partir de dindinFrontend/src/domain/dias-uteis.ts — NÃO EDITE AQUI.
  Altere no frontend e rode `yarn motor:sync` no backend.
*/

import { dataDoDia, diaDoCalendario } from "./datas";

/*
  Dias úteis do mercado financeiro brasileiro: segunda a sexta, menos os
  feriados nacionais — o calendário que a renda fixa usa. O prefixado rende
  por dia útil (base 252), e o CDI e a Selic só existem em dia útil.

  Feriados fixos: 1/1, 21/4, 1/5, 7/9, 12/10, 2/11, 15/11 e 25/12, mais o
  20/11 a partir de 2024 (Consciência Negra, Lei 14.759/2023). Móveis, contados
  a partir da Páscoa: Carnaval (segunda e terça, 48 e 47 dias antes),
  Sexta-feira Santa (2 antes) e Corpus Christi (60 depois). É o calendário
  nacional da ANBIMA.

  A contagem é de tempo constante: cada ano guarda, dia a dia, quantos dias
  úteis já passaram (cache), e `diasUteisEntre(a, b)` é uma subtração — a
  evolução da carteira faz essa pergunta milhares de vezes por tela.
*/

const MS_DIA = 86_400_000;
/** a contagem começa em 1º de janeiro deste ano (N = 0) */
const ANO_BASE = 1970;
const PRIMEIRO_ANO_CONSCIENCIA_NEGRA = 2024;
const FIXOS: ReadonlyArray<readonly [mes: number, dia: number]> = [
  [1, 1],
  [4, 21],
  [5, 1],
  [9, 7],
  [10, 12],
  [11, 2],
  [11, 15],
  [12, 25],
];

function diaUTC(ano: number, mes: number, dia: number): number {
  return Math.round(Date.UTC(ano, mes - 1, dia) / MS_DIA);
}

/** O domingo de Páscoa (algoritmo de Meeus/Jones/Butcher, calendário gregoriano), em dias desde 1970-01-01. */
function pascoa(ano: number): number {
  const a = ano % 19;
  const b = Math.floor(ano / 100);
  const c = ano % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  return diaUTC(ano, mes, dia);
}

function feriadosDoAno(ano: number): Set<number> {
  const dias = new Set<number>(FIXOS.map(([mes, dia]) => diaUTC(ano, mes, dia)));
  if (ano >= PRIMEIRO_ANO_CONSCIENCIA_NEGRA) dias.add(diaUTC(ano, 11, 20));
  const p = pascoa(ano);
  for (const distancia of [-48, -47, -2, 60]) dias.add(p + distancia);
  return dias;
}

/** Os feriados nacionais do ano, em "AAAA-MM-DD", em ordem. */
export function feriadosNacionais(ano: number): string[] {
  return [...feriadosDoAno(ano)].sort((a, b) => a - b).map(dataDoDia);
}

interface Ano {
  /** o dia de 1º de janeiro */
  inicio: number;
  /** acumulado[i] = dias úteis do ano ANTES do dia `inicio + i`; acumulado[0] = 0, o último é o total do ano */
  acumulado: Uint16Array;
}

const cacheDosAnos = new Map<number, Ano>();

function anoDe(ano: number): Ano {
  const guardado = cacheDosAnos.get(ano);
  if (guardado) return guardado;
  const inicio = diaUTC(ano, 1, 1);
  const fim = diaUTC(ano + 1, 1, 1);
  const feriados = feriadosDoAno(ano);
  const acumulado = new Uint16Array(fim - inicio + 1);
  for (let d = inicio, i = 0; d < fim; d++, i++) {
    // 1970-01-01 foi uma quinta: (d + 4) mod 7 dá 0 no domingo e 6 no sábado
    const semana = (((d + 4) % 7) + 7) % 7;
    const util = semana !== 0 && semana !== 6 && !feriados.has(d);
    acumulado[i + 1] = acumulado[i]! + (util ? 1 : 0);
  }
  const info = { inicio, acumulado };
  cacheDosAnos.set(ano, info);
  return info;
}

function totalDoAno(ano: number): number {
  const { acumulado } = anoDe(ano);
  return acumulado[acumulado.length - 1]!;
}

/** dias úteis de 1º/1/1970 até 1º de janeiro do ano (negativo antes de 1970) */
const antesDoAno = new Map<number, number>([[ANO_BASE, 0]]);

function uteisAntesDoAno(ano: number): number {
  const conhecido = antesDoAno.get(ano);
  if (conhecido !== undefined) return conhecido;
  // caminha a partir de 1970, um ano por vez, guardando cada um (sem recursão funda)
  let total = 0;
  if (ano > ANO_BASE) {
    for (let a = ANO_BASE; a < ano; a++) {
      total += totalDoAno(a);
      antesDoAno.set(a + 1, total);
    }
  } else {
    for (let a = ANO_BASE - 1; a >= ano; a--) {
      total -= totalDoAno(a);
      antesDoAno.set(a, total);
    }
  }
  return total;
}

/** N(d): quantos dias úteis de 1970-01-01 até o dia `d` (exclusive), com d em dias desde 1970. */
export function diasUteisAteODia(d: number): number {
  const ano = new Date(d * MS_DIA).getUTCFullYear();
  const info = anoDe(ano);
  return uteisAntesDoAno(ano) + info.acumulado[d - info.inicio]!;
}

function diaOuErro(data: string): number {
  const d = diaDoCalendario(data);
  if (d === null) throw new Error(`Data inválida: ${data}`);
  return d;
}

/** Quantos dias úteis de 1970-01-01 até `data` (exclusive). É o "relógio" da base 252. */
export function numeroDeDiasUteis(data: string): number {
  return diasUteisAteODia(diaOuErro(data));
}

/**
 * Dias úteis em [de, ate): o dia da aplicação conta, o do resgate não — a
 * convenção da renda fixa. Aplicar na segunda e olhar na terça = 1 dia útil.
 * Negativo quando `ate` vem antes de `de`.
 */
export function diasUteisEntre(de: string, ate: string): number {
  return numeroDeDiasUteis(ate) - numeroDeDiasUteis(de);
}

export function ehDiaUtil(data: string): boolean {
  const d = diaOuErro(data);
  return diasUteisAteODia(d + 1) - diasUteisAteODia(d) === 1;
}
