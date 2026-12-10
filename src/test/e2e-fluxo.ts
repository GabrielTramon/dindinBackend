import type { Express } from 'express';
import request from 'supertest';
import { expect } from 'vitest';
import { createApp } from '../main/app';
import { loadConfig } from '../main/config';
import { createContainer, type Container, type Repositories } from '../main/container';
import { createJobs } from '../main/jobs/jobs';
import { mountModules } from '../main/routes';
import { InMemoryFonteDaBolsa, InMemoryFonteDeJuros } from '../modules/bolsa/infra';
import { InMemoryIndicesProvider } from '../modules/indices/infra';
import type { BackgroundJobs } from '../shared/application/ports';
import { CATEGORIAS } from '../shared/motor/categorias';
import type { AcaoDaBrapi } from '../shared/motor/dados-da-acao';
import type { ErrorLogger } from '../shared/infra/http/error-handler';
import { FixedClock, InMemoryMailer } from '../shared/infra/in-memory/doubles';
import { MAX_PAGE_LIMIT } from '../shared/application/pagination';
import { PROPORCAO_APORTE } from '../shared/motor/config';
import { arredondar } from '../shared/motor/format';
import { TEST_JWT_SECRET } from './kit';

/** O motor guarda em reais inteiros, pra baixo; a folga cobre o ponto flutuante (419,99999 é 420). */
const emReaisInteiros = (v: number) => Math.floor(arredondar(v) + 1e-6);

/*
  O sistema inteiro, ponta a ponta, pelo HTTP: a mesma composição da produção
  (loadConfig → createContainer → createApp + mountModules), só com o e-mail em
  memória e o relógio fixo injetados no container.

  O fluxo é UM só e roda em dois lugares:
    src/test/e2e.test.ts               PERSISTENCIA=memoria (yarn test)
    src/test/e2e.integration.test.ts   PERSISTENCIA=prisma contra Postgres/PGlite (yarn test:integration)

  Duas pessoas: Ana faz o caminho inteiro — cria a conta com senha, confirma o
  e-mail, esquece a senha, troca a senha… até excluir a conta; Bruno entra no
  meio e tem que sair intacto. Toda resposta fica registrada, e no fim o fluxo
  confere que nenhuma trouxe o id da outra pessoa, senha, hash de senha ou de
  token, nem campo interno.
*/

export const APP_URL_E2E = 'https://dindin.app';

/**
 * Os passos do fluxo, na ordem em que acontecem. Os dois arquivos de e2e
 * (memória e Postgres) conferem esta lista inteira em vez de contar: quando um
 * passo entra, sai ou muda de nome, o diff do teste diz QUAL — `toHaveLength(21)`
 * só dizia "22 ≠ 21" e mandava a pessoa procurar.
 */
export const PASSOS_DO_FLUXO = [
  'a API está de pé e a persistência responde',
  'Ana cria a conta com e-mail e senha: sem sessão, e a senha certa não entra até ela confirmar o e-mail',
  'Ana confirma o e-mail pelo link, que vale uma vez só e já entra; aí o mesmo e-mail de novo é 409',
  'Ana esquece a senha: o link do e-mail cria uma nova, o reenvio em menos de 60 s é segurado, a antiga para de entrar e a sessão de antes cai',
  'Ana troca a senha com a sessão: a atual errada é 400, nunca 401; a troca devolve sessão nova e derruba as outras',
  'sem perfil: gerar plano é 422 e adicionar gasto é 422',
  'PUT /perfil/completo com o perfil do onboarding do frontend',
  'GET /perfil/completo e GET /perfil devolvem o que ficou gravado',
  'mandar o mesmo perfil de novo não muda nada e mantém os ids dos gastos',
  'CRUD de /perfil/gastos-fixos',
  'CRUD de /perfil/dividas',
  'o perfil completo reflete o CRUD',
  'POST /planos cria a versão 1 (201) e de novo devolve a mesma (200)',
  'perfil muda → POST /planos cria a versão 2; histórico e atual acompanham',
  'meta: criar, publicar e ver a página pública sem token e sem valores em reais',
  'Bruno cria a conta no meio, confirma o e-mail, monta o perfil, gera plano e cria meta',
  'Bruno não enxerga nem mexe em nada da Ana (404, igual a inexistente)',
  'PUT /check-ins do mês anterior compara com a versão que valia naquele mês',
  'salário bruto, dependentes, ritmo e meta atravessam o perfil e chegam no plano',
  'plano novo não reescreve o passado: o check-in de agosto continua igual',
  'PUT /organizacao guarda a árvore de grupos, e o PUT seguinte substitui ela inteira',
  'o que a Ana já tem guardado entra na meta, em potes: volta igual e o plano tira isso do que fica fora da meta',
  'investimentos: a Ana registra uma ação e um CDB, com operações e cotação; vender mais do que tem é 422 e o Bruno não enxerga nada dela',
  'índices oficiais: a Ana recebe CDI, Selic e IPCA (de um Banco Central dublê), o Bruno os mesmos do cache, e sem sessão é 401',
  'alerta de ações: só quem está liberado usa; a Ana escolhe a faixa, a Vercel Cron (com o segredo) varre a bolsa dublê às 19h e o e-mail sai uma vez só; o filtro da calculadora lê a mesma varredura',
  'job do dia 1 abre setembro e manda o e-mail com descadastro no fragmento; rodar de novo não duplica',
  'descadastro pelo link do e-mail: sessão não serve como token; o do e-mail vale e é idempotente',
  'GET /me/exportar traz tudo da Ana e nada do Bruno',
  'DELETE /me exige a confirmação; com ela apaga, e a mesma sessão passa a dar 401',
  'Bruno continua intacto',
  'nenhuma resposta vazou id de outra pessoa, senha, hash de senha ou de token, nem campo interno',
] as const;

export interface AmbienteE2E {
  container: Container;
  app: Express;
  mailer: InMemoryMailer;
  clock: FixedClock;
  /** o Banco Central do e2e: um dublê com as séries de INDICES_PUBLICADOS_E2E (nunca o de verdade) */
  indicesProvider: InMemoryIndicesProvider;
  /** a brapi do e2e: um dublê com a bolsa de BOLSA_E2E (nunca a de verdade) */
  fonteDaBolsa: InMemoryFonteDaBolsa;
  /** erros 500: o fluxo termina conferindo que ficou vazio */
  errosInesperados: unknown[];
}

/** O que o Banco Central dublê "publicou" até 17/09/2026, o dia do fluxo. */
export const INDICES_PUBLICADOS_E2E = {
  cdi: [
    { data: '2026-09-14', valor: 0.00055131 },
    { data: '2026-09-15', valor: 0.00055131 },
    { data: '2026-09-16', valor: 0.00055132 },
  ],
  selic: [
    { data: '2026-09-15', valor: 0.00055131 },
    { data: '2026-09-16', valor: 0.00055131 },
  ],
  ipca: [
    { data: '2026-08-01', valor: -0.0011 },
    { data: '2026-09-01', valor: 0.0048 },
  ],
};

/** O segredo das rotas /tarefas no e2e (a Vercel manda "Authorization: Bearer <CRON_SECRET>"). */
export const CRON_SECRET_E2E = 'segredo-da-vercel-cron-no-e2e-0123456789';

/** O fechamento de 17/09/2026, o dia do fluxo: 19h em São Paulo. */
const FECHAMENTO_E2E = '2026-09-17T22:00:00.000Z';

/** Uma ação como a brapi devolve, com 3 meses de preços até o fechamento do e2e. */
function acaoNaBrapiE2E(codigo: string, preco: number, f: { pl: number; dy: number; roe: number }): AcaoDaBrapi {
  const fim = Math.floor(new Date(FECHAMENTO_E2E).getTime() / 1000);
  return {
    symbol: codigo,
    longName: `Empresa ${codigo}`,
    regularMarketPrice: preco,
    fiftyTwoWeekLow: preco * 0.75,
    fiftyTwoWeekHigh: preco * 1.4,
    priceEarnings: f.pl,
    historicalDataPrice: Array.from({ length: 92 }, (_, i) => {
      const close = preco + ((91 - i) % 4) - 1.5;
      return { date: fim - (91 - i) * 86_400, low: close - 0.5, high: close + 0.5, close, adjustedClose: close };
    }),
    summaryProfile: { industry: 'Utilities' },
    defaultKeyStatistics: { trailingPE: f.pl, dividendYield: f.dy, '52WeekChange': 0.1 },
    financialData: { returnOnEquity: f.roe, totalDebt: 100, totalCash: 50, ebitda: 100 },
  };
}

/**
 * A bolsa dublê: duas ações líquidas (R$ 2 milhões por dia), uma barata e que
 * paga bem (entra na faixa) e uma cara que não paga nada (fica fora).
 */
export const BOLSA_E2E = {
  lista: [
    { codigo: 'BOAS3', nome: 'Boas', fechamento: 20, volume: 100_000 },
    { codigo: 'CARA3', nome: 'Cara', fechamento: 50, volume: 40_000 },
  ],
  acoes: {
    BOAS3: acaoNaBrapiE2E('BOAS3', 20, { pl: 6, dy: 0.09, roe: 0.22 }),
    CARA3: acaoNaBrapiE2E('CARA3', 50, { pl: 60, dy: 0, roe: 0.02 }),
  },
};

/** Monta a API como o server.ts monta, com as variáveis de `env` por cima das de teste. */
export function montarAmbiente(env: Record<string, string> = {}): AmbienteE2E {
  const config = loadConfig({
    NODE_ENV: 'test',
    PERSISTENCIA: 'memoria',
    JWT_SECRET: TEST_JWT_SECRET,
    APP_URL: APP_URL_E2E,
    CORS_ORIGIN: APP_URL_E2E,
    LOG_REQUESTS: 'false',
    // o alerta de ações: só a Ana (o e-mail como ela digita no cadastro), e as rotas /tarefas ligadas
    ALERTAS_LIBERADOS: 'ana.souza@exemplo.com',
    CRON_SECRET: CRON_SECRET_E2E,
    ...env,
  });
  const mailer = new InMemoryMailer();
  const clock = new FixedClock('2026-09-17T12:00:00.000Z');
  // a suíte nunca bate no Banco Central de verdade: a fonte dos índices é um dublê, trocado no container
  const indicesProvider = new InMemoryIndicesProvider(INDICES_PUBLICADOS_E2E);
  // nem a brapi: a bolsa é outro dublê; os juros da régua, o CDI e o IPCA de 12 meses "do dia"
  const fonteDaBolsa = new InMemoryFonteDaBolsa(BOLSA_E2E.lista, BOLSA_E2E.acoes);
  const fonteDeJuros = new InMemoryFonteDeJuros({ cdi: 14.9, ipca: 4.46 });
  const container = createContainer(config, { mailer, clock, indicesProvider, fonteDaBolsa, fonteDeJuros });

  const errosInesperados: unknown[] = [];
  const errorLogger: ErrorLogger = { error: (_mensagem, contexto) => errosInesperados.push(contexto) };
  const app = createApp({
    mount: (api) => mountModules(api, container),
    corsOrigins: config.corsOrigins,
    trustProxy: config.trustProxy,
    logRequests: config.logRequests,
    readiness: container.readiness,
    errorLogger,
  });
  return { container, app, mailer, clock, indicesProvider, fonteDaBolsa, errosInesperados };
}

// ── o perfil como o onboarding do frontend manda ─────────────────────────────

/**
 * Realista de propósito: slug do catálogo, "outro" com nome repetido (e com
 * espaço e minúscula), "outro" com o nome de uma categoria do catálogo e uma
 * dívida de rotativo sem taxa (o motor usa a padrão do tipo).
 */
