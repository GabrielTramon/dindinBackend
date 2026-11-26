import { beforeEach, describe, expect, it } from 'vitest';
import { BusinessRuleError, ConflictError, NotFoundError, ValidationError } from '../../../shared/domain/errors';
import {
  FixedClock,
  InMemoryTransactionManager,
  SequentialIdGenerator,
} from '../../../shared/infra/in-memory/doubles';
import { Investimento, MAX_INVESTIMENTOS } from '../domain/investimento';
import { INVESTIMENTO_MUDOU } from '../domain/investimentos-repository';
import { InMemoryInvestimentosRepository } from '../infra/database/in-memory-investimentos-repository';
import { AlterarInvestimentoUseCase } from './alterar-investimento.use-case';
import { CriarInvestimentoUseCase, LIMITE_DE_INVESTIMENTOS, type CriarInvestimentoInput } from './criar-investimento.use-case';
import { DefinirCotacaoUseCase } from './definir-cotacao.use-case';
import { ExcluirInvestimentoUseCase } from './excluir-investimento.use-case';
import { ListarInvestimentosUseCase } from './listar-investimentos.use-case';
import { RegistrarLancamentoUseCase } from './registrar-lancamento.use-case';
import { RemoverCotacaoUseCase } from './remover-cotacao.use-case';
import { RemoverLancamentoUseCase } from './remover-lancamento.use-case';
import { SubstituirLancamentoUseCase } from './substituir-lancamento.use-case';

/**
 * Outra aba grava o mesmo investimento logo depois que o caso de uso o leu:
 * é a corrida que o compare-and-set segura. Conta as gravações do caso de uso
 * (a da outra aba fica de fora) pra provar que ninguém tenta de novo sozinho.
 */
class OutraAbaNoMeio extends InMemoryInvestimentosRepository {
  armada = false;
  gravacoes = 0;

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

  override async save(investimento: Investimento): Promise<void> {
    this.gravacoes++;
    return super.save(investimento);
  }
}

let repo: OutraAbaNoMeio;
let clock: FixedClock;
let criar: CriarInvestimentoUseCase;
let alterar: AlterarInvestimentoUseCase;
let excluir: ExcluirInvestimentoUseCase;
let listar: ListarInvestimentosUseCase;
let registrar: RegistrarLancamentoUseCase;
let substituir: SubstituirLancamentoUseCase;
let removerLancamento: RemoverLancamentoUseCase;
let definirCotacao: DefinirCotacaoUseCase;
let removerCotacao: RemoverCotacaoUseCase;

beforeEach(() => {
  repo = new OutraAbaNoMeio();
  // 12h UTC de 17/09: o "hoje" de São Paulo é 2026-09-17
  clock = new FixedClock('2026-09-17T12:00:00.000Z');
  const ids = new SequentialIdGenerator('id');
  const transactions = new InMemoryTransactionManager();
  criar = new CriarInvestimentoUseCase(repo, transactions, ids, clock);
  alterar = new AlterarInvestimentoUseCase(repo, transactions, clock);
  excluir = new ExcluirInvestimentoUseCase(repo);
  listar = new ListarInvestimentosUseCase(repo);
  registrar = new RegistrarLancamentoUseCase(repo, transactions, ids, clock);
  substituir = new SubstituirLancamentoUseCase(repo, transactions, clock);
  removerLancamento = new RemoverLancamentoUseCase(repo, transactions, clock);
  definirCotacao = new DefinirCotacaoUseCase(repo, transactions, clock);
  removerCotacao = new RemoverCotacaoUseCase(repo, transactions, clock);
});

const ACAO: Omit<CriarInvestimentoInput, 'subscriberId'> = {
  classe: 'acao',
  codigo: 'ABCD3',
  lancamento: { tipo: 'compra', data: '2026-09-01', quantidade: 10, preco: 32.15, custos: 4.9 },
};

const criarAcao = (subscriberId = 'sub-1') => criar.execute({ subscriberId, ...ACAO });

/** o que está gravado agora, como o próximo pedido vai ler */
const gravado = async (id: string, subscriberId = 'sub-1') => (await repo.findById(id, subscriberId))?.toSnapshot();

