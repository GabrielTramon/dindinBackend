import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestKit, type TestKit } from '../../../../test/kit';
import { Investimento, MAX_COTACOES, MAX_INVESTIMENTOS, MAX_LANCAMENTOS, type LancamentoProps } from '../../domain/investimento';
import { createInvestimentosModule } from '../../infra';
import { InMemoryInvestimentosRepository } from '../database/in-memory-investimentos-repository';

/**
 * Outra aba grava o mesmo investimento logo depois que o pedido o leu: é a
 * corrida que o compare-and-set segura (o repositório responde ConflictError).
 */
class OutraAbaNoMeio extends InMemoryInvestimentosRepository {
  armada = false;

  override async findById(id: string, subscriberId: string): Promise<Investimento | null> {
    const lido = await super.findById(id, subscriberId);
    if (this.armada && lido) {
      this.armada = false;
      const daOutraAba = (await super.findById(id, subscriberId))!;
      daOutraAba.definirCotacao('2026-09-16', 30, '2026-09-17', new Date('2026-09-17T11:59:00.000Z'));
      await super.save(daOutraAba);
    }
    return lido;
  }
}

let kit: TestKit;
let repo: OutraAbaNoMeio;
let app: ReturnType<TestKit['app']>;

beforeEach(() => {
  // relógio do kit: 2026-09-17T12:00Z — o "hoje" de São Paulo é 2026-09-17
  kit = createTestKit();
  repo = new OutraAbaNoMeio();
  app = kit.app((api) => api.use(createInvestimentosModule({ ...kit.deps, investimentos: repo }).router));
});

// o kit é novo a cada teste: junta os 500 de todos pra conferir no fim do arquivo
const errosInesperados: unknown[] = [];
afterEach(() => {
  errosInesperados.push(...kit.unexpectedErrors);
});

const URL = '/api/v1/investimentos';
const sessao = (subscriberId: string) => kit.bearer(subscriberId);

const listar = (sub: string) => request(app).get(URL).set('Authorization', sessao(sub));
const criar = (sub: string, corpo: object) => request(app).post(URL).set('Authorization', sessao(sub)).send(corpo);
const alterar = (sub: string, id: string, corpo: object) =>
  request(app).patch(`${URL}/${id}`).set('Authorization', sessao(sub)).send(corpo);
const excluir = (sub: string, id: string) => request(app).delete(`${URL}/${id}`).set('Authorization', sessao(sub));
const registrar = (sub: string, id: string, corpo: object) =>
  request(app).post(`${URL}/${id}/lancamentos`).set('Authorization', sessao(sub)).send(corpo);
const substituir = (sub: string, id: string, lancamentoId: string, corpo: object) =>
  request(app).put(`${URL}/${id}/lancamentos/${lancamentoId}`).set('Authorization', sessao(sub)).send(corpo);
const apagarOperacao = (sub: string, id: string, lancamentoId: string) =>
  request(app).delete(`${URL}/${id}/lancamentos/${lancamentoId}`).set('Authorization', sessao(sub));
const definirCotacao = (sub: string, id: string, data: string, corpo: object) =>
  request(app).put(`${URL}/${id}/cotacoes/${data}`).set('Authorization', sessao(sub)).send(corpo);
const apagarCotacao = (sub: string, id: string, data: string) =>
  request(app).delete(`${URL}/${id}/cotacoes/${data}`).set('Authorization', sessao(sub));

const COMPRA = { tipo: 'compra', data: '2026-09-01', quantidade: 10, preco: 32.15, custos: 4.9 };
const ACAO = { classe: 'acao', codigo: 'abcd3', nome: 'Empresa de teste', lancamento: COMPRA };
const CDB = {
  classe: 'renda_fixa',
  subtipo: 'cdb',
  emissor: 'Emissor de teste',
  indexador: 'cdi',
  taxa: 1.1,
  vencimento: '2028-01-03',
  lancamento: { tipo: 'compra', data: '2026-09-02', valor: 5000 },
};

/** ação com a compra de 10 em 01/09: o investimento é id-1 e a compra id-2 (ids sequenciais do kit) */
const criarAcao = async (sub = 'sub-1') => (await criar(sub, ACAO).expect(201)).body as { id: string };

