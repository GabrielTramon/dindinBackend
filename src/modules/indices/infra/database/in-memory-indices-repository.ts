import type { PontoIndice, SerieIndice } from '../../domain/indice';
import type { IndicesRepository } from '../../domain/indices-repository';

/*
  O cache dos índices em memória, com o comportamento do Postgres: chave
  primária (série, data), INSERT ... ON CONFLICT DO NOTHING — o dia que já está
  guardado fica como está, e no mesmo lote vale o primeiro — e a lista em ordem
  de data. Guarda número, não objeto: o que sai daqui é sempre cópia.

  O mesmo contrato (indices-repository.contract.ts) roda contra esta classe e
  contra a do Prisma.
*/

const porData = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export class InMemoryIndicesRepository implements IndicesRepository {
  private readonly series = new Map<SerieIndice, Map<string, number>>();

  private da(serie: SerieIndice): Map<string, number> {
    let pontos = this.series.get(serie);
    if (!pontos) {
      pontos = new Map();
      this.series.set(serie, pontos);
    }
    return pontos;
  }

  private datas(serie: SerieIndice): string[] {
    return [...this.da(serie).keys()].sort(porData);
  }

  async listSince(serie: SerieIndice, desde: string): Promise<PontoIndice[]> {
    const pontos = this.da(serie);
    return this.datas(serie)
      .filter((data) => data >= desde)
      .map((data) => ({ data, valor: pontos.get(data)! }));
  }

  async firstDate(serie: SerieIndice): Promise<string | null> {
    return this.datas(serie)[0] ?? null;
  }

  async lastDate(serie: SerieIndice): Promise<string | null> {
    return this.datas(serie).at(-1) ?? null;
  }

  async saveAll(serie: SerieIndice, pontos: readonly PontoIndice[]): Promise<void> {
    const guardados = this.da(serie);
    for (const ponto of pontos) {
      if (!guardados.has(ponto.data)) guardados.set(ponto.data, ponto.valor);
    }
  }
}
