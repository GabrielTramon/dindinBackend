import type { PontoIndice, SerieIndice } from '../domain/indice';

/*
  O que o módulo precisa de fora: a fonte dos índices (em produção, a API SGS
  do Banco Central — infra/fonte/bcb-indices-provider.ts) e onde registrar
  quando ela falha. O main escolhe as duas; os testes usam um dublê e nunca
  batem no Banco Central de verdade.
*/

export interface IndicesProvider {
  /**
   * Os dados publicados da série de `de` a `ate` (inclusive, "AAAA-MM-DD"), com
   * a taxa em FRAÇÃO e o IPCA no 1º do mês. Sem dado no período: lista vazia.
   *
   * @throws quando a fonte falha (fora do ar, demora, resposta estranha) — quem
   *   chama registra e segue com o que já tem guardado
   */
  buscar(serie: SerieIndice, de: string, ate: string): Promise<PontoIndice[]>;
}

/** Onde a falha da fonte fica registrada: ela nunca sobe pra quem pediu os índices. */
export interface IndicesLogger {
  warn(message: string, context: Record<string, unknown>): void;
}
