import { describeInvestimentosRepositoryContract } from './investimentos-repository.contract';
import { InMemoryInvestimentosRepository } from './in-memory-investimentos-repository';

describeInvestimentosRepositoryContract('em memória', async () => {
  const repo = new InMemoryInvestimentosRepository();
  let subscribers = 0;
  return {
    repo,
    criarSubscriber: async () => `sub-${++subscribers}`,
  };
});
