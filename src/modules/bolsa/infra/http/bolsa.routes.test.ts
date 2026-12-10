import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DadosDaAcao } from '../../../../shared/motor/dados-da-acao';
import { createTestKit, type TestKit } from '../../../../test/kit';
import { createNotasDaBolsaModule, InMemoryBolsaRepository } from '../../infra';

let kit: TestKit;
let bolsa: InMemoryBolsaRepository;
let app: ReturnType<TestKit['app']>;

const dados = (codigo: string, extra: Partial<DadosDaAcao> = {}): DadosDaAcao => ({
  codigo,
  nome: `Empresa ${codigo}`,
  preco: 20,
  precoEm: null,
  periodos: { '1a': { minima: 18, maxima: 30, valorizacao: 10 } },
  pl: 8,
  roe: 20,
  dividaEbitda: 1,
  dy: 7,
  bancoOuSeguradora: false,
  lucros: null,
  ...extra,
});

beforeEach(() => {
  kit = createTestKit();
  bolsa = new InMemoryBolsaRepository();
  app = kit.app((api) => api.use(createNotasDaBolsaModule({ bolsa }).router));
});

const errosInesperados: unknown[] = [];
afterEach(() => {
  errosInesperados.push(...kit.unexpectedErrors);
});

const URL = '/api/v1/bolsa/notas';

async function varrer() {
  await bolsa.trocarAnalises('2026-12-10', [
    { codigo: 'EFGH3', data: '2026-12-10', dados: dados('EFGH3', { pl: 30, dy: 3.5 }) },
    { codigo: 'ABCD3', data: '2026-12-10', dados: dados('ABCD3') },
  ]);
  await bolsa.concluirVarredura('2026-12-10', { cdi: 14.9, ipca: 4.5 }, new Date('2026-12-10T22:05:00Z'));
}

describe('GET /api/v1/bolsa/notas', () => {
  it('sem varredura concluída: lista vazia e data null; pública, sem sessão', async () => {
    const res = await request(app).get(URL).expect(200);
    expect(res.body).toEqual({ data: null, cdi: null, ipca: null, acoes: [] });
  });

  it('as notas da última varredura, da maior pra menor, com o CDI e a inflação dela e cache de 1 h no CDN', async () => {
    await varrer();
    const res = await request(app).get(URL).expect(200);
    expect(res.headers['cache-control']).toBe('public, max-age=300, s-maxage=3600, stale-while-revalidate=86400');
    expect(res.body.data).toBe('2026-12-10');
    expect(res.body).toMatchObject({ cdi: 14.9, ipca: 4.5 });
    expect(res.body.acoes.map((a: { codigo: string }) => a.codigo)).toEqual(['ABCD3', 'EFGH3']);
    expect(res.body.acoes[1]).toMatchObject({ codigo: 'EFGH3', nome: 'Empresa EFGH3', dy: 3.5 });
    // só o que a tela usa: nem preço, nem P/L, nem veredito
    for (const acao of res.body.acoes) expect(Object.keys(acao).sort()).toEqual(['codigo', 'dy', 'nome', 'nota']);
  });

  it('o foco e o período vão na query; padrão dividendos e 1 ano', async () => {
    await varrer();
    const padrao = await request(app).get(URL).expect(200);
    const explicito = await request(app).get(`${URL}?objetivo=dividendos&periodo=1a`).expect(200);
    expect(explicito.body).toEqual(padrao.body);
    const valorizacao = await request(app).get(`${URL}?objetivo=valorizacao`).expect(200);
    expect(valorizacao.body.acoes[1].nota).not.toBe(padrao.body.acoes[1].nota);
    // a análise não tem 3 meses: ninguém fica com nota
    expect((await request(app).get(`${URL}?periodo=3m`).expect(200)).body.acoes).toEqual([]);
  });

  it('foco ou período fora da lista é 400 (os de anos são só da calculadora)', async () => {
    for (const q of ['periodo=10a', 'periodo=tudo', 'objetivo=crescimento']) {
      const res = await request(app).get(`${URL}?${q}`).expect(400);
      expect(res.body.error.code).toBeDefined();
    }
  });
});

afterAll(() => {
  expect(errosInesperados).toEqual([]);
});
