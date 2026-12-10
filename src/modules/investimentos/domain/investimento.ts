import { BusinessRuleError, NotFoundError } from '../../../shared/domain/errors';
import { FieldErrors } from '../../../shared/domain/guards';
import { formatarData } from '../../../shared/motor/datas';
import {
  CLASSES_INVESTIMENTO,
  MAX_COTACOES,
  MAX_INVESTIMENTOS,
  MAX_LANCAMENTOS,
  classeDoCatalogo,
  conferirSequencia,
  cotacaoSchemaDe,
  dadosInvestimentoSchema,
  emOrdem,
  erroDeDataNoFuturo,
  lancamentoSchemaDe,
  modoDaClasse,
  type ClasseInvestimento,
  type DiasQueRende,
  type Indexador,
  type TipoLancamento,
} from '../../../shared/motor/investimentos';

/*
  Um investimento da pessoa, com as operações (compras, vendas, proventos) e as
  cotações dentro dele. É o agregado: operação e cotação não existem fora de um
  investimento, não têm repositório próprio e toda mudança nelas passa por aqui.

  A regra é do motor (shared/motor/investimentos.ts), a MESMA da tela: o que
  cada classe aceita, a venda que não passa do que a pessoa tinha naquele dia,
  os limites e as mensagens. Aqui ela vale pro estado inteiro: cada mudança
  monta o estado candidato, confere tudo e SÓ ENTÃO troca o estado — um erro
  no meio nunca deixa meio investimento mudado. Do que o motor devolve, vale o
  valor normalizado por ele (código em maiúsculas, nomes aparados, "" = ausente).

  `versao` é a versão em que o investimento foi LIDO (0 quando é novo). Quem
  confere e sobe a versão é o repositório, na gravação (compare-and-set): a
  entidade nunca mexe na própria versão.

  No domínio, opcional ausente é `undefined`, nunca `null`, e o snapshot omite
  a chave. Datas de operação e de cotação são "AAAA-MM-DD" (um dia, não um
  instante); `hoje` e `agora` vêm sempre de fora.
*/

export { MAX_COTACOES, MAX_INVESTIMENTOS, MAX_LANCAMENTOS };
export type { ClasseInvestimento, DiasQueRende, Indexador, TipoLancamento };

export interface LancamentoProps {
  id: string;
  tipo: TipoLancamento;
  /** "AAAA-MM-DD" */
  data: string;
  /** cotas, compra e venda: quantas unidades */
  quantidade?: number;
  /** cotas, compra e venda: o preço de UMA unidade */
  preco?: number;
  /** modo valor e proventos: quanto entrou ou saiu, em reais */
  valor?: number;
  /** compra e venda: as taxas da operação */
  custos?: number;
  criadoEm: Date;
}

/** O preço de uma unidade (cotas) ou o saldo inteiro (valor) num dia. */
export interface CotacaoProps {
  /** "AAAA-MM-DD"; uma por dia */
  data: string;
  valor: number;
}

export interface InvestimentoProps {
  id: string;
  subscriberId: string;
  classe: ClasseInvestimento;
  codigo?: string;
  nome?: string;
  /** slug de SUBTIPOS do motor */
  subtipo?: string;
  emissor?: string;
  indexador?: Indexador;
  /** em fração: 1.1 = 110% do CDI */
  taxa?: number;
  /** em que dias a taxa rende; ausente = dias úteis */
  rendeEm?: DiasQueRende;
  /** "AAAA-MM-DD" */
  vencimento?: string;
  /** na ordem do motor (emOrdem): por data; no mesmo dia, compra → venda → provento; depois id */
  lancamentos: LancamentoProps[];
  /** por data */
  cotacoes: CotacaoProps[];
  /** a versão em que foi lido; 0 quando é novo */
  versao: number;
  criadoEm: Date;
  atualizadoEm: Date;
}

/** Os dados descritivos (sem operações), como chegam do caso de uso. Ausente = undefined. */
export interface DadosDoInvestimento {
  classe: ClasseInvestimento;
  codigo?: string;
  nome?: string;
  subtipo?: string;
  emissor?: string;
  indexador?: Indexador;
  taxa?: number;
  rendeEm?: DiasQueRende;
  vencimento?: string;
}

/** A alteração dos dados: undefined não mexe; null limpa. A classe não se limpa. */
export interface AlteracaoDoInvestimento {
  classe?: ClasseInvestimento;
  codigo?: string | null;
  nome?: string | null;
  subtipo?: string | null;
  emissor?: string | null;
  indexador?: Indexador | null;
  taxa?: number | null;
  rendeEm?: DiasQueRende | null;
  vencimento?: string | null;
}

