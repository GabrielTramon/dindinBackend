import type { IndicesPorSerie, PontoIndice } from '../../domain/indice';

/*
  As três séries no formato do motor (`Indices` de motor/carteira.ts): o
  frontend passa direto pra carteira. Série vazia = sem dado.
*/

export interface PontoIndiceResponse {
  data: string;
  valor: number;
}

export interface IndicesResponse {
  cdi: PontoIndiceResponse[];
  selic: PontoIndiceResponse[];
  ipca: PontoIndiceResponse[];
}

const serie = (pontos: readonly PontoIndice[]): PontoIndiceResponse[] => pontos.map((p) => ({ data: p.data, valor: p.valor }));

export function presentIndices(indices: IndicesPorSerie): IndicesResponse {
  return { cdi: serie(indices.cdi), selic: serie(indices.selic), ipca: serie(indices.ipca) };
}
