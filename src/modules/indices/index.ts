// API pública do módulo indices: só contratos. Adaptadores (Prisma, memória, Banco Central, HTTP) ficam em ./infra.
export { CASAS_INDICE, DATA_MINIMA_INDICES, SERIES_INDICE } from './domain/indice';
export type { IndicesPorSerie, PontoIndice, SerieIndice } from './domain/indice';
export type { IndicesRepository } from './domain/indices-repository';
export type { IndicesLogger, IndicesProvider } from './application/ports';
