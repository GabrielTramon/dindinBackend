import type { Clock, TransactionManager } from '../../../shared/application/ports';
import type { UseCase } from '../../../shared/application/use-case';
import type { Investimento } from '../domain/investimento';
import type { InvestimentosRepository } from '../domain/investimentos-repository';
import { investimentoDaPessoa } from './investimento-da-pessoa';

export interface RemoverLancamentoInput {
  subscriberId: string;
  investimentoId: string;
  lancamentoId: string;
}

/** Apaga uma operação — menos a que sustenta outra (a compra de uma venda que vem depois). */
export class RemoverLancamentoUseCase implements UseCase<RemoverLancamentoInput, Investimento> {
  constructor(
    private readonly investimentos: InvestimentosRepository,
    private readonly transactions: TransactionManager,
    private readonly clock: Clock,
  ) {}

  execute({ subscriberId, investimentoId, lancamentoId }: RemoverLancamentoInput): Promise<Investimento> {
    return this.transactions.run(async () => {
      const investimento = await investimentoDaPessoa(this.investimentos, investimentoId, subscriberId);
      investimento.removerLancamento(lancamentoId, this.clock.now());
      await this.investimentos.save(investimento);
      return investimento;
    });
  }
}