/** Uma operação como chega, sem id: quem dá o id é o caso de uso. */
export interface DadosDoLancamento {
  tipo: TipoLancamento;
  data: string;
  quantidade?: number;
  preco?: number;
  valor?: number;
  custos?: number;
}

export interface DadosDaCotacao {
  data: string;
  valor: number;
}

export interface NovoInvestimento {
  id: string;
  subscriberId: string;
  dados: DadosDoInvestimento;
  /** a primeira operação, no mesmo pedido (os erros dela vêm com o prefixo "lancamento.") */
  lancamento?: { id: string; dados: DadosDoLancamento };
  /** o preço ou o saldo de um dia, no mesmo pedido (prefixo "cotacao.") */
  cotacao?: DadosDaCotacao;
  hoje: string;
  agora: Date;
}

export const OPERACAO_NAO_ENCONTRADA = 'Operação não encontrada.';
export const COTACAO_NAO_ENCONTRADA = 'Cotação não encontrada.';
export const NAO_DA_PRA_APAGAR = 'Não dá pra apagar essa operação. ';

const LIMITE_DE_OPERACOES = `Esse investimento chegou no limite de ${MAX_LANCAMENTOS.toLocaleString('pt-BR')} operações.`;
const LIMITE_DE_COTACOES = `Esse investimento chegou no limite de ${MAX_COTACOES.toLocaleString('pt-BR')} cotações. Apague uma antiga pra registrar outra.`;

type Descricao = Pick<
  InvestimentoProps,
  'classe' | 'codigo' | 'nome' | 'subtipo' | 'emissor' | 'indexador' | 'taxa' | 'rendeEm' | 'vencimento'
>;

/** A chave só existe com valor: no domínio, ausente é undefined e o snapshot omite a chave. */
function seHouver<K extends string, V>(chave: K, valor: V | undefined): Partial<Record<K, V>> {
  return valor === undefined ? {} : ({ [chave]: valor } as Partial<Record<K, V>>);
}

/** PATCH: undefined fica como está; null limpa. */
function mesclar<T>(novo: T | null | undefined, atual: T | undefined): T | undefined {
  if (novo === undefined) return atual;
  return novo === null ? undefined : novo;
}

/** Depois de `throwIfAny`, o que foi lido existe: um schema que recusa sempre deixa mensagem. */
function lido<T>(valor: T | undefined): T {
  if (valor === undefined) throw new Error('Leitura recusada sem mensagem de erro');
  return valor;
}

const ehClasse = (valor: unknown): valor is ClasseInvestimento =>
  (CLASSES_INVESTIMENTO as readonly unknown[]).includes(valor);

const porData = (a: CotacaoProps, b: CotacaoProps) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0);

/** Os dados descritivos conferidos pelo motor, na forma normalizada por ele. */
function lerDescricao(erros: FieldErrors, d: DadosDoInvestimento): Descricao | undefined {
  // campo a campo: uma chave extra de quem chama (id, subscriberId, versao) nunca chega aqui
  const lida = erros.check(dadosInvestimentoSchema, {
    classe: d.classe,
    codigo: d.codigo,
    nome: d.nome,
    subtipo: d.subtipo,
    emissor: d.emissor,
    indexador: d.indexador,
    taxa: d.taxa,
    rendeEm: d.rendeEm,
    vencimento: d.vencimento,
  });
  if (!lida.ok) return undefined;
  const v = lida.data;
  return {
    classe: v.classe,
    ...seHouver('codigo', v.codigo),
    ...seHouver('nome', v.nome),
    ...seHouver('subtipo', v.subtipo),
    ...seHouver('emissor', v.emissor),
    ...seHouver('indexador', v.indexador),
    ...seHouver('taxa', v.taxa),
    ...seHouver('rendeEm', v.rendeEm),
    ...seHouver('vencimento', v.vencimento),
  };
}

/**
 * "A data não pode ser depois de hoje" — só quando o formato já passou: data
 * que nem existe recebe a mensagem do formato, não esta.
 */
function conferirSeEstaNoFuturo(erros: FieldErrors, campo: string, data: unknown, hoje: string): void {
  if (erros.has(campo) || typeof data !== 'string') return;
  const erro = erroDeDataNoFuturo(data, hoje);
  if (erro) erros.add(campo, erro);
}

