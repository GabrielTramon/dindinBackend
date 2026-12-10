import type { Router } from 'express';
import type { Clock } from '../../shared/application/ports';
import { AtualizarBolsaUseCase, type AtualizarBolsaConfig } from './application/atualizar-bolsa.use-case';
import { ListarNotasDaBolsaUseCase } from './application/listar-notas.use-case';
import type { BolsaLogger, FonteDaBolsa, FonteDeJuros } from './application/ports';
import type { BolsaRepository } from './domain/bolsa-repository';
import { createBolsaRouter } from './infra/http/bolsa.routes';

/*
  Adaptadores e montagem do módulo. Só o main (composição) importa daqui;
  outros módulos importam os contratos de ./index.

  Quem roda a varredura é o job do alerta de ações (main/jobs), e quem lê as
  análises é o módulo alertas, pelo repositório. A única rota é pública e só
  lê: GET /bolsa/notas, o filtro da calculadora (createNotasDaBolsaModule).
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

/** a rota pública do filtro da calculadora: só lê o que a varredura gravou */
export function createNotasDaBolsaModule(deps: { bolsa: BolsaRepository }): { router: Router } {
  return { router: createBolsaRouter({ listarNotas: new ListarNotasDaBolsaUseCase(deps.bolsa) }) };
}
