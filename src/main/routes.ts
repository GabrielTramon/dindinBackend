import type { Router } from 'express';
import { createAlertasModule } from '../modules/alertas/infra';
import { createNotasDaBolsaModule } from '../modules/bolsa/infra';
import { createCategoriasModule } from '../modules/categorias/infra';
import { createCheckInsModule } from '../modules/check-ins/infra';
import { createDividasModule } from '../modules/dividas/infra';
import { createGastosFixosModule } from '../modules/gastos-fixos/infra';
import { createIdentidadeModule } from '../modules/identidade/infra';
import { createIndicesModule } from '../modules/indices/infra';
import { createInvestimentosModule } from '../modules/investimentos/infra';
import { createMetasModule } from '../modules/metas/infra';
import { createOrganizacaoModule } from '../modules/organizacao/infra';
import { createPerfilModule } from '../modules/perfil/infra';
import { createPlanosModule } from '../modules/planos/infra';
import { createPrivacidadeModule } from '../modules/privacidade/infra';
import { createAuthMiddlewares } from '../shared/infra/http/authentication';
import type { Container } from './container';
import { createJobs } from './jobs/jobs';
import { createTarefasRouter } from './tarefas';

/*
  Pluga cada módulo em /api/v1. Cada router declara os próprios caminhos
  completos (/categorias, /perfil/gastos-fixos…) e não há dois routers
  disputando o mesmo caminho, então a ordem aqui não importa — a lista de
  endpoints está no README.

  Aqui também se ligam as portas que existem pra evitar ciclo entre módulos
  (ver o grafo no CLAUDE.md):
  - gastos-fixos e dividas perguntam "o perfil existe?" → PerfisRepository.exists;
  - planos lê o perfil completo no formato do motor → CarregarPerfilDoMotorUseCase de perfil.
*/

export function mountModules(api: Router, container: Container): void {
  const { config, repositories: r, services: s } = container;
  // um par de middlewares pra todos: a sessão confere a MESMA tabela de subscribers que privacidade apaga
  const auth = createAuthMiddlewares(s.authTokens, s.sessionAccounts);
  const common = { clock: s.clock, ids: s.ids, auth };
  const perfilGateway = { exists: (subscriberId: string) => r.perfis.exists(subscriberId) };

  api.use(
    createIdentidadeModule({
      ...common,
      subscribers: r.subscribers,
      secureTokens: s.secureTokens,
      authTokens: s.authTokens,
      passwords: s.passwords,
      mailer: s.mailer,
      backgroundJobs: s.backgroundJobs,
      config: {
        appUrl: config.appUrl,
        confirmationLinkTtlHours: config.confirmationLinkTtlHours,
        resetLinkTtlMinutes: config.resetLinkTtlMinutes,
        linkResendCooldownSeconds: config.linkResendCooldownSeconds,
      },
      // o limite usa req.ip: atrás de proxy, TRUST_PROXY precisa estar certo
      rateLimit: { enabled: config.rateLimitEnabled },
    }).router,
  );

  api.use(createCategoriasModule({ ...common, categorias: r.categorias }).router);

  const perfil = createPerfilModule({
    ...common,
    transactions: s.transactions,
    perfis: r.perfis,
    gastosFixos: r.gastosFixos,
    dividas: r.dividas,
    categorias: r.categorias,
  });
  api.use(perfil.router);

  api.use(
    createGastosFixosModule({ ...common, gastosFixos: r.gastosFixos, categorias: r.categorias, perfilGateway }).router,
  );
  api.use(createDividasModule({ ...common, dividas: r.dividas, perfilGateway }).router);

  api.use(
    createPlanosModule({
      ...common,
      versoesPlano: r.versoesPlano,
      perfilReader: { load: (subscriberId) => perfil.carregarPerfilDoMotor.execute({ subscriberId }) },
    }).router,
  );

  api.use(createMetasModule({ ...common, metas: r.metas }).router);

  api.use(createCheckInsModule({ ...common, checkIns: r.checkIns, versoesPlano: r.versoesPlano }).router);

  // organizacao não depende de ninguém: guarda a árvore de grupos do excedente.
  // O `ids` que vem no spread é ignorado — o id do grupo vem do cliente, porque
  // é o mesmo do localStorage e é o que faz a árvore sobreviver ao round-trip.
  api.use(createOrganizacaoModule({ ...common, grupos: r.grupos }).router);

  // investimentos também não depende de ninguém: as regras são do motor. Só com conta
  // (todas as rotas exigem sessão); a transação embrulha cada leitura + compare-and-set
  api.use(createInvestimentosModule({ ...common, transactions: s.transactions, investimentos: r.investimentos }).router);

  // índices oficiais: dado público, cache no banco completado pela fonte escolhida no container
  // (INDICES_PROVEDOR). Não entram na privacidade: não são de ninguém
  api.use(createIndicesModule({ clock: s.clock, auth, indices: r.indices, provider: s.indicesProvider }).router);

  // alerta de ações: a tela (só pra quem está em ALERTAS_LIBERADOS) lê as análises
  // que a varredura do módulo bolsa gravou. A varredura e o e-mail são o job (tarefas)
  api.use(
    createAlertasModule({
      ...common,
      alertas: r.alertas,
      subscribers: r.subscribers,
      bolsa: r.bolsa,
      liberacao: s.liberacaoDosAlertas,
      mailer: s.mailer,
      config: { appUrl: config.appUrl },
    }).router,
  );

  // o filtro da calculadora de ações: as notas da última varredura, pública e só leitura
  api.use(createNotasDaBolsaModule({ bolsa: r.bolsa }).router);

  // os jobs pelo HTTP, pra Vercel Cron: só com CRON_SECRET (sem ele, 404)
  if (config.cronSecret) api.use(createTarefasRouter(createJobs(container), config.cronSecret));

  api.use(
    createPrivacidadeModule({
      clock: s.clock,
      auth,
      transactions: s.transactions,
      subscribers: r.subscribers,
      perfis: r.perfis,
      gastosFixos: r.gastosFixos,
      dividas: r.dividas,
      categorias: r.categorias,
      versoesPlano: r.versoesPlano,
      metas: r.metas,
      checkIns: r.checkIns,
      grupos: r.grupos,
      investimentos: r.investimentos,
      alertas: r.alertas,
    }).router,
  );
}
