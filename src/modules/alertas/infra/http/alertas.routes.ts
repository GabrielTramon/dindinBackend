import { Router } from 'express';
import { authOf, type AuthMiddlewares } from '../../../../shared/infra/http/authentication';
import { parseBody } from '../../../../shared/infra/http/validation';
import type { Objetivo, PeriodoDoPreco } from '../../../../shared/motor/analise-acao';
import type { ExcluirAlertaUseCase } from '../../application/excluir-alerta.use-case';
import type { ObterAlertaUseCase } from '../../application/obter-alerta.use-case';
import type { SalvarAlertaUseCase } from '../../application/salvar-alerta.use-case';
import { presentAlerta } from './alerta.presenter';
import { salvarAlertaBody } from './alertas.schemas';

/*
  GET    /alertas/acoes   a escolha (ou a padrão) e as ações na faixa na última varredura   200
  PUT    /alertas/acoes   cria ou troca a escolha inteira; devolve o mesmo que o GET        200
  DELETE /alertas/acoes   apaga o alerta                                                    204

  Com sessão. GET e PUT só pras contas liberadas (ALERTAS_LIBERADOS): as
  outras levam 403 PROIBIDO, e a tela da conta esconde o alerta.
*/

export interface AlertasRouterDeps {
  obter: ObterAlertaUseCase;
  salvar: SalvarAlertaUseCase;
  excluir: ExcluirAlertaUseCase;
  auth: AuthMiddlewares;
}

export function createAlertasRouter(deps: AlertasRouterDeps): Router {
  const router = Router();

  router.get('/alertas/acoes', deps.auth.requireAuth, async (req, res) => {
    const visao = await deps.obter.execute({ subscriberId: authOf(req).subscriberId });
    res.set('Cache-Control', 'no-store');
    res.json(presentAlerta(visao));
  });

  router.put('/alertas/acoes', deps.auth.requireAuth, async (req, res) => {
    const body = parseBody(req, salvarAlertaBody);
    const visao = await deps.salvar.execute({
      subscriberId: authOf(req).subscriberId,
      config: {
        notaMinima: body.notaMinima,
        notaMaxima: body.notaMaxima,
        // o valor é conferido pela entidade, com a mensagem da tela
        objetivo: body.objetivo as Objetivo,
        periodo: body.periodo as PeriodoDoPreco,
        ativo: body.ativo,
      },
    });
    res.set('Cache-Control', 'no-store');
    res.json(presentAlerta(visao));
  });

  router.delete('/alertas/acoes', deps.auth.requireAuth, async (req, res) => {
    await deps.excluir.execute({ subscriberId: authOf(req).subscriberId });
    res.status(204).end();
  });

  return router;
}
