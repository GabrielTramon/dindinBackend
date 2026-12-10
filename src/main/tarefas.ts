import { createHash, timingSafeEqual } from 'node:crypto';
import { Router, type Request } from 'express';
import { UnauthorizedError } from '../shared/domain/errors';
import { alertaDeAcoesFalhou, type Jobs } from './jobs/jobs';

/*
  As tarefas agendadas, pelo HTTP: é assim que a Vercel Cron (vercel.json) roda
  os jobs, porque na Vercel não há processo de fundo nem crontab. Ela chama com
  GET e manda "Authorization: Bearer <CRON_SECRET>" (a variável do projeto).

    GET /api/v1/tarefas/alertas-de-acoes   dia útil, 22:00 UTC (19h em São Paulo)
    GET /api/v1/tarefas/abrir-check-ins    dia 1, 03:30 UTC (00:30 em São Paulo)

  Sem CRON_SECRET o router nem é montado (404): ninguém dispara e-mail por
  engano. As duas são idempotentes, então chamar de novo (a Vercel repete, ou
  alguém roda na mão) não duplica nada.

  Resposta: o relatório do job em JSON; 500 quando houve falha que rodar de novo
  resolve (o painel da Vercel marca a execução como erro), 200 no resto.
*/

const resumo = (texto: string) => createHash('sha256').update(texto).digest();

/**
 * Compara pelo hash: timingSafeEqual exige o mesmo tamanho, e o hash iguala os
 * tamanhos sem vazar, pelo tempo de resposta, quanto do segredo bateu.
 */
function autorizado(req: Request, segredo: string): boolean {
  const header = req.headers.authorization ?? '';
  return timingSafeEqual(resumo(header), resumo(`Bearer ${segredo}`));
}

/**
 * @param registrar onde vai o relatório de cada execução (padrão: uma linha de
 *   JSON no stdout, que o log da Vercel guarda); os testes calam.
 */
export function createTarefasRouter(
  jobs: Pick<Jobs, 'abrirCheckIns' | 'alertasDeAcoes'>,
  segredo: string,
  registrar: (linha: string) => void = (linha) => console.info(linha),
): Router {
  const router = Router();

  router.use('/tarefas', (req, res, next) => {
    if (!autorizado(req, segredo)) throw new UnauthorizedError('Tarefa agendada sem o segredo certo.');
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/tarefas/alertas-de-acoes', async (_req, res) => {
    const relatorio = await jobs.alertasDeAcoes.execute();
    registrar(JSON.stringify({ tarefa: 'alertas-de-acoes', ...relatorio }));
    res.status(alertaDeAcoesFalhou(relatorio) ? 500 : 200).json(relatorio);
  });

  router.get('/tarefas/abrir-check-ins', async (_req, res) => {
    const relatorio = await jobs.abrirCheckIns.execute();
    registrar(JSON.stringify({ tarefa: 'abrir-check-ins', ...relatorio }));
    res.status(relatorio.falhas > 0 ? 500 : 200).json(relatorio);
  });

  return router;
}
