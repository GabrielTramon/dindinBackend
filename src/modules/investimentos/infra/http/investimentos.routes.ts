import { Router } from 'express';
import { authOf, type AuthMiddlewares } from '../../../../shared/infra/http/authentication';
import { parseBody, parseParams } from '../../../../shared/infra/http/validation';
import type { AlterarInvestimentoUseCase } from '../../application/alterar-investimento.use-case';
import type { CriarInvestimentoUseCase } from '../../application/criar-investimento.use-case';
import type { DefinirCotacaoUseCase } from '../../application/definir-cotacao.use-case';
import type { ExcluirInvestimentoUseCase } from '../../application/excluir-investimento.use-case';
import type { ListarInvestimentosUseCase } from '../../application/listar-investimentos.use-case';
import type { RegistrarLancamentoUseCase } from '../../application/registrar-lancamento.use-case';
import type { RemoverCotacaoUseCase } from '../../application/remover-cotacao.use-case';
import type { RemoverLancamentoUseCase } from '../../application/remover-lancamento.use-case';
import type { SubstituirLancamentoUseCase } from '../../application/substituir-lancamento.use-case';
import { presentInvestimento, presentInvestimentos } from './investimento.presenter';
import {
  alterarInvestimentoBody,
  cotacaoBody,
  cotacaoParams,
  criarInvestimentoBody,
  investimentoParams,
  lancamentoBody,
  lancamentoParams,
} from './investimentos.schemas';

/*
  GET    /investimentos                                   lista, na ordem de criação           200
  POST   /investimentos                                   cria (com a 1ª operação e a cotação)  201
  PATCH  /investimentos/:id                               altera os dados (null limpa)          200
  DELETE /investimentos/:id                               exclui, com operações e cotações      204
  POST   /investimentos/:id/lancamentos                   registra uma operação                 201
  PUT    /investimentos/:id/lancamentos/:lancamentoId     substitui a operação inteira          200
  DELETE /investimentos/:id/lancamentos/:lancamentoId     apaga a operação                      200
  PUT    /investimentos/:id/cotacoes/:data                cria ou troca a cotação do dia        200
  DELETE /investimentos/:id/cotacoes/:data                apaga a cotação do dia                200

  Todas privadas. Toda mudança DENTRO de um investimento (operação, cotação)
  devolve o investimento inteiro. O controller só traduz: HTTP → entrada do
  caso de uso (campo a campo, nunca o corpo espalhado) → presenter.
*/

export interface InvestimentosRouterDeps {
  listar: ListarInvestimentosUseCase;
  criar: CriarInvestimentoUseCase;
  alterar: AlterarInvestimentoUseCase;
  excluir: ExcluirInvestimentoUseCase;
  registrarLancamento: RegistrarLancamentoUseCase;
  substituirLancamento: SubstituirLancamentoUseCase;
  removerLancamento: RemoverLancamentoUseCase;
  definirCotacao: DefinirCotacaoUseCase;
  removerCotacao: RemoverCotacaoUseCase;
  auth: AuthMiddlewares;
}

const caminhoDo = (id: string) => `/api/v1/investimentos/${encodeURIComponent(id)}`;

