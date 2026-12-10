import { z } from 'zod';
import { INTERVALO_MINIMO_ENTRE_LINKS_SEGUNDOS } from '../modules/identidade/infra';

/*
  Configuração lida do ambiente UMA vez, no boot, e validada inteira. Faltou
  algo → o processo não sobe e diz exatamente o quê. Nada no resto do código
  lê process.env.
*/

const booleano = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3701),

    /** prisma = Postgres; memoria = tudo na RAM, some ao reiniciar (desenvolvimento e demo) */
    PERSISTENCIA: z.enum(['prisma', 'memoria']).default('prisma'),
    DATABASE_URL: z.string().optional(),

    /** origens separadas por vírgula; "*" só fora de produção */
    CORS_ORIGIN: z.string().default('http://localhost:3700'),
    /** saltos de proxy confiáveis (0 = sem proxy); afeta req.ip e o rate limit */
    TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
    LOG_REQUESTS: booleano.default(true),
    /**
     * Limite por IP nas rotas que mandam e-mail, conferem senha ou conferem token. Sem
     * valor: ligado, menos com NODE_ENV=test (a suíte faz dezenas de pedidos do mesmo IP).
     */
    RATE_LIMIT: booleano.optional(),

    // obrigatoriedade e tamanho checados no superRefine: assim um boot quebrado lista TODOS os problemas
    JWT_SECRET: z.string().optional(),
    SESSAO_DIAS: z.coerce.number().int().min(1).max(365).default(30),
    /**
     * validade do link "Criar uma senha nova" (Esqueci a senha). O nome é do tempo do
     * link mágico e ficou, pra não quebrar o .env de ninguém.
     */
    LINK_MAGICO_MINUTOS: z.coerce.number().int().min(5).max(1440).default(15),
    /** validade do link "Confirme seu e-mail", mandado no cadastro */
    LINK_CONFIRMACAO_HORAS: z.coerce.number().int().min(1).max(168).default(48),
    /** sem reenvio de link pro mesmo e-mail antes disso (regra do produto: 60 s) */
    LINK_REENVIO_SEGUNDOS: z.coerce
      .number()
      .int()
      .min(0)
      .max(3600)
      .default(INTERVALO_MINIMO_ENTRE_LINKS_SEGUNDOS),

    /** onde o frontend roda: base dos links que vão nos e-mails */
    APP_URL: z.url({ error: 'APP_URL precisa ser uma URL' }).default('http://localhost:3700'),

    EMAIL_PROVEDOR: z.enum(['console', 'resend']).default('console'),
    EMAIL_REMETENTE: z.string().default('dindin <nao-responda@dindin.app>'),
    RESEND_API_KEY: z.string().optional(),

    /**
     * De onde GET /indices completa o cache dos índices oficiais (CDI, Selic, IPCA):
     * bcb = API SGS do Banco Central; nenhum = não busca. Sem valor: bcb — menos com
     * NODE_ENV=test, em que a suíte nunca bate no Banco Central de verdade.
     */
    INDICES_PROVEDOR: z.enum(['bcb', 'nenhum']).optional(),

    /*
      Alerta de ações: a varredura diária da bolsa (módulo bolsa) e o e-mail de
      quem tem ação entrando na faixa (módulo alertas). Tudo opcional: sem
      BRAPI_TOKEN a varredura não busca nada e ninguém é avisado; sem
      CRON_SECRET as rotas /tarefas nem existem. O resto da API sobe igual.
    */
    /** a chave da brapi.dev (a mesma do site; a cota do mês é dividida — ver ALERTAS_COTA_MENSAL) */
    BRAPI_TOKEN: z.string().optional(),
    /**
     * brapi = busca na brapi.dev; nenhum = não busca. Sem valor: brapi quando há
     * BRAPI_TOKEN — menos com NODE_ENV=test, em que a suíte nunca bate na brapi.
     */
    BOLSA_PROVEDOR: z.enum(['brapi', 'nenhum']).optional(),
    /** e-mails (separados por vírgula) que podem usar o alerta de ações; sem valor, ninguém */
    ALERTAS_LIBERADOS: z.string().optional(),
    /**
     * teto de pedidos que a varredura faz à brapi no mês. O plano tem 1.000 e o
     * site (a calculadora) gasta do mesmo bolo: a varredura usa ~180 e para aqui.
     */
    ALERTAS_COTA_MENSAL: z.coerce.number().int().min(1).max(1_000_000).default(450),
    /** segredo das rotas /tarefas: a Vercel Cron manda "Authorization: Bearer <CRON_SECRET>" */
    CRON_SECRET: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    const problema = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });

    if (!env.JWT_SECRET) problema('JWT_SECRET', 'obrigatória (gere uma: veja .env.example)');
    else if (env.JWT_SECRET.length < 32) problema('JWT_SECRET', 'precisa de pelo menos 32 caracteres');

    if (env.PERSISTENCIA === 'prisma') {
      if (!env.DATABASE_URL) problema('DATABASE_URL', 'obrigatória com PERSISTENCIA=prisma');
      else if (env.DATABASE_URL.includes('SUA_SENHA') || env.DATABASE_URL.includes('USUARIO:SENHA')) {
        problema('DATABASE_URL', 'ainda tem a senha de exemplo — preencha, ou suba com PERSISTENCIA=memoria');
      }
    }
    if (env.BOLSA_PROVEDOR === 'brapi' && !env.BRAPI_TOKEN) {
      problema('BRAPI_TOKEN', 'obrigatória com BOLSA_PROVEDOR=brapi');
    }
    // quem tem o segredo dispara a varredura e os e-mails: curto demais dá pra adivinhar
    if (env.CRON_SECRET && env.CRON_SECRET.length < 32) problema('CRON_SECRET', 'precisa de pelo menos 32 caracteres');
    if (env.EMAIL_PROVEDOR === 'resend' && !env.RESEND_API_KEY) {
      problema('RESEND_API_KEY', 'obrigatória com EMAIL_PROVEDOR=resend');
    }
    if (env.NODE_ENV === 'production') {
      if (env.PERSISTENCIA === 'memoria') problema('PERSISTENCIA', 'memoria não é permitida em produção');
      if (env.EMAIL_PROVEDOR === 'console') problema('EMAIL_PROVEDOR', 'console não envia e-mail de verdade');
      if (env.CORS_ORIGIN.split(',').some((o) => o.trim() === '*')) problema('CORS_ORIGIN', '"*" não é permitido em produção');
      // sem CORS_ORIGIN vale o padrão (localhost): o site publicado levaria "CORS error" sem aviso nenhum aqui
      if (env.CORS_ORIGIN.split(',').some((o) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\/*$/.test(o.trim()))) {
        problema('CORS_ORIGIN', 'em produção, informe o endereço do site (ex.: https://dindin.gabrieltramontin.com.br), não localhost');
      }
      // o intervalo por endereço é o que impede usar o Esqueci a senha pra lotar a caixa de alguém trocando de IP
      if (env.LINK_REENVIO_SEGUNDOS < INTERVALO_MINIMO_ENTRE_LINKS_SEGUNDOS) {
        problema('LINK_REENVIO_SEGUNDOS', `precisa ser pelo menos ${INTERVALO_MINIMO_ENTRE_LINKS_SEGUNDOS} em produção`);
      }
      // os links (confirmar e-mail, senha nova) vão por e-mail com essa base: http ou localhost mandaria gente pra lugar errado
      try {
        const url = new URL(env.APP_URL);
        if (url.protocol !== 'https:') problema('APP_URL', 'precisa ser https em produção');
        if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) problema('APP_URL', 'não pode ser localhost em produção');
      } catch {
        /* formato já reportado pelo schema */
      }
    }
  });

