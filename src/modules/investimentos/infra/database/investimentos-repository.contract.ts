import { beforeEach, describe, expect, it } from 'vitest';
import { ConflictError } from '../../../../shared/domain/errors';
import { Investimento, type InvestimentoProps } from '../../domain/investimento';
import {
  INVESTIMENTO_ID_EM_USO,
  INVESTIMENTO_MUDOU,
  type InvestimentosRepository,
} from '../../domain/investimentos-repository';

/*
  Contrato de InvestimentosRepository: o mesmo comportamento pra qualquer
  implementação. Roda contra a versão em memória
  (in-memory-investimentos-repository.test.ts) e contra a do Prisma num
  Postgres de verdade (*.integration.test.ts).

  Não é um arquivo .test.ts: é uma função que cada implementação chama.

  O que NÃO está aqui: duas gravações AO MESMO TEMPO. O PGlite é uma sessão só
  e não reproduz a corrida; o compare-and-set é provado com duas cópias lidas
  na mesma versão e gravadas uma depois da outra — é o mesmo WHERE que o
  Postgres reavalia quando a segunda espera a primeira.
*/

export interface InvestimentosRepositoryHarness {
  repo: InvestimentosRepository;
  /** cria um subscriber válido (no Prisma, a FK exige que ele exista) e devolve o id */
  criarSubscriber(): Promise<string>;
}

const agora = new Date('2026-11-26T12:00:00.000Z');
const minutos = (n: number) => new Date(agora.getTime() + n * 60_000);
/** o "hoje" dos investimentos de teste: as datas vão até o último dia do ano */
const HOJE = '2026-12-31';
let sequencia = 0;
// ids em ordem crescente e no formato de UUID: a ordem de texto é a mesma no Postgres e no JS
const novoId = () => `00000000-0000-4000-8000-${String(++sequencia).padStart(12, '0')}`;

