import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DadosDaAcao } from '../../../../shared/motor/dados-da-acao';
import { createTestKit, type TestKit } from '../../../../test/kit';
import { InMemoryBolsaRepository } from '../../../bolsa/infra';
import { Subscriber } from '../../../identidade';
import { InMemorySubscribersRepository } from '../../../identidade/infra';
import { createAlertasModule, InMemoryAlertasRepository } from '../../infra';

let kit: TestKit;
let subscribers: InMemorySubscribersRepository;
let bolsa: InMemoryBolsaRepository;
let alertas: InMemoryAlertasRepository;
let app: ReturnType<TestKit['app']>;
const liberados = new Set(['eu@teste.dindin.dev', 'outra@teste.dindin.dev']);

async function cadastrar(id: string, email: string) {
  const agora = kit.clock.now();
  const s = Subscriber.criar({ id, email, tokenHash: `hash-${id}`, tokenExpiraEm: agora, agora });
  s.consumirLinkMagico(agora);
  await subscribers.save(s);
}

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

beforeEach(async () => {
  kit = createTestKit();
  subscribers = new InMemorySubscribersRepository();
  bolsa = new InMemoryBolsaRepository();
  alertas = new InMemoryAlertasRepository({ subscriberExists: async (id) => (await subscribers.findById(id)) !== null });
  await cadastrar('sub-eu', 'eu@teste.dindin.dev');
  await cadastrar('sub-outra', 'outra@teste.dindin.dev');
  await cadastrar('sub-fora', 'fora@teste.dindin.dev');
  app = kit.app((api) =>
    api.use(
      createAlertasModule({
        ...kit.deps,
        alertas,
        subscribers,
        bolsa,
        liberacao: { liberado: (email) => liberados.has(email) },
        mailer: kit.mailer,
        config: { appUrl: 'http://localhost:3700' },
      }).router,
    ),
  );
});

// o kit é novo a cada teste: junta os 500 de todos pra conferir no fim do arquivo
const errosInesperados: unknown[] = [];
afterEach(() => {
  errosInesperados.push(...kit.unexpectedErrors);
});

const URL = '/api/v1/alertas/acoes';
const ESCOLHA = { notaMinima: 60, notaMaxima: 90, objetivo: 'valorizacao', periodo: '3m', ativo: true };

describe('GET /api/v1/alertas/acoes', () => {
  it('sem alerta salvo: a escolha padrão (salvo = false) e, sem varredura, lista nenhuma; nunca em cache', async () => {
    const res = await request(app).get(URL).set('Authorization', kit.bearer('sub-eu')).expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({
      alerta: { notaMinima: 65, notaMaxima: 100, objetivo: 'dividendos', periodo: '1a', ativo: true, salvo: false },
      varredura: null,
    });
  });

  it('com a varredura: as ações na faixa, da maior nota pra menor, com o pregão e as réguas do dia', async () => {
    await bolsa.trocarAnalises('2026-09-16', [
      { codigo: 'WEGE3', data: '2026-09-16', dados: dados('WEGE3') },
      { codigo: 'VALE3', data: '2026-09-16', dados: dados('VALE3', { pl: 60, roe: 1, dy: 0, preco: 29 }) },
      { codigo: 'SEMN3', data: '2026-09-16', dados: dados('SEMN3', { pl: null }) },
    ]);
    await bolsa.concluirVarredura('2026-09-16', { cdi: 14.9, ipca: 4.46 }, kit.clock.now());

    const res = await request(app).get(URL).set('Authorization', kit.bearer('sub-eu')).expect(200);
    expect(res.body.varredura).toMatchObject({ data: '2026-09-16', cdi: 14.9, ipca: 4.46, comNota: 2 });
    expect(res.body.varredura.naFaixa).toEqual([
      { codigo: 'WEGE3', nome: 'Empresa WEGE3', nota: expect.any(Number), veredito: 'boa', preco: 20 },
    ]);
  });

  it('401 sem sessão; 403 pra conta fora da lista dos liberados', async () => {
    await request(app).get(URL).expect(401);
    const res = await request(app).get(URL).set('Authorization', kit.bearer('sub-fora')).expect(403);
    expect(res.body.error).toMatchObject({ code: 'PROIBIDO', message: 'O alerta de ações ainda não está liberado pra sua conta.' });
  });
});