export interface AppConfig {
  env: 'development' | 'test' | 'production';
  port: number;
  persistence: 'prisma' | 'memoria';
  databaseUrl: string | undefined;
  corsOrigins: string[] | '*';
  trustProxy: number;
  logRequests: boolean;
  /** limite por IP em POST /auth/*, /me/senha e /descadastrar */
  rateLimitEnabled: boolean;
  jwtSecret: string;
  sessionTtlSeconds: number;
  /** validade do link "Criar uma senha nova" (LINK_MAGICO_MINUTOS) */
  resetLinkTtlMinutes: number;
  /** validade do link "Confirme seu e-mail" (LINK_CONFIRMACAO_HORAS) */
  confirmationLinkTtlHours: number;
  /** intervalo mínimo entre dois links pro mesmo e-mail */
  linkResendCooldownSeconds: number;
  appUrl: string;
  mail: { provider: 'console' | 'resend'; from: string; resendApiKey: string | undefined };
  /** de onde GET /indices completa o cache dos índices oficiais (INDICES_PROVEDOR) */
  indices: { provider: 'bcb' | 'nenhum' };
  /** o alerta de ações: de onde vem a bolsa, quem pode usar e quanto da cota da brapi a varredura gasta */
  alertas: {
    provider: 'brapi' | 'nenhum';
    brapiToken: string | undefined;
    /** e-mails já normalizados (minúsculas, sem espaço), como o Subscriber guarda */
    liberados: string[];
    cotaMensal: number;
  };
  /** segredo das rotas /tarefas (Vercel Cron); sem ele as rotas não são montadas */
  cronSecret: string | undefined;
}

