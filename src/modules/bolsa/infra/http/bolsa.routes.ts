import { Router } from 'express';
import { parseQuery } from '../../../../shared/infra/http/validation';
import type { ListarNotasDaBolsaUseCase } from '../../application/listar-notas.use-case';
import { notasDaBolsaQuery } from './bolsa.schemas';

/*
  GET /bolsa/notas?objetivo=dividendos|valorizacao&periodo=30d|3m|1a   200 · 400

  Pública (o filtro da calculadora, que é aberta): { data, cdi, ipca, acoes }
  com acoes = [{ codigo, nome, nota, dy }], da maior nota pra menor. Só isso:
  os números crus da brapi (preço, P/L, ROE…) não saem — os termos dela
  proíbem servir os dados como espelho. Sem rótulo de veredito (decisão do
  dono: a lista é aberta, e um "Boa oportunidade" ao lado de cada nome vira
  recomendação).

  A varredura muda uma vez por dia útil: 1 h no CDN, 5 min no navegador.
*/

export function createBolsaRouter(deps: { listarNotas: ListarNotasDaBolsaUseCase }): Router {
  const router = Router();

  router.get('/bolsa/notas', async (req, res) => {
    const { objetivo, periodo } = parseQuery(req, notasDaBolsaQuery);
    const notas = await deps.listarNotas.execute({ objetivo, periodo });
    res.set('Cache-Control', 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400');
    res.json(notas);
  });

  return router;
}
