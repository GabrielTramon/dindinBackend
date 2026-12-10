import { describeAlertasRepositoryContract } from './alertas-repository.contract';
import { InMemoryAlertasRepository } from './in-memory-alertas-repository';

describeAlertasRepositoryContract('em memória', async () => {
  const contas = new Set(['sub-a', 'sub-b']);
  return {
    repo: new InMemoryAlertasRepository({ subscriberExists: async (id) => contas.has(id) }),
    subscriberA: 'sub-a',
    subscriberB: 'sub-b',
  };
});
