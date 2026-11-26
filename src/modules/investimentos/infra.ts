import type { Router } from 'express';
import type { Clock, IdGenerator, TransactionManager } from '../../shared/application/ports';
import type { AuthMiddlewares } from '../../shared/infra/http/authentication';
import { AlterarInvestimentoUseCase } from './application/alterar-investimento.use-case';
import { CriarInvestimentoUseCase } from './application/criar-investimento.use-case';
import { DefinirCotacaoUseCase } from './application/definir-cotacao.use-case';
import { ExcluirInvestimentoUseCase } from './application/excluir-investimento.use-case';
import { ListarInvestimentosUseCase } from './application/listar-investimentos.use-case';
import { RegistrarLancamentoUseCase } from './application/registrar-lancamento.use-case';
import { RemoverCotacaoUseCase } from './application/remover-cotacao.use-case';
import { RemoverLancamentoUseCase } from './application/remover-lancamento.use-case';
import { SubstituirLancamentoUseCase } from './application/substituir-lancamento.use-case';
import type { InvestimentosRepository } from './domain/investimentos-repository';
import { createInvestimentosRouter } from './infra/http/investimentos.routes';

/*
  Adaptadores e montagem do módulo. Só o main (composição) importa daqui;
  outros módulos importam os contratos de ./index.

  O TransactionManager embrulha cada mudança (ler, mudar, gravar): a gravação
  já é atômica sozinha, e a transação de fora faz a leitura e o compare-and-set
  acontecerem na mesma unidade de trabalho.
*/

export { InMemoryInvestimentosRepository } from './infra/database/in-memory-investimentos-repository';
export { PrismaInvestimentosRepository } from './infra/database/prisma-investimentos-repository';

export interface InvestimentosModuleDeps {
  investimentos: InvestimentosRepository;
  transactions: TransactionManager;
  ids: IdGenerator;
  clock: Clock;
  auth: AuthMiddlewares;
}

export interface InvestimentosModule {
  router: Router;
}

export function createInvestimentosModule(deps: InvestimentosModuleDeps): InvestimentosModule {
  const { investimentos, transactions, ids, clock } = deps;
  return {
    router: createInvestimentosRouter({
      listar: new ListarInvestimentosUseCase(investimentos),
      criar: new CriarInvestimentoUseCase(investimentos, transactions, ids, clock),
      alterar: new AlterarInvestimentoUseCase(investimentos, transactions, clock),
      excluir: new ExcluirInvestimentoUseCase(investimentos),
      registrarLancamento: new RegistrarLancamentoUseCase(investimentos, transactions, ids, clock),
      substituirLancamento: new SubstituirLancamentoUseCase(investimentos, transactions, clock),
      removerLancamento: new RemoverLancamentoUseCase(investimentos, transactions, clock),
      definirCotacao: new DefinirCotacaoUseCase(investimentos, transactions, clock),
      removerCotacao: new RemoverCotacaoUseCase(investimentos, transactions, clock),
      auth: deps.auth,
    }),
  };
}
