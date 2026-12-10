import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CATEGORIAS } from '../shared/motor/categorias';
import { executarFluxoCompleto, montarAmbiente, PASSOS_DO_FLUXO, type AmbienteE2E } from './e2e-fluxo';
import { startTestDatabase, type TestDatabase } from './test-database';

/*
  Ponta a ponta com PERSISTENCIA=prisma: o container sobe o PrismaClient dele
  pela DATABASE_URL de um Postgres de verdade (PGlite servido por TCP), com as
  migrations aplicadas e o catálogo semeado. É o mesmo fluxo de e2e.test.ts —
  aqui ele passa pelas FKs reais, pela transação do PrismaTransactionManager
  (PUT /perfil/completo, DELETE /me), por Decimal e JSONB.

  O que este teste NÃO cobre: concorrência (o PGlite é uma sessão só) e
  diferenças do Postgres 16 de produção (o PGlite é 18). Ver test-database.ts.
*/

let db: TestDatabase;
let ambiente: AmbienteE2E;

beforeAll(async () => {
  db = await startTestDatabase();
  ambiente = montarAmbiente({ PERSISTENCIA: 'prisma', DATABASE_URL: db.url });
}, 60_000);

afterAll(async () => {
  // o pool do container antes do servidor: stop() não espera os sockets
  await ambiente?.container.close();
  await db?.close();
});

describe('e2e (Postgres)', () => {
  it('o fluxo completo, e no banco sobram só as linhas do Bruno e o catálogo', async () => {
    const { ana, bruno, passos } = await executarFluxoCompleto(ambiente);
    // a lista inteira, não a contagem: quando um passo entra, o diff diz qual
    expect(passos).toEqual([...PASSOS_DO_FLUXO]);

    const p = db.prisma;
    expect(await p.subscriber.findMany({ select: { id: true } })).toEqual([{ id: bruno.id }]);
    expect(await p.subscriber.count({ where: { OR: [{ id: ana.id }, { email: ana.email }] } })).toBe(0);

    const doBruno = { subscriberId: bruno.id };
    const deOutros = { subscriberId: { not: bruno.id } };
    expect({
      profiles: await p.profile.count({ where: doBruno }),
      gastosFixos: await p.gastoFixo.count({ where: { profileId: bruno.id } }),
      dividas: await p.divida.count({ where: { profileId: bruno.id } }),
      plans: await p.plan.count({ where: doBruno }),
      goals: await p.goal.count({ where: doBruno }),
      checkIns: await p.checkIn.count({ where: doBruno }),
      grupos: await p.grupo.count({ where: doBruno }),
      itensGrupo: await p.itemGrupo.count({ where: doBruno }),
      investimentos: await p.investimento.count({ where: doBruno }),
    }).toEqual({ profiles: 1, gastosFixos: 2, dividas: 0, plans: 1, goals: 1, checkIns: 1, grupos: 1, itensGrupo: 1, investimentos: 0 });

    // os itens contados à parte: a exclusão apaga item antes de grupo, e uma linha
    // de itens_grupo órfã não apareceria na contagem de grupos
    expect({
      profiles: await p.profile.count({ where: deOutros }),
      gastosFixos: await p.gastoFixo.count({ where: { profileId: { not: bruno.id } } }),
      dividas: await p.divida.count(),
      plans: await p.plan.count({ where: deOutros }),
      goals: await p.goal.count({ where: deOutros }),
      checkIns: await p.checkIn.count({ where: deOutros }),
      grupos: await p.grupo.count({ where: deOutros }),
      itensGrupo: await p.itemGrupo.count({ where: deOutros }),
      investimentos: await p.investimento.count({ where: deOutros }),
      // de qualquer investimento: a ação e o CDB da Ana levaram as operações e a cotação junto
      lancamentosInvestimento: await p.lancamentoInvestimento.count(),
      cotacoesInvestimento: await p.cotacaoInvestimento.count(),
    }).toEqual({
      profiles: 0,
      gastosFixos: 0,
      dividas: 0,
      plans: 0,
      goals: 0,
      checkIns: 0,
      grupos: 0,
      itensGrupo: 0,
      investimentos: 0,
      lancamentosInvestimento: 0,
      cotacoesInvestimento: 0,
    });

    // o cache dos índices é público: continua inteiro depois da exclusão da Ana (2 CDI, 2 Selic, 1 IPCA)
    expect(await p.indiceEconomico.count()).toBe(5);

    // a bolsa também é pública: as análises e a varredura do dia ficam; o alerta da Ana foi junto com a conta
    expect(await p.alertaDeAcoes.count()).toBe(0);
    expect(await p.analiseDaBolsa.count()).toBe(2);
    expect(await p.varreduraDaBolsa.count()).toBe(1);

    // o catálogo inteiro, e nenhuma personalizada (a "Clube" da Ana foi junto)
    expect(await p.categoriaGastoFixo.count()).toBe(CATEGORIAS.length);
    expect(await p.categoriaGastoFixo.count({ where: { subscriberId: { not: null } } })).toBe(0);
    expect(await p.categoriaGastoFixo.count({ where: { slug: null } })).toBe(0);
  }, 120_000);
});
