import { ConflictError } from '../../../../shared/domain/errors';
import { emOrdem } from '../../../../shared/motor/investimentos';
import { Investimento, type CotacaoProps, type InvestimentoProps } from '../../domain/investimento';
import {
  INVESTIMENTO_ID_EM_USO,
  INVESTIMENTO_MUDOU,
  type InvestimentosRepository,
} from '../../domain/investimentos-repository';

/*
  Repositório em memória que se comporta como o Postgres (mesmas regras dos
  outros in-memory): guarda CÓPIAS profundas do snapshot, emula as constraints
  de que o caso de uso depende e devolve na mesma ordem do Prisma.

  - compare-and-set em `versao`, com as mesmas três respostas: versão lida que
    não é mais a gravada → 409; investimento lido e apagado no meio → 409 (não
    ressuscita); id de investimento de outra pessoa → 409;
  - chaves primárias: o id do investimento e o da operação são únicos no banco
    inteiro (UUID), e a cotação é uma por dia em cada investimento;
  - operações e cotações moram DENTRO do agregado: apagar o investimento já
    leva as duas, que é o que o ON DELETE CASCADE faz do outro lado.

  Sem callback de FK: a única FK do investimento é o dono, e quem chega aqui já
  passou pelo requireAuth, que confere se a conta existe (como grupos).

  O mesmo contrato (investimentos-repository.contract.ts) roda contra esta
  classe e contra a do Prisma.
*/

/** criadoEm, depois id — por unidade de código, como a collation C (os ids do banco são UUID em minúsculas) */
function porCriacao(a: InvestimentoProps, b: InvestimentoProps): number {
  return a.criadoEm.getTime() - b.criadoEm.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

const porData = (a: CotacaoProps, b: CotacaoProps) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0);

export class InMemoryInvestimentosRepository implements InvestimentosRepository {
  private readonly rows = new Map<string, InvestimentoProps>();

  /** Instância nova, com as listas na ordem que o mapper do Prisma devolve. */
  private restore(props: InvestimentoProps): Investimento {
    const copia = structuredClone(props);
    copia.lancamentos = emOrdem(copia.lancamentos);
    copia.cotacoes.sort(porData);
    return Investimento.restaurar(copia);
  }

  private doDono(subscriberId: string): InvestimentoProps[] {
    return [...this.rows.values()].filter((i) => i.subscriberId === subscriberId);
  }

  async listBySubscriber(subscriberId: string): Promise<Investimento[]> {
    return this.doDono(subscriberId)
      .sort(porCriacao)
      .map((i) => this.restore(i));
  }

  async findById(id: string, subscriberId: string): Promise<Investimento | null> {
    const row = this.rows.get(id);
    return row && row.subscriberId === subscriberId ? this.restore(row) : null;
  }

  async countBySubscriber(subscriberId: string): Promise<number> {
    return this.doDono(subscriberId).length;
  }

  async save(investimento: Investimento): Promise<void> {
    const props = investimento.toSnapshot();
    const gravado = this.rows.get(props.id);

    // tudo conferido antes de gravar: no Postgres, qualquer violação desfaz a transação inteira
    if (gravado && gravado.subscriberId !== props.subscriberId) throw new ConflictError(INVESTIMENTO_ID_EM_USO);
    if (gravado && gravado.versao !== props.versao) throw new ConflictError(INVESTIMENTO_MUDOU);
    if (!gravado && props.versao !== 0) throw new ConflictError(INVESTIMENTO_MUDOU);

    const idsDasOperacoes = new Set(props.lancamentos.map((l) => l.id));
    const diasDasCotacoes = new Set(props.cotacoes.map((c) => c.data));
    const repetido =
      idsDasOperacoes.size !== props.lancamentos.length ||
      diasDasCotacoes.size !== props.cotacoes.length ||
      [...this.rows.values()].some((outro) => outro.id !== props.id && outro.lancamentos.some((l) => idsDasOperacoes.has(l.id)));
    if (repetido) throw new ConflictError(INVESTIMENTO_ID_EM_USO);

    // a versão sobe no "banco"; a entidade continua com a que leu
    this.rows.set(props.id, structuredClone({ ...props, versao: props.versao + 1 }));
  }

  async delete(id: string, subscriberId: string): Promise<void> {
    if (this.rows.get(id)?.subscriberId === subscriberId) this.rows.delete(id);
  }

  async deleteAllBySubscriber(subscriberId: string): Promise<void> {
    for (const i of this.doDono(subscriberId)) this.rows.delete(i.id);
  }
}
