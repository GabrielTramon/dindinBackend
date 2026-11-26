import type { Investimento } from './investimento';

/** O 409 da gravação concorrente: a pessoa mexeu no mesmo investimento em outra aba ou aparelho. */
export const INVESTIMENTO_MUDOU = 'Esse investimento mudou em outra aba ou aparelho. Atualize a página e tente de novo.';

/** O id já é de um investimento de outra pessoa (na prática, nunca: o id é um UUID do servidor). */
export const INVESTIMENTO_ID_EM_USO = 'Não deu pra salvar o investimento. Recarregue a página e tente de novo.';

export interface InvestimentosRepository {
  /**
   * Os investimentos da pessoa na ordem de criação (criadoEm, depois id). Em
   * cada um, as operações na ordem do motor (emOrdem: data; no mesmo dia
   * compra → venda → provento; depois id) e as cotações por data.
   */
  listBySubscriber(subscriberId: string): Promise<Investimento[]>;

  /** null também quando o investimento existe mas é de outra pessoa. Listas na mesma ordem de listBySubscriber. */
  findById(id: string, subscriberId: string): Promise<Investimento | null>;

  countBySubscriber(subscriberId: string): Promise<number>;

  /**
   * Grava o agregado inteiro — os dados, as operações e as cotações — de uma
   * vez: atômico, abre transação própria se não houver uma aberta.
   *
   * Compare-and-set em `versao`: só grava se a linha ainda estiver na versão em
   * que o investimento foi lido, e a versão sobe 1. Investimento novo (versao 0)
   * é inserido já na versão 1. NÃO muda a entidade (a versão dela continua a lida).
   *
   * No Prisma: updateMany({ where: { id, subscriberId, versao } }) e count === 1;
   * com count 0, a linha diz por quê. Em Postgres READ COMMITTED, o UPDATE da
   * segunda gravação espera a primeira terminar e reavalia o WHERE: a versão já
   * subiu e ela não encontra a linha. O PGlite (uma sessão) não reproduz a
   * corrida; o contrato prova o compare-and-set com duas cópias lidas na mesma versão.
   *
   * @throws ConflictError(INVESTIMENTO_MUDOU) quando a versão gravada não é mais a lida, ou
   *   quando o investimento lido foi apagado no meio (não ressuscita)
   * @throws ConflictError(INVESTIMENTO_ID_EM_USO) quando o id é de um investimento de outra pessoa
   */
  save(investimento: Investimento): Promise<void>;

  /** Só apaga se for da pessoa; as operações e cotações vão junto. Inexistente não é erro. */
  delete(id: string, subscriberId: string): Promise<void>;

  /** Exclusão da conta (LGPD): todos os da pessoa, com operações e cotações. */
  deleteAllBySubscriber(subscriberId: string): Promise<void>;
}
