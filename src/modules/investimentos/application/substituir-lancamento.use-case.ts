import type { Clock, TransactionManager } from '../../../shared/application/ports';
import type { UseCase } from '../../../shared/application/use-case';
import type { Investimento, TipoLancamento } from '../domain/investimento';
import type { InvestimentosRepository } from '../domain/investimentos-repository';
import { agoraEHoje, investimentoDaPessoa } from './investimento-da-pessoa';

export interface SubstituirLancamentoInput {
  subscriberId: string;
  investimentoId: string;
  lancamentoId: string;
  tipo: TipoLancamento;
  data: string;
  quantidade?: number;
  preco?: number;
  valor?: number;
  custos?: number;
}

/** Troca uma operação inteira (PUT): o que não veio deixa de existir nela. */
export class SubstituirLancamentoUseCase implements UseCase<SubstituirLancamentoInput, Investimento> {
  constructor(
    private readonly investimentos: InvestimentosRepository,
    private readonly transactions: TransactionManager,
    private readonly clock: Clock,
  ) {}

  execute(input: SubstituirLancamentoInput): Promise<Investimento> {
    return this.transactions.run(async () => {
      const investimento = await investimentoDaPessoa(this.investimentos, input.investimentoId, input.subscriberId);
      const { agora, hoje } = agoraEHoje(this.clock);
      investimento.substituirLancamento(
        input.lancamentoId,
        {
          tipo: input.tipo,
          data: input.data,
          quantidade: input.quantidade,
          preco: input.preco,
          valor: input.valor,
          custos: input.custos,
        },
        hoje,
        agora,
      );
      await this.investimentos.save(investimento);
      return investimento;
    });
  }
}
