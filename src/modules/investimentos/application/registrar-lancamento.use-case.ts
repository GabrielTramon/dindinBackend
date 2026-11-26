import type { Clock, IdGenerator, TransactionManager } from '../../../shared/application/ports';
import type { UseCase } from '../../../shared/application/use-case';
import type { Investimento, TipoLancamento } from '../domain/investimento';
import type { InvestimentosRepository } from '../domain/investimentos-repository';
import { agoraEHoje, investimentoDaPessoa } from './investimento-da-pessoa';

export interface RegistrarLancamentoInput {
  subscriberId: string;
  investimentoId: string;
  tipo: TipoLancamento;
  data: string;
  quantidade?: number;
  preco?: number;
  valor?: number;
  custos?: number;
}

export interface LancamentoRegistrado {
  /** o investimento inteiro, já com a operação no lugar dela na ordem */
  investimento: Investimento;
  /** o id da operação nova (vai no Location) */
  lancamentoId: string;
}

/** Uma operação nova (compra, venda, provento) num investimento da pessoa. */
export class RegistrarLancamentoUseCase implements UseCase<RegistrarLancamentoInput, LancamentoRegistrado> {
  constructor(
    private readonly investimentos: InvestimentosRepository,
    private readonly transactions: TransactionManager,
    private readonly ids: IdGenerator,
    private readonly clock: Clock,
  ) {}

  execute(input: RegistrarLancamentoInput): Promise<LancamentoRegistrado> {
    return this.transactions.run(async () => {
      const investimento = await investimentoDaPessoa(this.investimentos, input.investimentoId, input.subscriberId);
      const { agora, hoje } = agoraEHoje(this.clock);
      const lancamentoId = this.ids.generate();
      investimento.registrarLancamento(
        lancamentoId,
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
      // compare-and-set na versão lida: outra aba que gravou no meio vira 409, sem tentar de novo sozinho
      await this.investimentos.save(investimento);
      return { investimento, lancamentoId };
    });
  }
}