const MUDOU = 'Esse investimento mudou em outra aba ou aparelho. Atualize a página e tente de novo.';

describe('GET /api/v1/investimentos', () => {
  it('na ordem de criação, cada um inteiro, com null nos opcionais e sem dono nem versão; sem cache', async () => {
    const vazio = await listar('sub-1').expect(200);
    expect(vazio.body).toEqual({ items: [] });
    expect(vazio.headers['cache-control']).toBe('private, no-store');

    await criar('sub-1', ACAO).expect(201);
    kit.clock.advance(1_000);
    await criar('sub-1', CDB).expect(201);

    const res = await listar('sub-1').expect(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body).toEqual({
      items: [
        {
          id: 'id-1',
          classe: 'acao',
          codigo: 'ABCD3',
          nome: 'Empresa de teste',
          subtipo: null,
          emissor: null,
          indexador: null,
          taxa: null,
          rendeEm: null,
          vencimento: null,
          lancamentos: [
            { id: 'id-2', tipo: 'compra', data: '2026-09-01', quantidade: 10, preco: 32.15, valor: null, custos: 4.9 },
          ],
          cotacoes: [],
          criadoEm: '2026-09-17T12:00:00.000Z',
          atualizadoEm: '2026-09-17T12:00:00.000Z',
        },
        {
          id: 'id-3',
          classe: 'renda_fixa',
          codigo: null,
          nome: null,
          subtipo: 'cdb',
          emissor: 'Emissor de teste',
          indexador: 'cdi',
          taxa: 1.1,
          rendeEm: null,
          vencimento: '2028-01-03',
          lancamentos: [
            { id: 'id-4', tipo: 'compra', data: '2026-09-02', quantidade: null, preco: null, valor: 5000, custos: null },
          ],
          cotacoes: [],
          criadoEm: '2026-09-17T12:00:01.000Z',
          atualizadoEm: '2026-09-17T12:00:01.000Z',
        },
      ],
    });
  });

  it('só os da própria pessoa', async () => {
    await criarAcao('sub-1');
    expect((await listar('sub-2').expect(200)).body).toEqual({ items: [] });
  });

  it('sem token → 401 no formato padrão (e o erro também vai sem cache)', async () => {
    const res = await request(app).get(URL).expect(401);
    expect(res.body.error).toMatchObject({ code: 'NAO_AUTENTICADO', message: 'Entre pra continuar.' });
    expect(res.body.error.requestId).toBe(res.headers['x-request-id']);
    expect(res.headers['cache-control']).toBe('private, no-store');
  });

  it('conta excluída: a sessão deixa de valer → 401', async () => {
    const bearer = sessao('sub-1');
    kit.sessionAccounts.markDeleted('sub-1');
    await request(app).get(URL).set('Authorization', bearer).expect(401);
  });
});

