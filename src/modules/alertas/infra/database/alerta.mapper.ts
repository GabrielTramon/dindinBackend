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

const PERIODO_TO_DB: Record<PeriodoDoPreco, PeriodoDb> = { '30d': 'TRINTA_DIAS', '3m': 'TRES_MESES', '1a': 'UM_ANO' };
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
    periodo: PERIODO_TO_DB[s.periodo],
    ativo: s.ativo,
    naFaixa: s.naFaixa,
    avisadosEm: s.avisadosEm as Prisma.InputJsonValue,
    ultimaVarredura: s.ultimaVarredura === null ? null : dateOnlyToDb(s.ultimaVarredura),
    criadoEm: s.criadoEm,
    atualizadoEm: s.atualizadoEm,
  };
}
