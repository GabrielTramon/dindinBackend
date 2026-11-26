import { describe, expect, it } from 'vitest';
import { diasEntre } from '../../../../shared/motor/datas';
import { BcbIndicesProvider, FonteDeIndicesError, JANELA_MAXIMA_DIAS, janelas } from './bcb-indices-provider';

/*
  O adaptador do Banco Central com um fetch DUBLÊ: nenhum teste bate na API de
  verdade. As respostas imitam as que a API deu em 26/11/2026 (formato, 404 de
  período sem dado, 406 de janela longa).
*/

interface Pedido {
  url: URL;
  init: RequestInit | undefined;
}

/** um fetch que responde com `responder` e guarda cada pedido */
function fetchDuble(responder: (url: URL) => Response | Promise<Response>) {
  const pedidos: Pedido[] = [];
  const fetchImpl = (async (entrada: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(entrada));
    pedidos.push({ url, init });
    return responder(url);
  }) as typeof fetch;
  return { pedidos, fetchImpl };
}

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

/** o 404 que a API dá pra período sem dado nenhum */
const semValores = () =>
  json({ erro: { statusCode: 404, detail: 'br.gov.bcb.pec.sgs.comum.excecoes.SGSNegocioException: Value(s) not found' } }, 404);

async function falha(promessa: Promise<unknown>): Promise<FonteDeIndicesError> {
  try {
    await promessa;
  } catch (e) {
    expect(e).toBeInstanceOf(FonteDeIndicesError);
    return e as FonteDeIndicesError;
  }
  return expect.unreachable();
}

