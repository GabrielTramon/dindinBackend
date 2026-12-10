import type { UseCase } from '../../../shared/application/use-case';
import type { BolsaRepository } from '../../bolsa';
import type { SubscribersRepository } from '../../identidade';
import { ALERTA_PADRAO } from '../domain/alerta-de-acoes';
import type { AlertasRepository } from '../domain/alertas-repository';
import { exigirLiberacao } from './liberacao';
import type { LiberacaoDosAlertas } from './ports';
import { visaoDoAlerta, type VisaoDoAlerta } from './visao-do-alerta';

/** O alerta da pessoa (ou o padrão, se ainda não salvou) e as ações na faixa dele na última varredura. */
export class ObterAlertaUseCase implements UseCase<{ subscriberId: string }, VisaoDoAlerta> {
  constructor(
    private readonly alertas: AlertasRepository,
    private readonly subscribers: SubscribersRepository,
    private readonly bolsa: BolsaRepository,
    private readonly liberacao: LiberacaoDosAlertas,
  ) {}

  async execute({ subscriberId }: { subscriberId: string }): Promise<VisaoDoAlerta> {
    await exigirLiberacao(this.subscribers, this.liberacao, subscriberId);
    const alerta = await this.alertas.findBySubscriber(subscriberId);
    return visaoDoAlerta(alerta?.config ?? ALERTA_PADRAO, alerta !== null, this.bolsa);
  }
}
