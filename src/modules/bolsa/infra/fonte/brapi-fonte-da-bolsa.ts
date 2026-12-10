import { BRAPI_URL, FORMAS_DO_PEDIDO, type AcaoDaBrapi } from '../../../../shared/motor/dados-da-acao';
import type { ItemDaLista } from '../../domain/bolsa';
import type { AcaoDaFonte, FonteDaBolsa, ListaDaFonte, MotivoForaDoAr } from '../../application/ports';

/*
  A brapi.dev, a mesma fonte da calculadora do site (e a mesma cota: 1.000
  pedidos por mês no plano gratuito). O token (BRAPI_TOKEN) vai no cabeçalho;
  sem ele a fonte fica desligada — sem token a brapi só responde as ações de
  teste dela.

  - lista: GET /api/quote/list?type=stock&limit=5000 — todas as ações, com o
    fechamento (`close`) e a quantidade negociada (`volume`) do dia;
  - ação: GET /api/quote/<código>?<forma>, nas mesmas formas da calculadora
    (FORMAS_DO_PEDIDO, do motor): a mais completa primeiro, e o plano que
    recusar uma parte (403) faz tentar a próxima. A primeira forma aceita fica
    lembrada (por processo), pra não gastar pedido à toa.

  Os status: 401 = token, 429 = limite do plano, 403 = o plano não cobre (na
  lista); 404/400 na ação = não achou. Tempo limite de 15 s por pedido.
*/

export const LISTA_URL = `${BRAPI_URL}/list?type=stock&limit=5000`;
const TEMPO_LIMITE_MS = 15_000;

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface BrapiFonteDaBolsaOptions {
  token: string | undefined;
  /** os testes trocam por um dublê: nenhum teste bate na brapi de verdade */
  fetch?: Fetch;
}

function motivoDoStatus(status: number): MotivoForaDoAr {
  if (status === 401) return 'sem-token';
  if (status === 429) return 'limite';
  if (status === 403) return 'plano';
  return 'falha';
}

const numero = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export class BrapiFonteDaBolsa implements FonteDaBolsa {
  readonly ligada: boolean;
  private readonly fetch: Fetch;
  private readonly headers: Record<string, string>;
  /** a primeira forma do pedido que o plano aceitou */
  private primeiraForma = 0;

  constructor(options: BrapiFonteDaBolsaOptions) {
    this.ligada = Boolean(options.token);
    this.fetch = options.fetch ?? ((url, init) => fetch(url, init));
    this.headers = { Accept: 'application/json' };
    if (options.token) this.headers.Authorization = `Bearer ${options.token}`;
  }

  async listar(): Promise<ListaDaFonte> {
    let resposta: Response;
    try {
      resposta = await this.fetch(LISTA_URL, { headers: this.headers, signal: AbortSignal.timeout(TEMPO_LIMITE_MS) });
    } catch {
      return { tipo: 'fora-do-ar', motivo: 'falha' };
    }
    if (!resposta.ok) return { tipo: 'fora-do-ar', motivo: motivoDoStatus(resposta.status) };
    try {
      const corpo = (await resposta.json()) as { stocks?: unknown };
      if (!Array.isArray(corpo.stocks)) return { tipo: 'fora-do-ar', motivo: 'falha' };
      const itens: ItemDaLista[] = [];
      for (const item of corpo.stocks as Array<Record<string, unknown>>) {
        const fechamento = numero(item?.close);
        if (typeof item?.stock !== 'string' || fechamento === null) continue;
        itens.push({
          codigo: item.stock,
          nome: typeof item.name === 'string' ? item.name : null,
          fechamento,
          volume: numero(item.volume),
        });
      }
      return { tipo: 'ok', itens };
    } catch {
      return { tipo: 'fora-do-ar', motivo: 'falha' };
    }
  }

  async buscar(codigo: string): Promise<{ pedidos: number; resultado: AcaoDaFonte }> {
    let pedidos = 0;
    const fim = (resultado: AcaoDaFonte) => ({ pedidos, resultado });

    for (let forma = this.primeiraForma; forma < FORMAS_DO_PEDIDO.length; forma++) {
      const consulta = FORMAS_DO_PEDIDO[forma];
      const url = `${BRAPI_URL}/${encodeURIComponent(codigo)}${consulta ? `?${consulta}` : ''}`;
      let resposta: Response;
      pedidos++;
      try {
        resposta = await this.fetch(url, { headers: this.headers, signal: AbortSignal.timeout(TEMPO_LIMITE_MS) });
      } catch {
        return fim({ tipo: 'fora-do-ar', motivo: 'falha' });
      }

      if (resposta.status === 403) continue; // o plano não cobre esta forma
      if (resposta.status === 404 || resposta.status === 400) return fim({ tipo: 'nao-achou' });
      if (!resposta.ok) return fim({ tipo: 'fora-do-ar', motivo: motivoDoStatus(resposta.status) });

      let corpo: { results?: AcaoDaBrapi[] };
      try {
        corpo = (await resposta.json()) as { results?: AcaoDaBrapi[] };
      } catch {
        return fim({ tipo: 'fora-do-ar', motivo: 'falha' });
      }
      this.primeiraForma = forma;
      const acao = corpo.results?.[0];
      return fim(acao && numero(acao.regularMarketPrice) !== null ? { tipo: 'achou', acao } : { tipo: 'nao-achou' });
    }
    return fim({ tipo: 'fora-do-ar', motivo: 'plano' });
  }
}
