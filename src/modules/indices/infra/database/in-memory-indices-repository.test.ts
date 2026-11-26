import { describeIndicesRepositoryContract } from './indices-repository.contract';
import { InMemoryIndicesRepository } from './in-memory-indices-repository';

describeIndicesRepositoryContract('em memória', async () => ({ repo: new InMemoryIndicesRepository() }));
