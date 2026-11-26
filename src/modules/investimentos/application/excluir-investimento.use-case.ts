import type { UseCase } from '../../../shared/application/use-case';
import type { InvestimentosRepository } from '../domain/investimentos-repository';
import { investimentoDaPessoa } from './investimento-da-pessoa';

export interface ExcluirInvestimentoInput {
  subscriberId: string;
  investimentoId: string;
}

/** Exclui o investimento com as operações e as cotações. */
export class ExcluirInvestimentoUseCase implements UseCase<ExcluirInvestimentoInput, void> {
  constructor(private readonly investimentos: InvestimentosRepository) {}

  async execute({ subscriberId, investimentoId }: ExcluirInvestimentoInput): Promise<void> {
    const investimento = await investimentoDaPessoa(this.investimentos, investimentoId, subscriberId);
    // o delete também filtra pelo dono: a garantia não depende só da busca acima
    await this.investimentos.delete(investimento.id, subscriberId);
  }
}
