import type { Clock, IdGenerator, TransactionManager } from '../../../shared/application/ports';
import type { UseCase } from '../../../shared/application/use-case';
import { BusinessRuleError } from '../../../shared/domain/errors';
import {
  Investimento,
  MAX_INVESTIMENTOS,
  type ClasseInvestimento,
  type DadosDaCotacao,
  type DadosDoLancamento,
  type DiasQueRende,
  type Indexador,
} from '../domain/investimento';
import type { InvestimentosRepository } from '../domain/investimentos-repository';
import { agoraEHoje } from './investimento-da-pessoa';

export interface CriarInvestimentoInput {
  subscriberId: string;
  classe: ClasseInvestimento;
  codigo?: string;
  nome?: string;
  subtipo?: string;
  emissor?: string;
  indexador?: Indexador;
  taxa?: number;
  rendeEm?: DiasQueRende;
  vencimento?: string;
  /** a primeira operação, no mesmo pedido: o investimento nasce com ela ou não nasce */
  lancamento?: DadosDoLancamento;
  /** o preço (cotas) ou o saldo (valor) de um dia */
  cotacao?: DadosDaCotacao;
}

export const LIMITE_DE_INVESTIMENTOS = `Você chegou no limite de ${MAX_INVESTIMENTOS} investimentos. Exclua um que já encerrou pra adicionar outro.`;

/** Um investimento novo, com a primeira operação e a cotação do dia (opcionais) — atômico. */
export class CriarInvestimentoUseCase implements UseCase<CriarInvestimentoInput, Investimento> {
  constructor(
    private readonly investimentos: InvestimentosRepository,
    private readonly transactions: TransactionManager,
    private readonly ids: IdGenerator,
    private readonly clock: Clock,
  ) {}

  async execute(input: CriarInvestimentoInput): Promise<Investimento> {
    const { agora, hoje } = agoraEHoje(this.clock);
    const id = this.ids.generate();
    const operacao = input.lancamento;

    // valida antes de consultar qualquer coisa: campo errado responde 400 sem ir ao banco.
    // Campo a campo, nunca `{ ...input }`: o subscriberId da entrada é o da sessão, não o do corpo
    const investimento = Investimento.criar({
      id,
      subscriberId: input.subscriberId,
      dados: {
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
      lancamento: operacao && {
        id: this.ids.generate(),
        dados: {
          tipo: operacao.tipo,
          data: operacao.data,
          quantidade: operacao.quantidade,
          preco: operacao.preco,
          valor: operacao.valor,
          custos: operacao.custos,
        },
      },
      cotacao: input.cotacao && { data: input.cotacao.data, valor: input.cotacao.valor },
      hoje,
      agora,
    });

    await this.transactions.run(async () => {
      /*
        O teto do motor. Contar e depois gravar não segura dois pedidos
        simultâneos (duplo clique): no pior caso passa um a mais. O teto protege
        a tela e a API de listas sem fim, não a integridade dos dados — travar a
        conta a cada inclusão não compensa.
      */
      if ((await this.investimentos.countBySubscriber(input.subscriberId)) >= MAX_INVESTIMENTOS) {
        throw new BusinessRuleError(LIMITE_DE_INVESTIMENTOS);
      }
      await this.investimentos.save(investimento);
    });
    return investimento;
  }
}
