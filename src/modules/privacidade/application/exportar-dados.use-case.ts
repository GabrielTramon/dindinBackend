import { MAX_PAGE_LIMIT, type Page, type PageRequest } from '../../../shared/application/pagination';
import type { Clock } from '../../../shared/application/ports';
import type { UseCase } from '../../../shared/application/use-case';
import { NotFoundError } from '../../../shared/domain/errors';
import type { AlertaDeAcoes, AlertasRepository } from '../../alertas';
import type { CategoriasRepository } from '../../categorias';
import type { CheckInsRepository } from '../../check-ins';
import type { DividasRepository } from '../../dividas';
import type { GastosFixosRepository } from '../../gastos-fixos';
import type { SubscribersRepository } from '../../identidade';
import type { InvestimentosRepository } from '../../investimentos';
import type { MetasRepository } from '../../metas';
import type { GruposRepository } from '../../organizacao';
import type { DadosPerfil, PerfisRepository } from '../../perfil';
import type { VersoesPlanoRepository } from '../../planos';
import type { AlertaDeAcoesExportado, ComMetaExportada, DadosExportados } from './dados-exportados';

export interface ExportarDadosInput {
  subscriberId: string;
}

/*
  Tira o id dos potes da meta (meta.guardados) e mantém todo o resto — do
  pote, da meta e de quem a carrega — pelo spread: campo novo entra no arquivo
  sozinho. `meta` é sobrescrita no lugar (a chave já existe), então a ordem das
  chaves do arquivo não muda. Sem potes, devolve o objeto como veio.
*/
function semIdDosPotes<T extends { meta?: DadosPerfil['meta'] }>(dados: T): ComMetaExportada<T> {
  const meta = dados.meta;
  if (meta?.guardados === undefined) return dados as ComMetaExportada<T>;
  return {
    ...dados,
    meta: { ...meta, guardados: meta.guardados.map(({ id: _id, ...pote }) => pote) },
  } as ComMetaExportada<T>;
}

/**
 * Lê uma listagem paginada até o fim. Planos e check-ins só existem paginados
 * no repositório, e a exportação precisa de todos os itens — parar na primeira página
 * entregaria um arquivo incompleto sem ninguém perceber.
 */
async function todasAsPaginas<T>(listar: (page: PageRequest) => Promise<Page<T>>): Promise<T[]> {
  const itens: T[] = [];
  let cursor: string | null = null;
  do {
    const pagina: Page<T> = await listar({ limit: MAX_PAGE_LIMIT, cursor });
    itens.push(...pagina.items);
    cursor = pagina.nextCursor;
  } while (cursor !== null);
  return itens;
}

/**
 * Campo a campo, sem o id nem o dono (ver o cabeçalho de dados-exportados.ts).
 * O tipo estende ConfigDoAlerta: uma escolha nova no alerta que não entre aqui
 * não compila.
 */
function alertaExportado(alerta: AlertaDeAcoes | null): AlertaDeAcoesExportado | null {
  if (alerta === null) return null;
  const a = alerta.toSnapshot();
  return {
    notaMinima: a.notaMinima,
    notaMaxima: a.notaMaxima,
    objetivo: a.objetivo,
    periodo: a.periodo,
    ativo: a.ativo,
    naFaixa: a.naFaixa,
    avisadosEm: a.avisadosEm,
    ultimaVarredura: a.ultimaVarredura,
    criadoEm: a.criadoEm,
    atualizadoEm: a.atualizadoEm,
  };
}

/** Tudo que o dindin guarda sobre a pessoa, num objeto só (ver dados-exportados.ts). */
export class ExportarDadosUseCase implements UseCase<ExportarDadosInput, DadosExportados> {
  constructor(
    private readonly subscribers: SubscribersRepository,
    private readonly perfis: PerfisRepository,
    private readonly gastosFixos: GastosFixosRepository,
    private readonly categorias: CategoriasRepository,
    private readonly dividas: DividasRepository,
    private readonly versoesPlano: VersoesPlanoRepository,
    private readonly metas: MetasRepository,
    private readonly checkIns: CheckInsRepository,
    private readonly grupos: GruposRepository,
    private readonly investimentos: InvestimentosRepository,
    private readonly alertas: AlertasRepository,
    private readonly clock: Clock,
  ) {}