describe('POST /api/v1/investimentos', () => {
  it('201 com Location e o investimento inteiro: código em maiúsculas, a primeira operação e a cotação do dia', async () => {
    const res = await criar('sub-1', { ...ACAO, cotacao: { data: '2026-09-17', valor: 35.2 } }).expect(201);
    expect(res.headers.location).toBe(`${URL}/id-1`);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body).toMatchObject({
      id: 'id-1',
      classe: 'acao',
      codigo: 'ABCD3',
      lancamentos: [{ id: 'id-2', tipo: 'compra', quantidade: 10, preco: 32.15, custos: 4.9 }],
      cotacoes: [{ data: '2026-09-17', valor: 35.2 }],
    });
    expect(res.body).not.toHaveProperty('subscriberId');
    expect(res.body).not.toHaveProperty('versao');
  });

  it('null nos opcionais é o formulário vazio: ausente (sem operação e sem cotação também nasce)', async () => {
    const res = await criar('sub-1', {
      classe: 'fundo',
      nome: 'Fundo da empresa',
      codigo: null,
      subtipo: null,
      emissor: null,
      indexador: null,
      taxa: null,
      vencimento: null,
      lancamento: null,
      cotacao: null,
    }).expect(201);
    expect(res.body).toMatchObject({ classe: 'fundo', nome: 'Fundo da empresa', subtipo: null, lancamentos: [], cotacoes: [] });
  });

  it('o dono vem do token: subscriberId no corpo é ignorado', async () => {
    await criar('sub-1', { ...ACAO, subscriberId: 'sub-2', versao: 99 }).expect(201);
    expect((await listar('sub-2').expect(200)).body.items).toEqual([]);
    expect((await listar('sub-1').expect(200)).body.items).toHaveLength(1);
  });

  it('sem token → 401', async () => {
    await request(app).post(URL).send(ACAO).expect(401);
  });

  it.each([
    ['corpo vazio', {}, ['classe']],
    ['classe em maiúsculas, como no banco', { ...ACAO, classe: 'ACAO' }, ['classe']],
    ['taxa como texto', { ...CDB, taxa: '1.1' }, ['taxa']],
    ['operação sem tipo', { ...ACAO, lancamento: { data: '2026-09-01', quantidade: 1, preco: 10 } }, ['lancamento.tipo']],
    ['código de 201 caracteres', { ...ACAO, codigo: 'A'.repeat(201) }, ['codigo']],
    ['ação sem código (regra do motor)', { ...ACAO, codigo: '  ' }, ['codigo']],
    [
      'fração em ação e cotação zero (os dois de uma vez)',
      { ...ACAO, lancamento: { ...COMPRA, quantidade: 1.5 }, cotacao: { data: '2026-09-17', valor: 0 } },
      ['lancamento.quantidade', 'cotacao.valor'],
    ],
    [
      'renda fixa sem tipo, taxa sem indexador e aplicação sem valor (todas as mensagens)',
      { classe: 'renda_fixa', taxa: 1.1, lancamento: { tipo: 'compra', data: '2026-09-02' } },
      ['subtipo', 'indexador', 'lancamento.valor'],
    ],
  ])('%s → 400 com detalhe de cada campo', async (_caso, corpo, campos) => {
    const res = await criar('sub-1', corpo).expect(400);
    expect(res.body.error).toMatchObject({ code: 'VALIDACAO', message: 'Confira os campos destacados.' });
    expect(Object.keys(res.body.error.details).sort()).toEqual([...campos].sort());
  });

  it('data depois de hoje → 400 no campo da operação e no da cotação', async () => {
    const res = await criar('sub-1', {
      ...ACAO,
      lancamento: { ...COMPRA, data: '2026-09-18' },
      cotacao: { data: '2026-09-18', valor: 30 },
    }).expect(400);
    expect(res.body.error.details).toEqual({
      'lancamento.data': 'A data não pode ser depois de hoje',
      'cotacao.data': 'A data não pode ser depois de hoje',
    });
  });

  it('a primeira operação é uma venda → 422 com a frase do motor', async () => {
    const res = await criar('sub-1', { ...ACAO, lancamento: { ...COMPRA, tipo: 'venda' } }).expect(422);
    expect(res.body.error).toMatchObject({
      code: 'REGRA_DE_NEGOCIO',
      message: 'Não há compra até 01/09/2026. Registre a compra antes.',
      details: { 'lancamento.data': 'Não há compra até 01/09/2026. Registre a compra antes.' },
    });
    expect((await listar('sub-1').expect(200)).body.items).toEqual([]);
  });

  it(`no limite de ${MAX_INVESTIMENTOS} investimentos → 422 com a frase do contrato`, async () => {
    for (let i = 0; i < MAX_INVESTIMENTOS; i++) {
      await repo.save(
        Investimento.criar({
          id: `seed-${i}`,
          subscriberId: 'sub-1',
          dados: { classe: 'outro', nome: `Investimento ${i}` },
          hoje: '2026-09-17',
          agora: kit.clock.now(),
        }),
      );
    }
    const res = await criar('sub-1', ACAO).expect(422);
    expect(res.body.error).toMatchObject({
      code: 'REGRA_DE_NEGOCIO',
      message: 'Você chegou no limite de 150 investimentos. Exclua um que já encerrou pra adicionar outro.',
    });
    await criar('sub-2', ACAO).expect(201);
  });

  it('JSON malformado → 400 JSON_INVALIDO', async () => {
    const res = await request(app)
      .post(URL)
      .set('Authorization', sessao('sub-1'))
      .set('Content-Type', 'application/json')
      .send('{"classe":')
      .expect(400);
    expect(res.body.error.code).toBe('JSON_INVALIDO');
  });
});

