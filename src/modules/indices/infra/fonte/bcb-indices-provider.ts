import { ehDataValida, somarDias } from '../../../../shared/motor/datas';
import type { IndicesProvider } from '../../application/ports';
import { CASAS_INDICE, type PontoIndice, type SerieIndice } from '../../domain/indice';

/*
  Os índices oficiais na API SGS do Banco Central — pública, sem chave:

    https://api.bcb.gov.br/dados/serie/bcdata.sgs.{código}/dados?formato=json&dataInicial=dd/MM/aaaa&dataFinal=dd/MM/aaaa
    → [{"data":"25/11/2026","valor":"0.050788"}]   (valor em %, como texto)

  O que a API faz e este adaptador trata (conferido nela em 26/11/2026):
  - 12 = CDI e 11 = Selic, em % ao dia, só dias úteis; 433 = IPCA, em % ao mês,
    datado no dia 1º (e pode ser negativo: "-0.32");
  - período sem dado nenhum (fim de semana, feriado, o IPCA do mês que ainda
    não saiu) responde 404 "Value(s) not found": é lista vazia, não falha;
  - série diária com janela de mais de 10 anos responde 406: o pedido vai em
    janelas de no máximo 9 anos;
  - o IPCA responde pelo mês: pedir de 02/10 devolve o de 01/10 (quem chama
    filtra pelo período, ver pontosParaGuardar).

  fetch nativo (Node 22, sem dependência), com tempo limite por pedido. Tudo o
  que não é a resposta esperada — rede, demora, status, JSON estranho — vira
  FonteDeIndicesError com o motivo no texto: quem chama registra e segue com o
  cache. Nada é tentado de novo aqui.
*/

const BASE = 'https://api.bcb.gov.br/dados/serie';

export const CODIGO_SGS: Record<SerieIndice, number> = { cdi: 12, selic: 11, ipca: 433 };

/** 9 anos em dias: abaixo dos 10 anos que as séries diárias aceitam num pedido só */
export const JANELA_MAXIMA_DIAS = 9 * 365;

const TEMPO_LIMITE_MS = 10_000;

/** A fonte não entregou o que devia (fora do ar, demorou, respondeu fora do formato). */
export class FonteDeIndicesError extends Error {
  override readonly name = 'FonteDeIndicesError';
}

export interface BcbIndicesProviderOptions {
  /** injetável pra teste: a suíte nunca bate no Banco Central de verdade */
  fetchImpl?: typeof fetch;
  /** tempo limite de cada pedido (padrão 10 s) */
  timeoutMs?: number;
}

/** As janelas de no máximo `maxDias` que cobrem de `de` a `ate` (inclusive), em ordem, sem buraco nem sobreposição. */
export function janelas(de: string, ate: string, maxDias = JANELA_MAXIMA_DIAS): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (let inicio = de; inicio <= ate; ) {
    const ultimoDaJanela = somarDias(inicio, maxDias - 1);
    const fim = ultimoDaJanela < ate ? ultimoDaJanela : ate;
    out.push([inicio, fim]);
    inicio = somarDias(fim, 1);
  }
  return out;
}

/** "2026-11-25" → "25/11/2026" */
const paraBcb = (data: string) => `${data.slice(8, 10)}/${data.slice(5, 7)}/${data.slice(0, 4)}`;

/** "25/11/2026" → "2026-11-25"; null quando não é uma data que existe */
function dataDoBcb(texto: unknown): string | null {
  const m = typeof texto === 'string' ? /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(texto) : null;
  if (!m) return null;
  const data = `${m[3]}-${m[2]}-${m[1]}`;
  return ehDataValida(data) ? data : null;
}

/**
 * "0.050788" (%) → 0.00050788 (fração). Em CASAS_INDICE casas: dividir por 100
 * em ponto flutuante deixa sobra lá pela 19ª casa (0.0005078799999999999), e o
 * toFixed devolve o decimal certo. null quando não é um número.
 */
function fracaoDaPorcentagem(valor: unknown): number | null {
  const pct = typeof valor === 'string' && /^-?\d+(\.\d+)?$/.test(valor.trim()) ? Number(valor) : NaN;
  return Number.isFinite(pct) ? Number((pct / 100).toFixed(CASAS_INDICE)) : null;
}

function motivo(erro: unknown): string {
  const nome = (erro as { name?: unknown } | null)?.name;
  if (nome === 'TimeoutError' || nome === 'AbortError') return 'passou do tempo limite';
  return erro instanceof Error ? erro.message : String(erro);
}

export class BcbIndicesProvider implements IndicesProvider {
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: BcbIndicesProviderOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? TEMPO_LIMITE_MS;
  }

  async buscar(serie: SerieIndice, de: string, ate: string): Promise<PontoIndice[]> {
    const pontos: PontoIndice[] = [];
    // em sequência, da mais antiga pra mais nova: tudo ou nada (a primeira falha sobe)
    for (const [inicio, fim] of janelas(de, ate)) pontos.push(...(await this.buscarJanela(serie, inicio, fim)));
    return pontos;
  }

  private async buscarJanela(serie: SerieIndice, de: string, ate: string): Promise<PontoIndice[]> {
    const url = `${BASE}/bcdata.sgs.${CODIGO_SGS[serie]}/dados?formato=json&dataInicial=${paraBcb(de)}&dataFinal=${paraBcb(ate)}`;
    const onde = `${serie} de ${de} a ${ate}`;

    let texto: string;
    let status: number;
    try {
      // o mesmo sinal vale pra ler o corpo: um Banco Central que trava no meio também cai no tempo limite
      const resposta = await this.fetchImpl(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      status = resposta.status;
      texto = await resposta.text();
    } catch (erro) {
      throw new FonteDeIndicesError(`Banco Central sem resposta (${onde}): ${motivo(erro)}`, { cause: erro });
    }

    if (status === 404 && /Value\(s\) not found/i.test(texto)) return [];
    if (status < 200 || status > 299) {
      throw new FonteDeIndicesError(`Banco Central respondeu ${status} (${onde}): ${texto.slice(0, 200)}`);
    }

    let corpo: unknown;
    try {
      corpo = JSON.parse(texto);
    } catch {
      throw new FonteDeIndicesError(`Banco Central respondeu algo que não é JSON (${onde}): ${texto.slice(0, 200)}`);
    }
    if (!Array.isArray(corpo)) throw new FonteDeIndicesError(`Banco Central respondeu fora do formato (${onde}): esperava uma lista`);

    return corpo.map((item: unknown) => {
      const { data, valor } = (item ?? {}) as { data?: unknown; valor?: unknown };
      const dia = dataDoBcb(data);
      const fracao = fracaoDaPorcentagem(valor);
      if (dia === null || fracao === null) {
        throw new FonteDeIndicesError(`Banco Central respondeu um item fora do formato (${onde}): ${JSON.stringify(item).slice(0, 200)}`);
      }
      return { data: dia, valor: fracao };
    });
  }
}