function lerLancamento(
  erros: FieldErrors,
  classe: ClasseInvestimento,
  id: string,
  dados: DadosDoLancamento,
  hoje: string,
  criadoEm: Date,
  prefixo = '',
): LancamentoProps | undefined {
  const lida = erros.check(
    lancamentoSchemaDe(classe),
    {
      tipo: dados.tipo,
      data: dados.data,
      quantidade: dados.quantidade,
      preco: dados.preco,
      valor: dados.valor,
      custos: dados.custos,
    },
    prefixo,
  );
  conferirSeEstaNoFuturo(erros, `${prefixo}data`, dados.data, hoje);
  if (!lida.ok) return undefined;
  const l = lida.data;
  return {
    id,
    tipo: l.tipo,
    data: l.data,
    ...seHouver('quantidade', l.quantidade),
    ...seHouver('preco', l.preco),
    ...seHouver('valor', l.valor),
    ...seHouver('custos', l.custos),
    criadoEm,
  };
}

function lerCotacao(
  erros: FieldErrors,
  classe: ClasseInvestimento,
  dados: DadosDaCotacao,
  hoje: string,
  prefixo = '',
): CotacaoProps | undefined {
  const lida = erros.check(cotacaoSchemaDe(classe), { data: dados.data, valor: dados.valor }, prefixo);
  conferirSeEstaNoFuturo(erros, `${prefixo}data`, dados.data, hoje);
  return lida.ok ? { data: lida.data.data, valor: lida.data.valor } : undefined;
}

/**
 * As operações fazem sentido juntas (motor)? Venda e provento só depois de uma
 * compra, e venda de cotas nunca passa do que a pessoa tinha naquele dia.
 * Senão: 422 com a frase do motor, no campo da operação que não fecha.
 */
function conferirAsOperacoes(
  classe: ClasseInvestimento,
  lancamentos: readonly LancamentoProps[],
  prefixo = '',
  antes = '',
): void {
  const problema = conferirSequencia(classe, lancamentos);
  if (problema) {
    throw new BusinessRuleError(`${antes}${problema.mensagem}`, { [`${prefixo}${problema.campo}`]: problema.mensagem });
  }
}

/**
 * Trocar de classe dentro do mesmo modo (Ações → FIIs, CDB → Tesouro) mantém
 * as operações — desde que elas caibam na classe nova: cripto com fração não
 * vira ação, que só tem unidade inteira. A primeira que não cabe responde 422.
 */
function conferirQueCabeNaClasse(
  de: ClasseInvestimento,
  para: ClasseInvestimento,
  lancamentos: readonly LancamentoProps[],
  cotacoes: readonly CotacaoProps[],
  hoje: string,
): void {
  const nova = classeDoCatalogo(para).nome;
  const recusar = (oQue: string, motivo: string) => {
    const mensagem = `Não dá pra trocar ${classeDoCatalogo(de).nome} por ${nova}: ${oQue} não cabe em ${nova}. ${motivo}.`;
    throw new BusinessRuleError(mensagem, { classe: mensagem });
  };

  const schemaDaOperacao = lancamentoSchemaDe(para);
  for (const l of lancamentos) {
    const lida = schemaDaOperacao.safeParse({
      tipo: l.tipo,
      data: l.data,
      quantidade: l.quantidade,
      preco: l.preco,
      valor: l.valor,
      custos: l.custos,
    });
    const motivo = lida.success ? erroDeDataNoFuturo(l.data, hoje) : (lida.error.issues[0]?.message ?? 'Valor inválido');
    if (motivo) recusar(`a operação de ${formatarData(l.data)}`, motivo);
  }

  // o valor da cotação só muda de sentido entre modos (preço de uma unidade ↔ saldo), que já foi barrado
  const schemaDaCotacao = cotacaoSchemaDe(para);
  for (const c of cotacoes) {
    const lida = schemaDaCotacao.safeParse({ data: c.data, valor: c.valor });
    if (!lida.success) recusar(`a cotação de ${formatarData(c.data)}`, lida.error.issues[0]?.message ?? 'Valor inválido');
  }
}

export class Investimento {
  private constructor(private props: InvestimentoProps) {}

