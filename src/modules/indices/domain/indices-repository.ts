import type { PontoIndice, SerieIndice } from './indice';

/**
 * O cache dos índices oficiais. Dado público: nenhum método recebe dono, e a
 * exclusão de conta não passa por aqui.
 */
export interface IndicesRepository {
  /** a série de `desde` em diante (inclusive), em ordem de data */
  listSince(serie: SerieIndice, desde: string): Promise<PontoIndice[]>;

  /** a data do dado mais antigo guardado; null sem nenhum */
  firstDate(serie: SerieIndice): Promise<string | null>;

  /** a data do dado mais recente guardado; null sem nenhum */
  lastDate(serie: SerieIndice): Promise<string | null>;

  /**
   * Guarda os pontos de uma vez (atômico: abre transação própria se não houver
   * uma aberta). Idempotente: dia que já está guardado fica como está — no
   * Postgres, INSERT ... ON CONFLICT DO NOTHING. Os pontos chegam conferidos
   * (pontosParaGuardar): data "AAAA-MM-DD" e no máximo CASAS_INDICE casas.
   */
  saveAll(serie: SerieIndice, pontos: readonly PontoIndice[]): Promise<void>;
}
