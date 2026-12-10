import type { Clock, TransactionManager } from '../../../shared/application/ports';
import type { UseCase } from '../../../shared/application/use-case';
import type { ClasseInvestimento, DiasQueRende, Indexador, Investimento } from '../domain/investimento';
import type { InvestimentosRepository } from '../domain/investimentos-repository';
import { agoraEHoje, investimentoDaPessoa } from './investimento-da-pessoa';

export interface AlterarInvestimentoInput {
  subscriberId: string;
  investimentoId: string;
  /** undefined = não mexe; só troca dentro do mesmo modo */
  classe?: ClasseInvestimento;
  /** undefined = não mexe; null = limpa */
  codigo?: string | null;
  nome?: string | null;
  subtipo?: string | null;
  emissor?: string | null;
  indexador?: Indexador | null;
  taxa?: number | null;
  rendeEm?: DiasQueRende | null;
  vencimento?: string | null;
}

/**
 * Troca os dados de um investimento (as operações e as cotações têm rota
 * própria). Ler, mudar e gravar numa transação; a gravação é compare-and-set
 * na versão lida — outra aba que gravou no meio vira 409, sem tentar de novo
 * sozinho: quem decide de novo é a pessoa, com o investimento atualizado.
 */
export class AlterarInvestimentoUseCase implements UseCase<AlterarInvestimentoInput, Investimento> {
  constructor(
    private readonly investimentos: InvestimentosRepository,
    private readonly transactions: TransactionManager,
    private readonly clock: Clock,
  ) {}

  execute(input: AlterarInvestimentoInput): Promise<Investimento> {
    return this.transactions.run(async () => {
      const investimento = await investimentoDaPessoa(this.investimentos, input.investimentoId, input.subscriberId);
      const { agora, hoje } = agoraEHoje(this.clock);
      // campo a campo: nada além dos dados do investimento chega na entidade
      investimento.alterar(
        {
          classe: input.classe,
          codigo: input.codigo,
          nome: input.nome,
          subtipo: input.subtipo,
          emissor: input.emissor,
          indexador: input.indexador,
          taxa: input.taxa,
          rendeEm: input.rendeEm,
          vencimento: input.vencimento,
        },
        hoje,
        agora,
      );
      await this.investimentos.save(investimento);
      return investimento;
    });
  }
}
