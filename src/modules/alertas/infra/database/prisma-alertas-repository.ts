import { BusinessRuleError, ConflictError } from '../../../../shared/domain/errors';
import { dateOnlyToDb } from '../../../../shared/infra/database/date-only';
import type { PrismaDatabase } from '../../../../shared/infra/database/prisma';
import { isForeignKeyViolation, isUniqueViolation } from '../../../../shared/infra/database/prisma-errors';
import type { AlertaDeAcoes } from '../../domain/alerta-de-acoes';
import type { AlertasRepository } from '../../domain/alertas-repository';
import { toDomain, toPersistence } from './alerta.mapper';

/*
  O alerta de ações na tabela alertas_acoes (UNIQUE subscriber_id, FK com ON
  DELETE CASCADE). O `save` troca a escolha da pessoa; o estado da varredura
  (na_faixa, avisados_em, ultima_varredura) muda pelo compare-and-set de
  `reservarVarredura` e por `salvarVarredura`.
*/

export const ALERTA_JA_EXISTE = 'Essa conta já tem um alerta de ações.';
export const CONTA_INEXISTENTE = 'Essa conta não existe mais.';

export class PrismaAlertasRepository implements AlertasRepository {
  constructor(private readonly db: PrismaDatabase) {}

  async findBySubscriber(subscriberId: string): Promise<AlertaDeAcoes | null> {
    const row = await this.db.client.alertaDeAcoes.findUnique({ where: { subscriberId } });
    return row ? toDomain(row) : null;
  }

  async save(alerta: AlertaDeAcoes): Promise<void> {
    const data = toPersistence(alerta);
    try {
      await this.db.client.alertaDeAcoes.upsert({
        where: { id: data.id },
        create: data,
        // a escolha (e o naFaixa que ela zera); o resto do estado é da varredura
        update: {
          notaMinima: data.notaMinima,
          notaMaxima: data.notaMaxima,
          objetivo: data.objetivo,
          periodo: data.periodo,
          ativo: data.ativo,
          naFaixa: data.naFaixa,
          atualizadoEm: data.atualizadoEm,
        },
      });
    } catch (error) {
      // converte e relança: nada é engolido, seguro dentro de TransactionManager.run
      if (isUniqueViolation(error)) throw new ConflictError(ALERTA_JA_EXISTE);
      if (isForeignKeyViolation(error)) throw new BusinessRuleError(CONTA_INEXISTENTE);
      throw error;
    }
  }

  async deleteBySubscriber(subscriberId: string): Promise<void> {
    await this.db.client.alertaDeAcoes.deleteMany({ where: { subscriberId } });
  }

  async listAtivos(): Promise<AlertaDeAcoes[]> {
    const rows = await this.db.client.alertaDeAcoes.findMany({
      where: { ativo: true },
      orderBy: [{ criadoEm: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toDomain);
  }

  async reservarVarredura(id: string, anterior: string | null, data: string): Promise<boolean> {
    // o WHERE na última varredura é o compare-and-set: duas execuções disputam a
    // mesma linha e só uma encontra o valor de antes. O PGlite (uma sessão) não
    // reproduz a corrida; a garantia é do banco.
    const { count } = await this.db.client.alertaDeAcoes.updateMany({
      where: { id, ultimaVarredura: anterior === null ? null : dateOnlyToDb(anterior) },
      data: { ultimaVarredura: dateOnlyToDb(data) },
    });
    return count === 1;
  }

  async liberarVarredura(id: string, data: string, anterior: string | null): Promise<void> {
    await this.db.client.alertaDeAcoes.updateMany({
      where: { id, ultimaVarredura: dateOnlyToDb(data) },
      data: { ultimaVarredura: anterior === null ? null : dateOnlyToDb(anterior) },
    });
  }

  async salvarVarredura(alerta: AlertaDeAcoes): Promise<void> {
    const data = toPersistence(alerta);
    await this.db.client.alertaDeAcoes.updateMany({
      where: { id: data.id },
      data: { naFaixa: data.naFaixa, avisadosEm: data.avisadosEm, ultimaVarredura: data.ultimaVarredura },
    });
  }
}
