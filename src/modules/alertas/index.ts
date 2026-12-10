// API pública do módulo alertas: só contratos. Adaptadores (Prisma, memória, HTTP) ficam em ./infra.
export { ALERTA_PADRAO, AlertaDeAcoes, DIAS_SEM_REPETIR_AVISO } from './domain/alerta-de-acoes';
export type { AlertaDeAcoesProps, ConfigDoAlerta } from './domain/alerta-de-acoes';
export type { AlertasRepository } from './domain/alertas-repository';
export type { AcaoNaFaixa } from './domain/faixa';
export type { LiberacaoDosAlertas } from './application/ports';
export type { RelatorioDosAlertas } from './application/avisar-alertas.use-case';
