import type { JurosDoDia } from '../../domain/bolsa';
import type { FonteDeJuros } from '../../application/ports';

/*
  As réguas da renda fixa da calculadora de ações, no Banco Central (API SGS,
  pública, sem chave e sem cota) — as MESMAS séries do site
  (dindinFrontend/src/lib/juros-bcb.ts), pra nota bater com a da calculadora:

    https://api.bcb.gov.br/dados/serie/bcdata.sgs.{código}/dados/ultimos/1?formato=json
    → [{"data":"09/12/2026","valor":"13.65"}]   (valor em %, como texto)

  - 4389 = CDI anualizado, base 252, em % ao ano;
  - 13522 = IPCA acumulado em 12 meses, em %.

  Cada série pode faltar sozinha (null): a régua volta pra fixa só na parte
  dela. Nunca lança. O módulo `indices` busca outras séries (as do dia e do
  mês, que a carteira acumula); estas já vêm prontas pra comparar.
*/

export const SERIES_DOS_JUROS = { cdi: 4389, ipca: 13522 } as const;
const TEMPO_LIMITE_MS = 10_000;

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export class BcbFonteDeJuros implements FonteDeJuros {
  private readonly fetch: Fetch;

  /** @param options.fetch os testes trocam por um dublê: nenhum teste bate no Banco Central de verdade */
  constructor(options: { fetch?: Fetch } = {}) {
    this.fetch = options.fetch ?? ((url, init) => fetch(url, init));
  }

  async buscar(): Promise<JurosDoDia> {
    const [cdi, ipca] = await Promise.all([this.ultimo(SERIES_DOS_JUROS.cdi), this.ultimo(SERIES_DOS_JUROS.ipca)]);
    return { cdi, ipca };
  }

  private async ultimo(serie: number): Promise<number | null> {
    try {
      const resposta = await this.fetch(`https://api.bcb.gov.br/dados/serie/bcdata.sgs.${serie}/dados/ultimos/1?formato=json`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
      });
      if (!resposta.ok) return null;
      const corpo = (await resposta.json()) as Array<{ valor?: unknown }>;
      const valor = Array.isArray(corpo) ? corpo.at(-1)?.valor : undefined;
      const n = typeof valor === 'string' && valor.trim() !== '' ? Number(valor) : typeof valor === 'number' ? valor : NaN;
      return Number.isFinite(n) ? n : null;
    } catch {
      return null;
    }
  }
}

/** Sem fonte de juros: a régua da calculadora volta pras fixas. */
export class SemFonteDeJuros implements FonteDeJuros {
  async buscar(): Promise<JurosDoDia> {
    return { cdi: null, ipca: null };
  }
}

/** Dublê dos testes e do e2e: devolve o que recebeu. */
export class InMemoryFonteDeJuros implements FonteDeJuros {
  constructor(public juros: JurosDoDia = { cdi: null, ipca: null }) {}

  async buscar(): Promise<JurosDoDia> {
    return { ...this.juros };
  }
}
