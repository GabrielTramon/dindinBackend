// API pública do módulo bolsa: só contratos. Adaptadores (Prisma, memória, brapi, Banco Central) ficam em ./infra.
export { REGRAS_DA_BOLSA } from './domain/bolsa';
export { entradaDaAnalise, notasDaBolsa } from './domain/notas';
export type { NotaDaAcao } from './domain/notas';
export type { AnaliseDaAcao, CotacaoDiaria, FundamentosDaAcao, ItemDaLista, JurosDoDia, Varredura } from './domain/bolsa';
export type { BolsaRepository } from './domain/bolsa-repository';
export type { AcaoDaFonte, BolsaLogger, FonteDaBolsa, FonteDeJuros, ListaDaFonte, MotivoForaDoAr } from './application/ports';
export type { RelatorioDaBolsa, SituacaoDaVarredura } from './application/atualizar-bolsa.use-case';