describe('BcbIndicesProvider', () => {
  it('pede a série certa, com as datas em dd/MM/aaaa e formato json, e devolve AAAA-MM-DD com a taxa em fração', async () => {
    const { pedidos, fetchImpl } = fetchDuble(() =>
      json([
        { data: '19/11/2026', valor: '0.050788' },
        { data: '23/11/2026', valor: '0.050788' },
      ]),
    );
    const provider = new BcbIndicesProvider({ fetchImpl });

    expect(await provider.buscar('cdi', '2026-11-19', '2026-11-25')).toEqual([
      { data: '2026-11-19', valor: 0.00050788 },
      { data: '2026-11-23', valor: 0.00050788 },
    ]);
    const [pedido] = pedidos;
    expect(`${pedido!.url.origin}${pedido!.url.pathname}`).toBe('https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados');
    expect(Object.fromEntries(pedido!.url.searchParams)).toEqual({
      formato: 'json',
      dataInicial: '19/11/2026',
      dataFinal: '25/11/2026',
    });
    // tempo limite em cada pedido
    expect(pedido!.init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('Selic é a 11 e IPCA a 433; o IPCA vem em % ao mês (inclusive negativo) e vira fração', async () => {
    const { pedidos, fetchImpl } = fetchDuble((url) =>
      url.pathname.includes('sgs.433')
        ? json([
            { data: '01/08/2026', valor: '-0.32' },
            { data: '01/09/2026', valor: '0.82' },
            { data: '01/10/2026', valor: '0.14' },
          ])
        : json([{ data: '03/01/2000', valor: '0.069186' }]),
    );
    const provider = new BcbIndicesProvider({ fetchImpl });

    expect(await provider.buscar('selic', '2000-01-03', '2000-01-03')).toEqual([{ data: '2000-01-03', valor: 0.00069186 }]);
    expect(await provider.buscar('ipca', '2026-08-01', '2026-11-26')).toEqual([
      { data: '2026-08-01', valor: -0.0032 },
      { data: '2026-09-01', valor: 0.0082 },
      { data: '2026-10-01', valor: 0.0014 },
    ]);
    expect(pedidos.map((p) => p.url.pathname.split('/')[3])).toEqual(['bcdata.sgs.11', 'bcdata.sgs.433']);
  });

  it('a conversão de % pra fração não deixa sobra de ponto flutuante', async () => {
    const valores = ['0.050788', '0.068318', '0.043455', '1.17', '0.000001', '-0.68', '0.1'];
    const { fetchImpl } = fetchDuble(() => json(valores.map((valor, i) => ({ data: `0${i + 1}/10/2026`, valor }))));
    const lidos = await new BcbIndicesProvider({ fetchImpl }).buscar('cdi', '2026-10-01', '2026-10-07');
    expect(lidos.map((p) => p.valor)).toEqual([0.00050788, 0.00068318, 0.00043455, 0.0117, 0.00000001, -0.0068, 0.001]);
  });

  it('período sem dado (fim de semana, IPCA que ainda não saiu) é o 404 "Value(s) not found": lista vazia, não falha', async () => {
    const { fetchImpl } = fetchDuble(semValores);
    expect(await new BcbIndicesProvider({ fetchImpl }).buscar('cdi', '2026-11-21', '2026-11-22')).toEqual([]);
  });

  it('janela longa vai em pedidos de no máximo 9 anos, seguidos, sem buraco nem sobreposição', async () => {
    const { pedidos, fetchImpl } = fetchDuble((url) =>
      json([{ data: url.searchParams.get('dataInicial'), valor: '0.05' }]),
    );
    const pontos = await new BcbIndicesProvider({ fetchImpl }).buscar('cdi', '2000-01-01', '2026-11-26');

    const pedidosEmIso = pedidos.map((p) => {
      const [d1, m1, a1] = p.url.searchParams.get('dataInicial')!.split('/');
      const [d2, m2, a2] = p.url.searchParams.get('dataFinal')!.split('/');
      return [`${a1}-${m1}-${d1}`, `${a2}-${m2}-${d2}`] as const;
    });
    expect(pedidosEmIso).toEqual(janelas('2000-01-01', '2026-11-26'));
    expect(pedidosEmIso[0]![0]).toBe('2000-01-01');
    expect(pedidosEmIso.at(-1)![1]).toBe('2026-11-26');
    for (const [de, ate] of pedidosEmIso) expect(diasEntre(de, ate) + 1).toBeLessThanOrEqual(JANELA_MAXIMA_DIAS);
    // e o que cada janela devolveu volta junto, na ordem das janelas
    expect(pontos.map((p) => p.data)).toEqual(pedidosEmIso.map(([de]) => de));
  });

  it('janelas(): curta é uma só; vazia quando o fim vem antes do começo', () => {
    expect(janelas('2026-11-01', '2026-11-26')).toEqual([['2026-11-01', '2026-11-26']]);
    expect(janelas('2026-11-26', '2026-11-26')).toEqual([['2026-11-26', '2026-11-26']]);
    expect(janelas('2026-11-27', '2026-11-26')).toEqual([]);
    expect(janelas('2026-01-01', '2026-01-10', 4)).toEqual([
      ['2026-01-01', '2026-01-04'],
      ['2026-01-05', '2026-01-08'],
      ['2026-01-09', '2026-01-10'],
    ]);
  });

  it('406 (janela longa demais), 500 e 404 que não é "sem valores" → FonteDeIndicesError com o status', async () => {
    for (const [status, corpo] of [
      [406, 'Not Acceptable'],
      [500, 'erro interno'],
      [404, 'página não existe'],
    ] as const) {
      const { fetchImpl } = fetchDuble(() => new Response(corpo, { status }));
      const erro = await falha(new BcbIndicesProvider({ fetchImpl }).buscar('cdi', '2026-11-01', '2026-11-26'));
      expect(erro.message).toContain(`respondeu ${status}`);
    }
  });

  it('uma janela que falha derruba a busca inteira (tudo ou nada)', async () => {
    let pedido = 0;
    const { fetchImpl } = fetchDuble(() => (++pedido === 2 ? new Response('erro', { status: 503 }) : json([{ data: '03/01/2000', valor: '0.05' }])));
    await falha(new BcbIndicesProvider({ fetchImpl }).buscar('cdi', '2000-01-01', '2026-11-26'));
  });

  it('demora além do tempo limite → FonteDeIndicesError, sem ficar pendurado', async () => {
    const nuncaResponde = ((_entrada: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      })) as typeof fetch;
    const erro = await falha(new BcbIndicesProvider({ fetchImpl: nuncaResponde, timeoutMs: 20 }).buscar('cdi', '2026-11-01', '2026-11-26'));
    expect(erro.message).toContain('tempo limite');
  });

  it('rede caída (fetch rejeita) → FonteDeIndicesError com a causa', async () => {
    const semRede = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    const erro = await falha(new BcbIndicesProvider({ fetchImpl: semRede }).buscar('ipca', '2026-01-01', '2026-11-26'));
    expect(erro.message).toContain('fetch failed');
    expect(erro.cause).toBeInstanceOf(TypeError);
  });

  it.each([
    ['HTML no lugar do JSON', () => new Response('<html>manutenção</html>', { status: 200 })],
    ['objeto em vez de lista', () => json({ dados: [] })],
    ['data em outro formato', () => json([{ data: '2026-11-25', valor: '0.05' }])],
    ['data que não existe', () => json([{ data: '30/02/2026', valor: '0.05' }])],
    ['valor que não é número', () => json([{ data: '25/11/2026', valor: 'n/d' }])],
    ['valor vazio', () => json([{ data: '25/11/2026', valor: '' }])],
    ['item nulo', () => json([null])],
  ])('JSON estranho (%s) → FonteDeIndicesError', async (_caso, responder) => {
    const { fetchImpl } = fetchDuble(responder);
    await falha(new BcbIndicesProvider({ fetchImpl }).buscar('cdi', '2026-11-01', '2026-11-26'));
  });
});
