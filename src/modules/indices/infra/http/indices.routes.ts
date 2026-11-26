import { Router } from 'express';
import type { AuthMiddlewares } from '../../../../shared/infra/http/authentication';
import { parseQuery } from '../../../../shared/infra/http/validation';
import type { ObterIndicesUseCase } from '../../application/obter-indices.use-case';
import { presentIndices } from './indices.presenter';
import { indicesQuery } from './indices.schemas';

/*
  GET /indices?desde=AAAA-MM-DD   CDI, Selic e IPCA do cache, desde `desde`   200

  Com sessão, como o resto da carteira (a tela de investimentos só existe com
  conta). O dado é público e de ninguém: a resposta não depende de quem pede.
*/

export interface IndicesRouterDeps {
  obter: ObterIndicesUseCase;
  auth: AuthMiddlewares;
}

export function createIndicesRouter(deps: IndicesRouterDeps): Router {
  const router = Router();

  router.get('/indices', deps.auth.requireAuth, async (req, res) => {
    const { desde } = parseQuery(req, indicesQuery);
    const indices = await deps.obter.execute({ desde });
    // muda no máximo uma vez por dia: o navegador guarda por uma hora (private: proxy e CDN não)
    res.set('Cache-Control', 'private, max-age=3600');
    res.json(presentIndices(indices));
  });

  return router;
}
