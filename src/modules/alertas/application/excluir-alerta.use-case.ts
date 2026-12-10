import type { UseCase } from '../../../shared/application/use-case';
import type { AlertasRepository } from '../domain/alertas-repository';

/**
 * Apaga o alerta da pessoa. Não pede liberação: quem saiu da lista dos
 * liberados continua podendo apagar o que é seu. Não ter alerta é ok (204).
 */
export class ExcluirAlertaUseCase implements UseCase<{ subscriberId: string }, void> {
  constructor(private readonly alertas: AlertasRepository) {}

  async execute({ subscriberId }: { subscriberId: string }): Promise<void> {
    await this.alertas.deleteBySubscriber(subscriberId);
  }
}