/**
 * Variável presente mas vazia vale como ausente, e espaço em volta sai. O painel
 * da Vercel deixa salvar a chave com o valor em branco, e "" não é "não
 * informado" pro zod: PORT="" virava 0 ("pequeno demais") em vez do padrão
 * 3701, e o boot listava oito erros que não diziam o que faltava de verdade.
 */
function semVazias(source: NodeJS.ProcessEnv): Record<string, string> {
  const limpas: Record<string, string> = {};
  for (const [chave, valor] of Object.entries(source)) {
    const v = valor?.trim();
    if (v) limpas[chave] = v;
  }
  return limpas;
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const result = schema.safeParse(semVazias(source));
  if (!result.success) {
    const linhas = result.error.issues.map((i) => `  - ${i.path.join('.') || '(ambiente)'}: ${i.message}`);
    throw new Error(`Configuração inválida:\n${linhas.join('\n')}\nVeja .env.example.`);
  }
  const e = result.data;
  // o navegador manda a origem sem barra no fim ("https://site.com.br"), e o cors
  // compara letra por letra: "https://site.com.br/" colado do painel da Vercel
  // derrubava todo pedido do site com "CORS error" sem nenhum aviso aqui
  const origins = e.CORS_ORIGIN.split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  return {
    env: e.NODE_ENV,
    port: e.PORT,
    persistence: e.PERSISTENCIA,
    databaseUrl: e.DATABASE_URL,
    corsOrigins: origins.includes('*') ? '*' : origins,
    trustProxy: e.TRUST_PROXY,
    logRequests: e.LOG_REQUESTS,
    rateLimitEnabled: e.RATE_LIMIT ?? e.NODE_ENV !== 'test',
    jwtSecret: e.JWT_SECRET ?? '',
    sessionTtlSeconds: e.SESSAO_DIAS * 24 * 60 * 60,
    resetLinkTtlMinutes: e.LINK_MAGICO_MINUTOS,
    confirmationLinkTtlHours: e.LINK_CONFIRMACAO_HORAS,
    linkResendCooldownSeconds: e.LINK_REENVIO_SEGUNDOS,
    appUrl: e.APP_URL.replace(/\/+$/, ''),
    mail: { provider: e.EMAIL_PROVEDOR, from: e.EMAIL_REMETENTE, resendApiKey: e.RESEND_API_KEY },
    indices: { provider: e.INDICES_PROVEDOR ?? (e.NODE_ENV === 'test' ? 'nenhum' : 'bcb') },
    alertas: {
      provider: e.BOLSA_PROVEDOR ?? (e.NODE_ENV !== 'test' && e.BRAPI_TOKEN ? 'brapi' : 'nenhum'),
      brapiToken: e.BRAPI_TOKEN,
      liberados: [
        ...new Set(
          (e.ALERTAS_LIBERADOS ?? '')
            .split(',')
            .map((email) => email.trim().toLowerCase())
            .filter(Boolean),
        ),
      ],
      cotaMensal: e.ALERTAS_COTA_MENSAL,
    },
    cronSecret: e.CRON_SECRET,
  };
}
