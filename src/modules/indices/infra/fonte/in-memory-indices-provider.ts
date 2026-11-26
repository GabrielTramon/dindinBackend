import type { IndicesProvider } from '../../application/ports';
import type { PontoIndice, SerieIndice } from '../../domain/indice';

/*
  Dublê da fonte dos índices pros testes e pro e2e: a suíte NUNCA bate no
  Banco Central de verdade. Se comporta como ele — devolve, das séries que
  "publicou", os dados do período pedido — e registra cada busca, pro teste
  conferir o que foi pedido (e que a segunda chamada não pediu nada).
*/

export class InMemoryIndicesProvider implements IndicesProvider {
  /** cada busca feita, na ordem */
  readonly buscas: Array<{ serie: SerieIndice; de: string; ate: string }> = [];
  /** séries com a fonte "fora do ar": a busca delas falha */
  foraDoAr = new Set<SerieIndice>();
  private readonly series = new Map<SerieIndice, PontoIndice[]>();

  constructor(publicadas: Partial<Record<SerieIndice, readonly PontoIndice[]>> = {}) {
    for (const [serie, pontos] of Object.entries(publicadas) as Array<[SerieIndice, readonly PontoIndice[]]>) {
      this.publicar(serie, pontos);
    }
  }

  /** dado novo saindo na fonte (o CDI de mais um dia, o IPCA de mais um mês) */
  publicar(serie: SerieIndice, pontos: readonly PontoIndice[]): void {
    this.series.set(serie, [...(this.series.get(serie) ?? []), ...pontos.map((p) => ({ data: p.data, valor: p.valor }))]);
  }

  async buscar(serie: SerieIndice, de: string, ate: string): Promise<PontoIndice[]> {
    this.buscas.push({ serie, de, ate });
    if (this.foraDoAr.has(serie)) throw new Error(`fonte dos índices fora do ar (dublê): ${serie}`);
    return (this.series.get(serie) ?? [])
      .filter((p) => p.data >= de && p.data <= ate)
      .map((p) => ({ data: p.data, valor: p.valor }));
  }
}