  /**
   * O investimento novo, com a primeira operação e a cotação do dia (as duas
   * opcionais) num pedido só. Confere tudo junto: os erros dos três vêm numa
   * resposta só, os da operação e da cotação com o prefixo do campo.
   *
   * @throws ValidationError (400) com todas as mensagens
   * @throws BusinessRuleError (422) quando a primeira operação não é uma compra
   */
  static criar(novo: NovoInvestimento): Investimento {
    const erros = new FieldErrors();
    const descricao = lerDescricao(erros, novo.dados);
    // operação e cotação dependem da classe: só dá pra conferir com uma que existe
    const classe = ehClasse(novo.dados.classe) ? novo.dados.classe : undefined;
    const lancamento =
      classe && novo.lancamento
        ? lerLancamento(erros, classe, novo.lancamento.id, novo.lancamento.dados, novo.hoje, novo.agora, 'lancamento.')
        : undefined;
    const cotacao = classe && novo.cotacao ? lerCotacao(erros, classe, novo.cotacao, novo.hoje, 'cotacao.') : undefined;
    erros.throwIfAny();

    const dados = lido(descricao);
    const lancamentos = lancamento ? [lancamento] : [];
    conferirAsOperacoes(dados.classe, lancamentos, 'lancamento.');

    return new Investimento({
      id: novo.id,
      subscriberId: novo.subscriberId,
      ...dados,
      lancamentos,
      cotacoes: cotacao ? [cotacao] : [],
      versao: 0,
      criadoEm: novo.agora,
      atualizadoEm: novo.agora,
    });
  }

  /** Reconstrói do banco, sem validar. A ordem das listas é a que o repositório entrega. */
  static restaurar(props: InvestimentoProps): Investimento {
    return new Investimento(structuredClone(props));
  }

  get id() { return this.props.id; }
  get subscriberId() { return this.props.subscriberId; }
  get classe() { return this.props.classe; }
  get codigo() { return this.props.codigo; }
  get nome() { return this.props.nome; }
  get subtipo() { return this.props.subtipo; }
  get emissor() { return this.props.emissor; }
  get indexador() { return this.props.indexador; }
  get taxa() { return this.props.taxa; }
  get rendeEm() { return this.props.rendeEm; }
  get vencimento() { return this.props.vencimento; }
  get versao() { return this.props.versao; }
  get criadoEm() { return new Date(this.props.criadoEm); }
  get atualizadoEm() { return new Date(this.props.atualizadoEm); }

  /** Cópia: mexer no que sai daqui não altera o investimento. */
  get lancamentos(): readonly LancamentoProps[] {
    return structuredClone(this.props.lancamentos);
  }

  /** Cópia, por data. */
  get cotacoes(): readonly CotacaoProps[] {
    return structuredClone(this.props.cotacoes);
  }

  pertenceA(subscriberId: string): boolean {
    return this.props.subscriberId === subscriberId;
  }

  /**
   * Troca os dados descritivos: undefined fica como está, null limpa. A classe
   * só troca dentro do mesmo modo (cotas ↔ cotas, valor ↔ valor) e com as
   * operações cabendo na classe nova.
   *
   * @throws BusinessRuleError (422) classe de outro modo, ou operação que não cabe na classe nova
   * @throws ValidationError (400) com todas as mensagens dos dados
   */
  alterar(alteracao: AlteracaoDoInvestimento, hoje: string, agora: Date): void {
    const atual = this.props;
    const classe = alteracao.classe ?? atual.classe;
    // de modo pra modo muda o que cada operação quer dizer (quantidade × preço ↔ dinheiro): é outro investimento
    if (ehClasse(classe) && classe !== atual.classe && modoDaClasse(classe) !== modoDaClasse(atual.classe)) {
      const mensagem = `Não dá pra trocar ${classeDoCatalogo(atual.classe).nome} por ${classeDoCatalogo(classe).nome}: o jeito de registrar é outro. Crie um investimento novo.`;
      throw new BusinessRuleError(mensagem, { classe: mensagem });
    }

    const erros = new FieldErrors();
    const indexador = mesclar(alteracao.indexador, atual.indexador);
    // campo a campo: uma chave extra (id, subscriberId, versao) nunca entra
    const descricao = lerDescricao(erros, {
      classe,
      codigo: mesclar(alteracao.codigo, atual.codigo),
      nome: mesclar(alteracao.nome, atual.nome),
      subtipo: mesclar(alteracao.subtipo, atual.subtipo),
      emissor: mesclar(alteracao.emissor, atual.emissor),
      indexador,
      taxa: mesclar(alteracao.taxa, atual.taxa),
      // tirar a taxa leva junto a resposta dos dias (sem taxa, não há o que contar)
      rendeEm: indexador === undefined ? undefined : mesclar(alteracao.rendeEm, atual.rendeEm),
      vencimento: mesclar(alteracao.vencimento, atual.vencimento),
    });
    erros.throwIfAny();
    const dados = lido(descricao);

    // só a classe nova pode deixar as operações de fora; trocar nome ou taxa nunca é barrado por elas
    if (dados.classe !== atual.classe) {
      conferirQueCabeNaClasse(atual.classe, dados.classe, atual.lancamentos, atual.cotacoes, hoje);
      conferirAsOperacoes(dados.classe, atual.lancamentos);
    }

    this.props = {
      id: atual.id,
      subscriberId: atual.subscriberId,
      ...dados,
      lancamentos: atual.lancamentos,
      cotacoes: atual.cotacoes,
      versao: atual.versao,
      criadoEm: atual.criadoEm,
      atualizadoEm: agora,
    };
  }