describe('CriarInvestimentoUseCase', () => {
  it('ids do gerador (o investimento, depois a primeira operação), a hora do relógio, e grava na versão 1', async () => {
    const investimento = await criar.execute({
      subscriberId: 'sub-1',
      ...ACAO,
      cotacao: { data: '2026-09-17', valor: 35.2 },
    });
    expect(investimento.toSnapshot()).toEqual({
      id: 'id-1',
      subscriberId: 'sub-1',
      classe: 'acao',
      codigo: 'ABCD3',
      lancamentos: [
        { id: 'id-2', tipo: 'compra', data: '2026-09-01', quantidade: 10, preco: 32.15, custos: 4.9, criadoEm: clock.now() },
      ],
      cotacoes: [{ data: '2026-09-17', valor: 35.2 }],
      versao: 0,
      criadoEm: clock.now(),
      atualizadoEm: clock.now(),
    });
    expect(await gravado('id-1')).toEqual({ ...investimento.toSnapshot(), versao: 1 });
  });

  it('"hoje" é o dia em São Paulo: às 23h30 de lá (02h30 UTC do dia seguinte) a compra de hoje vale e a de amanhã não', async () => {
    clock.set('2026-09-18T02:30:00.000Z');
    const deHoje = { ...ACAO, lancamento: { ...ACAO.lancamento!, data: '2026-09-17' } };
    await expect(criar.execute({ subscriberId: 'sub-1', ...deHoje })).resolves.toBeInstanceOf(Investimento);

    const deAmanha = { ...ACAO, lancamento: { ...ACAO.lancamento!, data: '2026-09-18' } };
    await expect(criar.execute({ subscriberId: 'sub-1', ...deAmanha })).rejects.toMatchObject({
      details: { 'lancamento.data': 'A data não pode ser depois de hoje' },
    });
  });

  it(`valida antes de contar: no limite de ${MAX_INVESTIMENTOS}, campo errado é 400; certo é 422, contando só os da pessoa`, async () => {
    for (let i = 0; i < MAX_INVESTIMENTOS; i++) await criarAcao();

    await expect(criar.execute({ subscriberId: 'sub-1', classe: 'acao' })).rejects.toBeInstanceOf(ValidationError);
    await expect(criarAcao()).rejects.toThrow(new BusinessRuleError(LIMITE_DE_INVESTIMENTOS));
    expect(LIMITE_DE_INVESTIMENTOS).toBe(
      'Você chegou no limite de 150 investimentos. Exclua um que já encerrou pra adicionar outro.',
    );
    expect(await repo.countBySubscriber('sub-1')).toBe(MAX_INVESTIMENTOS);
    await expect(criarAcao('sub-2')).resolves.toBeInstanceOf(Investimento);
  });

  it('a primeira operação que não fecha (venda sem compra) → 422 e nada é gravado', async () => {
    await expect(
      criar.execute({ subscriberId: 'sub-1', ...ACAO, lancamento: { ...ACAO.lancamento!, tipo: 'venda' } }),
    ).rejects.toBeInstanceOf(BusinessRuleError);
    expect(await repo.countBySubscriber('sub-1')).toBe(0);
  });
});

describe('ListarInvestimentosUseCase', () => {
  it('só os da pessoa, na ordem em que foram criados', async () => {
    const primeiro = await criarAcao();
    clock.advance(1_000);
    await criarAcao('sub-2');
    clock.advance(1_000);
    const segundo = await criarAcao();
    expect((await listar.execute({ subscriberId: 'sub-1' })).map((i) => i.id)).toEqual([primeiro.id, segundo.id]);
  });
});

