import type { UseCase } from '../../../shared/application/use-case';
import type { Investimento } from '../domain/investimento';
import type { InvestimentosRepository } from '../domain/investimentos-repository';

export interface ListarInvestimentosInput {
  subscriberId: string;
}

/** Os investimentos da pessoa, na ordem em que foram criados, com as operações e as cotações. */
export class ListarInvestimentosUseCase implements UseCase<ListarInvestimentosInput, Investimento[]> {
  constructor(private readonly investimentos: InvestimentosRepository) {}

  execute({ subscriberId }: ListarInvestimentosInput): Promise<Investimento[]> {
    return this.investimentos.listBySubscriber(subscriberId);
  }
}
