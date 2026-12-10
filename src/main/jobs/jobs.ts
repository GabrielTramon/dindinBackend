import { createAvisarAlertas } from '../../modules/alertas/infra';
import type { RelatorioDosAlertas } from '../../modules/alertas';
import type { RelatorioDaBolsa } from '../../modules/bolsa';
import { createBolsaModule } from '../../modules/bolsa/infra';
import { createAbrirCheckInsDoMes, type AbrirCheckInsDoMesUseCase } from '../../modules/check-ins/infra';
import type { Container } from '../container';

/*
  Os jobs, montados com as mesmas peças do container que a API usa. Quem roda
  é a Vercel Cron, pelas rotas /tarefas (main/tarefas.ts, agendadas no
  vercel.json), ou o CLI de cada job (main/jobs/<job>.ts) — e o teste ponta a
  ponta, que chama o caso de uso direto.
*/

export interface RelatorioDoAlertaDeAcoes {
  bolsa: RelatorioDaBolsa;
  alertas: RelatorioDosAlertas;
}

export interface Jobs {
  /** dia 1: abre o check-in do mês que acabou e manda o e-mail (idempotente) */
  abrirCheckIns: AbrirCheckInsDoMesUseCase;
  /**
   * dia útil, depois do pregão: varre a bolsa (a lista do dia + o rodízio dos
   * fundamentos) e avisa quem tem ação ENTRANDO na faixa. Idempotente: a
   * varredura conclui uma vez por dia e cada alerta passa uma vez por varredura.
   */
  alertasDeAcoes: { execute(): Promise<RelatorioDoAlertaDeAcoes> };
}

/**
 * O que conta como falha (CLI sai com 1, a rota responde 500): a lista da bolsa
 * não veio, ou algum e-mail não saiu. Nos dois casos rodar de novo resolve. Sem
 * pregão, sem fonte ou sem cota não é falha: é o esperado nesses dias.
 */
export function alertaDeAcoesFalhou(relatorio: RelatorioDoAlertaDeAcoes): boolean {
  return relatorio.bolsa.situacao === 'fonte-fora-do-ar' || relatorio.alertas.falhas > 0;
}

export function createJobs(container: Container): Jobs {
  const { config, repositories: r, services: s } = container;

  const bolsa = createBolsaModule({
    bolsa: r.bolsa,
    fonte: s.fonteDaBolsa,
    fonteDeJuros: s.fonteDeJuros,
    clock: s.clock,
    config: { cotaMensal: config.alertas.cotaMensal },
  });
  const avisar = createAvisarAlertas({
    alertas: r.alertas,
    subscribers: r.subscribers,
    bolsa: r.bolsa,
    liberacao: s.liberacaoDosAlertas,
    mailer: s.mailer,
    clock: s.clock,
    config: { appUrl: config.appUrl },
  });

  return {
    abrirCheckIns: createAbrirCheckInsDoMes({
      checkIns: r.checkIns,
      subscribers: r.subscribers,
      mailer: s.mailer,
      authTokens: s.authTokens,
      ids: s.ids,
      clock: s.clock,
      config: { appUrl: config.appUrl },
    }),
    alertasDeAcoes: {
      // os avisos rodam mesmo quando a varredura já estava feita: é assim que a
      // segunda execução do dia manda o e-mail que falhou na primeira
      execute: async () => {
        const relatorioDaBolsa = await bolsa.atualizar.execute();
        const relatorioDosAlertas = await avisar.execute();
        return { bolsa: relatorioDaBolsa, alertas: relatorioDosAlertas };
      },
    },
  };
}
