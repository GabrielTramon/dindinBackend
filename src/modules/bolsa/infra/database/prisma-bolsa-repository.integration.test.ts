import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaDatabase } from '../../../../shared/infra/database/prisma';
import { startTestDatabase, type TestDatabase } from '../../../../test/test-database';
import { describeBolsaRepositoryContract } from './bolsa-repository.contract';
import { PrismaBolsaRepository } from './prisma-bolsa-repository';

let db: TestDatabase;

beforeAll(async () => {
  db = await startTestDatabase();
}, 60_000);

afterAll(async () => {
  await db?.close();
});

describeBolsaRepositoryContract('Prisma (Postgres/PGlite)', async () => {
  await db.reset();
  return { repo: new PrismaBolsaRepository(new PrismaDatabase(db.prisma)) };
});

describe('PrismaBolsaRepository — só no Postgres', () => {
  it('as colunas guardam o pregão e o preço exatos (DATE e numeric(18,6)), e o mesmo pregão de novo não vira linha', async () => {
    await db.reset();
    const repo = new PrismaBolsaRepository(new PrismaDatabase(db.prisma));
    const c = { codigo: 'WEGE3', data: '2026-12-10', fechamento: 40.123456, minima: null, maxima: null, fechamentoAjustado: null, volume: 3 };
    await repo.salvarCotacoes([c]);
    await repo.salvarCotacoes([c]);

    const cru = await db.prisma.$queryRaw<Array<{ codigo: string; data: string; fechamento: string; volume: string }>>`
      SELECT codigo, data::text AS data, fechamento::text AS fechamento, volume::text AS volume FROM bolsa_cotacoes`;
    expect(cru).toEqual([{ codigo: 'WEGE3', data: '2026-12-10', fechamento: '40.123456', volume: '3' }]);
  });
});
