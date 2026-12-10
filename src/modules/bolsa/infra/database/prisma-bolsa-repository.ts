import { dateOnlyToDb } from '../../../../shared/infra/database/date-only';
import { numberToDecimal } from '../../../../shared/infra/database/decimal';
import type { PrismaDatabase } from '../../../../shared/infra/database/prisma';
import { fimDoMes } from '../../../../shared/motor/datas';
import type { AnaliseDaAcao, CotacaoDiaria, FundamentosDaAcao, JurosDoDia, Varredura } from '../../domain/bolsa';
import type { BolsaRepository } from '../../domain/bolsa-repository';
import {
  analiseToDomain,
  analiseToPersistence,
  cotacaoToDomain,
  cotacaoToPersistence,
  fundamentosToDomain,
  fundamentosToPersistence,
  varreduraToDomain,
} from './bolsa.mapper';

/*
  Os números da bolsa nas tabelas bolsa_cotacoes (PK código + pregão),
  bolsa_fundamentos e bolsa_analises (PK código) e bolsa_varreduras (PK dia).
*/

/** linhas por INSERT: sete parâmetros cada, bem longe do teto de 65 535 do Postgres */
const LINHAS_POR_INSERT = 1_000;

export class PrismaBolsaRepository implements BolsaRepository {
  constructor(private readonly db: PrismaDatabase) {}

  async salvarCotacoes(cotacoes: readonly CotacaoDiaria[]): Promise<void> {
    if (cotacoes.length === 0) return;
    const linhas = cotacoes.map(cotacaoToPersistence);
    // um lote só: no erro do meio, nada entra (e ON CONFLICT DO NOTHING deixa o que já estava)
    await this.db.transaction(async () => {
      for (let i = 0; i < linhas.length; i += LINHAS_POR_INSERT) {
        await this.db.client.cotacaoDaBolsa.createMany({ data: linhas.slice(i, i + LINHAS_POR_INSERT), skipDuplicates: true });
      }
    });
  }

  async listarCotacoesDesde(desde: string): Promise<CotacaoDiaria[]> {
    const rows = await this.db.client.cotacaoDaBolsa.findMany({
      where: { data: { gte: dateOnlyToDb(desde) } },
      orderBy: [{ codigo: 'asc' }, { data: 'asc' }],
    });
    return rows.map(cotacaoToDomain);
  }

  async apagarCotacoesAntesDe(data: string): Promise<void> {
    await this.db.client.cotacaoDaBolsa.deleteMany({ where: { data: { lt: dateOnlyToDb(data) } } });
  }

  async salvarFundamentos(fundamentos: FundamentosDaAcao): Promise<void> {
    const linha = fundamentosToPersistence(fundamentos);
    await this.db.client.fundamentosDaBolsa.upsert({
      where: { codigo: linha.codigo },
      create: linha,
      update: { acao: linha.acao, buscadoEm: linha.buscadoEm },
    });
  }

  async listarFundamentos(): Promise<FundamentosDaAcao[]> {
    const rows = await this.db.client.fundamentosDaBolsa.findMany({ orderBy: { codigo: 'asc' } });
    return rows.map(fundamentosToDomain);
  }

  async trocarAnalises(data: string, analises: readonly AnaliseDaAcao[]): Promise<void> {
    const linhas = analises.map((a) => analiseToPersistence(data, a));
    await this.db.transaction(async () => {
      await this.db.client.analiseDaBolsa.deleteMany({});
      for (let i = 0; i < linhas.length; i += LINHAS_POR_INSERT) {
        await this.db.client.analiseDaBolsa.createMany({ data: linhas.slice(i, i + LINHAS_POR_INSERT) });
      }
    });
  }

  async listarAnalises(): Promise<AnaliseDaAcao[]> {
    const rows = await this.db.client.analiseDaBolsa.findMany({ orderBy: { codigo: 'asc' } });
    return rows.map(analiseToDomain);
  }

  async registrarPedidos(data: string, quantos: number): Promise<void> {
    // INSERT ... ON CONFLICT DO UPDATE SET pedidos = pedidos + n: a soma é do banco, não de quem leu antes
    await this.db.client.varreduraDaBolsa.upsert({
      where: { data: dateOnlyToDb(data) },
      create: { data: dateOnlyToDb(data), pedidos: quantos },
      update: { pedidos: { increment: quantos } },
    });
  }

  async pedidosNoMes(mes: string): Promise<number> {
    const soma = await this.db.client.varreduraDaBolsa.aggregate({
      where: { data: { gte: dateOnlyToDb(`${mes}-01`), lte: dateOnlyToDb(fimDoMes(mes)) } },
      _sum: { pedidos: true },
    });
    return soma._sum.pedidos ?? 0;
  }

  async buscarVarredura(data: string): Promise<Varredura | null> {
    const row = await this.db.client.varreduraDaBolsa.findUnique({ where: { data: dateOnlyToDb(data) } });
    return row ? varreduraToDomain(row) : null;
  }

  async concluirVarredura(data: string, juros: JurosDoDia, concluidaEm: Date): Promise<void> {
    const campos = { cdi: numberToDecimal(juros.cdi), ipca: numberToDecimal(juros.ipca), concluidaEm };
    await this.db.client.varreduraDaBolsa.upsert({
      where: { data: dateOnlyToDb(data) },
      create: { data: dateOnlyToDb(data), ...campos },
      update: campos,
    });
  }

  async ultimaVarreduraConcluida(): Promise<Varredura | null> {
    const row = await this.db.client.varreduraDaBolsa.findFirst({
      where: { concluidaEm: { not: null } },
      orderBy: { data: 'desc' },
    });
    return row ? varreduraToDomain(row) : null;
  }
}