describe('PATCH /api/v1/investimentos/:id', () => {
  it('muda o que veio, limpa o null e devolve o investimento inteiro (atualizadoEm anda)', async () => {
    const { id } = await criarAcao();
    kit.clock.advance(60_000);
    const res = await alterar('sub-1', id, { codigo: ' wxyz4 ', nome: null }).expect(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body).toMatchObject({
      id,
      codigo: 'WXYZ4',
      nome: null,
      lancamentos: [{ id: 'id-2' }],
      criadoEm: '2026-09-17T12:00:00.000Z',
      atualizadoEm: '2026-09-17T12:01:00.000Z',
    });
    expect((await listar('sub-1').expect(200)).body.items[0]).toEqual(res.body);
  });

  it('em que dias rende: grava a resposta, e tirar a taxa leva ela junto', async () => {
    const conta = (await criar('sub-1', { ...CDB, subtipo: 'conta', taxa: 1, rendeEm: 'corridos' }).expect(201)).body as { id: string; rendeEm: string };
    expect(conta.rendeEm).toBe('corridos');
    expect((await alterar('sub-1', conta.id, { rendeEm: 'uteis' }).expect(200)).body.rendeEm).toBe('uteis');
    const semTaxa = await alterar('sub-1', conta.id, { indexador: null, taxa: null }).expect(200);
    expect(semTaxa.body).toMatchObject({ indexador: null, taxa: null, rendeEm: null });
  });

  it('em que dias rende: valor fora da lista, Tesouro todo dia ou sem taxa → 400 no campo', async () => {
    expect((await criar('sub-1', { ...CDB, rendeEm: 'semana' }).expect(400)).body.error.details).toEqual({ rendeEm: 'Escolha em que dias rende' });
    const tesouro = { classe: 'tesouro', subtipo: 'selic', indexador: 'selic', rendeEm: 'corridos', lancamento: CDB.lancamento };
    expect((await criar('sub-1', tesouro).expect(400)).body.error.details).toEqual({ rendeEm: 'O Tesouro rende só nos dias úteis' });
    const semTaxa = { classe: 'renda_fixa', subtipo: 'cdb', rendeEm: 'uteis', lancamento: CDB.lancamento };
    expect((await criar('sub-1', semTaxa).expect(400)).body.error.details).toEqual({ rendeEm: 'Escolha como rende antes' });
  });

  it('troca a classe dentro do mesmo modo (ação → FII)', async () => {
    const { id } = await criarAcao();
    const res = await alterar('sub-1', id, { classe: 'fii', codigo: 'ABCD11' }).expect(200);
    expect(res.body).toMatchObject({ classe: 'fii', codigo: 'ABCD11', lancamentos: [{ id: 'id-2' }] });
  });

  it('troca de modo → 422 com a frase do contrato, e nada muda', async () => {
    const { id } = await criarAcao();
    const res = await alterar('sub-1', id, { classe: 'renda_fixa', codigo: null, subtipo: 'cdb' }).expect(422);
    expect(res.body.error).toMatchObject({
      code: 'REGRA_DE_NEGOCIO',
      message: 'Não dá pra trocar Ações por Renda fixa: o jeito de registrar é outro. Crie um investimento novo.',
    });
    expect((await listar('sub-1').expect(200)).body.items[0].classe).toBe('acao');
  });

  it('operação que não cabe na classe nova (cripto com fração → ação) → 422 com a frase', async () => {
    const { body } = await criar('sub-1', {
      classe: 'cripto',
      codigo: 'ABC',
      lancamento: { tipo: 'compra', data: '2026-09-01', quantidade: 0.5, preco: 100 },
    }).expect(201);
    const res = await alterar('sub-1', body.id, { classe: 'acao' }).expect(422);
    expect(res.body.error.message).toBe(
      'Não dá pra trocar Criptomoedas por Ações: a operação de 01/09/2026 não cabe em Ações. Aqui a quantidade é um número inteiro.',
    );
  });

  it('corpo vazio (ou só chaves desconhecidas) → 400 "Informe pelo menos um campo pra alterar"', async () => {
    const { id } = await criarAcao();
    expect((await alterar('sub-1', id, {}).expect(400)).body.error.details).toEqual({
      _: 'Informe pelo menos um campo pra alterar',
    });
    await alterar('sub-1', id, { subscriberId: 'sub-2', versao: 5 }).expect(400);
  });

  it.each([
    ['classe null (a classe não se limpa)', { classe: null }, 'classe'],
    ['taxa como texto', { taxa: '1' }, 'taxa'],
    ['código limpo numa ação (regra do motor)', { codigo: null }, 'codigo'],
  ])('%s → 400 no campo', async (_caso, corpo, campo) => {
    const { id } = await criarAcao();
    const res = await alterar('sub-1', id, corpo).expect(400);
    expect(res.body.error.details).toHaveProperty(campo);
  });

  it('sem token → 401; de outra pessoa ou inexistente → 404 "Investimento não encontrado."', async () => {
    const { id } = await criarAcao();
    await request(app).patch(`${URL}/${id}`).send({ nome: 'X' }).expect(401);
    const res = await alterar('sub-2', id, { nome: 'X' }).expect(404);
    expect(res.body.error).toMatchObject({ code: 'NAO_ENCONTRADO', message: 'Investimento não encontrado.' });
    await alterar('sub-1', 'nao-existe', { nome: 'X' }).expect(404);
    expect((await listar('sub-1').expect(200)).body.items[0].nome).toBe('Empresa de teste');
  });
});

