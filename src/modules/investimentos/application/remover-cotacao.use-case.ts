import type { Clock, TransactionManager } from '../../../shared/application/ports';
import type { UseCase } from '../../../shared/application/use-case';
import type { Investimento } from '../domain/investimento';
import type { InvestimentosRepository } from '../domain/investimentos-repository';
import { investimentoDaPessoa } from './investimento-da-pessoa';

export interface RemoverCotacaoInput {
  subscriberId: string;
  investimentoId: string;
  /** "AAAA-MM-DD" */
  data: string;
}

/** Apaga a cotação (ou o saldo) de um dia. */
export class RemoverCotacaoUseCase implements UseCase<RemoverCotacaoInput, Investimento> {
  constructor(
    private readonly investimentos: InvestimentosRepository,
    private readonly transactions: TransactionManager,
    private readonly clock: Clock,
  ) {}

  execute({ subscriberId, investimentoId, data }: RemoverCotacaoInput): Promise<Investimento> {
    return this.transactions.run(async () => {
      const investimento = await investimentoDaPessoa(this.investimentos, investimentoId, subscriberId);
      investimento.removerCotacao(data, this.clock.now());
      await this.investimentos.save(investimento);
      return investimento;
    });
  }
}
