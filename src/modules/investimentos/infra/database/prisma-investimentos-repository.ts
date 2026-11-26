import { ConflictError } from '../../../../shared/domain/errors';
import type { PrismaDatabase } from '../../../../shared/infra/database/prisma';
import { isUniqueViolation } from '../../../../shared/infra/database/prisma-errors';
import type { Investimento } from '../../domain/investimento';
import {
  INVESTIMENTO_ID_EM_USO,
  INVESTIMENTO_MUDOU,
  type InvestimentosRepository,
} from '../../domain/investimentos-repository';
import { toDomain, toPersistence } from './investimento.mapper';

/*
  O agregado em três tabelas: investimentos, lancamentos_investimento e
  cotacoes_investimento. A leitura traz tudo junto (include); a gravação regrava
  tudo numa transação, com compare-and-set na versão da linha do investimento
  (ver a interface).

  As operações e as cotações saem do banco ordenadas pelo mapper, com a regra
  do motor — o modo memória ordena igual.
*/

const COM_FILHOS = { lancamentos: true, cotacoes: true } as const;

export class PrismaInvestimentosRepository implements InvestimentosRepository {
  constructor(private readonly db: PrismaDatabase) {}

  async listBySubscriber(subscriberId: string): Promise<Investimento[]> {
    const rows = await this.db.client.investimento.findMany({
      where: { subscriberId },
      // criados no mesmo milissegundo: o id desempata de forma estável, como em memória
      orderBy: [{ criadoEm: 'asc' }, { id: 'asc' }],
      include: COM_FILHOS,
    });
    return rows.map(toDomain);
  }

  async findById(id: string, subscriberId: string): Promise<Investimento | null> {
    const row = await this.db.client.investimento.findFirst({ where: { id, subscriberId }, include: COM_FILHOS });
    return row ? toDomain(row) : null;
  }

  countBySubscriber(subscriberId: string): Promise<number> {
    return this.db.client.investimento.count({ where: { subscriberId } });
  }

  async save(investimento: Investimento): Promise<void> {
    const { investimento: linha, lancamentos, cotacoes } = toPersistence(investimento);
    // a data de criação só entra no INSERT: numa linha que existe, ela não muda
    const { id, subscriberId, criadoEm: _criadoEm, ...campos } = linha;
    const versaoLida = investimento.versao;

    try {
      await this.db.transaction(async () => {
        const client = this.db.client;

        /*
          O compare-and-set: o UPDATE só acha a linha se ela ainda for da pessoa
          e estiver na versão que foi lida. Em READ COMMITTED, uma gravação
          concorrente espera a outra terminar e reavalia o WHERE — a versão já
          subiu, e ela não acha nada.
        */
        const { count } = await client.investimento.updateMany({
          where: { id, subscriberId, versao: versaoLida },
          data: { ...campos, versao: versaoLida + 1 },
        });

        if (count === 1) {
          // o agregado viaja inteiro: as listas de agora substituem as de antes
          await client.lancamentoInvestimento.deleteMany({ where: { investimentoId: id } });
          if (lancamentos.length > 0) {
            await client.lancamentoInvestimento.createMany({
              data: lancamentos.map((l) => ({ ...l, investimentoId: id })),
            });
          }
          await client.cotacaoInvestimento.deleteMany({ where: { investimentoId: id } });
          if (cotacoes.length > 0) {
            await client.cotacaoInvestimento.createMany({ data: cotacoes.map((c) => ({ ...c, investimentoId: id })) });
          }
          return;
        }

        // nada atualizado: a linha diz por quê
        const existente = await client.investimento.findUnique({ where: { id }, select: { subscriberId: true } });
        if (existente) {
          // da pessoa: outra aba gravou no meio; de outra pessoa: o id nunca é sobrescrito
          throw new ConflictError(existente.subscriberId === subscriberId ? INVESTIMENTO_MUDOU : INVESTIMENTO_ID_EM_USO);
        }
        // lido e apagado no meio (outra aba excluiu): gravar agora ressuscitaria o que a pessoa apagou
        if (versaoLida !== 0) throw new ConflictError(INVESTIMENTO_MUDOU);

        await client.investimento.create({
          data: {
            ...linha,
            versao: versaoLida + 1,
            ...(lancamentos.length > 0 ? { lancamentos: { createMany: { data: lancamentos } } } : {}),
            ...(cotacoes.length > 0 ? { cotacoes: { createMany: { data: cotacoes } } } : {}),
          },
        });
      });
    } catch (error) {
      /*
        Nada é capturado e seguido DENTRO da transação: no Postgres, depois de um
        erro ela fica abortada (25P02). Aqui ela já foi desfeita (ou a de fora vai
        ser, porque o erro sobe): só traduz a chave primária violada — o id do
        investimento ou de uma operação que já existe — e relança.
      */
      throw isUniqueViolation(error) ? new ConflictError(INVESTIMENTO_ID_EM_USO) : error;
    }
  }

  async delete(id: string, subscriberId: string): Promise<void> {
    // deleteMany com o dono no filtro: de outra pessoa ou inexistente apaga 0 linhas, sem erro.
    // Operações e cotações vão junto pelo ON DELETE CASCADE de investimento_id
    await this.db.client.investimento.deleteMany({ where: { id, subscriberId } });
  }

  async deleteAllBySubscriber(subscriberId: string): Promise<void> {
    await this.db.client.investimento.deleteMany({ where: { subscriberId } });
  }
}