describe('DELETE /api/v1/investimentos/:id', () => {
  it('204 e some da lista, com as operações e as cotações', async () => {
    const { id } = await criarAcao();
    await definirCotacao('sub-1', id, '2026-09-10', { valor: 33 }).expect(200);
    const res = await excluir('sub-1', id).expect(204);
    expect(res.text).toBe('');
    expect((await listar('sub-1').expect(200)).body.items).toEqual([]);
  });

  it('sem token → 401; de outra pessoa → 404 e continua lá; já excluído → 404', async () => {
    const { id } = await criarAcao();
    await request(app).delete(`${URL}/${id}`).expect(401);
    await excluir('sub-2', id).expect(404);
    expect((await listar('sub-1').expect(200)).body.items).toHaveLength(1);
    await excluir('sub-1', id).expect(204);
    await excluir('sub-1', id).expect(404);
  });

  it('id longo demais → 400', async () => {
    await excluir('sub-1', 'x'.repeat(65)).expect(400);
  });
});

describe('POST /api/v1/investimentos/:id/lancamentos', () => {
  it('201 com Location da operação e o investimento inteiro, na ordem do motor (no mesmo dia: compra → venda → provento)', async () => {
    const { id } = await criarAcao();
    const provento = await registrar('sub-1', id, { tipo: 'provento', data: '2026-09-10', valor: 8.5 }).expect(201);
    expect(provento.headers.location).toBe(`${URL}/${id}/lancamentos/id-3`);
    expect(provento.headers['cache-control']).toBe('private, no-store');
    await registrar('sub-1', id, { tipo: 'venda', data: '2026-09-10', quantidade: 2, preco: 35, custos: 4.9 }).expect(201);
    const res = await registrar('sub-1', id, { tipo: 'compra', data: '2026-09-10', quantidade: 1, preco: 34 }).expect(201);

    expect(res.headers.location).toBe(`${URL}/${id}/lancamentos/id-5`);
    expect(res.body.lancamentos).toEqual([
      { id: 'id-2', tipo: 'compra', data: '2026-09-01', quantidade: 10, preco: 32.15, valor: null, custos: 4.9 },
      { id: 'id-5', tipo: 'compra', data: '2026-09-10', quantidade: 1, preco: 34, valor: null, custos: null },
      { id: 'id-4', tipo: 'venda', data: '2026-09-10', quantidade: 2, preco: 35, valor: null, custos: 4.9 },
      { id: 'id-3', tipo: 'provento', data: '2026-09-10', quantidade: null, preco: null, valor: 8.5, custos: null },
    ]);
  });

  it('venda maior que a posição → 422 com a frase do motor no campo quantidade', async () => {
    const { id } = await criarAcao();
    const res = await registrar('sub-1', id, { tipo: 'venda', data: '2026-09-15', quantidade: 11, preco: 35 }).expect(422);
    expect(res.body.error).toEqual({
      code: 'REGRA_DE_NEGOCIO',
      message: 'Em 15/09/2026 você tinha 10 e a venda é de 11.',
      details: { quantidade: 'Em 15/09/2026 você tinha 10 e a venda é de 11.' },
      requestId: expect.any(String),
    });
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect((await listar('sub-1').expect(200)).body.items[0].lancamentos).toHaveLength(1);
  });

  it.each([
    ['compra sem quantidade nem preço', { tipo: 'compra', data: '2026-09-10' }, { quantidade: 'Informe a quantidade', preco: 'Informe o preço de cada unidade' }],
    ['data depois de hoje', { ...COMPRA, data: '2026-09-18' }, { data: 'A data não pode ser depois de hoje' }],
    ['tipo fora da lista', { ...COMPRA, tipo: 'aporte' }, { tipo: 'Escolha o que aconteceu' }],
  ])('%s → 400 com as mensagens', async (_caso, corpo, detalhes) => {
    const { id } = await criarAcao();
    const res = await registrar('sub-1', id, corpo).expect(400);
    expect(res.body.error.details).toEqual(detalhes);
  });

  it('sem token → 401; investimento de outra pessoa → 404', async () => {
    const { id } = await criarAcao();
    await request(app).post(`${URL}/${id}/lancamentos`).send(COMPRA).expect(401);
    const res = await registrar('sub-2', id, COMPRA).expect(404);
    expect(res.body.error.message).toBe('Investimento não encontrado.');
  });

  it(`no limite de ${MAX_LANCAMENTOS} operações → 422`, async () => {
    const { id } = await criarAcao();
    const lido = (await repo.findById(id, 'sub-1'))!.toSnapshot();
    const compras = Array.from({ length: MAX_LANCAMENTOS }, (_, i): LancamentoProps => ({ ...lido.lancamentos[0]!, id: `c-${i}` }));
    await repo.save(Investimento.restaurar({ ...lido, lancamentos: compras }));

    const res = await registrar('sub-1', id, { tipo: 'provento', data: '2026-09-10', valor: 1 }).expect(422);
    expect(res.body.error.message).toBe('Esse investimento chegou no limite de 1.000 operações.');
  });
});