export function createInvestimentosRouter(deps: InvestimentosRouterDeps): Router {
  const router = Router();

  // dado financeiro de uma pessoa: nenhuma resposta destas rotas vai pra cache — nem a de erro
  router.use('/investimentos', (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });

  router.get('/investimentos', deps.auth.requireAuth, async (req, res) => {
    const investimentos = await deps.listar.execute({ subscriberId: authOf(req).subscriberId });
    res.json(presentInvestimentos(investimentos));
  });

  router.post('/investimentos', deps.auth.requireAuth, async (req, res) => {
    const body = parseBody(req, criarInvestimentoBody);
    const { lancamento, cotacao } = body;
    const investimento = await deps.criar.execute({
      subscriberId: authOf(req).subscriberId,
      classe: body.classe,
      codigo: body.codigo,
      nome: body.nome,
      subtipo: body.subtipo,
      emissor: body.emissor,
      indexador: body.indexador,
      taxa: body.taxa,
      rendeEm: body.rendeEm,
      vencimento: body.vencimento,
      lancamento: lancamento && {
        tipo: lancamento.tipo,
        data: lancamento.data,
        quantidade: lancamento.quantidade,
        preco: lancamento.preco,
        valor: lancamento.valor,
        custos: lancamento.custos,
      },
      cotacao: cotacao && { data: cotacao.data, valor: cotacao.valor },
    });
    res.status(201).location(caminhoDo(investimento.id)).json(presentInvestimento(investimento));
  });

  router.patch('/investimentos/:id', deps.auth.requireAuth, async (req, res) => {
    const { id } = parseParams(req, investimentoParams);
    const body = parseBody(req, alterarInvestimentoBody);
    const investimento = await deps.alterar.execute({
      subscriberId: authOf(req).subscriberId,
      investimentoId: id,
      classe: body.classe,
      codigo: body.codigo,
      nome: body.nome,
      subtipo: body.subtipo,
      emissor: body.emissor,
      indexador: body.indexador,
      taxa: body.taxa,
      rendeEm: body.rendeEm,
      vencimento: body.vencimento,
    });
    res.json(presentInvestimento(investimento));
  });

  router.delete('/investimentos/:id', deps.auth.requireAuth, async (req, res) => {
    const { id } = parseParams(req, investimentoParams);
    await deps.excluir.execute({ subscriberId: authOf(req).subscriberId, investimentoId: id });
    res.status(204).end();
  });

  router.post('/investimentos/:id/lancamentos', deps.auth.requireAuth, async (req, res) => {
    const { id } = parseParams(req, investimentoParams);
    const body = parseBody(req, lancamentoBody);
    const { investimento, lancamentoId } = await deps.registrarLancamento.execute({
      subscriberId: authOf(req).subscriberId,
      investimentoId: id,
      tipo: body.tipo,
      data: body.data,
      quantidade: body.quantidade,
      preco: body.preco,
      valor: body.valor,
      custos: body.custos,
    });
    res
      .status(201)
      .location(`${caminhoDo(investimento.id)}/lancamentos/${encodeURIComponent(lancamentoId)}`)
      .json(presentInvestimento(investimento));
  });

  router.put('/investimentos/:id/lancamentos/:lancamentoId', deps.auth.requireAuth, async (req, res) => {
    const { id, lancamentoId } = parseParams(req, lancamentoParams);
    const body = parseBody(req, lancamentoBody);
    const investimento = await deps.substituirLancamento.execute({
      subscriberId: authOf(req).subscriberId,
      investimentoId: id,
      lancamentoId,
      tipo: body.tipo,
      data: body.data,
      quantidade: body.quantidade,
      preco: body.preco,
      valor: body.valor,
      custos: body.custos,
    });
    res.json(presentInvestimento(investimento));
  });

  router.delete('/investimentos/:id/lancamentos/:lancamentoId', deps.auth.requireAuth, async (req, res) => {
    const { id, lancamentoId } = parseParams(req, lancamentoParams);
    const investimento = await deps.removerLancamento.execute({
      subscriberId: authOf(req).subscriberId,
      investimentoId: id,
      lancamentoId,
    });
    res.json(presentInvestimento(investimento));
  });

  router.put('/investimentos/:id/cotacoes/:data', deps.auth.requireAuth, async (req, res) => {
    const { id, data } = parseParams(req, cotacaoParams);
    const { valor } = parseBody(req, cotacaoBody);
    const investimento = await deps.definirCotacao.execute({
      subscriberId: authOf(req).subscriberId,
      investimentoId: id,
      data,
      valor,
    });
    res.json(presentInvestimento(investimento));
  });

  router.delete('/investimentos/:id/cotacoes/:data', deps.auth.requireAuth, async (req, res) => {
    const { id, data } = parseParams(req, cotacaoParams);
    const investimento = await deps.removerCotacao.execute({ subscriberId: authOf(req).subscriberId, investimentoId: id, data });
    res.json(presentInvestimento(investimento));
  });

  return router;
}
