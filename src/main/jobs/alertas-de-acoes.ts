import 'dotenv/config';
import { loadConfig } from '../config';
import { createContainer } from '../container';
import { alertaDeAcoesFalhou, createJobs } from './jobs';

/*
  Job do alerta de ações: `yarn job:alertas-de-acoes` (ou `node dist/main/jobs/alertas-de-acoes.js`).
  Em produção quem chama é a Vercel Cron, por GET /api/v1/tarefas/alertas-de-acoes
  (vercel.json); este CLI é o mesmo job, pra rodar na mão.

  1. varre a bolsa: a lista do dia (1 pedido à brapi, com o fechamento de todas
     as ações), o rodízio dos fundamentos (até 20 por dia, cada ação uma vez por
     mês) e as análises do dia, com a mesma régua da calculadora;
  2. avisa quem tem ação ENTRANDO na faixa de nota que escolheu.

  Imprime o relatório em JSON numa linha no stdout e sai com:
    0  tudo certo (inclusive sem pregão, sem BRAPI_TOKEN ou com a cota do mês no fim)
    1  a lista da brapi não veio, ou algum e-mail falhou — ou o job nem rodou

  AGENDAMENTO: dia útil, depois do fechamento (ex.: 22:00 UTC = 19h em São
  Paulo). É idempotente: rodar de novo no mesmo dia não pede nada à brapi nem
  repete e-mail — só manda o que falhou.
*/

async function main(): Promise<number> {
  const config = loadConfig();
  if (config.persistence === 'memoria') {
    console.warn('PERSISTENCIA=memoria: o job roda num banco vazio e ninguém tem alerta. Use PERSISTENCIA=prisma.');
  }
  if (config.alertas.provider === 'nenhum') {
    console.warn('Sem BRAPI_TOKEN (ou BOLSA_PROVEDOR=nenhum): a varredura não busca nada.');
  }

  const container = createContainer(config);
  try {
    const relatorio = await createJobs(container).alertasDeAcoes.execute();
    console.info(JSON.stringify(relatorio));
    return alertaDeAcoesFalhou(relatorio) ? 1 : 0;
  } finally {
    await container.close().catch((erro) => console.error('Erro ao fechar a persistência', erro));
  }
}

main().then(
  (codigo) => {
    // exitCode em vez de process.exit: deixa o stdout terminar de escrever num pipe
    process.exitCode = codigo;
  },
  (erro) => {
    console.error(erro instanceof Error ? erro.message : erro);
    process.exitCode = 1;
  },
);