describe('PUT /api/v1/investimentos/:id/lancamentos/:lancamentoId', () => {
  it('substitui a operação inteira (o que não veio some) e devolve o investimento', async () => {
    const { id } = await criarAcao();
    const res = await substituir('sub-1', id, 'id-2', { tipo: 'compra', data: '2026-09-02', quantidade: 12, preco: 31.5 }).expect(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.lancamentos).toEqual([
      { id: 'id-2', tipo: 'compra', data: '2026-09-02', quantidade: 12, preco: 31.5, valor: null, custos: null },
    ]);
  });

  it('a troca que quebra a sequência (a compra encolhe abaixo da venda de depois) → 422', async () => {
    const { id } = await criarAcao();
    await registrar('sub-1', id, { tipo: 'venda', data: '2026-09-10', quantidade: 8, preco: 35 }).expect(201);
    const res = await substituir('sub-1', id, 'id-2', { ...COMPRA, quantidade: 5 }).expect(422);
    expect(res.body.error).toMatchObject({
      message: 'Em 10/09/2026 você tinha 5 e a venda é de 8.',
      details: { quantidade: 'Em 10/09/2026 você tinha 5 e a venda é de 8.' },
    });
  });

  it('dado inválido → 400; operação que não existe → 404 "Operação não encontrada."; de outra pessoa → 404; sem token → 401', async () => {
    const { id } = await criarAcao();
    expect((await substituir('sub-1', id, 'id-2', { ...COMPRA, preco: -1 }).expect(400)).body.error.details).toEqual({
      preco: 'O preço precisa ser maior que zero',
    });
    const res = await substituir('sub-1', id, 'nao-existe', COMPRA).expect(404);
    expect(res.body.error.message).toBe('Operação não encontrada.');
    expect((await substituir('sub-2', id, 'id-2', COMPRA).expect(404)).body.error.message).toBe('Investimento não encontrado.');
    await request(app).put(`${URL}/${id}/lancamentos/id-2`).send(COMPRA).expect(401);
  });
});