  /**
   * Uma operação nova, com o id que o caso de uso deu.
   *
   * @throws ValidationError (400) com todas as mensagens
   * @throws BusinessRuleError (422) no limite de operações, ou quando a sequência não fecha
   */
  registrarLancamento(id: string, dados: DadosDoLancamento, hoje: string, agora: Date): void {
    // o id vem do gerador do caso de uso: repetido é defeito de quem chamou, não da pessoa
    if (this.props.lancamentos.some((l) => l.id === id)) throw new Error(`A operação ${id} já existe neste investimento`);

    const erros = new FieldErrors();
    const lancamento = lerLancamento(erros, this.props.classe, id, dados, hoje, agora);
    erros.throwIfAny();
    if (this.props.lancamentos.length >= MAX_LANCAMENTOS) throw new BusinessRuleError(LIMITE_DE_OPERACOES);

    const lancamentos = emOrdem([...this.props.lancamentos, lido(lancamento)]);
    conferirAsOperacoes(this.props.classe, lancamentos);
    this.props = { ...this.props, lancamentos, atualizadoEm: agora };
  }

  /**
   * Troca a operação inteira (o id e a data de criação continuam).
   *
   * @throws NotFoundError (404) operação que não é deste investimento
   * @throws ValidationError (400) · BusinessRuleError (422) quando a sequência deixa de fechar
   */
  substituirLancamento(lancamentoId: string, dados: DadosDoLancamento, hoje: string, agora: Date): void {
    const antigo = this.props.lancamentos.find((l) => l.id === lancamentoId);
    if (!antigo) throw new NotFoundError(OPERACAO_NAO_ENCONTRADA);

    const erros = new FieldErrors();
    const novo = lerLancamento(erros, this.props.classe, antigo.id, dados, hoje, antigo.criadoEm);
    erros.throwIfAny();

    const substituto = lido(novo);
    const lancamentos = emOrdem(this.props.lancamentos.map((l) => (l.id === lancamentoId ? substituto : l)));
    conferirAsOperacoes(this.props.classe, lancamentos);
    this.props = { ...this.props, lancamentos, atualizadoEm: agora };
  }

  /**
   * @throws NotFoundError (404) operação que não é deste investimento
   * @throws BusinessRuleError (422) quando sem ela a sequência não fecha (a compra que sustenta uma venda depois)
   */
  removerLancamento(lancamentoId: string, agora: Date): void {
    if (!this.props.lancamentos.some((l) => l.id === lancamentoId)) throw new NotFoundError(OPERACAO_NAO_ENCONTRADA);

    const lancamentos = this.props.lancamentos.filter((l) => l.id !== lancamentoId);
    conferirAsOperacoes(this.props.classe, lancamentos, '', NAO_DA_PRA_APAGAR);
    this.props = { ...this.props, lancamentos, atualizadoEm: agora };
  }

  /**
   * O preço de uma unidade (cotas) ou o saldo (valor) num dia: cria ou troca a
   * daquele dia.
   *
   * @throws ValidationError (400) · BusinessRuleError (422) no limite de cotações (só pra dia novo)
   */
  definirCotacao(data: string, valor: number, hoje: string, agora: Date): void {
    const erros = new FieldErrors();
    const cotacao = lerCotacao(erros, this.props.classe, { data, valor }, hoje);
    erros.throwIfAny();

    const nova = lido(cotacao);
    const diaNovo = !this.props.cotacoes.some((c) => c.data === nova.data);
    if (diaNovo && this.props.cotacoes.length >= MAX_COTACOES) throw new BusinessRuleError(LIMITE_DE_COTACOES);

    const cotacoes = [...this.props.cotacoes.filter((c) => c.data !== nova.data), nova].sort(porData);
    this.props = { ...this.props, cotacoes, atualizadoEm: agora };
  }

  /** @throws NotFoundError (404) sem cotação naquele dia */
  removerCotacao(data: string, agora: Date): void {
    if (!this.props.cotacoes.some((c) => c.data === data)) throw new NotFoundError(COTACAO_NAO_ENCONTRADA);
    this.props = { ...this.props, cotacoes: this.props.cotacoes.filter((c) => c.data !== data), atualizadoEm: agora };
  }

  toSnapshot(): InvestimentoProps {
    return structuredClone(this.props);
  }
}
