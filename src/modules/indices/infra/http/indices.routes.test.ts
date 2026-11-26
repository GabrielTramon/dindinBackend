import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestKit, type TestKit } from '../../../../test/kit';
import { INTERVALO_ENTRE_BUSCAS_MS } from '../../application/obter-indices.use-case';
import { SERIES_INDICE } from '../../domain/indice';
import { createIndicesModule, InMemoryIndicesProvider, InMemoryIndicesRepository } from '../../infra';

/** o que o Banco Central "publicou" (dublê: nenhum teste bate no de verdade); o kit está em 17/09/2026 */
const PUBLICADAS = {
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

let kit: TestKit;
let repo: InMemoryIndicesRepository;
let provider: InMemoryIndicesProvider;
let logs: Array<{ message: string; context: Record<string, unknown> }>;
let app: ReturnType<TestKit['app']>;

beforeEach(() => {
  kit = createTestKit();
  repo = new InMemoryIndicesRepository();
  provider = new InMemoryIndicesProvider(PUBLICADAS);
  logs = [];
  const logger = { warn: (message: string, context: Record<string, unknown>) => logs.push({ message, context }) };
  app = kit.app((api) => api.use(createIndicesModule({ ...kit.deps, indices: repo, provider, logger }).router));
});

// o kit é novo a cada teste: junta os 500 de todos pra conferir no fim do arquivo
const errosInesperados: unknown[] = [];
afterEach(() => {
  errosInesperados.push(...kit.unexpectedErrors);
});

const URL = '/api/v1/indices';
const pedir = (subscriberId: string, desde?: string) =>
  request(app)
    .get(desde === undefined ? URL : `${URL}?desde=${desde}`)
    .set('Authorization', kit.bearer(subscriberId));

describe('GET /api/v1/indices', () => {
  it('200: as três séries desde `desde`, em fração e em ordem de data — o IPCA desde o mês —, com uma hora de cache no navegador', async () => {
    const res = await pedir('sub-1', '2026-09-15').expect(200);

    expect(res.headers['cache-control']).toBe('private, max-age=3600');
    expect(res.body).toEqual({
      cdi: [
        { data: '2026-09-15', valor: 0.00055131 },
        { data: '2026-09-16', valor: 0.00055132 },
      ],
      selic: [
        { data: '2026-09-15', valor: 0.00055131 },
        { data: '2026-09-16', valor: 0.00055131 },
      ],
      ipca: [{ data: '2026-09-01', valor: 0.0048 }],
    });
  });

  it('a segunda chamada (de qualquer pessoa) não vai à fonte de novo: vem do cache', async () => {
    const primeira = await pedir('sub-1', '2026-09-15').expect(200);
    expect(provider.buscas).toHaveLength(3);

    const segunda = await pedir('sub-2', '2026-09-15').expect(200);
    expect(segunda.body).toEqual(primeira.body);
    expect(provider.buscas).toHaveLength(3);

    // passada a meia hora, pergunta só pelo que pode ter saído depois do último guardado
    kit.clock.advance(INTERVALO_ENTRE_BUSCAS_MS);
    await pedir('sub-1', '2026-09-15').expect(200);
    expect(provider.buscas.slice(3)).toEqual([
      { serie: 'cdi', de: '2026-09-17', ate: '2026-09-17' },
      { serie: 'selic', de: '2026-09-17', ate: '2026-09-17' },
    ]);
  });

  it('Banco Central fora do ar: 200 com o que o cache tem (série vazia se não tem nada) e o log registra — nunca 500', async () => {
    await repo.saveAll('cdi', [{ data: '2026-09-15', valor: 0.0005 }]);
    provider.foraDoAr = new Set(SERIES_INDICE);

    const res = await pedir('sub-1', '2026-09-15').expect(200);

    expect(res.body).toEqual({ cdi: [{ data: '2026-09-15', valor: 0.0005 }], selic: [], ipca: [] });
    expect(logs.map((l) => l.context.serie)).toEqual(['cdi', 'selic', 'ipca']);
  });

  it('`desde` antes de 2000 vira 2000-01-01', async () => {
    await pedir('sub-1', '1994-07-01').expect(200);
    expect(provider.buscas.map((b) => b.de)).toEqual(['2000-01-01', '2000-01-01', '2000-01-01']);
  });

  it.each([
    ['sem desde', undefined, 'Informe a data'],
    ['vazio', '', 'Data inválida'],
    ['com barras', '2026/09/15', 'Data inválida'],
    ['dia primeiro', '15-09-2026', 'Data inválida'],
    ['dia que não existe', '2026-02-30', 'Data inválida'],
    ['depois de hoje (São Paulo)', '2026-09-18', 'A data não pode ser depois de hoje'],
  ])('`desde` %s → 400 no campo, sem ir à fonte', async (_caso, desde, mensagem) => {
    const res = await pedir('sub-1', desde).expect(400);
    expect(res.body.error).toMatchObject({ code: 'VALIDACAO', details: { desde: mensagem } });
    // resposta de erro não vai pro cache do navegador
    expect(res.headers['cache-control']).toBeUndefined();
    expect(provider.buscas).toEqual([]);
  });

  it('sem token → 401 (sem cache); conta excluída → 401', async () => {
    const res = await request(app).get(`${URL}?desde=2026-09-15`).expect(401);
    expect(res.body.error).toMatchObject({ code: 'NAO_AUTENTICADO', message: 'Entre pra continuar.' });
    expect(res.headers['cache-control']).toBeUndefined();

    const bearer = kit.bearer('sub-1');
    kit.sessionAccounts.markDeleted('sub-1');
    await request(app).get(`${URL}?desde=2026-09-15`).set('Authorization', bearer).expect(401);
    expect(provider.buscas).toEqual([]);
  });
});

it('nenhum erro inesperado (500) aconteceu em nenhum fluxo deste arquivo', () => {
  expect(errosInesperados).toEqual([]);
});