describe('DELETE /api/v1/investimentos/:id/lancamentos/:lancamentoId', () => {
  it('200 com o investimento inteiro, sem a operação', async () => {
    const { id } = await criarAcao();
    await registrar('sub-1', id, { tipo: 'provento', data: '2026-09-10', valor: 8.5 }).expect(201);
    const res = await apagarOperacao('sub-1', id, 'id-3').expect(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.lancamentos.map((l: { id: string }) => l.id)).toEqual(['id-2']);
  });

  it('a compra que sustenta uma venda de depois → 422 "Não dá pra apagar essa operação. …"', async () => {
    const { id } = await criarAcao();
    await registrar('sub-1', id, { tipo: 'venda', data: '2026-09-10', quantidade: 2, preco: 35 }).expect(201);
    const res = await apagarOperacao('sub-1', id, 'id-2').expect(422);
    expect(res.body.error).toMatchObject({
      code: 'REGRA_DE_NEGOCIO',
      message: 'Não dá pra apagar essa operação. Não há compra até 10/09/2026. Registre a compra antes.',
    });
    expect((await listar('sub-1').expect(200)).body.items[0].lancamentos).toHaveLength(2);
  });

  it('operação que não existe → 404; de outra pessoa → 404; sem token → 401; id longo demais → 400', async () => {
    const { id } = await criarAcao();
    expect((await apagarOperacao('sub-1', id, 'nao-existe').expect(404)).body.error.message).toBe('Operação não encontrada.');
    await apagarOperacao('sub-2', id, 'id-2').expect(404);
    await request(app).delete(`${URL}/${id}/lancamentos/id-2`).expect(401);
    await apagarOperacao('sub-1', id, 'x'.repeat(65)).expect(400);
  });
});

describe('PUT /api/v1/investimentos/:id/cotacoes/:data', () => {
  it('cria ou troca a cotação daquele dia; devolve as cotações por data', async () => {
    const { id } = await criarAcao();
    await definirCotacao('sub-1', id, '2026-09-15', { valor: 34 }).expect(200);
    await definirCotacao('sub-1', id, '2026-09-10', { valor: 33 }).expect(200);
    const res = await definirCotacao('sub-1', id, '2026-09-15', { valor: 34.5 }).expect(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.cotacoes).toEqual([
      { data: '2026-09-10', valor: 33 },
      { data: '2026-09-15', valor: 34.5 },
    ]);
  });

  it('modo valor: o saldo pode ser zero (resgatou tudo)', async () => {
    const { body } = await criar('sub-1', CDB).expect(201);
    const res = await definirCotacao('sub-1', body.id, '2026-09-17', { valor: 0 }).expect(200);
    expect(res.body.cotacoes).toEqual([{ data: '2026-09-17', valor: 0 }]);
  });

  it.each([
    ['data fora do formato no caminho', '17-09-2026', { valor: 30 }, { data: 'Data inválida' }],
    ['dia que não existe', '2026-02-30', { valor: 30 }, { data: 'Data inválida' }],
    ['data depois de hoje', '2026-09-18', { valor: 30 }, { data: 'A data não pode ser depois de hoje' }],
    ['preço zero numa ação', '2026-09-10', { valor: 0 }, { valor: 'O preço precisa ser maior que zero' }],
    ['valor como texto', '2026-09-10', { valor: '30' }, { valor: 'Informe o valor como número' }],
  ])('%s → 400', async (_caso, data, corpo, detalhes) => {
    const { id } = await criarAcao();
    const res = await definirCotacao('sub-1', id, data, corpo).expect(400);
    expect(res.body.error).toMatchObject({ code: 'VALIDACAO', details: detalhes });
  });

  it('de outra pessoa → 404; sem token → 401', async () => {
    const { id } = await criarAcao();
    await definirCotacao('sub-2', id, '2026-09-10', { valor: 30 }).expect(404);
    await request(app).put(`${URL}/${id}/cotacoes/2026-09-10`).send({ valor: 30 }).expect(401);
  });

  it(`no limite de ${MAX_COTACOES} cotações, dia novo → 422`, async () => {
    const { id } = await criarAcao();
    const lido = (await repo.findById(id, 'sub-1'))!.toSnapshot();
    const dias = Array.from({ length: MAX_COTACOES }, (_, i) => new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10));
    await repo.save(Investimento.restaurar({ ...lido, cotacoes: dias.map((data) => ({ data, valor: 30 })) }));

    const res = await definirCotacao('sub-1', id, '2026-09-17', { valor: 35 }).expect(422);
    expect(res.body.error.message).toBe('Esse investimento chegou no limite de 1.000 cotações. Apague uma antiga pra registrar outra.');
    await definirCotacao('sub-1', id, dias[0]!, { valor: 31 }).expect(200);
  });
});

