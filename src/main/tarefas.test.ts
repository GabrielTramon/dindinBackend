import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { RelatorioAberturaCheckIns } from '../modules/check-ins/infra';
import { montarAmbiente } from '../test/e2e-fluxo';
import { createTestKit, type TestKit } from '../test/kit';
import type { Jobs, RelatorioDoAlertaDeAcoes } from './jobs/jobs';
import { createTarefasRouter } from './tarefas';

const SEGREDO = 'segredo-da-vercel-cron-0123456789abcdef';

const RELATORIO_DO_ALERTA: RelatorioDoAlertaDeAcoes = {
  bolsa: {
    data: '2026-12-10',
    situacao: 'feita',
    pedidos: 21,
    pedidosNoMes: 180,
    acoesNaLista: 360,
    universo: 161,
    fundamentosBuscados: 20,
    fundamentosFalharam: 0,
    analises: 161,
    juros: { cdi: 14.9, ipca: 4.46 },
  },
  alertas: { data: '2026-12-10', varreduraDeHoje: true, alertas: 1, enviados: 1, semNovidade: 0, jaVistos: 0, pulados: 0, falhas: 0 },
};

const RELATORIO_DO_CHECK_IN: RelatorioAberturaCheckIns = {
  competencia: '2026-11',
  abertos: 2,
  jaExistiam: 0,
  enviados: 2,
  jaEnviados: 0,
  falhas: 0,
};

let kit: TestKit;
let rodadas: string[];
let registros: string[];
let alerta: RelatorioDoAlertaDeAcoes;
let checkIn: RelatorioAberturaCheckIns;

function app() {
  const jobs = {
    alertasDeAcoes: {
      execute: async () => {
        rodadas.push('alertas-de-acoes');
        return alerta;
      },
    },
    abrirCheckIns: {
      execute: async () => {
        rodadas.push('abrir-check-ins');
        return checkIn;
      },
    },
  } as unknown as Pick<Jobs, 'abrirCheckIns' | 'alertasDeAcoes'>;
  return kit.app((api) => api.use(createTarefasRouter(jobs, SEGREDO, (linha) => registros.push(linha))));
}

beforeEach(() => {
  kit = createTestKit();
  rodadas = [];
  registros = [];
  alerta = structuredClone(RELATORIO_DO_ALERTA);
  checkIn = { ...RELATORIO_DO_CHECK_IN };
});

describe('rotas /tarefas (Vercel Cron)', () => {
  it.each([
    ['sem o header', undefined],
    ['com o segredo errado', `Bearer ${SEGREDO}x`],
    ['com o segredo sem o "Bearer "', SEGREDO],
    ['com o prefixo do segredo', `Bearer ${SEGREDO.slice(0, 10)}`],
  ])('%s: 401 e nada roda', async (_caso, header) => {
    for (const rota of ['/api/v1/tarefas/alertas-de-acoes', '/api/v1/tarefas/abrir-check-ins']) {
      const pedido = request(app()).get(rota);
      const res = await (header ? pedido.set('Authorization', header) : pedido).expect(401);
      expect(res.body.error.code).toBe('NAO_AUTENTICADO');
    }
    expect(rodadas).toEqual([]);
    expect(kit.unexpectedErrors).toEqual([]);
  });

  it('alertas-de-acoes: roda, devolve o relatório sem cache e registra uma linha de JSON', async () => {
    const res = await request(app()).get('/api/v1/tarefas/alertas-de-acoes').set('Authorization', `Bearer ${SEGREDO}`).expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual(RELATORIO_DO_ALERTA);
    expect(rodadas).toEqual(['alertas-de-acoes']);
    expect(registros.map((linha) => JSON.parse(linha))).toEqual([{ tarefa: 'alertas-de-acoes', ...RELATORIO_DO_ALERTA }]);
  });

  it('alertas-de-acoes: 500 quando a lista não veio ou um e-mail falhou (rodar de novo resolve); sem pregão é 200', async () => {
    const rodar = () => request(app()).get('/api/v1/tarefas/alertas-de-acoes').set('Authorization', `Bearer ${SEGREDO}`);

    alerta.bolsa.situacao = 'fonte-fora-do-ar';
    expect((await rodar()).status).toBe(500);

    alerta = structuredClone(RELATORIO_DO_ALERTA);
    alerta.alertas.falhas = 1;
    expect((await rodar()).status).toBe(500);

    alerta = structuredClone(RELATORIO_DO_ALERTA);
    alerta.bolsa.situacao = 'sem-pregao';
    alerta.alertas.varreduraDeHoje = false;
    expect((await rodar()).status).toBe(200);
    // o 500 aqui é a resposta da tarefa, não um erro inesperado
    expect(kit.unexpectedErrors).toEqual([]);
  });

  it('abrir-check-ins: 200 com o relatório; 500 quando algum e-mail falhou', async () => {
    const rodar = () => request(app()).get('/api/v1/tarefas/abrir-check-ins').set('Authorization', `Bearer ${SEGREDO}`);
    const ok = await rodar().expect(200);
    expect(ok.body).toEqual(RELATORIO_DO_CHECK_IN);

    checkIn.falhas = 1;
    await rodar().expect(500);
    expect(rodadas).toEqual(['abrir-check-ins', 'abrir-check-ins']);
  });

  it('na composição de verdade, sem CRON_SECRET as rotas nem existem (404)', async () => {
    const { app: semSegredo } = montarAmbiente({ CRON_SECRET: '' });
    const res = await request(semSegredo).get('/api/v1/tarefas/abrir-check-ins').set('Authorization', 'Bearer ').expect(404);
    expect(res.body.error.code).toBe('ROTA_NAO_ENCONTRADA');
  });
});