  async execute({ subscriberId }: ExportarDadosInput): Promise<DadosExportados> {
    const conta = await this.subscribers.findById(subscriberId);
    // a autenticação já conferiu a conta, mas ela pode ter sido excluída no meio do pedido
    if (!conta) throw new NotFoundError('Conta não encontrada.');

    // toda consulta é escopada pelo dono: dado de outra pessoa não tem como entrar
    const [perfil, gastos, visiveis, dividas, versoes, metas, checkIns, grupos, investimentos, alerta] = await Promise.all([
      this.perfis.findBySubscriberId(subscriberId),
      this.gastosFixos.listBySubscriber(subscriberId),
      this.categorias.listVisible(subscriberId),
      this.dividas.listBySubscriber(subscriberId),
      todasAsPaginas((page) => this.versoesPlano.list(subscriberId, page)),
      this.metas.listBySubscriber(subscriberId),
      todasAsPaginas((page) => this.checkIns.list(subscriberId, page)),
      this.grupos.listBySubscriber(subscriberId),
      this.investimentos.listBySubscriber(subscriberId),
      this.alertas.findBySubscriber(subscriberId),
    ]);

    const nomeDaCategoria = new Map(visiveis.map((c) => [c.id, c.nome]));

    return {
      exportadoEm: this.clock.now(),
      conta: {
        email: conta.email,
        criadoEm: conta.criadoEm,
        emailVerificadoEm: conta.emailVerificadoEm,
        ativo: conta.ativo,
      },
      /*
        As respostas saem pelo `toDados()` da própria entidade, não campo a
        campo: é o mesmo contrato público que o perfil já entrega ao motor
        (perfil-do-motor.ts) e ele OMITE a chave opcional ausente. Campo novo do
        perfil (ritmo, meta, salário bruto…) entra na exportação sozinho —
        esquecer um deles aqui era exatamente o bug silencioso do checklist:
        exportação LGPD incompleta e nenhum teste vermelho. Só o id dos potes da
        meta fica de fora (semIdDosPotes).
      */
      perfil: perfil === null ? null : { ...semIdDosPotes(perfil.toDados()), atualizadoEm: perfil.atualizadoEm },
      gastosFixos: gastos.map((gasto) => {
        const categoria = nomeDaCategoria.get(gasto.categoriaId);
        // a FK garante a categoria de um gasto gravado, e as visíveis cobrem catálogo + próprias: faltar é defeito
        if (categoria === undefined) {
          throw new Error(`Categoria ${gasto.categoriaId} do gasto ${gasto.id} não encontrada na exportação`);
        }
        return { categoria, valor: gasto.valor, criadoEm: gasto.criadoEm };
      }),
      categoriasPersonalizadas: visiveis
        .filter((c) => c.pertenceA(subscriberId))
        .map((c) => ({ nome: c.nome, criadoEm: c.criadoEm })),
      dividas: dividas.map((d) => ({
        tipo: d.tipo,
        saldo: d.saldo,
        parcela: d.parcela,
        taxaAnual: d.taxaAnual,
        criadoEm: d.criadoEm,
      })),
      planos: versoes.map((v) => ({
        versao: v.versao,
        criadoEm: v.criadoEm,
        // a meta aparece aqui duas vezes (a entrada e o perfil dentro do plano): o id dos potes sai das duas
        entrada: semIdDosPotes(v.inputSnap),
        resultado: { ...v.resultado, perfil: semIdDosPotes(v.resultado.perfil) },
      })),
      metas: metas.map((m) => ({
        nome: m.nome,
        valorAlvo: m.valorAlvo,
        aporteMensal: m.aporteMensal,
        prazoMeses: m.prazoMeses,
        acumulado: m.acumulado,
        publicSlug: m.publicSlug,
        criadoEm: m.criadoEm,
        atualizadoEm: m.atualizadoEm,
      })),
      checkIns: checkIns.map((c) => ({
        competencia: c.competencia,
        rendaReal: c.rendaReal,
        gastoReal: c.gastoReal,
        guardadoReal: c.guardadoReal,
        enviadoEm: c.enviadoEm,
        respondidoEm: c.respondidoEm,
        criadoEm: c.criadoEm,
      })),
      // a árvore vai com os nomes e a ordem que a pessoa deu; o id do grupo e do
      // item ficam de fora, como todo id (ver o cabeçalho de dados-exportados.ts)
      grupos: grupos.map((g) => ({
        nome: g.nome,
        icone: g.icone,
        valor: g.valor,
        contaParaMeta: g.contaParaMeta,
        rendimentoMensal: g.rendimentoMensal ?? null,
        doSistema: g.doSistema,
        criadoEm: g.criadoEm,
        itens: g.itens.map((item) => ({ nome: item.nome, valor: item.valor })),
      })),
      // campo a campo, na ordem de criação; sem o id do investimento e das operações
      // e sem a versão (ver o cabeçalho de dados-exportados.ts)
      investimentos: investimentos.map((i) => ({
        classe: i.classe,
        codigo: i.codigo ?? null,
        nome: i.nome ?? null,
        subtipo: i.subtipo ?? null,
        emissor: i.emissor ?? null,
        indexador: i.indexador ?? null,
        taxa: i.taxa ?? null,
        rendeEm: i.rendeEm ?? null,
        vencimento: i.vencimento ?? null,
        criadoEm: i.criadoEm,
        atualizadoEm: i.atualizadoEm,
        lancamentos: i.lancamentos.map((l) => ({
          tipo: l.tipo,
          data: l.data,
          quantidade: l.quantidade ?? null,
          preco: l.preco ?? null,
          valor: l.valor ?? null,
          custos: l.custos ?? null,
        })),
        cotacoes: i.cotacoes.map((c) => ({ data: c.data, valor: c.valor })),
      })),
      alertaDeAcoes: alertaExportado(alerta),
    };
  }
}
