import type {
  AlertaDeAcoes as AlertaDb,
  ObjetivoDoAlerta as ObjetivoDb,
  PeriodoDoAlerta as PeriodoDb,
  Prisma,
} from '../../../../generated/prisma/client';
import { dateOnlyFromDb, dateOnlyToDb } from '../../../../shared/infra/database/date-only';
import type { Objetivo, PeriodoDoPreco } from '../../../../shared/motor/analise-acao';
import { AlertaDeAcoes } from '../../domain/alerta-de-acoes';

/*
  Linha de alertas_acoes ⇄ entidade:
  - objetivo e período: enums MAIÚSCULOS no banco (VALORIZACAO, TRES_MESES) ⇄
    os valores da calculadora no domínio e na API (valorizacao, 3m);
  - ultima_varredura: DATE ⇄ "AAAA-MM-DD" (date-only.ts);
  - avisados_em: JSONB { código: "AAAA-MM-DD" }.
*/

// só os períodos do alerta (PERIODOS): os de anos do motor (5a, 10a, tudo) não chegam aqui, a entidade recusa antes
const PERIODO_TO_DB: Partial<Record<PeriodoDoPreco, PeriodoDb>> = { '30d': 'TRINTA_DIAS', '3m': 'TRES_MESES', '1a': 'UM_ANO' };

function periodoToDb(p: PeriodoDoPreco): PeriodoDb {
  const db = PERIODO_TO_DB[p];
  if (!db) throw new Error(`Período fora do alerta: ${p}`);
  return db;
}
const PERIODO_TO_DOMAIN: Record<PeriodoDb, PeriodoDoPreco> = { TRINTA_DIAS: '30d', TRES_MESES: '3m', UM_ANO: '1a' };

export const objetivoToDb = (o: Objetivo): ObjetivoDb => o.toUpperCase() as ObjetivoDb;

export function toDomain(row: AlertaDb): AlertaDeAcoes {
  return AlertaDeAcoes.restaurar({
    id: row.id,
    subscriberId: row.subscriberId,
    notaMinima: row.notaMinima,
    notaMaxima: row.notaMaxima,
    objetivo: row.objetivo.toLowerCase() as Objetivo,
    periodo: PERIODO_TO_DOMAIN[row.periodo],
    ativo: row.ativo,
    naFaixa: [...row.naFaixa],
    avisadosEm: (row.avisadosEm ?? {}) as Record<string, string>,
    ultimaVarredura: row.ultimaVarredura ? dateOnlyFromDb(row.ultimaVarredura) : null,
    criadoEm: row.criadoEm,
    atualizadoEm: row.atualizadoEm,
  });
}

export function toPersistence(alerta: AlertaDeAcoes) {
  const s = alerta.toSnapshot();
  return {
    id: s.id,
    subscriberId: s.subscriberId,
    notaMinima: s.notaMinima,
    notaMaxima: s.notaMaxima,
    objetivo: objetivoToDb(s.objetivo),
    periodo: periodoToDb(s.periodo),
    ativo: s.ativo,
    naFaixa: s.naFaixa,
    avisadosEm: s.avisadosEm as Prisma.InputJsonValue,
    ultimaVarredura: s.ultimaVarredura === null ? null : dateOnlyToDb(s.ultimaVarredura),
    criadoEm: s.criadoEm,
    atualizadoEm: s.atualizadoEm,
  };
}
