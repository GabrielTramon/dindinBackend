// API pública do módulo investimentos: só contratos. Adaptadores (Prisma, memória, HTTP) ficam em ./infra.
export { Investimento, MAX_COTACOES, MAX_INVESTIMENTOS, MAX_LANCAMENTOS } from './domain/investimento';
export type {
  AlteracaoDoInvestimento,
  ClasseInvestimento,
  CotacaoProps,
  DadosDaCotacao,
  DadosDoInvestimento,
  DadosDoLancamento,
  DiasQueRende,
  Indexador,
  InvestimentoProps,
  LancamentoProps,
  NovoInvestimento,
  TipoLancamento,
} from './domain/investimento';
export type { InvestimentosRepository } from './domain/investimentos-repository';