describe('AlterarInvestimentoUseCase', () => {
  it('muda o que veio, limpa o null, grava (versão sobe) e devolve o investimento novo', async () => {
    const { id } = await criar.execute({ subscriberId: 'sub-1', ...ACAO, nome: 'Empresa de teste' });
    clock.advance(60_000);
    const alterado = await alterar.execute({ subscriberId: 'sub-1', investimentoId: id, codigo: 'wxyz4', nome: null });

    expect(alterado.toSnapshot()).toMatchObject({ codigo: 'WXYZ4', atualizadoEm: clock.now() });
    expect(alterado.nome).toBeUndefined();
    expect(await gravado(id)).toEqual({ ...alterado.toSnapshot(), versao: 2 });
  });

  it('de outra pessoa ou inexistente → NotFound "Investimento não encontrado.", e nada muda', async () => {
    const investimento = await criarAcao();
    await expect(alterar.execute({ subscriberId: 'sub-2', investimentoId: investimento.id, nome: 'X' })).rejects.toThrow(
      new NotFoundError('Investimento não encontrado.'),
    );
    await expect(alterar.execute({ subscriberId: 'sub-1', investimentoId: 'nao-existe', nome: 'X' })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect((await gravado(investimento.id))?.nome).toBeUndefined();
  });

  it('dado inválido → ValidationError e o gravado continua igual', async () => {
    const investimento = await criarAcao();
    const antes = await gravado(investimento.id);
    await expect(
      alterar.execute({ subscriberId: 'sub-1', investimentoId: investimento.id, codigo: null }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(await gravado(investimento.id)).toEqual(antes);
  });

  it('outra aba gravou no meio → ConflictError (409), sem tentar de novo sozinho, e a da outra aba fica', async () => {
    const investimento = await criarAcao();
    repo.gravacoes = 0;
    repo.armada = true;

    await expect(
      alterar.execute({ subscriberId: 'sub-1', investimentoId: investimento.id, nome: 'Desta aba' }),
    ).rejects.toThrow(new ConflictError(INVESTIMENTO_MUDOU));
    expect(repo.gravacoes).toBe(1);
    expect(await gravado(investimento.id)).toMatchObject({ versao: 2, cotacoes: [{ data: '2026-09-16', valor: 30 }] });
    expect((await gravado(investimento.id))?.nome).toBeUndefined();
  });
});

describe('ExcluirInvestimentoUseCase', () => {
  it('exclui o da pessoa; de outra pessoa ou inexistente → NotFound, e continua lá', async () => {
    const investimento = await criarAcao();
    await expect(excluir.execute({ subscriberId: 'sub-2', investimentoId: investimento.id })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(await gravado(investimento.id)).toBeDefined();

    await excluir.execute({ subscriberId: 'sub-1', investimentoId: investimento.id });
    expect(await gravado(investimento.id)).toBeUndefined();
    await expect(excluir.execute({ subscriberId: 'sub-1', investimentoId: investimento.id })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

describe('RegistrarLancamentoUseCase', () => {
  it('devolve o investimento inteiro e o id da operação nova (do gerador), e grava', async () => {
    const investimento = await criarAcao();
    clock.advance(60_000);
    const { investimento: depois, lancamentoId } = await registrar.execute({
      subscriberId: 'sub-1',
      investimentoId: investimento.id,
      tipo: 'venda',
      data: '2026-09-10',
      quantidade: 4,
      preco: 35,
    });
    expect(lancamentoId).toBe('id-3');
    expect(depois.lancamentos.map((l) => [l.id, l.tipo])).toEqual([
      ['id-2', 'compra'],
      ['id-3', 'venda'],
    ]);
    expect(await gravado(investimento.id)).toEqual({ ...depois.toSnapshot(), versao: 2 });
  });

  it('venda maior que a posição → 422 com a frase do motor, e nada é gravado', async () => {
    const investimento = await criarAcao();
    await expect(
      registrar.execute({
        subscriberId: 'sub-1',
        investimentoId: investimento.id,
        tipo: 'venda',
        data: '2026-09-10',
        quantidade: 11,
        preco: 35,
      }),
    ).rejects.toMatchObject({
      code: 'REGRA_DE_NEGOCIO',
      message: 'Em 10/09/2026 você tinha 10 e a venda é de 11.',
      details: { quantidade: 'Em 10/09/2026 você tinha 10 e a venda é de 11.' },
    });
    expect((await gravado(investimento.id))?.lancamentos).toHaveLength(1);
  });

  it('de outra pessoa → NotFound; outra aba no meio → ConflictError', async () => {
    const investimento = await criarAcao();
    const provento = { investimentoId: investimento.id, tipo: 'provento' as const, data: '2026-09-10', valor: 1 };
    await expect(registrar.execute({ subscriberId: 'sub-2', ...provento })).rejects.toBeInstanceOf(NotFoundError);

    repo.armada = true;
    await expect(registrar.execute({ subscriberId: 'sub-1', ...provento })).rejects.toBeInstanceOf(ConflictError);
    expect((await gravado(investimento.id))?.lancamentos).toHaveLength(1);
  });
});

describe('SubstituirLancamentoUseCase / RemoverLancamentoUseCase', () => {
  it('substitui a operação e grava; operação de outro investimento → NotFound "Operação não encontrada."', async () => {
    const investimento = await criarAcao();
    const [compra] = investimento.lancamentos;
    const trocado = await substituir.execute({
      subscriberId: 'sub-1',
      investimentoId: investimento.id,
      lancamentoId: compra!.id,
      tipo: 'compra',
      data: '2026-09-02',
      quantidade: 12,
      preco: 31.5,
    });
    expect(trocado.lancamentos).toEqual([
      { id: compra!.id, tipo: 'compra', data: '2026-09-02', quantidade: 12, preco: 31.5, criadoEm: compra!.criadoEm },
    ]);
    expect(await gravado(investimento.id)).toEqual({ ...trocado.toSnapshot(), versao: 2 });

    const outro = await criarAcao();
    await expect(
      substituir.execute({ subscriberId: 'sub-1', investimentoId: outro.id, lancamentoId: compra!.id, ...ACAO.lancamento! }),
    ).rejects.toThrow(new NotFoundError('Operação não encontrada.'));
  });

  it('apaga a operação e grava; a compra que sustenta uma venda → 422 "Não dá pra apagar essa operação. …"', async () => {
    const investimento = await criarAcao();
    const { lancamentoId: vendaId } = await registrar.execute({
      subscriberId: 'sub-1',
      investimentoId: investimento.id,
      tipo: 'venda',
      data: '2026-09-10',
      quantidade: 4,
      preco: 35,
    });
    const compraId = investimento.lancamentos[0]!.id;

    await expect(
      removerLancamento.execute({ subscriberId: 'sub-1', investimentoId: investimento.id, lancamentoId: compraId }),
    ).rejects.toMatchObject({
      code: 'REGRA_DE_NEGOCIO',
      message: 'Não dá pra apagar essa operação. Não há compra até 10/09/2026. Registre a compra antes.',
    });

    const semVenda = await removerLancamento.execute({ subscriberId: 'sub-1', investimentoId: investimento.id, lancamentoId: vendaId });
    expect(semVenda.lancamentos.map((l) => l.id)).toEqual([compraId]);
    expect((await gravado(investimento.id))?.lancamentos.map((l) => l.id)).toEqual([compraId]);
  });
});

describe('DefinirCotacaoUseCase / RemoverCotacaoUseCase', () => {
  it('cria, troca e apaga a cotação de um dia, gravando cada vez; dia sem cotação → NotFound', async () => {
    const investimento = await criarAcao();
    const base = { subscriberId: 'sub-1', investimentoId: investimento.id };

    await definirCotacao.execute({ ...base, data: '2026-09-15', valor: 34 });
    const trocada = await definirCotacao.execute({ ...base, data: '2026-09-15', valor: 34.5 });
    expect(trocada.cotacoes).toEqual([{ data: '2026-09-15', valor: 34.5 }]);
    expect((await gravado(investimento.id))?.cotacoes).toEqual([{ data: '2026-09-15', valor: 34.5 }]);

    const semCotacao = await removerCotacao.execute({ ...base, data: '2026-09-15' });
    expect(semCotacao.cotacoes).toEqual([]);
    expect((await gravado(investimento.id))?.versao).toBe(4);
    await expect(removerCotacao.execute({ ...base, data: '2026-09-15' })).rejects.toThrow(
      new NotFoundError('Cotação não encontrada.'),
    );
  });

  it('cotação depois de hoje → ValidationError no campo data', async () => {
    const investimento = await criarAcao();
    await expect(
      definirCotacao.execute({ subscriberId: 'sub-1', investimentoId: investimento.id, data: '2026-09-18', valor: 30 }),
    ).rejects.toMatchObject({ details: { data: 'A data não pode ser depois de hoje' } });
  });
});