export function describeInvestimentosRepositoryContract(
  nome: string,
  setup: () => Promise<InvestimentosRepositoryHarness>,
) {
  describe(`InvestimentosRepository — ${nome}`, () => {
    let h: InvestimentosRepositoryHarness;

    beforeEach(async () => {
      h = await setup();
    });

    /** uma ação com uma compra: o caso mais comum */
    const acao = (subscriberId: string, extra: { id?: string; criadoEm?: Date; lancamentoId?: string } = {}) =>
      Investimento.criar({
        id: extra.id ?? novoId(),
        subscriberId,
        dados: { classe: 'acao', codigo: 'ABCD3' },
        lancamento: {
          id: extra.lancamentoId ?? novoId(),
          dados: { tipo: 'compra', data: '2026-01-02', quantidade: 10, preco: 32.15, custos: 4.9 },
        },
        hoje: HOJE,
        agora: extra.criadoEm ?? agora,
      });

    /** o snapshot como volta do banco depois de N gravações: a versão é a única diferença */
    const gravado = (investimento: Investimento, versao = 1) => ({ ...investimento.toSnapshot(), versao });

    const ids = async (subscriberId: string) => (await h.repo.listBySubscriber(subscriberId)).map((i) => i.id);

    it('pessoa sem investimentos: lista vazia e contagem zero', async () => {
      const sub = await h.criarSubscriber();
      expect(await h.repo.listBySubscriber(sub)).toEqual([]);
      expect(await h.repo.countBySubscriber(sub)).toBe(0);
    });

    it('round-trip: todos os campos voltam iguais, frações de cripto, taxa, centavos e datas inclusive', async () => {
      const sub = await h.criarSubscriber();
      const cripto = Investimento.criar({
        id: novoId(),
        subscriberId: sub,
        dados: { classe: 'cripto', codigo: 'abc', nome: 'Moeda de teste' },
        lancamento: {
          id: novoId(),
          dados: { tipo: 'compra', data: '2026-01-01', quantidade: 0.00012345, preco: 0.00001234, custos: 0.01 },
        },
        cotacao: { data: '2026-12-31', valor: 0.00001234 },
        hoje: HOJE,
        agora,
      });
      cripto.registrarLancamento(novoId(), { tipo: 'provento', data: '2026-12-31', valor: 19.99 }, HOJE, minutos(1));
      cripto.definirCotacao('2026-01-01', 1234.56789012, HOJE, minutos(2));

      const cdb = Investimento.criar({
        id: novoId(),
        subscriberId: sub,
        dados: {
          classe: 'renda_fixa',
          nome: 'Reserva',
          subtipo: 'cdb',
          emissor: 'Emissor de teste',
          indexador: 'cdi',
          taxa: 1.105,
          rendeEm: 'corridos',
          vencimento: '2026-12-31',
        },
        lancamento: { id: novoId(), dados: { tipo: 'compra', data: '2026-01-01', valor: 19.99, custos: 0 } },
        cotacao: { data: '2026-12-31', valor: 1000.01 },
        hoje: HOJE,
        agora: minutos(5),
      });

      await h.repo.save(cripto);
      await h.repo.save(cdb);

      expect((await h.repo.findById(cripto.id, sub))?.toSnapshot()).toEqual(gravado(cripto));
      expect((await h.repo.findById(cdb.id, sub))?.toSnapshot()).toEqual(gravado(cdb));
      expect((await h.repo.listBySubscriber(sub)).map((i) => i.toSnapshot())).toEqual([gravado(cripto), gravado(cdb)]);

      // os números que o ponto flutuante e o Decimal do banco mais estragariam
      const lido = await h.repo.findById(cripto.id, sub);
      expect(lido?.codigo).toBe('ABC');
      expect(lido?.lancamentos[0]).toMatchObject({ data: '2026-01-01', quantidade: 0.00012345, preco: 0.00001234, custos: 0.01 });
      expect(lido?.lancamentos[1]).toMatchObject({ data: '2026-12-31', valor: 19.99 });
      expect(lido?.cotacoes).toEqual([
        { data: '2026-01-01', valor: 1234.56789012 },
        { data: '2026-12-31', valor: 0.00001234 },
      ]);
      const rendaFixa = await h.repo.findById(cdb.id, sub);
      expect(rendaFixa?.taxa).toBe(1.105);
      expect(rendaFixa?.rendeEm).toBe('corridos');
      // o que não respondeu volta sem a chave (dias úteis)
      expect('rendeEm' in (lido?.toSnapshot() ?? {})).toBe(false);
      expect(rendaFixa?.vencimento).toBe('2026-12-31');
      expect(rendaFixa?.lancamentos[0]).toMatchObject({ data: '2026-01-01', valor: 19.99, custos: 0 });
    });

    it('opcional ausente volta AUSENTE — coluna nula não vira null nem 0 no domínio', async () => {
      const sub = await h.criarSubscriber();
      const cofrinho = Investimento.criar({
        id: novoId(),
        subscriberId: sub,
        dados: { classe: 'outro', nome: 'Cofrinho' },
        lancamento: { id: novoId(), dados: { tipo: 'compra', data: '2026-03-01', valor: 50 } },
        hoje: HOJE,
        agora,
      });
      await h.repo.save(cofrinho);

      const snap = (await h.repo.findById(cofrinho.id, sub))!.toSnapshot();
      expect(snap).toEqual(gravado(cofrinho));
      expect(Object.keys(snap).sort()).toEqual(
        ['atualizadoEm', 'classe', 'cotacoes', 'criadoEm', 'id', 'lancamentos', 'nome', 'subscriberId', 'versao'].sort(),
      );
      expect(Object.keys(snap.lancamentos[0]!).sort()).toEqual(['criadoEm', 'data', 'id', 'tipo', 'valor']);
    });

    it('limpar um opcional numa alteração apaga o que estava gravado', async () => {
      const sub = await h.criarSubscriber();
      const fundo = Investimento.criar({
        id: novoId(),
        subscriberId: sub,
        dados: { classe: 'fundo', nome: 'Fundo da empresa', subtipo: 'multimercado' },
        hoje: HOJE,
        agora,
      });
      await h.repo.save(fundo);

      const lido = (await h.repo.findById(fundo.id, sub))!;
      lido.alterar({ subtipo: null, nome: 'Fundo antigo' }, HOJE, minutos(1));
      await h.repo.save(lido);

      const relido = (await h.repo.findById(fundo.id, sub))!;
      expect(relido.toSnapshot()).toEqual(gravado(lido, 2));
      expect('subtipo' in relido.toSnapshot()).toBe(false);
    });

    it('lista na ordem de criação: criadoEm crescente; no empate, id crescente', async () => {
      const sub = await h.criarSubscriber();
      const [id1, id2, id3] = [novoId(), novoId(), novoId()];
      // gravados fora de ordem de propósito
      await h.repo.save(acao(sub, { id: id3, criadoEm: minutos(5) }));
      await h.repo.save(acao(sub, { id: id2, criadoEm: minutos(1) }));
      await h.repo.save(acao(sub, { id: id1, criadoEm: minutos(5) }));
      const antigo = acao(sub, { criadoEm: minutos(-10) });
      await h.repo.save(antigo);

      expect(await ids(sub)).toEqual([antigo.id, id2, id1, id3]);
    });

    it('operações na ordem do motor: data; no mesmo dia compra → venda → provento; depois id. Cotações por data', async () => {
      const sub = await h.criarSubscriber();
      const base = acao(sub).toSnapshot();
      // ids em ordem OPOSTA à do dia: o tipo vence o id, e o id só desempata compras do mesmo dia
      const [provento, venda, compraA, compraB] = [novoId(), novoId(), novoId(), novoId()];
      const embaralhado: InvestimentoProps = {
        ...base,
        lancamentos: [
          { id: provento, tipo: 'provento', data: '2026-02-01', valor: 5, criadoEm: agora },
          { id: compraB, tipo: 'compra', data: '2026-02-01', quantidade: 1, preco: 39, criadoEm: agora },
          { id: venda, tipo: 'venda', data: '2026-02-01', quantidade: 2, preco: 40, criadoEm: agora },
          { id: compraA, tipo: 'compra', data: '2026-02-01', quantidade: 1, preco: 38, criadoEm: agora },
          ...base.lancamentos,
        ],
        cotacoes: [
          { data: '2026-03-01', valor: 41 },
          { data: '2026-01-15', valor: 33 },
          { data: '2026-02-01', valor: 39.5 },
        ],
      };
      // restaurar não ordena nem valida: é o repositório que tem que devolver na ordem
      await h.repo.save(Investimento.restaurar(embaralhado));

      const esperado = [base.lancamentos[0]!.id, compraA, compraB, venda, provento];
      const lido = (await h.repo.findById(base.id, sub))!;
      expect(lido.lancamentos.map((l) => l.id)).toEqual(esperado);
      expect(lido.cotacoes.map((c) => c.data)).toEqual(['2026-01-15', '2026-02-01', '2026-03-01']);
      const [listado] = await h.repo.listBySubscriber(sub);
      expect(listado!.lancamentos.map((l) => l.id)).toEqual(esperado);
      expect(listado!.cotacoes.map((c) => c.data)).toEqual(['2026-01-15', '2026-02-01', '2026-03-01']);
    });

    it('escopo: investimento de outra pessoa nunca aparece em list, find nem count', async () => {
      const [a, b] = [await h.criarSubscriber(), await h.criarSubscriber()];
      const deA = acao(a);
      const deB = acao(b);
      await h.repo.save(deA);
      await h.repo.save(deB);

      expect(await ids(a)).toEqual([deA.id]);
      expect(await h.repo.countBySubscriber(a)).toBe(1);
      expect(await h.repo.findById(deB.id, a)).toBeNull();
      expect(await h.repo.findById(deA.id, a)).not.toBeNull();
      expect(await h.repo.findById(novoId(), a)).toBeNull();
    });

    it('compare-and-set: duas cópias lidas na mesma versão — a primeira grava, a segunda é ConflictError e não muda nada', async () => {
      const sub = await h.criarSubscriber();
      const original = acao(sub);
      await h.repo.save(original);

      const aba1 = (await h.repo.findById(original.id, sub))!;
      const aba2 = (await h.repo.findById(original.id, sub))!;
      expect([aba1.versao, aba2.versao]).toEqual([1, 1]);

      aba1.alterar({ nome: 'Aba 1' }, HOJE, minutos(1));
      aba2.registrarLancamento(novoId(), { tipo: 'provento', data: '2026-03-01', valor: 1 }, HOJE, minutos(2));
      await h.repo.save(aba1);

      const segunda = h.repo.save(aba2);
      await expect(segunda).rejects.toBeInstanceOf(ConflictError);
      await expect(segunda).rejects.toThrow(INVESTIMENTO_MUDOU);

      // a primeira venceu, inteira; da segunda, nada (nem a operação nova)
      expect((await h.repo.findById(original.id, sub))?.toSnapshot()).toEqual(gravado(aba1, 2));
    });

    it('save não muda a entidade: a versão continua a lida, e a mesma cópia não grava duas vezes', async () => {
      const sub = await h.criarSubscriber();
      const investimento = acao(sub);
      await h.repo.save(investimento);
      expect(investimento.versao).toBe(0);

      investimento.alterar({ nome: 'De novo' }, HOJE, minutos(1));
      await expect(h.repo.save(investimento)).rejects.toThrow(new ConflictError(INVESTIMENTO_MUDOU));
      expect((await h.repo.findById(investimento.id, sub))?.nome).toBeUndefined();
    });

    it('lido e apagado no meio (outra aba excluiu): gravar não ressuscita — ConflictError', async () => {
      const sub = await h.criarSubscriber();
      const investimento = acao(sub);
      await h.repo.save(investimento);

      const aberto = (await h.repo.findById(investimento.id, sub))!;
      await h.repo.delete(investimento.id, sub);
      aberto.alterar({ nome: 'Editado depois de apagado' }, HOJE, minutos(1));

      await expect(h.repo.save(aberto)).rejects.toThrow(new ConflictError(INVESTIMENTO_MUDOU));
      expect(await h.repo.findById(investimento.id, sub)).toBeNull();
      expect(await h.repo.countBySubscriber(sub)).toBe(0);
    });

    it('save com o id de um investimento de outra pessoa → ConflictError e o dela fica intacto', async () => {
      const [a, b] = [await h.criarSubscriber(), await h.criarSubscriber()];
      const deA = acao(a);
      await h.repo.save(deA);

      const intruso = acao(b, { id: deA.id });
      await expect(h.repo.save(intruso)).rejects.toThrow(new ConflictError(INVESTIMENTO_ID_EM_USO));
      // uma cópia lida do de A com o dono trocado também não passa
      const comOutroDono = Investimento.restaurar({ ...(await h.repo.findById(deA.id, a))!.toSnapshot(), subscriberId: b });
      await expect(h.repo.save(comOutroDono)).rejects.toThrow(new ConflictError(INVESTIMENTO_ID_EM_USO));

      expect((await h.repo.findById(deA.id, a))?.toSnapshot()).toEqual(gravado(deA));
      expect(await h.repo.countBySubscriber(b)).toBe(0);
    });

    it('id de operação que já existe em outro investimento → ConflictError e nada é gravado', async () => {
      const sub = await h.criarSubscriber();
      const primeiro = acao(sub);
      await h.repo.save(primeiro);

      const segundo = acao(sub, { lancamentoId: primeiro.lancamentos[0]!.id });
      await expect(h.repo.save(segundo)).rejects.toThrow(new ConflictError(INVESTIMENTO_ID_EM_USO));
      expect(await ids(sub)).toEqual([primeiro.id]);
    });

    it('save regrava as listas inteiras: a operação e a cotação que saíram do agregado saem do banco', async () => {
      const sub = await h.criarSubscriber();
      const investimento = acao(sub);
      investimento.registrarLancamento(novoId(), { tipo: 'provento', data: '2026-02-10', valor: 3.5 }, HOJE, agora);
      investimento.definirCotacao('2026-02-10', 35, HOJE, agora);
      investimento.definirCotacao('2026-03-10', 36, HOJE, agora);
      await h.repo.save(investimento);

      const lido = (await h.repo.findById(investimento.id, sub))!;
      const provento = lido.lancamentos.find((l) => l.tipo === 'provento')!;
      lido.removerLancamento(provento.id, minutos(1));
      lido.removerCotacao('2026-02-10', minutos(1));
      lido.definirCotacao('2026-03-10', 37.25, HOJE, minutos(1));
      lido.registrarLancamento(novoId(), { tipo: 'venda', data: '2026-03-10', quantidade: 4, preco: 37.25 }, HOJE, minutos(1));
      await h.repo.save(lido);

      const relido = (await h.repo.findById(investimento.id, sub))!;
      expect(relido.toSnapshot()).toEqual(gravado(lido, 2));
      expect(relido.lancamentos.map((l) => l.tipo)).toEqual(['compra', 'venda']);
      expect(relido.cotacoes).toEqual([{ data: '2026-03-10', valor: 37.25 }]);
    });

    it('delete é escopado pelo dono, idempotente, e leva as operações e as cotações junto', async () => {
      const [a, b] = [await h.criarSubscriber(), await h.criarSubscriber()];
      const deA = acao(a);
      deA.definirCotacao('2026-02-01', 30, HOJE, agora);
      await h.repo.save(deA);

      await expect(h.repo.delete(deA.id, b)).resolves.toBeUndefined();
      expect(await h.repo.findById(deA.id, a)).not.toBeNull();

      await h.repo.delete(deA.id, a);
      expect(await h.repo.findById(deA.id, a)).toBeNull();
      await expect(h.repo.delete(deA.id, a)).resolves.toBeUndefined();
      await expect(h.repo.delete(novoId(), a)).resolves.toBeUndefined();

      // a operação foi junto: o id dela volta a ficar livre (no banco, é a chave primária)
      const reaproveita = acao(a, { lancamentoId: deA.lancamentos[0]!.id });
      await h.repo.save(reaproveita);
      expect(await ids(a)).toEqual([reaproveita.id]);
    });

    it('deleteAllBySubscriber apaga só os daquela pessoa', async () => {
      const [a, b] = [await h.criarSubscriber(), await h.criarSubscriber()];
      await h.repo.save(acao(a));
      await h.repo.save(acao(a));
      const deB = acao(b);
      await h.repo.save(deB);

      await h.repo.deleteAllBySubscriber(a);
      expect(await h.repo.countBySubscriber(a)).toBe(0);
      expect((await h.repo.listBySubscriber(b)).map((i) => i.toSnapshot())).toEqual([gravado(deB)]);
      await expect(h.repo.deleteAllBySubscriber(a)).resolves.toBeUndefined();
    });

    it('mutar a entidade sem save não altera o que está gravado; o que sai do repositório é cópia', async () => {
      const sub = await h.criarSubscriber();
      const investimento = acao(sub);
      await h.repo.save(investimento);

      investimento.alterar({ nome: 'Não salvo' }, HOJE, minutos(1));
      investimento.definirCotacao('2026-05-05', 99, HOJE, minutos(1));
      const lido = (await h.repo.findById(investimento.id, sub))!;
      expect(lido.nome).toBeUndefined();
      expect(lido.cotacoes).toEqual([]);

      lido.registrarLancamento(novoId(), { tipo: 'provento', data: '2026-06-01', valor: 2 }, HOJE, minutos(2));
      expect((await h.repo.findById(investimento.id, sub))!.lancamentos).toHaveLength(1);
    });
  });
}
