import { dateOnlyFromDb, dateOnlyToDb } from '../../../../shared/infra/database/date-only';
import type { PrismaDatabase } from '../../../../shared/infra/database/prisma';
import type { PontoIndice, SerieIndice } from '../../domain/indice';
import type { IndicesRepository } from '../../domain/indices-repository';
import { serieToDb, toDomain, toPersistence } from './indice.mapper';

/*
  O cache dos índices na tabela indices_economicos, chave primária (serie,
  data). As pontas (primeira e última data) saem da própria chave primária, sem
  varrer a série.
*/

/** linhas por INSERT: três parâmetros cada, bem longe do teto de 65 535 do Postgres */
const LINHAS_POR_INSERT = 1_000;

export class PrismaIndicesRepository implements IndicesRepository {
  constructor(private readonly db: PrismaDatabase) {}

  async listSince(serie: SerieIndice, desde: string): Promise<PontoIndice[]> {
    const rows = await this.db.client.indiceEconomico.findMany({
      where: { serie: serieToDb(serie), data: { gte: dateOnlyToDb(desde) } },
      orderBy: { data: 'asc' },
      select: { data: true, valor: true },
    });
    return rows.map(toDomain);
  }

  firstDate(serie: SerieIndice): Promise<string | null> {
    return this.ponta(serie, 'asc');
  }

  lastDate(serie: SerieIndice): Promise<string | null> {
    return this.ponta(serie, 'desc');
  }

  private async ponta(serie: SerieIndice, ordem: 'asc' | 'desc'): Promise<string | null> {
    const row = await this.db.client.indiceEconomico.findFirst({
      where: { serie: serieToDb(serie) },
      orderBy: { data: ordem },
      select: { data: true },
    });
    return row ? dateOnlyFromDb(row.data) : null;
  }

  async saveAll(serie: SerieIndice, pontos: readonly PontoIndice[]): Promise<void> {
    if (pontos.length === 0) return;
    const linhas = pontos.map((ponto) => toPersistence(serie, ponto));
    /*
      Uma transação pro lote inteiro: sem ela, um erro no meio deixaria um
      buraco entre o que entrou e o que já estava guardado — e o buraco nunca
      seria buscado de novo, porque só se busca antes do primeiro e depois do
      último. skipDuplicates = INSERT ... ON CONFLICT DO NOTHING (idempotente).
    */
    await this.db.transaction(async () => {
      for (let i = 0; i < linhas.length; i += LINHAS_POR_INSERT) {
        await this.db.client.indiceEconomico.createMany({
          data: linhas.slice(i, i + LINHAS_POR_INSERT),
          skipDuplicates: true,
        });
      }
    });
  }
}