export const PERFIL_DA_ANA = {
  rendaMensal: 4800,
  tipoRenda: 'clt',
  idade: 29,
  moradia: 'aluguel',
  custoMoradia: 1400,
  guardado: 2500.5,
  gastosFixos: [
    { categoria: 'mercado', valor: 700 },
    { categoria: 'internet', valor: 99.9 },
    { categoria: 'outro', nome: 'Clube', valor: 80 },
    { categoria: 'outro', nome: ' clube ', valor: 25.5 },
    { categoria: 'outro', nome: 'Academia', valor: 119.9 },
    { categoria: 'streaming', valor: 55.9 },
  ],
  dividas: [{ tipo: 'rotativo', saldo: 1800 }],
} as const;

/** O que o servidor guardou: "Clube" somado, "Academia" virou o slug, ordem do maior gasto pro menor. */
export const PERFIL_DA_ANA_GRAVADO = {
  rendaMensal: 4800,
  tipoRenda: 'clt',
  idade: 29,
  moradia: 'aluguel',
  custoMoradia: 1400,
  guardado: 2500.5,
  gastosFixos: [
    { categoria: 'mercado', valor: 700 },
    { categoria: 'academia', valor: 119.9 },
    { categoria: 'outro', nome: 'Clube', valor: 105.5 },
    { categoria: 'internet', valor: 99.9 },
    { categoria: 'streaming', valor: 55.9 },
  ],
  dividas: [{ tipo: 'rotativo', saldo: 1800 }],
};

/** Só categorias do catálogo: no fim, o banco tem que ter as 24 do catálogo e nenhuma personalizada. */
export const PERFIL_DO_BRUNO = {
  rendaMensal: 2600,
  tipoRenda: 'pj',
  idade: 22,
  moradia: 'pais',
  custoMoradia: 0,
  guardado: 0,
  gastosFixos: [
    { categoria: 'transporte_publico', valor: 220 },
    { categoria: 'celular', valor: 59.99 },
  ],
  dividas: [],
};

// ── o que os repositórios guardam de uma conta ───────────────────────────────

export interface RetratoDaConta {
  conta: boolean;
  perfil: boolean;
  gastosFixos: number;
  dividas: number;
  planos: number;
  metas: number;
  checkIns: number;
  categoriasPersonalizadas: number;
  grupos: number;
  /** contados à parte do grupo: é o que um cascade esquecido deixaria pra trás */
  itensDeGrupo: number;
  investimentos: number;
}

export const CONTA_INEXISTENTE: RetratoDaConta = {
  conta: false,
  perfil: false,
  gastosFixos: 0,
  dividas: 0,
  planos: 0,
  metas: 0,
  checkIns: 0,
  categoriasPersonalizadas: 0,
  grupos: 0,
  itensDeGrupo: 0,
  investimentos: 0,
};

export async function retratoDaConta(r: Repositories, subscriberId: string): Promise<RetratoDaConta> {
  const pagina = { limit: MAX_PAGE_LIMIT, cursor: null };
  const [conta, perfil, gastos, dividas, planos, metas, checkIns, categorias, grupos, investimentos] = await Promise.all([
    r.subscribers.findById(subscriberId),
    r.perfis.exists(subscriberId),
    r.gastosFixos.listBySubscriber(subscriberId),
    r.dividas.listBySubscriber(subscriberId),
    r.versoesPlano.list(subscriberId, pagina),
    r.metas.listBySubscriber(subscriberId),
    r.checkIns.list(subscriberId, pagina),
    r.categorias.listVisible(subscriberId),
    r.grupos.listBySubscriber(subscriberId),
    r.investimentos.listBySubscriber(subscriberId),
  ]);
  return {
    conta: conta !== null,
    perfil,
    gastosFixos: gastos.length,
    dividas: dividas.length,
    planos: planos.items.length,
    metas: metas.length,
    checkIns: checkIns.items.length,
    categoriasPersonalizadas: categorias.filter((c) => !c.ehDoCatalogo).length,
    grupos: grupos.length,
    itensDeGrupo: grupos.reduce((total, grupo) => total + grupo.itens.length, 0),
    investimentos: investimentos.length,
  };
}

// ── cliente HTTP que registra tudo ───────────────────────────────────────────

type Ator = 'ana' | 'bruno' | 'anonimo';
type Metodo = 'get' | 'post' | 'put' | 'patch' | 'delete';

interface RespostaRegistrada {
  ator: Ator;
  rota: string;
  status: number;
  texto: string;
  corpo: unknown;
}

interface Pessoa {
  ator: Ator;
  email: string;
  id: string;
  /** token de sessão (Authorization: Bearer) */
  sessao: string;
}

class ApiRegistrada {
  readonly respostas: RespostaRegistrada[] = [];

  /** @param tarefas o que a API deixa pra depois da resposta (o e-mail do Esqueci a senha): cada chamada espera terminar */
  constructor(
    private readonly app: Express,
    private readonly tarefas: BackgroundJobs,
  ) {}

  async chamar(
    ator: Ator,
    metodo: Metodo,
    caminho: string,
    opcoes: { sessao?: string; corpo?: object; status?: number } = {},
  ) {
    let pedido = request(this.app)[metodo](caminho.startsWith('/api/') ? caminho : `/api/v1${caminho}`);
    if (opcoes.sessao) pedido = pedido.set('Authorization', `Bearer ${opcoes.sessao}`);
    if (opcoes.corpo !== undefined) pedido = pedido.send(opcoes.corpo);
    const res = await pedido;
    // o 202 do Esqueci a senha sai antes do e-mail: o fluxo olha a caixa de entrada depois que ele saiu
    await this.tarefas.idle();
    const rota = `${metodo.toUpperCase()} ${caminho}`;
    this.respostas.push({ ator, rota, status: res.status, texto: res.text ?? '', corpo: res.body });
    if (opcoes.status !== undefined) expect(res.status, `${rota} → ${res.text}`).toBe(opcoes.status);
    return res;
  }
}

