import type { Prisma, SerieIndice as SerieIndiceDb } from '../../../../generated/prisma/client';
import { dateOnlyFromDb, dateOnlyToDb } from '../../../../shared/infra/database/date-only';
import { decimalToNumber, numberToDecimal } from '../../../../shared/infra/database/decimal';
import type { PontoIndice, SerieIndice } from '../../domain/indice';

/*
  Linha de indices_economicos ⇄ ponto do domínio:
  - série: banco MAIÚSCULO (SELIC) ⇄ minúsculo no domínio e na API (selic);
  - data: coluna DATE ⇄ "AAAA-MM-DD", só por date-only.ts;
  - valor: Decimal(14,10) ⇄ number (a fração; o domínio já limitou a 10 casas).
*/

export function serieToDb(serie: SerieIndice): SerieIndiceDb {
  return serie.toUpperCase() as SerieIndiceDb;
}

export function toDomain(row: { data: Date; valor: Prisma.Decimal }): PontoIndice {
  return { data: dateOnlyFromDb(row.data), valor: decimalToNumber(row.valor) };
}

export function toPersistence(serie: SerieIndice, ponto: PontoIndice) {
  return { serie: serieToDb(serie), data: dateOnlyToDb(ponto.data), valor: numberToDecimal(ponto.valor) };
}