describe('PUT /api/v1/alertas/acoes', () => {
  it('cria, depois troca; cada conta vê só o seu', async () => {
    const criado = await request(app).put(URL).set('Authorization', kit.bearer('sub-eu')).send(ESCOLHA).expect(200);
    expect(criado.body.alerta).toEqual({ ...ESCOLHA, salvo: true });

    await request(app)
      .put(URL)
      .set('Authorization', kit.bearer('sub-eu'))
      .send({ ...ESCOLHA, ativo: false, notaMinima: 70 })
      .expect(200);
    const lido = await request(app).get(URL).set('Authorization', kit.bearer('sub-eu')).expect(200);
    expect(lido.body.alerta).toEqual({ ...ESCOLHA, ativo: false, notaMinima: 70, salvo: true });

    const daOutra = await request(app).get(URL).set('Authorization', kit.bearer('sub-outra')).expect(200);
    expect(daOutra.body.alerta.salvo).toBe(false);
  });

  it('400 com a mensagem de cada campo: formato (HTTP) e regra (entidade)', async () => {
    const semCampos = await request(app).put(URL).set('Authorization', kit.bearer('sub-eu')).send({}).expect(400);
    expect(Object.keys(semCampos.body.error.details).sort()).toEqual(['ativo', 'notaMaxima', 'notaMinima', 'objetivo', 'periodo']);

    const regra = await request(app)
      .put(URL)
      .set('Authorization', kit.bearer('sub-eu'))
      .send({ ...ESCOLHA, notaMinima: 80, notaMaxima: 70, periodo: '5a' })
      .expect(400);
    expect(regra.body.error.details).toEqual({
      notaMaxima: 'A nota máxima precisa ser igual ou maior que a mínima.',
      periodo: 'Escolha 30 dias, 3 meses ou 1 ano.',
    });
    expect(await alertas.findBySubscriber('sub-eu')).toBeNull();
  });

  it('401 sem sessão; 403 fora da lista, sem gravar nada', async () => {
    await request(app).put(URL).send(ESCOLHA).expect(401);
    await request(app).put(URL).set('Authorization', kit.bearer('sub-fora')).send(ESCOLHA).expect(403);
    expect(await alertas.findBySubscriber('sub-fora')).toBeNull();
  });
});

describe('DELETE /api/v1/alertas/acoes', () => {
  it('apaga (204) e o GET volta pro padrão; apagar de novo também é 204', async () => {
    await request(app).put(URL).set('Authorization', kit.bearer('sub-eu')).send(ESCOLHA).expect(200);
    await request(app).put(URL).set('Authorization', kit.bearer('sub-outra')).send(ESCOLHA).expect(200);

    await request(app).delete(URL).set('Authorization', kit.bearer('sub-eu')).expect(204);
    await request(app).delete(URL).set('Authorization', kit.bearer('sub-eu')).expect(204);
    expect((await request(app).get(URL).set('Authorization', kit.bearer('sub-eu')).expect(200)).body.alerta.salvo).toBe(false);
    // o da outra pessoa fica
    expect(await alertas.findBySubscriber('sub-outra')).not.toBeNull();
  });

  it('quem saiu da lista dos liberados ainda apaga o que é seu; sem sessão, 401', async () => {
    await request(app).put(URL).set('Authorization', kit.bearer('sub-eu')).send(ESCOLHA).expect(200);
    liberados.delete('eu@teste.dindin.dev');
    await request(app).delete(URL).set('Authorization', kit.bearer('sub-eu')).expect(204);
    expect(await alertas.findBySubscriber('sub-eu')).toBeNull();
    liberados.add('eu@teste.dindin.dev');
    await request(app).delete(URL).expect(401);
  });
});

afterAll(() => {
  expect(errosInesperados).toEqual([]);
});
