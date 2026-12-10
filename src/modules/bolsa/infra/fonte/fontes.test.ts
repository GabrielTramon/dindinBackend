import { describe, expect, it } from 'vitest';
import { FORMAS_DO_PEDIDO } from '../../../../shared/motor/dados-da-acao';
import { BcbFonteDeJuros } from './bcb-fonte-de-juros';
import { BrapiFonteDaBolsa, LISTA_URL } from './brapi-fonte-da-bolsa';

/** fetch de mentira: responde pela ordem da fila e guarda o que foi pedido. Nenhum teste bate na brapi nem no Banco Central. */
function fetchDe(respostas: Array<Response | Error>) {
  const pedidos: Array<{ url: string; headers: Record<string, string> }> = [];
  const fetch = async (url: string, init?: RequestInit) => {
    pedidos.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    const r = respostas.shift();
    if (!r) throw new Error('pedido a mais');
    if (r instanceof Error) throw r;
    return r;
  };
  return { fetch, pedidos };
}

const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });

describe('BrapiFonteDaBolsa', () => {
  it('sem token fica desligada; com token, o token vai no cabeçalho', async () => {
    expect(new BrapiFonteDaBolsa({ token: undefined }).ligada).toBe(false);
    const { fetch, pedidos } = fetchDe([json({ stocks: [] })]);
    const fonte = new BrapiFonteDaBolsa({ token: 'tk', fetch });
    expect(fonte.ligada).toBe(true);
    await fonte.listar();
    expect(pedidos[0]).toEqual({ url: LISTA_URL, headers: { Accept: 'application/json', Authorization: 'Bearer tk' } });
  });

  it('lista: código, nome, fechamento e volume; linha sem código ou sem preço fica de fora', async () => {
    const { fetch } = fetchDe([
      json({
        stocks: [
          { stock: 'PETR4', name: 'PETROLEO BRASILEIRO S.A. PETROBRAS', close: 41.44, volume: 8635200, change: 0.63 },
          { stock: 'XPTO3', close: null },
          { name: 'sem código', close: 10 },
          { stock: 'BBAS3', name: 'BCO BRASIL S.A.', close: 15.6 },
        ],
      }),
    ]);
    expect(await new BrapiFonteDaBolsa({ token: 'tk', fetch }).listar()).toEqual({
      tipo: 'ok',
      itens: [
        { codigo: 'PETR4', nome: 'PETROLEO BRASILEIRO S.A. PETROBRAS', fechamento: 41.44, volume: 8635200 },
        { codigo: 'BBAS3', nome: 'BCO BRASIL S.A.', fechamento: 15.6, volume: null },
      ],
    });
  });

  it('lista: 401 = token, 429 = limite, 403 = plano, outro erro ou rede = falha', async () => {
    for (const [resposta, motivo] of [
      [json({}, 401), 'sem-token'],
      [json({}, 429), 'limite'],
      [json({}, 403), 'plano'],
      [json({}, 500), 'falha'],
      [new Error('rede'), 'falha'],
      [json({ outra: 'coisa' }), 'falha'],
    ] as const) {
      const { fetch } = fetchDe([resposta]);
      expect(await new BrapiFonteDaBolsa({ token: 'tk', fetch }).listar()).toEqual({ tipo: 'fora-do-ar', motivo });
    }
  });

  it('ação: a forma mais completa primeiro; 403 tenta a próxima, conta cada pedido e lembra a forma aceita', async () => {
    const acao = { symbol: 'WEGE3', regularMarketPrice: 40 };
    const { fetch, pedidos } = fetchDe([json({}, 403), json({ results: [acao] }), json({ results: [acao] })]);
    const fonte = new BrapiFonteDaBolsa({ token: 'tk', fetch });

    expect(await fonte.buscar('WEGE3')).toEqual({ pedidos: 2, resultado: { tipo: 'achou', acao } });
    expect(await fonte.buscar('WEGE3')).toEqual({ pedidos: 1, resultado: { tipo: 'achou', acao } });
    expect(pedidos.map((p) => p.url)).toEqual([
      `https://brapi.dev/api/quote/WEGE3?${FORMAS_DO_PEDIDO[0]}`,
      `https://brapi.dev/api/quote/WEGE3?${FORMAS_DO_PEDIDO[1]}`,
      `https://brapi.dev/api/quote/WEGE3?${FORMAS_DO_PEDIDO[1]}`,
    ]);
  });

  it('ação: 404 e resposta sem preço = não achou; 429 = limite; o plano recusou todas as formas = plano', async () => {
    let { fetch } = fetchDe([json({}, 404)]);
    expect(await new BrapiFonteDaBolsa({ token: 'tk', fetch }).buscar('NADA3')).toEqual({ pedidos: 1, resultado: { tipo: 'nao-achou' } });
    ({ fetch } = fetchDe([json({ results: [{ symbol: 'NADA3' }] })]));
    expect(await new BrapiFonteDaBolsa({ token: 'tk', fetch }).buscar('NADA3')).toEqual({ pedidos: 1, resultado: { tipo: 'nao-achou' } });
    ({ fetch } = fetchDe([json({}, 429)]));
    expect(await new BrapiFonteDaBolsa({ token: 'tk', fetch }).buscar('WEGE3')).toEqual({
      pedidos: 1,
      resultado: { tipo: 'fora-do-ar', motivo: 'limite' },
    });
    ({ fetch } = fetchDe(FORMAS_DO_PEDIDO.map(() => json({}, 403))));
    expect(await new BrapiFonteDaBolsa({ token: 'tk', fetch }).buscar('WEGE3')).toEqual({
      pedidos: FORMAS_DO_PEDIDO.length,
      resultado: { tipo: 'fora-do-ar', motivo: 'plano' },
    });
  });
});

describe('BcbFonteDeJuros', () => {
  it('o último valor de cada série (4389 = CDI, 13522 = IPCA 12 meses), em %', async () => {
    const { fetch, pedidos } = fetchDe([json([{ data: '09/12/2026', valor: '14.90' }]), json([{ data: '01/11/2026', valor: '4.46' }])]);
    expect(await new BcbFonteDeJuros({ fetch }).buscar()).toEqual({ cdi: 14.9, ipca: 4.46 });
    expect(pedidos.map((p) => p.url)).toEqual([
      'https://api.bcb.gov.br/dados/serie/bcdata.sgs.4389/dados/ultimos/1?formato=json',
      'https://api.bcb.gov.br/dados/serie/bcdata.sgs.13522/dados/ultimos/1?formato=json',
    ]);
  });

  it('cada série falha sozinha e volta null; nunca lança', async () => {
    const { fetch } = fetchDe([new Error('rede'), json([{ valor: 'abc' }])]);
    expect(await new BcbFonteDeJuros({ fetch }).buscar()).toEqual({ cdi: null, ipca: null });
    const outro = fetchDe([json([], 200), json({}, 500)]);
    expect(await new BcbFonteDeJuros({ fetch: outro.fetch }).buscar()).toEqual({ cdi: null, ipca: null });
  });
});
