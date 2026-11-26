import type { IndicesProvider } from '../../application/ports';
import type { PontoIndice } from '../../domain/indice';

/**
 * INDICES_PROVEDOR=nenhum: sem fonte nenhuma. Nada é buscado; a rota responde
 * com o que o cache já tem (vazio, num banco novo). Pra subir a API sem rede,
 * ou num ambiente que não pode falar com o Banco Central.
 */
export class SemIndicesProvider implements IndicesProvider {
  async buscar(): Promise<PontoIndice[]> {
    return [];
  }
}