function escaparRegex(texto: string): string {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** O token de um link do e-mail. Tem que estar no fragmento (#token=), nunca na query. */
function tokenNoFragmento(texto: string, caminho: string): string {
  expect(texto, 'token na query da URL').not.toMatch(/[?&]token=/);
  const achado = new RegExp(`${escaparRegex(`${APP_URL_E2E}${caminho}`)}#token=([^\\s"<]+)`).exec(texto);
  expect(achado, `link ${caminho}#token=… no e-mail`).not.toBeNull();
  return decodeURIComponent(achado![1]!);
}

function chavesDoJson(valor: unknown, chaves = new Set<string>()): Set<string> {
  if (Array.isArray(valor)) valor.forEach((item) => chavesDoJson(item, chaves));
  else if (valor !== null && typeof valor === 'object') {
    for (const [chave, filho] of Object.entries(valor)) {
      chaves.add(chave);
      chavesDoJson(filho, chaves);
    }
  }
  return chaves;
}

/** chaves que nenhum JSON de resposta pode ter (dono, chave interna, segredo do link, senha) */
const CAMPOS_QUE_NUNCA_SAEM = ['subscriberId', 'profileId', 'tokenHash', 'token', 'tokenExpiraEm', 'senha', 'senhaHash'];

/** as senhas que a Ana usa ao longo do fluxo: cadastro, "Esqueci a senha" e troca na página da conta */
const SENHAS_DA_ANA = {
  cadastro: 'Ana: a senha do cadastro',
  peloEmail: 'Ana: a senha nova pelo e-mail',
  naConta: '  Ana: a senha trocada na conta  ',
};
const SENHA_DO_BRUNO = 'bruno-senha-123';

// ── o fluxo ──────────────────────────────────────────────────────────────────

export interface ResultadoDoFluxo {
  ana: Pessoa;
  bruno: Pessoa;
  /** os passos que passaram, na ordem */
  passos: string[];
  /** quantas requisições HTTP o fluxo fez */
  requisicoes: number;
}

export async function executarFluxoCompleto(amb: AmbienteE2E): Promise<ResultadoDoFluxo> {
  const api = new ApiRegistrada(amb.app, amb.container.services.backgroundJobs);
  const { mailer, clock } = amb;
  const r = amb.container.repositories;
  const passos: string[] = [];
  /** os tokens que foram nos links dos e-mails (confirmação e senha nova) */
  const tokensDosLinks: string[] = [];
  /** as senhas digitadas e os hashes gravados: nenhum pode aparecer numa resposta */
  const senhasUsadas: string[] = [];
  const hashesDeSenha: string[] = [];

  /** guarda o hash da senha que está gravado agora (pra conferir no fim que ele nunca saiu) */
  async function guardarHashDaSenha(subscriberId: string): Promise<string> {
    const hash = (await r.subscribers.findById(subscriberId))?.senhaHash;
    expect(hash, 'a conta tem senha gravada').toEqual(expect.any(String));
    // só o hash, nunca a senha em si
    for (const senha of senhasUsadas) expect(hash).not.toContain(senha);
    hashesDeSenha.push(hash!);
    return hash!;
  }

  /**
   * Cada passo acontece um minuto depois do anterior: datas de criação não
   * empatam. O nome é tipado por PASSOS_DO_FLUXO — passo novo sem entrada na
   * lista não compila, em vez de só mudar uma contagem.
   */
  async function passo(nome: (typeof PASSOS_DO_FLUXO)[number], trabalho: () => Promise<void>): Promise<void> {
    clock.advance(60_000);
    try {
      await trabalho();
    } catch (erro) {
      if (erro instanceof Error) erro.message = `passo "${nome}": ${erro.message}`;
      throw erro;
    }
    passos.push(nome);
  }

  /**
   * POST /auth/cadastrar: a conta nasce PENDENTE, com a senha e sem sessão (202).
   * O "Confirme seu e-mail" chega com o link no fragmento; devolve o token dele.
   */
  async function criarConta(ator: Ator, email: string, senha: string): Promise<{ email: string; tokenDeConfirmacao: string }> {
    const normalizado = email.trim().toLowerCase();
    senhasUsadas.push(senha);
    const antes = mailer.sent.length;
    const criada = await api.chamar(ator, 'post', '/auth/cadastrar', { corpo: { email, senha }, status: 202 });
    expect(criada.headers['cache-control']).toBe('no-store');
    expect(criada.body).toEqual({ email: normalizado, message: expect.stringContaining(normalizado) });
    expect(criada.body).not.toHaveProperty('accessToken');

    expect(mailer.sent.length).toBe(antes + 1);
    const mensagem = mailer.last()!;
    expect(mensagem.to).toBe(normalizado);
    expect(mensagem.subject).toBe('Confirme seu e-mail no dindin');
    const tokenDeConfirmacao = tokenNoFragmento(mensagem.text, '/entrar');
    tokensDosLinks.push(tokenDeConfirmacao);
    return { email: normalizado, tokenDeConfirmacao };
  }

  /**
   * POST /auth/verificar com o link do e-mail: confirma, abre a sessão (é aqui que
   * a conta passa a valer) e não funciona duas vezes.
   */
  async function confirmarEmail(ator: Ator, email: string, token: string): Promise<Pessoa> {
    const confirmado = await api.chamar(ator, 'post', '/auth/verificar', { corpo: { token }, status: 200 });
    expect(confirmado.headers['cache-control']).toBe('no-store');
    expect(confirmado.body).toMatchObject({
      accessToken: expect.any(String),
      subscriber: { id: expect.any(String), email, emailVerificadoEm: clock.now().toISOString(), ativo: true },
    });
    // link é de uso único
    await api.chamar(ator, 'post', '/auth/verificar', { corpo: { token }, status: 401 });

    const pessoa = { ator, email, id: confirmado.body.subscriber.id, sessao: confirmado.body.accessToken };
    await guardarHashDaSenha(pessoa.id);
    return pessoa;
  }

  let ana!: Pessoa;
  let bruno!: Pessoa;
  let perfilAtual: unknown;
  let idsDosGastos: Record<string, string> = {};
  let idDaDividaDaAna = '';
  /** a versão que já existia quando agosto aconteceu: é com ela que o check-in de agosto compara */
  let planoV1: { versao: number; resultado: { aporte: number; livre: number } } | undefined;
  let metaDaAna = { id: '', slug: '' };
  let tokenDescadastro = '';
  /** o perfil completo depois do salário bruto, do ritmo e da meta (a entrada da versão 3) */
  let perfilComRitmo: unknown;
  /** o corpo do check-in de agosto, pra provar que uma versão nova de plano não o reescreve */
  let checkInDeAgosto: unknown;
  /** os ids dos investimentos da Ana: não podem aparecer na exportação */
  let investimentosDaAna = { acao: '', cdb: '' };

  await passo('a API está de pé e a persistência responde', async () => {
    await api.chamar('anonimo', 'get', '/api/health', { status: 200 });
    await api.chamar('anonimo', 'get', '/api/health/ready', { status: 200 });
  });

  let pendenteDaAna = { email: '', tokenDeConfirmacao: '' };

  await passo('Ana cria a conta com e-mail e senha: sem sessão, e a senha certa não entra até ela confirmar o e-mail', async () => {
    // o login sem senha saiu da API
    await api.chamar('anonimo', 'post', '/auth/link-magico', { corpo: { email: 'ana.souza@exemplo.com' }, status: 404 });

    pendenteDaAna = await criarConta('ana', '  Ana.Souza@Exemplo.com ', SENHAS_DA_ANA.cadastro);

    // a senha certa não entra antes do link; a errada e o e-mail sem conta dão o MESMO 401
    const pendente = await api.chamar('ana', 'post', '/auth/entrar', {
      corpo: { email: ' ANA.souza@Exemplo.com', senha: SENHAS_DA_ANA.cadastro },
      status: 403,
    });
    expect(pendente.body.error.code).toBe('EMAIL_NAO_CONFIRMADO');
    expect(pendente.body).not.toHaveProperty('accessToken');
    const errada = await api.chamar('anonimo', 'post', '/auth/entrar', {
      corpo: { email: pendenteDaAna.email, senha: 'não é a senha dela' },
      status: 401,
    });
    const semConta = await api.chamar('anonimo', 'post', '/auth/entrar', {
      corpo: { email: 'ninguem@exemplo.com', senha: SENHAS_DA_ANA.cadastro },
      status: 401,
    });
    expect(errada.body.error.message).toBe('E-mail ou senha incorretos.');
    expect(semConta.body.error.message).toBe(errada.body.error.message);

    // "mandar de novo" logo em seguida: 202, mas o intervalo de 60 s segura o e-mail
    const antes = mailer.sent.length;
    await api.chamar('ana', 'post', '/auth/reenviar-confirmacao', { corpo: { email: pendenteDaAna.email }, status: 202 });
    expect(mailer.sent.length).toBe(antes);
  });

  await passo('Ana confirma o e-mail pelo link, que vale uma vez só e já entra; aí o mesmo e-mail de novo é 409', async () => {
    ana = await confirmarEmail('ana', pendenteDaAna.email, pendenteDaAna.tokenDeConfirmacao);

    const me = await api.chamar('ana', 'get', '/me', { sessao: ana.sessao, status: 200 });
    expect(me.headers['cache-control']).toBe('private, no-store');
    expect(me.body).toEqual({
      id: ana.id,
      email: 'ana.souza@exemplo.com',
      emailVerificadoEm: clock.now().toISOString(),
      ativo: true,
      temSenha: true,
      criadoEm: new Date(clock.now().getTime() - 60_000).toISOString(),
    });

    // a conta confirmada: o mesmo e-mail de novo é 409 com a mensagem pra tela, e nenhum e-mail a mais
    const antes = mailer.sent.length;
    const repetido = await api.chamar('anonimo', 'post', '/auth/cadastrar', {
      corpo: { email: 'ANA.SOUZA@exemplo.com', senha: 'outra senha qualquer' },
      status: 409,
    });
    expect(repetido.body.error).toMatchObject({
      code: 'CONFLITO',
      message: 'Já existe uma conta com esse e-mail. Entre com a sua senha ou use “Esqueci a senha”.',
    });
    expect(mailer.sent.length).toBe(antes);

    // e agora a senha entra
    const entrou = await api.chamar('ana', 'post', '/auth/entrar', {
      corpo: { email: ' ANA.souza@Exemplo.com', senha: SENHAS_DA_ANA.cadastro },
      status: 200,
    });
    expect(entrou.headers['cache-control']).toBe('no-store');
    expect(entrou.body.subscriber).toEqual({
      id: ana.id,
      email: ana.email,
      emailVerificadoEm: me.body.emailVerificadoEm,
      ativo: true,
    });
  });

  await passo(
    'Ana esquece a senha: o link do e-mail cria uma nova, o reenvio em menos de 60 s é segurado, a antiga para de entrar e a sessão de antes cai',
    async () => {
      const antes = mailer.sent.length;
      const pedido = await api.chamar('anonimo', 'post', '/auth/esqueci-senha', { corpo: { email: ana.email }, status: 202 });
      // a mesma resposta pra e-mail sem conta: não revela quem tem conta
      const semConta = await api.chamar('anonimo', 'post', '/auth/esqueci-senha', {
        corpo: { email: 'ninguem@exemplo.com' },
        status: 202,
      });
      expect(pedido.body).toEqual({
        message: 'Se existir uma conta com esse e-mail, o link pra criar uma senha nova chega em instantes.',
      });
      expect(semConta.body).toEqual(pedido.body);
      expect(mailer.sent.length).toBe(antes + 1);
      const mensagem = mailer.last()!;
      expect(mensagem.to).toBe(ana.email);
      expect(mensagem.subject).toBe('Criar uma senha nova no dindin');
      const token = tokenNoFragmento(mensagem.text, '/redefinir-senha');
      tokensDosLinks.push(token);

      // pedir de novo antes de 60 s: a mesma resposta, e nenhum e-mail novo (não lota a caixa de ninguém)
      const reenvio = await api.chamar('anonimo', 'post', '/auth/esqueci-senha', { corpo: { email: ana.email }, status: 202 });
      expect(reenvio.body).toEqual(pedido.body);
      expect(mailer.sent.length).toBe(antes + 1);

      senhasUsadas.push(SENHAS_DA_ANA.peloEmail);
      // quem abre o link é a Ana: a resposta traz a conta dela
      const redefinida = await api.chamar('ana', 'post', '/auth/redefinir-senha', {
        corpo: { token, senha: SENHAS_DA_ANA.peloEmail },
        status: 200,
      });
      expect(redefinida.headers['cache-control']).toBe('no-store');
      expect(redefinida.body.subscriber).toMatchObject({ id: ana.id, email: ana.email, emailVerificadoEm: expect.any(String) });
      // o link é de uso único
      await api.chamar('anonimo', 'post', '/auth/redefinir-senha', {
        corpo: { token, senha: 'mais uma senha nova' },
        status: 401,
      });
      await guardarHashDaSenha(ana.id);

      await api.chamar('anonimo', 'post', '/auth/entrar', {
        corpo: { email: ana.email, senha: SENHAS_DA_ANA.cadastro },
        status: 401,
      });
      await api.chamar('ana', 'post', '/auth/entrar', { corpo: { email: ana.email, senha: SENHAS_DA_ANA.peloEmail }, status: 200 });
      // a senha nova encerrou as sessões de antes (a do cadastro, de 30 dias): só a da redefinição vale
      await api.chamar('ana', 'get', '/me', { sessao: ana.sessao, status: 401 });
      ana = { ...ana, sessao: redefinida.body.accessToken };
      await api.chamar('ana', 'get', '/me', { sessao: ana.sessao, status: 200 });
    },
  );

  await passo('Ana troca a senha com a sessão: a atual errada é 400, nunca 401; a troca devolve sessão nova e derruba as outras', async () => {
    senhasUsadas.push(SENHAS_DA_ANA.naConta);
    await api.chamar('anonimo', 'post', '/me/senha', { corpo: { senhaNova: SENHAS_DA_ANA.naConta }, status: 401 });
    const errada = await api.chamar('ana', 'post', '/me/senha', {
      sessao: ana.sessao,
      corpo: { senhaAtual: SENHAS_DA_ANA.cadastro, senhaNova: SENHAS_DA_ANA.naConta },
      status: 400,
    });
    expect(errada.body.error).toMatchObject({ code: 'VALIDACAO', details: { senhaAtual: 'A senha atual não confere.' } });

    // outro aparelho da Ana, aberto antes da troca
    const outroAparelho = await api.chamar('ana', 'post', '/auth/entrar', {
      corpo: { email: ana.email, senha: SENHAS_DA_ANA.peloEmail },
      status: 200,
    });
    const trocada = await api.chamar('ana', 'post', '/me/senha', {
      sessao: ana.sessao,
      corpo: { senhaAtual: SENHAS_DA_ANA.peloEmail, senhaNova: SENHAS_DA_ANA.naConta },
      status: 200,
    });
    // a troca devolve uma sessão nova: as de antes caíram, a deste pedido também
    expect(trocada.headers['cache-control']).toBe('no-store');
    expect(trocada.body).toEqual({
      accessToken: expect.any(String),
      expiresAt: expect.any(String),
      subscriber: { id: ana.id, email: ana.email, emailVerificadoEm: expect.any(String), ativo: true },
    });
    await api.chamar('ana', 'get', '/me', { sessao: ana.sessao, status: 401 });
    await api.chamar('ana', 'get', '/me', { sessao: outroAparelho.body.accessToken, status: 401 });
    ana = { ...ana, sessao: trocada.body.accessToken };
    await guardarHashDaSenha(ana.id);

    // a senha nova vale como foi digitada, espaços das pontas inclusive
    await api.chamar('anonimo', 'post', '/auth/entrar', {
      corpo: { email: ana.email, senha: SENHAS_DA_ANA.naConta.trim() },
      status: 401,
    });
    await api.chamar('ana', 'post', '/auth/entrar', { corpo: { email: ana.email, senha: SENHAS_DA_ANA.naConta }, status: 200 });
    // e a sessão nova vale
    const me = await api.chamar('ana', 'get', '/me', { sessao: ana.sessao, status: 200 });
    expect(me.body.temSenha).toBe(true);
  });

  await passo('sem perfil: gerar plano é 422 e adicionar gasto é 422', async () => {
    await api.chamar('ana', 'post', '/planos', { sessao: ana.sessao, status: 422 });
    await api.chamar('ana', 'get', '/perfil/completo', { sessao: ana.sessao, status: 404 });
    const categorias = await api.chamar('ana', 'get', '/categorias', { sessao: ana.sessao, status: 200 });
    const mercado = categorias.body.items.find((c: { slug: string }) => c.slug === 'mercado');
    await api.chamar('ana', 'post', '/perfil/gastos-fixos', {
      sessao: ana.sessao,
      corpo: { categoriaId: mercado.id, valor: 10 },
      status: 422,
    });
  });

  await passo('PUT /perfil/completo com o perfil do onboarding do frontend', async () => {
    const res = await api.chamar('ana', 'put', '/perfil/completo', { sessao: ana.sessao, corpo: PERFIL_DA_ANA, status: 200 });
    expect(res.body).toEqual(PERFIL_DA_ANA_GRAVADO);
  });

  await passo('GET /perfil/completo e GET /perfil devolvem o que ficou gravado', async () => {
    const completo = await api.chamar('ana', 'get', '/perfil/completo', { sessao: ana.sessao, status: 200 });
    expect(completo.headers['cache-control']).toBe('private, no-store');
    expect(completo.body).toEqual(PERFIL_DA_ANA_GRAVADO);

    const escalares = await api.chamar('ana', 'get', '/perfil', { sessao: ana.sessao, status: 200 });
    expect(escalares.body).toMatchObject({
      rendaMensal: 4800,
      tipoRenda: 'clt',
      idade: 29,
      moradia: 'aluguel',
      custoMoradia: 1400,
      guardado: 2500.5,
    });

    // "Clube" virou categoria personalizada dela; "Academia" é a do catálogo
    const categorias = await api.chamar('ana', 'get', '/categorias', { sessao: ana.sessao, status: 200 });
    const personalizadas = categorias.body.items.filter((c: { personalizada: boolean }) => c.personalizada);
    expect(personalizadas).toEqual([expect.objectContaining({ nome: 'Clube', slug: null, grupo: 'outros' })]);
    // o catálogo inteiro + a "Clube" dela
    expect(categorias.body.items).toHaveLength(CATEGORIAS.length + 1);
  });

  await passo('mandar o mesmo perfil de novo não muda nada e mantém os ids dos gastos', async () => {
    const antes = await api.chamar('ana', 'get', '/perfil/gastos-fixos', { sessao: ana.sessao, status: 200 });
    await api.chamar('ana', 'put', '/perfil/completo', { sessao: ana.sessao, corpo: PERFIL_DA_ANA, status: 200 });
    const depois = await api.chamar('ana', 'get', '/perfil/gastos-fixos', { sessao: ana.sessao, status: 200 });
    expect(depois.body).toEqual(antes.body);
    idsDosGastos = Object.fromEntries(
      depois.body.items.map((g: { id: string; categoria: { slug: string | null; nome: string } }) => [
        g.categoria.slug ?? g.categoria.nome,
        g.id,
      ]),
    );
  });

  await passo('CRUD de /perfil/gastos-fixos', async () => {
    const lista = await api.chamar('ana', 'get', '/perfil/gastos-fixos', { sessao: ana.sessao, status: 200 });
    expect(lista.headers['cache-control']).toBe('private, no-store');
    expect(lista.body.total).toBe(1081.2);
    expect(lista.body.items.map((g: { valor: number }) => g.valor)).toEqual([700, 119.9, 105.5, 99.9, 55.9]);
    expect(lista.body.items[2].categoria).toMatchObject({ nome: 'Clube', slug: null, personalizada: true });

    const categorias = await api.chamar('ana', 'get', '/categorias', { sessao: ana.sessao, status: 200 });
    const luz = categorias.body.items.find((c: { slug: string }) => c.slug === 'luz');

    const criado = await api.chamar('ana', 'post', '/perfil/gastos-fixos', {
      sessao: ana.sessao,
      corpo: { categoriaId: luz.id, valor: 180.35, subscriberId: 'tentativa-de-trocar-o-dono' },
      status: 201,
    });
    expect(criado.headers.location).toBe(`/api/v1/perfil/gastos-fixos/${criado.body.id}`);
    expect(criado.body).toMatchObject({ valor: 180.35, categoria: { id: luz.id, slug: 'luz', personalizada: false } });
    idsDosGastos.luz = criado.body.id;

    // uma linha por categoria
    await api.chamar('ana', 'post', '/perfil/gastos-fixos', {
      sessao: ana.sessao,
      corpo: { categoriaId: luz.id, valor: 1 },
      status: 409,
    });
    await api.chamar('ana', 'post', '/perfil/gastos-fixos', {
      sessao: ana.sessao,
      corpo: { categoriaId: luz.id, valor: 10.005 },
      status: 400,
    });

    const alterado = await api.chamar('ana', 'patch', `/perfil/gastos-fixos/${idsDosGastos.luz}`, {
      sessao: ana.sessao,
      corpo: { valor: 165.4 },
      status: 200,
    });
    expect(alterado.body.valor).toBe(165.4);

    await api.chamar('ana', 'delete', `/perfil/gastos-fixos/${idsDosGastos.internet}`, { sessao: ana.sessao, status: 204 });
    await api.chamar('ana', 'delete', `/perfil/gastos-fixos/${idsDosGastos.internet}`, { sessao: ana.sessao, status: 404 });
    await api.chamar('anonimo', 'get', '/perfil/gastos-fixos', { status: 401 });

    const final = await api.chamar('ana', 'get', '/perfil/gastos-fixos', { sessao: ana.sessao, status: 200 });
    expect(final.body.total).toBe(1146.7);
    expect(final.body.items.map((g: { categoria: { nome: string } }) => g.categoria.nome)).toEqual([
      'Mercado',
      'Luz',
      'Academia',
      'Clube',
      'Streaming e assinaturas',
    ]);
  });

  await passo('CRUD de /perfil/dividas', async () => {
    const lista = await api.chamar('ana', 'get', '/perfil/dividas', { sessao: ana.sessao, status: 200 });
    expect(lista.body.items).toEqual([
      expect.objectContaining({
        tipo: 'rotativo',
        saldo: 1800,
        parcela: null,
        taxaAnual: null,
        taxaAnualUsada: expect.any(Number),
        classe: expect.any(String),
      }),
    ]);

    const emprestimo = await api.chamar('ana', 'post', '/perfil/dividas', {
      sessao: ana.sessao,
      corpo: { tipo: 'emprestimo', saldo: 6000, parcela: 420, taxaAnual: 0.38 },
      status: 201,
    });
    expect(emprestimo.headers.location).toBe(`/api/v1/perfil/dividas/${emprestimo.body.id}`);
    expect(emprestimo.body).toMatchObject({ tipo: 'emprestimo', saldo: 6000, parcela: 420, taxaAnual: 0.38, taxaAnualUsada: 0.38 });
    idDaDividaDaAna = emprestimo.body.id;

    clock.advance(1_000);
    const cheque = await api.chamar('ana', 'post', '/perfil/dividas', {
      sessao: ana.sessao,
      corpo: { tipo: 'cheque_especial', saldo: 350 },
      status: 201,
    });

    const alterada = await api.chamar('ana', 'patch', `/perfil/dividas/${idDaDividaDaAna}`, {
      sessao: ana.sessao,
      corpo: { saldo: 5800, parcela: null },
      status: 200,
    });
    expect(alterada.body).toMatchObject({ saldo: 5800, parcela: null, taxaAnual: 0.38 });
    await api.chamar('ana', 'patch', `/perfil/dividas/${idDaDividaDaAna}`, { sessao: ana.sessao, corpo: {}, status: 400 });

    await api.chamar('ana', 'delete', `/perfil/dividas/${cheque.body.id}`, { sessao: ana.sessao, status: 204 });
    await api.chamar('ana', 'delete', `/perfil/dividas/${cheque.body.id}`, { sessao: ana.sessao, status: 404 });

    const final = await api.chamar('ana', 'get', '/perfil/dividas', { sessao: ana.sessao, status: 200 });
    expect(final.body.items.map((d: { tipo: string; saldo: number }) => [d.tipo, d.saldo])).toEqual([
      ['rotativo', 1800],
      ['emprestimo', 5800],
    ]);
  });

  await passo('o perfil completo reflete o CRUD', async () => {
    const completo = await api.chamar('ana', 'get', '/perfil/completo', { sessao: ana.sessao, status: 200 });
    perfilAtual = {
      ...PERFIL_DA_ANA_GRAVADO,
      gastosFixos: [
        { categoria: 'mercado', valor: 700 },
        { categoria: 'luz', valor: 165.4 },
        { categoria: 'academia', valor: 119.9 },
        { categoria: 'outro', nome: 'Clube', valor: 105.5 },
        { categoria: 'streaming', valor: 55.9 },
      ],
      dividas: [
        { tipo: 'rotativo', saldo: 1800 },
        { tipo: 'emprestimo', saldo: 5800, taxaAnual: 0.38 },
      ],
    };
    expect(completo.body).toEqual(perfilAtual);
  });

  await passo('POST /planos cria a versão 1 (201) e de novo devolve a mesma (200)', async () => {
    const simulado = await api.chamar('anonimo', 'post', '/planos/simular', { corpo: perfilAtual as object, status: 200 });

    const criado = await api.chamar('ana', 'post', '/planos', { sessao: ana.sessao, status: 201 });
    expect(criado.headers.location).toBe('/api/v1/planos/1');
    expect(criado.body).toMatchObject({ versao: 1, entrada: perfilAtual });
    // o servidor calcula com o que está salvo e chega no mesmo plano que a calculadora pública
    expect(criado.body.resultado).toEqual(simulado.body.resultado);
    // guardada pro check-in de agosto: é a versão mais antiga, e é a que vale pra um mês
    // anterior a todas elas (findEmVigorEm cai no fallback)
    planoV1 = criado.body;

    clock.advance(60_000);
    const denovo = await api.chamar('ana', 'post', '/planos', { sessao: ana.sessao, status: 200 });
    expect(denovo.headers.location).toBeUndefined();
    expect(denovo.body).toEqual(criado.body);

    const atual = await api.chamar('ana', 'get', '/planos/atual', { sessao: ana.sessao, status: 200 });
    expect(atual.body).toEqual(criado.body);
  });

  await passo('perfil muda → POST /planos cria a versão 2; histórico e atual acompanham', async () => {
    const perfil = await api.chamar('ana', 'patch', '/perfil', { sessao: ana.sessao, corpo: { guardado: 3200 }, status: 200 });
    expect(perfil.body.guardado).toBe(3200);
    perfilAtual = { ...(perfilAtual as object), guardado: 3200 };

    const v2 = await api.chamar('ana', 'post', '/planos', { sessao: ana.sessao, status: 201 });
    expect(v2.headers.location).toBe('/api/v1/planos/2');
    expect(v2.body).toMatchObject({ versao: 2, entrada: perfilAtual });

    const atual = await api.chamar('ana', 'get', '/planos/atual', { sessao: ana.sessao, status: 200 });
    expect(atual.body.versao).toBe(2);
    const historico = await api.chamar('ana', 'get', '/planos', { sessao: ana.sessao, status: 200 });
    expect(historico.body.items.map((i: { versao: number }) => i.versao)).toEqual([2, 1]);
    expect(historico.body.nextCursor).toBeNull();
    const v1 = await api.chamar('ana', 'get', '/planos/1', { sessao: ana.sessao, status: 200 });
    expect(v1.body.entrada.guardado).toBe(2500.5);
  });

  await passo('meta: criar, publicar e ver a página pública sem token e sem valores em reais', async () => {
    const criada = await api.chamar('ana', 'post', '/metas', {
      sessao: ana.sessao,
      corpo: { nome: 'Reserva de emergência', valorAlvo: 15000, aporteMensal: 600, acumulado: 3000 },
      status: 201,
    });
    expect(criada.headers.location).toBe(`/api/v1/metas/${criada.body.id}`);
    expect(criada.body).toMatchObject({ progresso: 0.2, atingida: false, publicSlug: null });
    expect(criada.body.projecao.mesesEstimados).toEqual(expect.any(Number));

    // aporte e prazo juntos é regra de negócio
    await api.chamar('ana', 'post', '/metas', {
      sessao: ana.sessao,
      corpo: { nome: 'X', valorAlvo: 100, aporteMensal: 10, prazoMeses: 10 },
      status: 422,
    });

    const publicada = await api.chamar('ana', 'post', `/metas/${criada.body.id}/publicar`, { sessao: ana.sessao, status: 200 });
    expect(publicada.body.publicSlug).toMatch(/^[a-z0-9-]+$/);
    const denovo = await api.chamar('ana', 'post', `/metas/${criada.body.id}/publicar`, { sessao: ana.sessao, status: 200 });
    expect(denovo.body.publicSlug).toBe(publicada.body.publicSlug);
    metaDaAna = { id: criada.body.id, slug: publicada.body.publicSlug };

    await api.chamar('ana', 'patch', `/metas/${metaDaAna.id}`, { sessao: ana.sessao, corpo: { acumulado: 3750 }, status: 200 });

    const publica = await api.chamar('anonimo', 'get', `/metas/publicas/${metaDaAna.slug}`, { status: 200 });
    expect(publica.headers['cache-control']).toBe('public, max-age=300');
    expect(publica.body).toEqual({ nome: 'Reserva de emergência', progresso: 0.25, atingida: false });
    for (const reais of ['15000', '3750', '600']) expect(publica.text).not.toContain(reais);

    const lista = await api.chamar('ana', 'get', '/metas', { sessao: ana.sessao, status: 200 });
    expect(lista.body.items).toHaveLength(1);
  });

  await passo('Bruno cria a conta no meio, confirma o e-mail, monta o perfil, gera plano e cria meta', async () => {
    const criada = await criarConta('bruno', 'bruno@exemplo.com.br', SENHA_DO_BRUNO);
    // confirmado: é isso que faz a conta valer e põe o Bruno no e-mail mensal do job
    bruno = await confirmarEmail('bruno', criada.email, criada.tokenDeConfirmacao);
    expect(bruno.id).not.toBe(ana.id);
    const perfil = await api.chamar('bruno', 'put', '/perfil/completo', { sessao: bruno.sessao, corpo: PERFIL_DO_BRUNO, status: 200 });
    expect(perfil.body).toEqual(PERFIL_DO_BRUNO);
    const plano = await api.chamar('bruno', 'post', '/planos', { sessao: bruno.sessao, status: 201 });
    expect(plano.body.versao).toBe(1);
    await api.chamar('bruno', 'post', '/metas', {
      sessao: bruno.sessao,
      corpo: { nome: 'Notebook', valorAlvo: 4500, prazoMeses: 10 },
      status: 201,
    });
    const categorias = await api.chamar('bruno', 'get', '/categorias', { sessao: bruno.sessao, status: 200 });
    expect(categorias.body.items).toHaveLength(CATEGORIAS.length);
  });

  await passo('Bruno não enxerga nem mexe em nada da Ana (404, igual a inexistente)', async () => {
    const s = bruno.sessao;
    await api.chamar('bruno', 'get', `/metas/${metaDaAna.id}`, { sessao: s, status: 404 });
    await api.chamar('bruno', 'post', `/metas/${metaDaAna.id}/publicar`, { sessao: s, status: 404 });
    await api.chamar('bruno', 'delete', `/metas/${metaDaAna.id}`, { sessao: s, status: 404 });
    await api.chamar('bruno', 'patch', `/perfil/gastos-fixos/${idsDosGastos.mercado}`, { sessao: s, corpo: { valor: 1 }, status: 404 });
    await api.chamar('bruno', 'delete', `/perfil/dividas/${idDaDividaDaAna}`, { sessao: s, status: 404 });
    await api.chamar('bruno', 'get', '/planos/2', { sessao: s, status: 404 });

    const daAna = await api.chamar('ana', 'get', '/perfil/completo', { sessao: ana.sessao, status: 200 });
    expect(daAna.body).toEqual(perfilAtual);
    const metas = await api.chamar('ana', 'get', '/metas', { sessao: ana.sessao, status: 200 });
    expect(metas.body.items).toHaveLength(1);
  });

  await passo('PUT /check-ins do mês anterior compara com a versão que valia naquele mês', async () => {
    /*
      A Ana se cadastrou em setembro: quando agosto aconteceu, nenhuma das versões
      dela existia ainda (todas nascem em 2026-09-17, depois de
      fimDaCompetencia('2026-08') = 2026-09-01T03:00Z). findEmVigorEm cai no
      fallback e compara com a MAIS ANTIGA — a versão 1 —, em vez de deixar a
      pessoa sem comparação nenhuma.
    */
    const plano = planoV1!;
    const res = await api.chamar('ana', 'put', '/check-ins/2026-08', {
      sessao: ana.sessao,
      corpo: { rendaReal: 4800, gastoReal: 3350.4, guardadoReal: 700 },
      status: 200,
    });
    const diferenca = Number((700 - plano.resultado.aporte).toFixed(2)) || 0;
    expect(res.body).toMatchObject({
      competencia: '2026-08',
      rendaReal: 4800,
      gastoReal: 3350.4,
      guardadoReal: 700,
      respondidoEm: clock.now().toISOString(),
      enviadoEm: null,
      comparacao: {
        aportePlanejado: plano.resultado.aporte,
        livrePlanejado: plano.resultado.livre,
        guardadoReal: 700,
        diferenca,
        cumpriu: diferenca >= 0,
        versaoDoPlano: 1,
      },
    });
    checkInDeAgosto = res.body;

    await api.chamar('ana', 'put', '/check-ins/2026-10', {
      sessao: ana.sessao,
      corpo: { rendaReal: 1, gastoReal: 1, guardadoReal: 1 },
      status: 400,
    });
    const obtido = await api.chamar('ana', 'get', '/check-ins/2026-08', { sessao: ana.sessao, status: 200 });
    expect(obtido.body).toEqual(res.body);
    const lista = await api.chamar('ana', 'get', '/check-ins', { sessao: ana.sessao, status: 200 });
    expect(lista.body.items.map((c: { competencia: string }) => c.competencia)).toEqual(['2026-08']);
  });

  await passo('salário bruto, dependentes, ritmo e meta atravessam o perfil e chegam no plano', async () => {
    /*
      O teste que fecha a malha da seção E da especificação: os campos novos
      passam pelo schema HTTP, pela entidade, pelo mapper, pelo presenter e pelo
      inputSnap do plano. Cada um desses arquivos copia campo a campo, e um
      esquecimento ali não dá erro de compilação — só some com a resposta da
      pessoa. `rendaMensal` continua sendo o LÍQUIDO: o bruto é registro, o
      servidor nunca recalcula o líquido a partir dele.
    */
    perfilComRitmo = {
      ...(perfilAtual as object),
      rendaInformada: 'bruta',
      salarioBruto: 6000,
      dependentes: 1,
      competenciaTabela: '2026-01',
      ritmo: 'acelerado',
      // tipo do catálogo: sem `nome`, e a chave tem que continuar ausente na volta
      meta: { tipo: 'carro', valorAlvo: 45000 },
    };

    const salvo = await api.chamar('ana', 'put', '/perfil/completo', {
      sessao: ana.sessao,
      corpo: perfilComRitmo as object,
      status: 200,
    });
    expect(salvo.body).toEqual(perfilComRitmo);

    // o round-trip inteiro: o que volta do GET é o corpo do próximo PUT
    const completo = await api.chamar('ana', 'get', '/perfil/completo', { sessao: ana.sessao, status: 200 });
    expect(completo.body).toEqual(perfilComRitmo);
    const escalares = await api.chamar('ana', 'get', '/perfil', { sessao: ana.sessao, status: 200 });
    expect(escalares.body).toMatchObject({
      rendaMensal: 4800,
      rendaInformada: 'bruta',
      salarioBruto: 6000,
      dependentes: 1,
      competenciaTabela: '2026-01',
      ritmo: 'acelerado',
      meta: { tipo: 'carro', valorAlvo: 45000 },
    });
    expect(escalares.body.meta).not.toHaveProperty('nome');

    const v3 = await api.chamar('ana', 'post', '/planos', { sessao: ana.sessao, status: 201 });
    expect(v3.headers.location).toBe('/api/v1/planos/3');
    expect(v3.body).toMatchObject({ versao: 3, entrada: perfilComRitmo });
    // o ritmo chegou no motor: o plano diz com qual ritmo foi calculado…
    expect(v3.body.resultado.ritmo).toBe('acelerado');
    /*
      …e o aporte é a fatia do acelerado neste degrau, limitada pelo piso. A
      conta é feita com a tabela do motor (PROPORCAO_APORTE) e com o `piso` que o
      próprio plano publica, não com um número escrito à mão: quando o produto
      reajustar a proporção do acelerado, este passo continua provando a mesma
      coisa — que o ritmo do perfil é o que decide o aporte — em vez de virar um
      literal pra alguém atualizar no escuro.
    */
    const { degrau, resumo, aporte, piso } = v3.body.resultado;
    expect(degrau).toBe(1);
    expect(piso.sugerido).toBe(emReaisInteiros(resumo.excedente * PROPORCAO_APORTE.acelerado[degrau as 0 | 1 | 2 | 3 | 4]));
    expect(aporte).toBe(Math.min(piso.sugerido, piso.teto));

    /*
      E o ritmo é entrada de verdade, não enfeite: o MESMO perfil no leve guarda
      menos. Vai pela calculadora pública, que não grava versão nenhuma.
    */
    const noLeve = await api.chamar('anonimo', 'post', '/planos/simular', {
      corpo: { ...(perfilComRitmo as object), ritmo: 'leve' },
      status: 200,
    });
    expect(noLeve.body.resultado.ritmo).toBe('leve');
    expect(noLeve.body.resultado.aporte).toBe(
      emReaisInteiros(resumo.excedente * PROPORCAO_APORTE.leve[degrau as 0 | 1 | 2 | 3 | 4]),
    );
    expect(noLeve.body.resultado.aporte).toBeLessThan(aporte);

    /*
      E o valor escolhido a dedo — a pessoa editando o grupo "Guardar" — vence o
      ritmo, inclusive nas projeções. É o caminho mais fácil de quebrar em
      silêncio: são sete listas campo a campo entre o corpo do PATCH e o motor,
      e o campo é opcional, então nenhuma delas quebra a compilação se esquecer.
    */
    // abaixo do teto do ritmo; acima dele também vale (ver o /planos/simular abaixo)
    const escolhido = arredondar(aporte - 100);
    expect(escolhido).toBeLessThan(piso.teto);
    const comEscolha = await api.chamar('ana', 'patch', '/perfil', {
      sessao: ana.sessao,
      corpo: { aporteEscolhido: escolhido },
      status: 200,
    });
    expect(comEscolha.body.aporteEscolhido).toBe(escolhido);

    const v4 = await api.chamar('ana', 'post', '/planos', { sessao: ana.sessao, status: 201 });
    expect(v4.body.entrada.aporteEscolhido).toBe(escolhido);
    expect(v4.body.resultado.aporte).toBe(escolhido);
    expect(v4.body.resultado.livre).toBe(arredondar(resumo.excedente - escolhido));
    // "mordeu" fala do ritmo: com escolha à mão ele não se aplica
    expect(v4.body.resultado.piso.mordeu).toBe(false);

    /*
      O piso é da SUGESTÃO do ritmo, não da escolha: à mão a pessoa passa do
      teto e pode guardar tudo o que sobra ("liberdade total com o dinheiro
      dela"). Só a sobra limita. Pela calculadora pública, que não grava versão
      (a v4 continua sendo a última).
    */
    const tudoQueSobra = emReaisInteiros(resumo.excedente);
    expect(piso.teto + 100).toBeLessThanOrEqual(tudoQueSobra);
    const acimaDoTeto = await api.chamar('anonimo', 'post', '/planos/simular', {
      corpo: { ...(perfilComRitmo as object), aporteEscolhido: piso.teto + 100 },
      status: 200,
    });
    expect(acimaDoTeto.body.resultado.aporte).toBe(piso.teto + 100);
    expect(acimaDoTeto.body.resultado.livre).toBe(arredondar(resumo.excedente - piso.teto - 100));

    const acimaDaSobra = await api.chamar('anonimo', 'post', '/planos/simular', {
      corpo: { ...(perfilComRitmo as object), aporteEscolhido: resumo.excedente + 500 },
      status: 200,
    });
    expect(acimaDaSobra.body.resultado.aporte).toBe(tudoQueSobra);
    expect(acimaDaSobra.body.resultado.livre).toBe(arredondar(resumo.excedente - tudoQueSobra));
  });

  await passo('plano novo não reescreve o passado: o check-in de agosto continua igual', async () => {
    /*
      A regressão que a seção D conserta: a comparação usava sempre a versão mais
      nova, então trocar o ritmo em setembro mudava o veredito de agosto de
      "cumpriu" pra "não cumpriu". Agora já existem a versão 3 (o ritmo) e a 4 (o
      aporte escolhido a dedo), e agosto continua comparando com a versão 1 —
      byte a byte o mesmo corpo.
    */
    const relido = await api.chamar('ana', 'get', '/check-ins/2026-08', { sessao: ana.sessao, status: 200 });
    expect(relido.body).toEqual(checkInDeAgosto);
    expect(relido.body.comparacao.versaoDoPlano).toBe(1);

    const atual = await api.chamar('ana', 'get', '/planos/atual', { sessao: ana.sessao, status: 200 });
    expect(atual.body.versao).toBe(4);
  });

  await passo('PUT /organizacao guarda a árvore de grupos, e o PUT seguinte substitui ela inteira', async () => {
    /*
      O grupo "Guardar" é o do sistema: nasce com o valor do aporte do plano e é
      editável — é assim que o ritmo e os grupos viram o MESMO controle. O valor
      vem do plano atual, não de um literal: o que este passo prova é o
      round-trip da árvore, e um número colado aqui só envelheceria.
    */
    const plano = await api.chamar('ana', 'get', '/planos/atual', { sessao: ana.sessao, status: 200 });
    const arvore = {
      grupos: [
        {
          id: 'grupo-guardar',
          nome: 'Guardar',
          icone: 'PiggyBank',
          valor: plano.body.resultado.aporte as number,
          contaParaMeta: true,
          doSistema: true,
          itens: [],
        },
        {
          id: 'grupo-namoro',
          nome: 'Namoro',
          icone: 'Heart',
          valor: 400,
          contaParaMeta: false,
          rendimentoMensal: 0.008,
          doSistema: false,
          itens: [
            { id: 'item-presente', nome: 'Presente', valor: 150 },
            { id: 'item-ferias', nome: 'Férias', valor: 200 },
          ],
        },
      ],
    };

    const vazia = await api.chamar('ana', 'get', '/organizacao', { sessao: ana.sessao, status: 200 });
    expect(vazia.headers['cache-control']).toBe('private, no-store');
    expect(vazia.body).toEqual({ grupos: [] });

    const salva = await api.chamar('ana', 'put', '/organizacao', { sessao: ana.sessao, corpo: arvore, status: 200 });
    // o corpo da resposta é EXATAMENTE o corpo do próximo PUT: é isso que faz a
    // cópia do servidor e a do localStorage não divergirem
    expect(salva.body).toEqual(arvore);
    const lida = await api.chamar('ana', 'get', '/organizacao', { sessao: ana.sessao, status: 200 });
    expect(lida.body).toEqual(arvore);

    // substituir a árvore inteira: o grupo que não veio some, com os itens dele
    const menor = { grupos: [{ ...arvore.grupos[1], valor: 300, itens: [arvore.grupos[1]!.itens[0]] }] };
    const trocada = await api.chamar('ana', 'put', '/organizacao', { sessao: ana.sessao, corpo: menor, status: 200 });
    expect(trocada.body).toEqual(menor);
    expect((await api.chamar('ana', 'get', '/organizacao', { sessao: ana.sessao, status: 200 })).body).toEqual(menor);

    // a árvore é de quem organizou: o Bruno tem a dele, vazia até ele organizar
    const doBruno = await api.chamar('bruno', 'get', '/organizacao', { sessao: bruno.sessao, status: 200 });
    expect(doBruno.body).toEqual({ grupos: [] });
    // PJ: a especificação sugere justamente o grupo "Imposto" pra quem não tem bruto
    const arvoreDoBruno = {
      grupos: [
        {
          id: 'grupo-imposto',
          nome: 'Imposto',
          icone: 'Receipt',
          valor: 520,
          contaParaMeta: false,
          doSistema: false,
          itens: [{ id: 'item-das', nome: 'DAS', valor: 520 }],
        },
      ],
    };
    await api.chamar('bruno', 'put', '/organizacao', { sessao: bruno.sessao, corpo: arvoreDoBruno, status: 200 });
    expect((await api.chamar('ana', 'get', '/organizacao', { sessao: ana.sessao, status: 200 })).body).toEqual(menor);

    await api.chamar('anonimo', 'get', '/organizacao', { status: 401 });
    // id repetido no mesmo corpo é 400 por caminho, não "o último vence"
    const repetido = await api.chamar('ana', 'put', '/organizacao', {
      sessao: ana.sessao,
      corpo: { grupos: [menor.grupos[0], { ...menor.grupos[0], nome: 'Outro' }] },
      status: 400,
    });
    expect(repetido.body.error.details).toHaveProperty('grupos.1.id');
    expect((await api.chamar('ana', 'get', '/organizacao', { sessao: ana.sessao, status: 200 })).body).toEqual(menor);
  });

  await passo('o que a Ana já tem guardado entra na meta, em potes: volta igual e o plano tira isso do que fica fora da meta', async () => {
    /*
      Os potes (meta.guardados) moram DENTRO da meta, na coluna JSONB
      meta_guardados do perfil. O passo atravessa a malha inteira — schema do
      PATCH, entidade, mapper, presenter, GET /perfil/completo (o corpo do
      próximo PUT) e o inputSnap da versão nova — e prova que o plano da API
      USA os potes: o mesmo real não está na meta e fora dela ao mesmo tempo
      (a reserva sugerida compara com o que ficou FORA da meta).
    */
    const antes = await api.chamar('ana', 'get', '/planos/atual', { sessao: ana.sessao, status: 200 });
    expect(antes.body.resultado.guardadoNaMeta).toBe(0);
    const guardado = antes.body.entrada.guardado as number;

    const meta = {
      tipo: 'carro',
      valorAlvo: 45000,
      guardados: [
        { id: 'pote-cdb', nome: 'CDB', valor: 1200, rendimentoMensal: 0.0085 },
        { id: 'pote-poupanca', nome: 'Poupança', valor: 300.5 },
      ],
    };
    const noPotes = 1500.5;
    expect(noPotes).toBeLessThan(guardado);

    const salvo = await api.chamar('ana', 'patch', '/perfil', { sessao: ana.sessao, corpo: { meta }, status: 200 });
    expect(salvo.body.meta).toEqual(meta);
    const completo = await api.chamar('ana', 'get', '/perfil/completo', { sessao: ana.sessao, status: 200 });
    expect(completo.body.meta).toEqual(meta);
    // o PATCH mexeu só na meta: o aporte escolhido (e o resto) continua, e agora volta no perfil completo também
    expect(completo.body).toEqual({ ...(antes.body.entrada as object), meta });
    // o GET é o corpo do próximo PUT: mandar de volta não muda nada
    const regravado = await api.chamar('ana', 'put', '/perfil/completo', { sessao: ana.sessao, corpo: completo.body, status: 200 });
    expect(regravado.body).toEqual(completo.body);

    const v5 = await api.chamar('ana', 'post', '/planos', { sessao: ana.sessao, status: 201 });
    expect(v5.headers.location).toBe('/api/v1/planos/5');
    expect(v5.body.entrada).toEqual(completo.body);
    expect(v5.body.resultado.guardadoNaMeta).toBe(noPotes);
    // a reserva sugerida (fora da cascata desde 26/11/2026) olha só o que NÃO foi pra meta
    const livre = arredondar(guardado - noPotes);
    const { reservaSugerida } = v5.body.resultado;
    expect(reservaSugerida.foraDaMeta).toBe(livre);
    expect(reservaSugerida.coberta).toBe(livre >= reservaSugerida.alvo);
    expect(v5.body.resultado).not.toHaveProperty('folego');
    expect(v5.body.resultado).not.toHaveProperty('reserva');
    // o mesmo perfil sem os potes (pela calculadora, que não grava) conta o guardado inteiro
    const semPotes = await api.chamar('anonimo', 'post', '/planos/simular', {
      corpo: { ...completo.body, meta: { tipo: 'carro', valorAlvo: 45000 } },
      status: 200,
    });
    expect(semPotes.body.resultado.guardadoNaMeta).toBe(0);
    expect(semPotes.body.resultado.reservaSugerida.foraDaMeta).toBe(guardado);
    expect(semPotes.body.resultado.reservaSugerida.foraDaMeta).toBeGreaterThan(reservaSugerida.foraDaMeta);

    // sem mudança, sem versão nova: a entrada relida (JSONB reordena as chaves dos potes) compara igual
    const mesma = await api.chamar('ana', 'post', '/planos', { sessao: ana.sessao, status: 200 });
    expect(mesma.body.versao).toBe(5);
  });

  await passo(
    'investimentos: a Ana registra uma ação e um CDB, com operações e cotação; vender mais do que tem é 422 e o Bruno não enxerga nada dela',
    async () => {
      /*
        Só com conta. O relógio está em 17/09/2026 (São Paulo): as datas das
        operações vão até hoje. Toda mudança dentro de um investimento devolve
        ele inteiro, e a lista é o mesmo formato — o que a tela guarda.
      */
      const s = ana.sessao;
      const vazio = await api.chamar('ana', 'get', '/investimentos', { sessao: s, status: 200 });
      expect(vazio.headers['cache-control']).toBe('private, no-store');
      expect(vazio.body).toEqual({ items: [] });

      // a ação nasce com a primeira compra, no mesmo pedido
      const criada = await api.chamar('ana', 'post', '/investimentos', {
        sessao: s,
        corpo: {
          classe: 'acao',
          codigo: ' abcd3 ',
          nome: 'Empresa de teste',
          lancamento: { tipo: 'compra', data: '2026-09-01', quantidade: 10, preco: 32.15, custos: 4.9 },
        },
        status: 201,
      });
      const idDaAcao = criada.body.id as string;
      expect(criada.headers.location).toBe(`/api/v1/investimentos/${idDaAcao}`);
      expect(criada.body).toMatchObject({
        classe: 'acao',
        codigo: 'ABCD3',
        nome: 'Empresa de teste',
        subtipo: null,
        taxa: null,
        cotacoes: [],
        lancamentos: [{ tipo: 'compra', data: '2026-09-01', quantidade: 10, preco: 32.15, valor: null, custos: 4.9 }],
      });
      expect(criada.body).not.toHaveProperty('versao');

      const comProvento = await api.chamar('ana', 'post', `/investimentos/${idDaAcao}/lancamentos`, {
        sessao: s,
        corpo: { tipo: 'provento', data: '2026-09-10', valor: 8.5 },
        status: 201,
      });
      const idDoProvento = comProvento.body.lancamentos.find((l: { tipo: string }) => l.tipo === 'provento').id as string;
      expect(comProvento.headers.location).toBe(`/api/v1/investimentos/${idDaAcao}/lancamentos/${idDoProvento}`);

      const comVenda = await api.chamar('ana', 'post', `/investimentos/${idDaAcao}/lancamentos`, {
        sessao: s,
        corpo: { tipo: 'venda', data: '2026-09-15', quantidade: 4, preco: 35, custos: 4.9 },
        status: 201,
      });
      expect(comVenda.body.lancamentos.map((l: { tipo: string }) => l.tipo)).toEqual(['compra', 'provento', 'venda']);

      // vender mais do que tem: a frase do motor (a mesma da tela), no campo da quantidade
      const demais = await api.chamar('ana', 'post', `/investimentos/${idDaAcao}/lancamentos`, {
        sessao: s,
        corpo: { tipo: 'venda', data: '2026-09-16', quantidade: 7, preco: 36 },
        status: 422,
      });
      expect(demais.body.error).toMatchObject({
        code: 'REGRA_DE_NEGOCIO',
        message: 'Em 16/09/2026 você tinha 6 e a venda é de 7.',
        details: { quantidade: 'Em 16/09/2026 você tinha 6 e a venda é de 7.' },
      });

      const cotada = await api.chamar('ana', 'put', `/investimentos/${idDaAcao}/cotacoes/2026-09-17`, {
        sessao: s,
        corpo: { valor: 35.2 },
        status: 200,
      });
      expect(cotada.body.cotacoes).toEqual([{ data: '2026-09-17', valor: 35.2 }]);
      expect(cotada.body.lancamentos).toEqual(comVenda.body.lancamentos);

      // o CDB: renda fixa a 110% do CDI, com a aplicação no mesmo pedido. Um segundo depois:
      // no mesmo instante a ordem de criação desempata pelo id (UUID), e o passo quer a ordem certa
      clock.advance(1_000);
      const cdb = await api.chamar('ana', 'post', '/investimentos', {
        sessao: s,
        corpo: {
          classe: 'renda_fixa',
          subtipo: 'cdb',
          emissor: 'Emissor de teste',
          indexador: 'cdi',
          taxa: 1.1,
          vencimento: '2028-01-03',
          lancamento: { tipo: 'compra', data: '2026-09-02', valor: 5000 },
        },
        status: 201,
      });
      expect(cdb.body).toMatchObject({
        classe: 'renda_fixa',
        codigo: null,
        indexador: 'cdi',
        taxa: 1.1,
        vencimento: '2028-01-03',
        lancamentos: [{ tipo: 'compra', data: '2026-09-02', quantidade: null, preco: null, valor: 5000, custos: null }],
      });
      investimentosDaAna = { acao: idDaAcao, cdb: cdb.body.id };

      // a lista: na ordem de criação, cada um exatamente como a última resposta dele
      const lista = await api.chamar('ana', 'get', '/investimentos', { sessao: s, status: 200 });
      expect(lista.body.items).toEqual([cotada.body, cdb.body]);

      // pro Bruno, o investimento da Ana não existe (404, igual a inexistente), e a lista dele é vazia
      const b = bruno.sessao;
      await api.chamar('bruno', 'patch', `/investimentos/${idDaAcao}`, { sessao: b, corpo: { nome: 'Do Bruno' }, status: 404 });
      await api.chamar('bruno', 'post', `/investimentos/${idDaAcao}/lancamentos`, {
        sessao: b,
        corpo: { tipo: 'provento', data: '2026-09-10', valor: 1 },
        status: 404,
      });
      await api.chamar('bruno', 'put', `/investimentos/${idDaAcao}/cotacoes/2026-09-17`, { sessao: b, corpo: { valor: 1 }, status: 404 });
      await api.chamar('bruno', 'delete', `/investimentos/${idDaAcao}/lancamentos/${idDoProvento}`, { sessao: b, status: 404 });
      await api.chamar('bruno', 'delete', `/investimentos/${idDaAcao}`, { sessao: b, status: 404 });
      expect((await api.chamar('bruno', 'get', '/investimentos', { sessao: b, status: 200 })).body).toEqual({ items: [] });

      // e nada da Ana mudou
      expect((await api.chamar('ana', 'get', '/investimentos', { sessao: s, status: 200 })).body).toEqual(lista.body);
      await api.chamar('anonimo', 'get', '/investimentos', { status: 401 });
    },
  );

  await passo(
    'índices oficiais: a Ana recebe CDI, Selic e IPCA (de um Banco Central dublê), o Bruno os mesmos do cache, e sem sessão é 401',
    async () => {
      /*
        O que a carteira da Ana pede pra fazer o CDB render: desde 15/09, a
        operação mais antiga dela num pós-fixado. A fonte é o dublê do
        montarAmbiente; o cache é o banco de verdade (memória ou Postgres).
      */
      await api.chamar('anonimo', 'get', '/indices?desde=2026-09-15', { status: 401 });

      const res = await api.chamar('ana', 'get', '/indices?desde=2026-09-15', { sessao: ana.sessao, status: 200 });
      expect(res.headers['cache-control']).toBe('private, max-age=3600');
      expect(res.body).toEqual({
        cdi: INDICES_PUBLICADOS_E2E.cdi.slice(1),
        selic: INDICES_PUBLICADOS_E2E.selic,
        // o IPCA vem desde o MÊS de `desde`
        ipca: [{ data: '2026-09-01', valor: 0.0048 }],
      });
      expect(amb.indicesProvider.buscas).toHaveLength(3);

      // índice é público: o Bruno recebe o mesmo, do cache — o Banco Central não é chamado de novo
      const doBruno = await api.chamar('bruno', 'get', '/indices?desde=2026-09-15', { sessao: bruno.sessao, status: 200 });
      expect(doBruno.body).toEqual(res.body);
      expect(amb.indicesProvider.buscas).toHaveLength(3);

      const noFuturo = await api.chamar('ana', 'get', '/indices?desde=2026-09-18', { sessao: ana.sessao, status: 400 });
      expect(noFuturo.body.error.details).toEqual({ desde: 'A data não pode ser depois de hoje' });
    },
  );

  await passo(
    'alerta de ações: só quem está liberado usa; a Ana escolhe a faixa, a Vercel Cron (com o segredo) varre a bolsa dublê às 19h e o e-mail sai uma vez só; o filtro da calculadora lê a mesma varredura',
    async () => {
      const ESCOLHA = { notaMinima: 60, notaMaxima: 100, objetivo: 'dividendos', periodo: '1a', ativo: true };
      await api.chamar('anonimo', 'get', '/alertas/acoes', { status: 401 });
      // o Bruno não está em ALERTAS_LIBERADOS: nem lê, nem grava
      await api.chamar('bruno', 'get', '/alertas/acoes', { sessao: bruno.sessao, status: 403 });
      await api.chamar('bruno', 'put', '/alertas/acoes', { sessao: bruno.sessao, corpo: ESCOLHA, status: 403 });

      const padrao = await api.chamar('ana', 'get', '/alertas/acoes', { sessao: ana.sessao, status: 200 });
      expect(padrao.body).toEqual({
        alerta: { notaMinima: 65, notaMaxima: 100, objetivo: 'dividendos', periodo: '1a', ativo: true, salvo: false },
        varredura: null,
      });
      const salvo = await api.chamar('ana', 'put', '/alertas/acoes', { sessao: ana.sessao, corpo: ESCOLHA, status: 200 });
      expect(salvo.body.alerta).toEqual({ ...ESCOLHA, salvo: true });

      // a tarefa sem o segredo (ou com uma sessão no lugar dele) não roda nem pede nada à brapi
      await api.chamar('anonimo', 'get', '/tarefas/alertas-de-acoes', { status: 401 });
      await api.chamar('ana', 'get', '/tarefas/alertas-de-acoes', { sessao: ana.sessao, status: 401 });
      expect(amb.fonteDaBolsa.pedidos).toEqual([]);

      // 19h em São Paulo: a Vercel Cron chama
      clock.set(FECHAMENTO_E2E);
      const antes = mailer.sent.length;
      const rodou = await api.chamar('anonimo', 'get', '/tarefas/alertas-de-acoes', { sessao: CRON_SECRET_E2E, status: 200 });
      expect(rodou.headers['cache-control']).toBe('no-store');
      expect(rodou.body).toEqual({
        bolsa: {
          data: '2026-09-17',
          situacao: 'feita',
          pedidos: 3,
          pedidosNoMes: 3,
          acoesNaLista: 2,
          universo: 2,
          fundamentosBuscados: 2,
          fundamentosFalharam: 0,
          analises: 2,
          juros: { cdi: 14.9, ipca: 4.46 },
        },
        alertas: { data: '2026-09-17', varreduraDeHoje: true, alertas: 1, enviados: 1, semNovidade: 0, jaVistos: 0, pulados: 0, falhas: 0 },
      });
      const enviados = mailer.sent.slice(antes);
      expect(enviados.map((m) => m.to)).toEqual([ana.email]);
      expect(enviados[0]!.subject).toBe('BOAS3 entrou na sua faixa de nota');
      expect(enviados[0]!.text).toContain(`${APP_URL_E2E}/conta/alertas`);
      expect(enviados[0]!.text).not.toContain('CARA3');

      // de novo no mesmo dia (a Vercel repetiu): nada de pedido nem de e-mail novo
      const denovo = await api.chamar('anonimo', 'get', '/tarefas/alertas-de-acoes', { sessao: CRON_SECRET_E2E, status: 200 });
      expect(denovo.body.bolsa).toMatchObject({ situacao: 'ja-feita', pedidos: 0, pedidosNoMes: 3 });
      expect(denovo.body.alertas).toMatchObject({ enviados: 0, jaVistos: 1 });
      expect(mailer.sent.length).toBe(antes + 1);
      expect(amb.fonteDaBolsa.pedidos).toEqual(['lista', 'BOAS3', 'CARA3']);

      // a tela mostra a varredura do dia: as duas com nota, só a boa na faixa
      const tela = await api.chamar('ana', 'get', '/alertas/acoes', { sessao: ana.sessao, status: 200 });
      expect(tela.body.varredura).toMatchObject({ data: '2026-09-17', cdi: 14.9, ipca: 4.46, comNota: 2 });
      expect(tela.body.varredura.naFaixa.map((a: { codigo: string }) => a.codigo)).toEqual(['BOAS3']);

      // o filtro da calculadora lê a mesma varredura, sem sessão: a mesma nota, só código, nome, nota e DY
      const filtro = await api.chamar('anonimo', 'get', '/bolsa/notas?objetivo=dividendos&periodo=1a', { status: 200 });
      expect(filtro.body).toMatchObject({ data: '2026-09-17', cdi: 14.9, ipca: 4.46 });
      expect(filtro.body.acoes.map((a: { codigo: string }) => a.codigo)).toEqual(['BOAS3', 'CARA3']);
      expect(filtro.body.acoes[0]).toEqual({ codigo: 'BOAS3', nome: tela.body.varredura.naFaixa[0].nome, nota: tela.body.varredura.naFaixa[0].nota, dy: 9 });
      await api.chamar('anonimo', 'get', '/bolsa/notas?periodo=10a', { status: 400 });
    },
  );

  await passo('job do dia 1 abre setembro e manda o e-mail com descadastro no fragmento; rodar de novo não duplica', async () => {
    // 00:30 do dia 1 em São Paulo
    clock.set('2026-10-01T03:30:00.000Z');
    const job = createJobs(amb.container).abrirCheckIns;
    const antes = mailer.sent.length;

    const relatorio = await job.execute();
    expect(relatorio).toEqual({ competencia: '2026-09', abertos: 2, jaExistiam: 0, enviados: 2, jaEnviados: 0, falhas: 0 });

    const enviados = mailer.sent.slice(antes);
    expect(enviados.map((m) => m.to).sort()).toEqual([ana.email, bruno.email].sort());
    const paraAna = enviados.find((m) => m.to === ana.email)!;
    expect(paraAna.subject).toBe('Como foi setembro com o seu dinheiro?');
    expect(paraAna.text).toContain(`${APP_URL_E2E}/check-in/2026-09`);
    tokenDescadastro = tokenNoFragmento(paraAna.text, '/descadastrar');
    expect(paraAna.html).not.toMatch(/[?&]token=/);

    const denovo = await job.execute();
    expect(denovo).toEqual({ competencia: '2026-09', abertos: 0, jaExistiam: 2, enviados: 0, jaEnviados: 2, falhas: 0 });
    expect(mailer.sent.length).toBe(antes + 2);

    const setembro = await api.chamar('ana', 'get', '/check-ins/2026-09', { sessao: ana.sessao, status: 200 });
    expect(setembro.body).toMatchObject({ enviadoEm: '2026-10-01T03:30:00.000Z', respondidoEm: null, guardadoReal: null });
  });

  await passo('descadastro pelo link do e-mail: sessão não serve como token; o do e-mail vale e é idempotente', async () => {
    await api.chamar('anonimo', 'post', '/descadastrar', { corpo: { token: ana.sessao }, status: 401 });
    await api.chamar('anonimo', 'post', '/descadastrar', { corpo: { token: tokenDescadastro }, status: 204 });
    await api.chamar('anonimo', 'post', '/descadastrar', { corpo: { token: tokenDescadastro }, status: 204 });

    // descadastro para o e-mail mas não encerra a sessão
    const me = await api.chamar('ana', 'get', '/me', { sessao: ana.sessao, status: 200 });
    expect(me.body).toMatchObject({ id: ana.id, ativo: false, emailVerificadoEm: expect.any(String) });
    const doBruno = await api.chamar('bruno', 'get', '/me', { sessao: bruno.sessao, status: 200 });
    expect(doBruno.body.ativo).toBe(true);
  });

  await passo('GET /me/exportar traz tudo da Ana e nada do Bruno', async () => {
    const res = await api.chamar('ana', 'get', '/me/exportar', { sessao: ana.sessao, status: 200 });
    expect(res.headers['content-disposition']).toBe('attachment; filename="dindin-meus-dados-2026-10-01.json"');
    expect(res.headers['cache-control']).toBe('no-store');
    const dados = res.body;

    expect(dados.conta).toMatchObject({ email: ana.email, ativo: false, emailVerificadoEm: expect.any(String) });
    // da senha, nada: nem o hash, nem se existe
    expect(Object.keys(dados.conta).sort()).toEqual(['ativo', 'criadoEm', 'email', 'emailVerificadoEm']);
    for (const hash of hashesDeSenha) expect(res.text).not.toContain(hash);
    expect(res.text).not.toMatch(/scrypt\$/);
    // a exportação leva as respostas NOVAS do perfil também: sem elas o arquivo
    // da LGPD sai incompleto e nenhum outro teste fica vermelho
    expect(dados.perfil).toMatchObject({
      rendaMensal: 4800,
      tipoRenda: 'clt',
      guardado: 3200,
      rendaInformada: 'bruta',
      salarioBruto: 6000,
      dependentes: 1,
      competenciaTabela: '2026-01',
      ritmo: 'acelerado',
    });
    // os potes da meta entram no arquivo, sem o id (chave que veio do cliente, como a dos grupos) —
    // no perfil e em todo lugar onde a meta aparece: a entrada e o resultado da versão 5
    const metaNoArquivo = {
      tipo: 'carro',
      valorAlvo: 45000,
      guardados: [
        { nome: 'CDB', valor: 1200, rendimentoMensal: 0.0085 },
        { nome: 'Poupança', valor: 300.5 },
      ],
    };
    expect(dados.perfil.meta).toEqual(metaNoArquivo);
    const v5 = dados.planos.find((p: { versao: number }) => p.versao === 5);
    expect(v5.entrada.meta).toEqual(metaNoArquivo);
    expect(v5.resultado.perfil.meta).toEqual(metaNoArquivo);
    expect(v5.resultado.guardadoNaMeta).toBe(1500.5);
    expect(res.text).not.toContain('pote-cdb');
    expect(dados.gastosFixos.map((g: { categoria: string; valor: number }) => [g.categoria, g.valor]).sort()).toEqual(
      [
        ['Academia', 119.9],
        ['Clube', 105.5],
        ['Luz', 165.4],
        ['Mercado', 700],
        ['Streaming e assinaturas', 55.9],
      ].sort(),
    );
    expect(dados.categoriasPersonalizadas.map((c: { nome: string }) => c.nome)).toEqual(['Clube']);
    expect(dados.dividas.map((d: { tipo: string; saldo: number }) => [d.tipo, d.saldo]).sort()).toEqual(
      [
        ['emprestimo', 5800],
        ['rotativo', 1800],
      ].sort(),
    );
    expect(dados.planos.map((p: { versao: number }) => p.versao).sort()).toEqual([1, 2, 3, 4, 5]);
    expect(dados.planos.find((p: { versao: number }) => p.versao === 2).entrada).toEqual(perfilAtual);
    expect(dados.planos.find((p: { versao: number }) => p.versao === 3).entrada).toEqual(perfilComRitmo);
    expect(dados.metas).toEqual([
      expect.objectContaining({ nome: 'Reserva de emergência', valorAlvo: 15000, acumulado: 3750, publicSlug: metaDaAna.slug }),
    ]);
    expect(dados.checkIns.map((c: { competencia: string }) => c.competencia).sort()).toEqual(['2026-08', '2026-09']);
    // a árvore do excedente entra no arquivo, com os itens dentro do grupo e sem
    // os ids (que são chave, não informação)
    expect(dados.grupos).toEqual([
      {
        nome: 'Namoro',
        icone: 'Heart',
        valor: 300,
        contaParaMeta: false,
        rendimentoMensal: 0.008,
        doSistema: false,
        criadoEm: expect.any(String),
        itens: [{ nome: 'Presente', valor: 150 }],
      },
    ]);

    // os investimentos, na ordem de criação, com as operações e as cotações — sem
    // o id deles nem o das operações, e sem a versão (que é do servidor)
    expect(dados.investimentos).toEqual([
      {
        classe: 'acao',
        codigo: 'ABCD3',
        nome: 'Empresa de teste',
        subtipo: null,
        emissor: null,
        indexador: null,
        taxa: null,
        rendeEm: null,
        vencimento: null,
        criadoEm: expect.any(String),
        atualizadoEm: expect.any(String),
        lancamentos: [
          { tipo: 'compra', data: '2026-09-01', quantidade: 10, preco: 32.15, valor: null, custos: 4.9 },
          { tipo: 'provento', data: '2026-09-10', quantidade: null, preco: null, valor: 8.5, custos: null },
          { tipo: 'venda', data: '2026-09-15', quantidade: 4, preco: 35, valor: null, custos: 4.9 },
        ],
        cotacoes: [{ data: '2026-09-17', valor: 35.2 }],
      },
      {
        classe: 'renda_fixa',
        codigo: null,
        nome: null,
        subtipo: 'cdb',
        emissor: 'Emissor de teste',
        indexador: 'cdi',
        taxa: 1.1,
        rendeEm: null,
        vencimento: '2028-01-03',
        criadoEm: expect.any(String),
        atualizadoEm: expect.any(String),
        lancamentos: [{ tipo: 'compra', data: '2026-09-02', quantidade: null, preco: null, valor: 5000, custos: null }],
        cotacoes: [],
      },
    ]);
    expect(res.text).not.toContain(investimentosDaAna.acao);
    expect(res.text).not.toContain(investimentosDaAna.cdb);
    // os índices oficiais são públicos, não dado da Ana: ficam fora do arquivo
    expect(dados).not.toHaveProperty('indices');

    expect(res.text).not.toContain(bruno.email);
    expect(res.text).not.toContain('Notebook');
    // nada da organização do Bruno
    expect(res.text).not.toContain('Imposto');
  });

  await passo('DELETE /me exige a confirmação; com ela apaga, e a mesma sessão passa a dar 401', async () => {
    const semCorpo = await api.chamar('ana', 'delete', '/me', { sessao: ana.sessao, status: 400 });
    expect(semCorpo.body.error.details).toHaveProperty('confirmacao');
    await api.chamar('ana', 'delete', '/me', { sessao: ana.sessao, corpo: { confirmacao: 'excluir' }, status: 400 });
    await api.chamar('ana', 'get', '/me', { sessao: ana.sessao, status: 200 });

    await api.chamar('ana', 'delete', '/me', { sessao: ana.sessao, corpo: { confirmacao: 'EXCLUIR' }, status: 204 });

    for (const [metodo, caminho] of [
      ['get', '/me'],
      ['get', '/perfil/completo'],
      ['get', '/me/exportar'],
      ['post', '/planos'],
      ['get', '/metas'],
      ['get', '/organizacao'],
      ['get', '/investimentos'],
    ] as const) {
      const res = await api.chamar('ana', metodo, caminho, { sessao: ana.sessao, status: 401 });
      expect(res.body.error.code).toBe('NAO_AUTENTICADO');
    }
    // nem recriar dados com a sessão antiga
    await api.chamar('ana', 'put', '/perfil/completo', { sessao: ana.sessao, corpo: PERFIL_DA_ANA, status: 401 });
    await api.chamar('ana', 'post', `/investimentos/${investimentosDaAna.acao}/lancamentos`, {
      sessao: ana.sessao,
      corpo: { tipo: 'provento', data: '2026-09-30', valor: 1 },
      status: 401,
    });
    // a meta pública saiu do ar junto
    await api.chamar('anonimo', 'get', `/metas/publicas/${metaDaAna.slug}`, { status: 404 });

    expect(await retratoDaConta(r, ana.id)).toEqual(CONTA_INEXISTENTE);
    // o cache dos índices é público, de ninguém: a exclusão da conta não mexe nele
    expect(await r.indices.listSince('cdi', '2026-09-15')).toEqual(INDICES_PUBLICADOS_E2E.cdi.slice(1));
  });

  await passo('Bruno continua intacto', async () => {
    const s = bruno.sessao;
    const me = await api.chamar('bruno', 'get', '/me', { sessao: s, status: 200 });
    expect(me.body).toMatchObject({ id: bruno.id, email: bruno.email, ativo: true });
    const perfil = await api.chamar('bruno', 'get', '/perfil/completo', { sessao: s, status: 200 });
    expect(perfil.body).toEqual(PERFIL_DO_BRUNO);
    const plano = await api.chamar('bruno', 'get', '/planos/atual', { sessao: s, status: 200 });
    expect(plano.body.versao).toBe(1);
    const metas = await api.chamar('bruno', 'get', '/metas', { sessao: s, status: 200 });
    expect(metas.body.items.map((m: { nome: string }) => m.nome)).toEqual(['Notebook']);
    const checkIns = await api.chamar('bruno', 'get', '/check-ins', { sessao: s, status: 200 });
    expect(checkIns.body.items).toEqual([expect.objectContaining({ competencia: '2026-09', enviadoEm: '2026-10-01T03:30:00.000Z' })]);
    // a exclusão da Ana não levou a árvore de grupos do Bruno junto
    const organizacao = await api.chamar('bruno', 'get', '/organizacao', { sessao: s, status: 200 });
    expect(organizacao.body.grupos.map((g: { nome: string }) => g.nome)).toEqual(['Imposto']);
    // e ele nunca teve investimento: a lista dele continua vazia
    expect((await api.chamar('bruno', 'get', '/investimentos', { sessao: s, status: 200 })).body).toEqual({ items: [] });

    expect(await retratoDaConta(r, bruno.id)).toEqual({
      conta: true,
      perfil: true,
      gastosFixos: 2,
      dividas: 0,
      planos: 1,
      metas: 1,
      checkIns: 1,
      categoriasPersonalizadas: 0,
      grupos: 1,
      itensDeGrupo: 1,
      investimentos: 0,
    });
  });

  await passo('nenhuma resposta vazou id de outra pessoa, senha, hash de senha ou de token, nem campo interno', async () => {
    const hashes = tokensDosLinks.map((t) => amb.container.services.secureTokens.hash(t));
    expect(tokensDosLinks, 'os links dos e-mails: 2 confirmações e 1 senha nova').toHaveLength(3);
    expect(new Set(hashesDeSenha).size, 'um hash por senha: cadastro, e-mail, conta e o do Bruno').toBe(4);
    const vazamentos: string[] = [];
    for (const resposta of api.respostas) {
      const onde = `${resposta.ator} ${resposta.rota} (${resposta.status})`;
      const outros = resposta.ator === 'ana' ? [bruno.id] : resposta.ator === 'bruno' ? [ana.id] : [ana.id, bruno.id];
      for (const id of outros) if (resposta.texto.includes(id)) vazamentos.push(`${onde}: id de outra pessoa`);
      for (const segredo of [...hashes, ...tokensDosLinks]) {
        if (resposta.texto.includes(segredo)) vazamentos.push(`${onde}: token do link do e-mail ou hash dele`);
      }
      for (const segredo of [...senhasUsadas, ...hashesDeSenha]) {
        if (resposta.texto.includes(segredo)) vazamentos.push(`${onde}: senha ou hash de senha`);
      }
      if (/scrypt\$/.test(resposta.texto)) vazamentos.push(`${onde}: algo no formato do hash de senha`);
      if (resposta.texto.includes('consumido:')) vazamentos.push(`${onde}: valor interno da coluna token`);
      const chaves = chavesDoJson(resposta.corpo);
      for (const campo of CAMPOS_QUE_NUNCA_SAEM) if (chaves.has(campo)) vazamentos.push(`${onde}: campo "${campo}"`);
    }
    expect(vazamentos).toEqual([]);
    expect(amb.errosInesperados).toEqual([]);
  });

  return { ana, bruno, passos, requisicoes: api.respostas.length };
}
