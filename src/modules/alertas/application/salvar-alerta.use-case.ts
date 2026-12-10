import type { Clock, IdGenerator } from '../../../shared/application/ports';
import type { UseCase } from '../../../shared/application/use-case';
import type { BolsaRepository } from '../../bolsa';
import type { SubscribersRepository } from '../../identidade';
import { AlertaDeAcoes, type ConfigDoAlerta } from '../domain/alerta-de-acoes';
import type { AlertasRepository } from '../domain/alertas-repository';
import { exigirLiberacao } from './liberacao';
import type { LiberacaoDosAlertas } from './ports';
import { visaoDoAlerta, type VisaoDoAlerta } from './visao-do-alerta';

export interface SalvarAlertaInput {
  subscriberId: string;
  config: ConfigDoAlerta;
}

/**
 * Cria ou troca a escolha inteira (PUT). Devolve o mesmo que o GET, com as
 * ações na faixa nova. Dois PUTs da mesma conta ao mesmo tempo na criação: o
 * segundo leva o ConflictError da unique (409), e a tela manda de novo.
 */
export class SalvarAlertaUseCase implements UseCase<SalvarAlertaInput, VisaoDoAlerta> {
  constructor(
    private readonly alertas: AlertasRepository,
    private readonly subscribers: SubscribersRepository,
    private readonly bolsa: BolsaRepository,
    private readonly liberacao: LiberacaoDosAlertas,
    private readonly ids: IdGenerator,
    private readonly clock: Clock,
  ) {}

  async execute({ subscriberId, config }: SalvarAlertaInput): Promise<VisaoDoAlerta> {
    await exigirLiberacao(this.subscribers, this.liberacao, subscriberId);
    const agora = this.clock.now();
    const existente = await this.alertas.findBySubscriber(subscriberId);
    const alerta = existente ?? AlertaDeAcoes.criar({ id: this.ids.generate(), subscriberId, config, agora });
    if (existente) existente.configurar(config, agora);
    await this.alertas.save(alerta);
    return visaoDoAlerta(alerta.config, true, this.bolsa);
  }
}
