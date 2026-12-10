import type { Router } from 'express';
import type { Clock, IdGenerator, Mailer } from '../../shared/application/ports';
import type { AuthMiddlewares } from '../../shared/infra/http/authentication';
import type { BolsaRepository } from '../bolsa';
import type { SubscribersRepository } from '../identidade';
import { AvisarAlertasUseCase } from './application/avisar-alertas.use-case';
import { ExcluirAlertaUseCase } from './application/excluir-alerta.use-case';
import { ObterAlertaUseCase } from './application/obter-alerta.use-case';
import type { LiberacaoDosAlertas } from './application/ports';
import { SalvarAlertaUseCase } from './application/salvar-alerta.use-case';
import type { AlertasRepository } from './domain/alertas-repository';
import { createAlertasRouter } from './infra/http/alertas.routes';

/*
  Adaptadores e montagem do módulo. Só o main (composição) importa daqui;
  outros módulos importam os contratos de ./index.

  O router atende a tela do alerta; o `avisar` é a segunda metade do job do
  alerta de ações (main/jobs), depois da varredura do módulo bolsa.
*/

export { InMemoryAlertasRepository } from './infra/database/in-memory-alertas-repository';
export type { InMemoryAlertasOptions } from './infra/database/in-memory-alertas-repository';
export { PrismaAlertasRepository } from './infra/database/prisma-alertas-repository';
export { AvisarAlertasUseCase } from './application/avisar-alertas.use-case';

export interface AlertasModuleDeps {
  alertas: AlertasRepository;
  subscribers: SubscribersRepository;
  bolsa: BolsaRepository;
  liberacao: LiberacaoDosAlertas;
  mailer: Mailer;
  ids: IdGenerator;
  clock: Clock;
  auth: AuthMiddlewares;
  config: { appUrl: string };
}

export interface AlertasModule {
  router: Router;
  avisar: AvisarAlertasUseCase;
}

export function createAlertasModule(deps: AlertasModuleDeps): AlertasModule {
  return {
    router: createAlertasRouter({
      obter: new ObterAlertaUseCase(deps.alertas, deps.subscribers, deps.bolsa, deps.liberacao),
      salvar: new SalvarAlertaUseCase(deps.alertas, deps.subscribers, deps.bolsa, deps.liberacao, deps.ids, deps.clock),
      excluir: new ExcluirAlertaUseCase(deps.alertas),
      auth: deps.auth,
    }),
    avisar: createAvisarAlertas(deps),
  };
}

export type AvisarAlertasDeps = Pick<AlertasModuleDeps, 'alertas' | 'subscribers' | 'bolsa' | 'liberacao' | 'mailer' | 'clock' | 'config'>;

/** A segunda metade do job do alerta de ações, montada sem o HTTP: o main chama `execute()` depois da varredura. */
export function createAvisarAlertas(deps: AvisarAlertasDeps): AvisarAlertasUseCase {
  return new AvisarAlertasUseCase(deps.alertas, deps.subscribers, deps.bolsa, deps.liberacao, deps.mailer, deps.clock, deps.config);
}
