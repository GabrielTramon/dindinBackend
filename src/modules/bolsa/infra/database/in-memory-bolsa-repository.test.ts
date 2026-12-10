import { describeBolsaRepositoryContract } from './bolsa-repository.contract';
import { InMemoryBolsaRepository } from './in-memory-bolsa-repository';

describeBolsaRepositoryContract('em memória', async () => ({ repo: new InMemoryBolsaRepository() }));
