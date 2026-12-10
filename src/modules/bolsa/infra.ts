import type { Clock } from '../../shared/application/ports';
import { AtualizarBolsaUseCase, type AtualizarBolsaConfig } from './application/atualizar-bolsa.use-case';
import type { BolsaLogger, FonteDaBolsa, FonteDeJuros } from './application/ports';
import type { BolsaRepository } from './domain/bolsa-repository';

/*
  Adaptadores e montagem do módulo. Só o main (composição) importa daqui;
  outros módulos importam os contratos de ./index.

  O módulo não tem rota: quem roda a varredura é o job do alerta de ações
  (main/jobs), e quem lê as análises é o módulo alertas, pelo repositório.
  As fontes são escolha do main: a brapi e o Banco Central de verdade, nenhuma
  (sem BRAPI_TOKEN) ou, nos testes e no e2e, os dublês em memória.
*/

export { InMemoryBolsaRepository } from './infra/database/in-memory-bolsa-repository';
export { PrismaBolsaRepository } from './infra/database/prisma-bolsa-repository';
export { BrapiFonteDaBolsa } from './infra/fonte/brapi-fonte-da-bolsa';
export type { BrapiFonteDaBolsaOptions } from './infra/fonte/brapi-fonte-da-bolsa';
export { InMemoryFonteDaBolsa, SemFonteDaBolsa } from './infra/fonte/in-memory-fonte-da-bolsa';
export { BcbFonteDeJuros, InMemoryFonteDeJuros, SemFonteDeJuros } from './infra/fonte/bcb-fonte-de-juros';
export { AtualizarBolsaUseCase } from './application/atualizar-bolsa.use-case';
export type { AtualizarBolsaConfig } from './application/atualizar-bolsa.use-case';

const noConsole: BolsaLogger = { warn: (message, context) => console.warn(message, context) };

export interface BolsaModuleDeps {
  bolsa: BolsaRepository;
  fonte: FonteDaBolsa;
  fonteDeJuros: FonteDeJuros;
  clock: Clock;
  config: AtualizarBolsaConfig;
  /** onde vai a falha da fonte (padrão: console.warn); os testes guardam pra conferir */
  logger?: BolsaLogger;
}

export interface BolsaModule {
  atualizar: AtualizarBolsaUseCase;
}

export function createBolsaModule(deps: BolsaModuleDeps): BolsaModule {
  return {
    atualizar: new AtualizarBolsaUseCase(deps.bolsa, deps.fonte, deps.fonteDeJuros, deps.logger ?? noConsole, deps.clock, deps.config),
  };
}
