import type { Clock, TransactionManager } from '../../../shared/application/ports';
import type { UseCase } from '../../../shared/application/use-case';
import type { Investimento } from '../domain/investimento';
import type { InvestimentosRepository } from '../domain/investimentos-repository';
import { agoraEHoje, investimentoDaPessoa } from './investimento-da-pessoa';

export interface DefinirCotacaoInput {
  subscriberId: string;
  investimentoId: string;
  /** "AAAA-MM-DD": uma cotação por dia */
  data: string;
  /** cotas: o preço de UMA unidade; valor: o saldo inteiro */
  valor: number;
}

/** Cria ou troca a cotação (ou o saldo) de um dia. */
export class DefinirCotacaoUseCase implements UseCase<DefinirCotacaoInput, Investimento> {
  constructor(
    private readonly investimentos: InvestimentosRepository,
    private readonly transactions: TransactionManager,
    private readonly clock: Clock,
  ) {}

  execute({ subscriberId, investimentoId, data, valor }: DefinirCotacaoInput): Promise<Investimento> {
    return this.transactions.run(async () => {
      const investimento = await investimentoDaPessoa(this.investimentos, investimentoId, subscriberId);
      const { agora, hoje } = agoraEHoje(this.clock);
      investimento.definirCotacao(data, valor, hoje, agora);
      await this.investimentos.save(investimento);
      return investimento;
    });
  }
}
