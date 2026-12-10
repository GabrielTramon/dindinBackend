import { beforeEach, describe, expect, it } from 'vitest';
import type { DadosDaAcao } from '../../../../shared/motor/dados-da-acao';
import type { CotacaoDiaria } from '../../domain/bolsa';
import type { BolsaRepository } from '../../domain/bolsa-repository';

/*
  Contrato de BolsaRepository: o mesmo comportamento pra qualquer
  implementação. Roda contra a versão em memória
  (in-memory-bolsa-repository.test.ts) e contra a do Prisma num Postgres de
  verdade (*.integration.test.ts). Dado público: o harness só entrega o
  repositório, vazio.
*/

export interface BolsaRepositoryHarness {
  repo: BolsaRepository;
}

const cotacao = (codigo: string, data: string, fechamento: number, extra: Partial<CotacaoDiaria> = {}): CotacaoDiaria => ({
  codigo,
  data,
  fechamento,
  minima: null,
  maxima: null,
  fechamentoAjustado: null,
  volume: null,
  ...extra,
});

const dados = (codigo: string, preco: number): DadosDaAcao => ({
  codigo,
  nome: `Empresa ${codigo}`,
  preco,
  precoEm: '2026-12-10T22:00:00.000Z',
  periodos: { '30d': { minima: preco - 1, maxima: preco + 1, valorizacao: -2.5 } },
  pl: 7.5,
  roe: 18.2,
  dividaEbitda: null,
  dy: 6.1,
  bancoOuSeguradora: false,
  lucros: { anos: [{ ano: 2024, lucro: -1_500_000 }, { ano: 2025, lucro: 2_750_000_000 }], ultimos12Meses: null },
});

