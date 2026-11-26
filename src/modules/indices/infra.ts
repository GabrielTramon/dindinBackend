import type { Router } from 'express';
import type { Clock } from '../../shared/application/ports';
import type { AuthMiddlewares } from '../../shared/infra/http/authentication';
import { ObterIndicesUseCase } from './application/obter-indices.use-case';
import type { IndicesLogger, IndicesProvider } from './application/ports';
import type { IndicesRepository } from './domain/indices-repository';
import { createIndicesRouter } from './infra/http/indices.routes';

/*
  Adaptadores e montagem do módulo. Só o main (composição) importa daqui;
  outros módulos importam os contratos de ./index.

  A fonte (IndicesProvider) é escolha do main: o Banco Central de verdade
  (INDICES_PROVEDOR=bcb), nenhuma (nenhum) ou, nos testes e no e2e, o dublê em
  memória — a suíte nunca bate no Banco Central.
*/

export { InMemoryIndicesRepository } from './infra/database/in-memory-indices-repository';
export { PrismaIndicesRepository } from './infra/database/prisma-indices-repository';
export { BcbIndicesProvider, FonteDeIndicesError } from './infra/fonte/bcb-indices-provider';
export type { BcbIndicesProviderOptions } from './infra/fonte/bcb-indices-provider';
export { InMemoryIndicesProvider } from './infra/fonte/in-memory-indices-provider';
export { SemIndicesProvider } from './infra/fonte/sem-indices-provider';

const noConsole: IndicesLogger = { warn: (message, context) => console.warn(message, context) };

export interface IndicesModuleDeps {
  indices: IndicesRepository;
  provider: IndicesProvider;
  clock: Clock;
  auth: AuthMiddlewares;
  /** onde vai a falha da fonte (padrão: console.warn); os testes guardam pra conferir */
  logger?: IndicesLogger;
}

export interface IndicesModule {
  router: Router;
}

export function createIndicesModule(deps: IndicesModuleDeps): IndicesModule {
  return {
    router: createIndicesRouter({
      // um caso de uso por processo: é nele que mora a hora da última busca de cada série
      obter: new ObterIndicesUseCase(deps.indices, deps.provider, deps.logger ?? noConsole, deps.clock),
      auth: deps.auth,
    }),
  };
}
