import type { AcaoDaBrapi } from '../../../shared/motor/dados-da-acao';
import type { ItemDaLista, JurosDoDia } from '../domain/bolsa';

/*
  O que o módulo precisa de fora: a fonte dos números da bolsa (em produção, a
  brapi.dev — infra/fonte/brapi-fonte-da-bolsa.ts), a fonte das réguas da
  renda fixa (o Banco Central — infra/fonte/bcb-fonte-de-juros.ts) e onde
  registrar falha. O main escolhe; os testes usam dublês e nunca batem na
  brapi nem no Banco Central de verdade.
*/

export type MotivoForaDoAr = 'sem-token' | 'plano' | 'limite' | 'falha';

export type ListaDaFonte = { tipo: 'ok'; itens: ItemDaLista[] } | { tipo: 'fora-do-ar'; motivo: MotivoForaDoAr };

export type AcaoDaFonte =
  | { tipo: 'achou'; acao: AcaoDaBrapi }
  | { tipo: 'nao-achou' }
  | { tipo: 'fora-do-ar'; motivo: MotivoForaDoAr };

export interface FonteDaBolsa {
  /** false: não há fonte (sem token ou desligada) — a varredura nem começa */
  readonly ligada: boolean;
  /** todas as ações com o fechamento e o volume do dia: UM pedido */
  listar(): Promise<ListaDaFonte>;
  /**
   * Uma ação: preço, velas dos últimos 3 meses e fundamentos, como a
   * calculadora pede. `pedidos` conta toda tentativa (o plano que recusa uma
   * parte faz a busca tentar de novo sem ela), pra cota fechar.
   */
  buscar(codigo: string): Promise<{ pedidos: number; resultado: AcaoDaFonte }>;
}

export interface FonteDeJuros {
  /** o CDI de hoje (% ao ano) e o IPCA de 12 meses (%); o que falhar volta null. Nunca lança. */
  buscar(): Promise<JurosDoDia>;
}

/** Onde a falha da fonte fica registrada: ela nunca derruba a varredura inteira. */
export interface BolsaLogger {
  warn(message: string, context: Record<string, unknown>): void;
}
