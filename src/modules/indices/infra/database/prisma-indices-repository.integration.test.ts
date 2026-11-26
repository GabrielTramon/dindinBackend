import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaDatabase } from '../../../../shared/infra/database/prisma';
import { startTestDatabase, type TestDatabase } from '../../../../test/test-database';
import { describeIndicesRepositoryContract } from './indices-repository.contract';
import { PrismaIndicesRepository } from './prisma-indices-repository';

let db: TestDatabase;

beforeAll(async () => {
  db = await startTestDatabase();
}, 60_000);

afterAll(async () => {
  await db?.close();
});

describeIndicesRepositoryContract('Prisma (Postgres/PGlite)', async () => {
  await db.reset();
  return { repo: new PrismaIndicesRepository(new PrismaDatabase(db.prisma)) };
});

describe('PrismaIndicesRepository — só no Postgres', () => {
  it('a coluna guarda o dia e a fração exatos (DATE e numeric(14,10)), e o mesmo dia de novo não vira linha', async () => {
    await db.reset();
    const repo = new PrismaIndicesRepository(new PrismaDatabase(db.prisma));
    await repo.saveAll('ipca', [{ data: '2026-10-01', valor: 0.0014 }]);
    await repo.saveAll('ipca', [{ data: '2026-10-01', valor: 0.0014 }]);

    const cru = await db.prisma.$queryRaw<Array<{ serie: string; data: string; valor: string }>>`
      SELECT serie::text AS serie, data::text AS data, valor::text AS valor FROM indices_economicos`;
    expect(cru).toEqual([{ serie: 'IPCA', data: '2026-10-01', valor: '0.0014000000' }]);
  });
});
