import { afterAll, beforeAll } from 'vitest';
import { PrismaDatabase } from '../../../../shared/infra/database/prisma';
import { insertSubscriber } from '../../../../test/fixtures';
import { startTestDatabase, type TestDatabase } from '../../../../test/test-database';
import { describeAlertasRepositoryContract } from './alertas-repository.contract';
import { PrismaAlertasRepository } from './prisma-alertas-repository';

/*
  A corrida entre duas execuções do job (reservarVarredura) não é testada aqui:
  o PGlite é uma sessão só. A garantia é o WHERE na última varredura do
  updateMany, coberto pelo contrato em sequência; o não-reenvio é testado no
  caso de uso.
*/

let db: TestDatabase;

beforeAll(async () => {
  db = await startTestDatabase();
}, 60_000);

afterAll(async () => {
  await db?.close();
});

describeAlertasRepositoryContract('Prisma (Postgres/PGlite)', async () => {
  await db.reset();
  return {
    repo: new PrismaAlertasRepository(new PrismaDatabase(db.prisma)),
    subscriberA: await insertSubscriber(db.prisma),
    subscriberB: await insertSubscriber(db.prisma),
  };
});