export function describeBolsaRepositoryContract(nome: string, setup: () => Promise<BolsaRepositoryHarness>) {
  describe(`BolsaRepository — ${nome}`, () => {
    let h: BolsaRepositoryHarness;

    beforeEach(async () => {
      h = await setup();
    });

    it('vazio: nada guardado, nenhum pedido, nenhuma varredura', async () => {
      expect(await h.repo.listarCotacoesDesde('2000-01-01')).toEqual([]);
      expect(await h.repo.listarFundamentos()).toEqual([]);
      expect(await h.repo.listarAnalises()).toEqual([]);
      expect(await h.repo.pedidosNoMes('2026-12')).toBe(0);
      expect(await h.repo.buscarVarredura('2026-12-10')).toBeNull();
      expect(await h.repo.ultimaVarreduraConcluida()).toBeNull();
    });

    it('cotações: por código e depois por data, de `desde` em diante, com as 6 casas, os nulos e volume grande', async () => {
      await h.repo.salvarCotacoes([
        cotacao('WEGE3', '2026-12-10', 40.123456, { volume: 1_234_567_890 }),
        cotacao('BBAS3', '2026-12-10', 15.6),
        cotacao('WEGE3', '2026-12-09', 39.5, { minima: 39.1, maxima: 40.02, fechamentoAjustado: 39.27, volume: 0 }),
        cotacao('BBAS3', '2026-12-08', 15.1),
      ]);

      expect(await h.repo.listarCotacoesDesde('2000-01-01')).toEqual([
        cotacao('BBAS3', '2026-12-08', 15.1),
        cotacao('BBAS3', '2026-12-10', 15.6),
        cotacao('WEGE3', '2026-12-09', 39.5, { minima: 39.1, maxima: 40.02, fechamentoAjustado: 39.27, volume: 0 }),
        cotacao('WEGE3', '2026-12-10', 40.123456, { volume: 1_234_567_890 }),
      ]);
      expect((await h.repo.listarCotacoesDesde('2026-12-09')).map((c) => `${c.codigo} ${c.data}`)).toEqual([
        'BBAS3 2026-12-10',
        'WEGE3 2026-12-09',
        'WEGE3 2026-12-10',
      ]);
    });

    it('cotação idempotente: o (código, pregão) guardado fica como está; no mesmo lote, vale o primeiro', async () => {
      await h.repo.salvarCotacoes([cotacao('PETR4', '2026-12-10', 41.44), cotacao('PETR4', '2026-12-10', 99)]);
      await h.repo.salvarCotacoes([cotacao('PETR4', '2026-12-10', 50, { minima: 40 }), cotacao('PETR4', '2026-12-11', 42)]);
      await h.repo.salvarCotacoes([]);

      expect(await h.repo.listarCotacoesDesde('2000-01-01')).toEqual([
        cotacao('PETR4', '2026-12-10', 41.44),
        cotacao('PETR4', '2026-12-11', 42),
      ]);
    });

    it('apaga só os preços de antes da data', async () => {
      await h.repo.salvarCotacoes([
        cotacao('VALE3', '2026-08-01', 60),
        cotacao('VALE3', '2026-08-02', 61),
        cotacao('VALE3', '2026-12-10', 62),
      ]);
      await h.repo.apagarCotacoesAntesDe('2026-08-02');
      expect((await h.repo.listarCotacoesDesde('2000-01-01')).map((c) => c.data)).toEqual(['2026-08-02', '2026-12-10']);
    });

    it('fundamentos: gravar de novo troca; a resposta da brapi volta inteira; o que sai é cópia', async () => {
      const acao = {
        symbol: 'ITUB4',
        regularMarketPrice: 35.2,
        summaryProfile: { industry: 'Banks—Regional', industryKey: null },
        defaultKeyStatistics: { trailingPE: 9.1, dividendYield: 0.071, '52WeekChange': -0.12 },
      };
      await h.repo.salvarFundamentos({ codigo: 'ITUB4', acao, buscadoEm: new Date('2026-11-10T22:00:00.000Z') });
      await h.repo.salvarFundamentos({ codigo: 'BBAS3', acao: { symbol: 'BBAS3' }, buscadoEm: new Date('2026-12-01T22:00:00.000Z') });
      await h.repo.salvarFundamentos({
        codigo: 'ITUB4',
        acao: { ...acao, regularMarketPrice: 36 },
        buscadoEm: new Date('2026-12-10T22:00:00.000Z'),
      });

      const lidos = await h.repo.listarFundamentos();
      expect(lidos).toEqual([
        { codigo: 'BBAS3', acao: { symbol: 'BBAS3' }, buscadoEm: new Date('2026-12-01T22:00:00.000Z') },
        { codigo: 'ITUB4', acao: { ...acao, regularMarketPrice: 36 }, buscadoEm: new Date('2026-12-10T22:00:00.000Z') },
      ]);
      lidos[1]!.acao.regularMarketPrice = 1;
      expect((await h.repo.listarFundamentos())[1]!.acao.regularMarketPrice).toBe(36);
    });

    it('análises: a troca leva TODAS as de antes, com o pregão da troca', async () => {
      await h.repo.trocarAnalises('2026-12-09', [
        { codigo: 'WEGE3', data: '2026-12-09', dados: dados('WEGE3', 40) },
        { codigo: 'ABEV3', data: '2026-12-09', dados: dados('ABEV3', 12) },
      ]);
      expect((await h.repo.listarAnalises()).map((a) => a.codigo)).toEqual(['ABEV3', 'WEGE3']);

      await h.repo.trocarAnalises('2026-12-10', [{ codigo: 'WEGE3', data: '2026-12-09', dados: dados('WEGE3', 41) }]);
      expect(await h.repo.listarAnalises()).toEqual([{ codigo: 'WEGE3', data: '2026-12-10', dados: dados('WEGE3', 41) }]);

      await h.repo.trocarAnalises('2026-12-11', []);
      expect(await h.repo.listarAnalises()).toEqual([]);
    });

    it('pedidos: somam no dia e no mês, sem passar pro mês vizinho', async () => {
      await h.repo.registrarPedidos('2026-11-30', 7);
      await h.repo.registrarPedidos('2026-12-01', 1);
      await h.repo.registrarPedidos('2026-12-01', 2);
      await h.repo.registrarPedidos('2026-12-31', 4);

      expect(await h.repo.pedidosNoMes('2026-11')).toBe(7);
      expect(await h.repo.pedidosNoMes('2026-12')).toBe(7);
      expect(await h.repo.pedidosNoMes('2027-01')).toBe(0);
      expect(await h.repo.buscarVarredura('2026-12-01')).toEqual({
        data: '2026-12-01',
        pedidos: 3,
        cdi: null,
        ipca: null,
        concluidaEm: null,
      });
    });

    it('varredura: concluir guarda os juros e mantém os pedidos; a última concluída ignora a que não terminou', async () => {
      await h.repo.registrarPedidos('2026-12-09', 5);
      await h.repo.concluirVarredura('2026-12-09', { cdi: 14.9, ipca: 4.4635 }, new Date('2026-12-09T22:05:00.000Z'));
      // concluir sem pedido nenhum antes cria a linha
      await h.repo.concluirVarredura('2026-12-08', { cdi: null, ipca: null }, new Date('2026-12-08T22:05:00.000Z'));
      await h.repo.registrarPedidos('2026-12-10', 1);

      expect(await h.repo.buscarVarredura('2026-12-09')).toEqual({
        data: '2026-12-09',
        pedidos: 5,
        cdi: 14.9,
        ipca: 4.4635,
        concluidaEm: new Date('2026-12-09T22:05:00.000Z'),
      });
      expect(await h.repo.buscarVarredura('2026-12-08')).toEqual({
        data: '2026-12-08',
        pedidos: 0,
        cdi: null,
        ipca: null,
        concluidaEm: new Date('2026-12-08T22:05:00.000Z'),
      });
      expect((await h.repo.ultimaVarreduraConcluida())?.data).toBe('2026-12-09');
    });
  });
}