describe('DELETE /api/v1/investimentos/:id/cotacoes/:data', () => {
  it('200 com o investimento inteiro, sem a cotação daquele dia', async () => {
    const { id } = await criarAcao();
    await definirCotacao('sub-1', id, '2026-09-10', { valor: 33 }).expect(200);
    const res = await apagarCotacao('sub-1', id, '2026-09-10').expect(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.cotacoes).toEqual([]);
  });

  it('dia sem cotação → 404 "Cotação não encontrada."; data fora do formato → 400; de outra pessoa → 404; sem token → 401', async () => {
    const { id } = await criarAcao();
    expect((await apagarCotacao('sub-1', id, '2026-09-10').expect(404)).body.error.message).toBe('Cotação não encontrada.');
    expect((await apagarCotacao('sub-1', id, 'ontem').expect(400)).body.error.details).toEqual({ data: 'Data inválida' });
    await definirCotacao('sub-1', id, '2026-09-10', { valor: 33 }).expect(200);
    await apagarCotacao('sub-2', id, '2026-09-10').expect(404);
    await request(app).delete(`${URL}/${id}/cotacoes/2026-09-10`).expect(401);
  });
});

describe('outra aba gravou o mesmo investimento no meio do pedido', () => {
  it.each([
    ['PATCH /investimentos/:id', (id: string) => alterar('sub-1', id, { nome: 'Desta aba' })],
    ['POST /investimentos/:id/lancamentos', (id: string) => registrar('sub-1', id, { tipo: 'provento', data: '2026-09-10', valor: 1 })],
    ['PUT /investimentos/:id/lancamentos/:lancamentoId', (id: string) => substituir('sub-1', id, 'id-2', { ...COMPRA, quantidade: 12 })],
    ['DELETE /investimentos/:id/lancamentos/:lancamentoId', (id: string) => apagarOperacao('sub-1', id, 'id-3')],
    ['PUT /investimentos/:id/cotacoes/:data', (id: string) => definirCotacao('sub-1', id, '2026-09-15', { valor: 34 })],
    ['DELETE /investimentos/:id/cotacoes/:data', (id: string) => apagarCotacao('sub-1', id, '2026-09-10')],
  ])('%s → 409 CONFLITO, e a gravação da outra aba é a que fica', async (_rota, pedido) => {
    const { id } = await criarAcao();
    // o que as rotas de apagar vão tentar apagar: o provento id-3 e a cotação de 10/09
    await registrar('sub-1', id, { tipo: 'provento', data: '2026-09-09', valor: 2 }).expect(201);
    await definirCotacao('sub-1', id, '2026-09-10', { valor: 33 }).expect(200);
    const antes = (await listar('sub-1').expect(200)).body.items[0];

    repo.armada = true;
    const res = await pedido(id).expect(409);
    expect(res.body.error).toMatchObject({ code: 'CONFLITO', message: MUDOU });
    expect(res.headers['cache-control']).toBe('private, no-store');

    // só a cotação de 16/09 que a outra aba gravou entrou; nada deste pedido
    const depois = (await listar('sub-1').expect(200)).body.items[0];
    expect(depois.lancamentos).toEqual(antes.lancamentos);
    expect(depois.cotacoes).toEqual([...antes.cotacoes, { data: '2026-09-16', valor: 30 }]);
  });
});

it('nenhum erro inesperado (500) aconteceu em nenhum fluxo deste arquivo', () => {
  expect(errosInesperados).toEqual([]);
});
