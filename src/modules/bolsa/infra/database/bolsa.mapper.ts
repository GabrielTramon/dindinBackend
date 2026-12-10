import type { Prisma } from '../../../../generated/prisma/client';
import { dateOnlyFromDb, dateOnlyToDb } from '../../../../shared/infra/database/date-only';
import { decimalToNumber, numberToDecimal } from '../../../../shared/infra/database/decimal';
import type { AcaoDaBrapi, DadosDaAcao } from '../../../../shared/motor/dados-da-acao';
import type { AnaliseDaAcao, CotacaoDiaria, FundamentosDaAcao, Varredura } from '../../domain/bolsa';

/*
  Linhas de bolsa_* ⇄ domínio:
  - datas de pregão: coluna DATE ⇄ "AAAA-MM-DD", só por date-only.ts;
  - preços e juros: Decimal ⇄ number (o domínio já limitou as casas);
  - volume: BIGINT ⇄ number (quantidade de ações: cabe com folga num double);
  - a resposta da brapi e a análise: JSONB, como o motor monta — o banco só
    guarda; as conversões abaixo só dizem ao TypeScript o que já é.
*/

type LinhaCotacao = {
  codigo: string;
  data: Date;
  fechamento: Prisma.Decimal;
  minima: Prisma.Decimal | null;
  maxima: Prisma.Decimal | null;
  fechamentoAjustado: Prisma.Decimal | null;
  volume: bigint | null;
};

export function cotacaoToDomain(row: LinhaCotacao): CotacaoDiaria {
  return {
    codigo: row.codigo,
    data: dateOnlyFromDb(row.data),
    fechamento: decimalToNumber(row.fechamento),
    minima: decimalToNumber(row.minima),
    maxima: decimalToNumber(row.maxima),
    fechamentoAjustado: decimalToNumber(row.fechamentoAjustado),
    volume: row.volume === null ? null : Number(row.volume),
  };
}

export function cotacaoToPersistence(c: CotacaoDiaria) {
  return {
    codigo: c.codigo,
    data: dateOnlyToDb(c.data),
    fechamento: numberToDecimal(c.fechamento),
    minima: numberToDecimal(c.minima),
    maxima: numberToDecimal(c.maxima),
    fechamentoAjustado: numberToDecimal(c.fechamentoAjustado),
    volume: c.volume === null ? null : BigInt(c.volume),
  };
}

export function fundamentosToDomain(row: { codigo: string; acao: Prisma.JsonValue; buscadoEm: Date }): FundamentosDaAcao {
  return { codigo: row.codigo, acao: row.acao as unknown as AcaoDaBrapi, buscadoEm: row.buscadoEm };
}

export function fundamentosToPersistence(f: FundamentosDaAcao) {
  return { codigo: f.codigo, acao: f.acao as unknown as Prisma.InputJsonValue, buscadoEm: f.buscadoEm };
}

export function analiseToDomain(row: { codigo: string; data: Date; dados: Prisma.JsonValue }): AnaliseDaAcao {
  return { codigo: row.codigo, data: dateOnlyFromDb(row.data), dados: row.dados as unknown as DadosDaAcao };
}

export function analiseToPersistence(data: string, a: AnaliseDaAcao) {
  return { codigo: a.codigo, data: dateOnlyToDb(data), dados: a.dados as unknown as Prisma.InputJsonValue };
}

export function varreduraToDomain(row: {
  data: Date;
  pedidos: number;
  cdi: Prisma.Decimal | null;
  ipca: Prisma.Decimal | null;
  concluidaEm: Date | null;
}): Varredura {
  return {
    data: dateOnlyFromDb(row.data),
    pedidos: row.pedidos,
    cdi: decimalToNumber(row.cdi),
    ipca: decimalToNumber(row.ipca),
    concluidaEm: row.concluidaEm,
  };
}
