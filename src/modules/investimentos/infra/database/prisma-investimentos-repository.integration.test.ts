import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaDatabase } from '../../../../shared/infra/database/prisma';
import { insertSubscriber } from '../../../../test/fixtures';
import { startTestDatabase, type TestDatabase } from '../../../../test/test-database';
import { Investimento } from '../../domain/investimento';
import { describeInvestimentosRepositoryContract } from './investimentos-repository.contract';
import { PrismaInvestimentosRepository } from './prisma-investimentos-repository';

/*
  O compare-and-set roda aqui com o UPDATE ... WHERE versao de verdade, mas a
  corrida que ele segura (duas gravações ao mesmo tempo) não: o PGlite é uma
  sessão só. A garantia está documentada na interface do repositório.
*/

let db: TestDatabase;

beforeAll(async () => {
  db = await startTestDatabase();
}, 60_000);

afterAll(async () => {
  await db?.close();
});

describeInvestimentosRepositoryContract('Prisma (Postgres/PGlite)', async () => {
  await db.reset();
  const repo = new PrismaInvestimentosRepository(new PrismaDatabase(db.prisma));
  return {
    repo,
    criarSubscriber: () => insertSubscriber(db.prisma),
  };
});

describe('PrismaInvestimentosRepository — só no Postgres', () => {
  let repo: PrismaInvestimentosRepository;
  let sub: string;

  beforeEach(async () => {
    await db.reset();
    repo = new PrismaInvestimentosRepository(new PrismaDatabase(db.prisma));
    sub = await insertSubscriber(db.prisma);
  });

  const agora = new Date('2026-11-26T12:00:00.000Z');

  const tesouro = (id: string) =>
    Investimento.criar({
      id,
      subscriberId: sub,
      dados: { classe: 'tesouro', subtipo: 'ipca', indexador: 'ipca', taxa: 0.0612, vencimento: '2035-05-15' },
      lancamento: { id: `${id}-compra`, dados: { tipo: 'compra', data: '2026-01-01', valor: 1000 } },
      cotacao: { data: '2026-12-31', valor: 1080.4 },
      hoje: '2026-12-31',
      agora,
    });

  it('as colunas DATE guardam o dia que a pessoa digitou, e o Prisma devolve a meia-noite UTC dele', async () => {
    await repo.save(tesouro('inv-datas'));

    // no banco, o dia do calendário — sem hora e sem fuso
    const cru = await db.prisma.$queryRaw<Array<{ operacao: string; cotacao: string; vencimento: string }>>`
      SELECT l.data::text AS operacao, c.data::text AS cotacao, i.vencimento::text AS vencimento
      FROM investimentos i
      JOIN lancamentos_investimento l ON l.investimento_id = i.id
      JOIN cotacoes_investimento c ON c.investimento_id = i.id
      WHERE i.id = 'inv-datas'`;
    expect(cru).toEqual([{ operacao: '2026-01-01', cotacao: '2026-12-31', vencimento: '2035-05-15' }]);

    // e o que o client devolve é a meia-noite UTC desse dia (date-only.ts lê o dia em UTC)
    const linha = await db.prisma.investimento.findUniqueOrThrow({
      where: { id: 'inv-datas' },
      include: { lancamentos: true, cotacoes: true },
    });
    expect(linha.vencimento?.toISOString()).toBe('2035-05-15T00:00:00.000Z');
    expect(linha.lancamentos[0]?.data.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(linha.cotacoes[0]?.data.toISOString()).toBe('2026-12-31T00:00:00.000Z');
  });

  it('a coluna versao sobe 1 a cada gravação', async () => {
    const investimento = tesouro('inv-versao');
    await repo.save(investimento);
    expect((await db.prisma.investimento.findUniqueOrThrow({ where: { id: 'inv-versao' } })).versao).toBe(1);

    const lido = (await repo.findById('inv-versao', sub))!;
    lido.definirCotacao('2026-12-30', 1079, '2026-12-31', agora);
    await repo.save(lido);
    expect((await db.prisma.investimento.findUniqueOrThrow({ where: { id: 'inv-versao' } })).versao).toBe(2);
  });

  it('nenhuma operação ou cotação fica órfã: delete e deleteAllBySubscriber levam as duas tabelas junto', async () => {
    const outro = await insertSubscriber(db.prisma);
    await repo.save(tesouro('inv-1'));
    await repo.save(tesouro('inv-2'));
    const doOutro = Investimento.restaurar({ ...tesouro('inv-3').toSnapshot(), subscriberId: outro });
    await repo.save(doOutro);

    const filhos = async () => ({
      lancamentos: await db.prisma.lancamentoInvestimento.count(),
      cotacoes: await db.prisma.cotacaoInvestimento.count(),
    });
    expect(await filhos()).toEqual({ lancamentos: 3, cotacoes: 3 });

    await repo.delete('inv-1', sub);
    expect(await filhos()).toEqual({ lancamentos: 2, cotacoes: 2 });

    await repo.deleteAllBySubscriber(sub);
    expect(await filhos()).toEqual({ lancamentos: 1, cotacoes: 1 });
    expect(await db.prisma.investimento.findMany({ select: { id: true } })).toEqual([{ id: 'inv-3' }]);
  });
});
