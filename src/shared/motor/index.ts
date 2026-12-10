/*
  GERADO a partir de dindinFrontend/src/domain/index.ts — NÃO EDITE AQUI.
  Altere no frontend e rode `yarn motor:sync` no backend.
*/

export * from "./types";
export * from "./config";
export {
  CATEGORIAS,
  CATEGORIAS_DO_ONBOARDING,
  GRUPOS_DO_ONBOARDING,
  ICONE_PADRAO,
  ROTULO_GRUPO,
  SLUGS_CATEGORIA,
  SLUG_OUTRO,
  categoriaPorSlug,
} from "./categorias";
export type { Categoria, GrupoCategoria } from "./categorias";
export {
  gerarPlano,
  avaliarDividas,
  detalharGastos,
  simularQuitacao,
  simularQuitacaoDetalhada,
  taxaMensal,
} from "./motor";
export type { OpcoesMotor, Cronograma, ResultadoQuitacao } from "./motor";
export { projetarSaldo, mesesParaMeta, aporteParaMeta, serieProjecao } from "./projecao";
export type { ParametrosProjecao, PontoProjecao } from "./projecao";
export { calcularINSS, calcularIRRF, brutoParaLiquido } from "./renda";
export type { Holerite, DeducoesIRRF, DescontosFolha } from "./renda";
export {
  BENEFICIOS,
  aplicarBeneficios,
  beneficioPorTipo,
  beneficiosSemGasto,
  descontoDoValeTransporte,
  nomeDoBeneficio,
  quemPaga,
  siglaDoVale,
  tiposDeVale,
  valorDoBeneficio,
} from "./beneficios";
export type { BeneficioCatalogo } from "./beneficios";
export {
  decimoNosProximosMeses,
  entradasDoDecimo,
  primeiroMesDoDecimo,
  valorDoDecimoTerceiro,
} from "./decimo-terceiro";
export type { EntradaExtra } from "./decimo-terceiro";
export {
  METAS,
  ICONE_META_PADRAO,
  metaPorTipo,
  rotuloMeta,
  GRUPOS_SUGERIDOS,
  ICONE_GRUPO_PADRAO,
  SLUG_GRUPO_RESERVA,
  SLUG_GRUPO_SISTEMA,
  grupoSugeridoPorSlug,
  gruposSugeridosPara,
} from "./metas-catalogo";
export type { MetaCatalogo, GrupoSugerido } from "./metas-catalogo";
export {
  organizarExcedente,
  ajustarProporcionalmente,
  projetarMeta,
  podeAdicionarGrupo,
  podeAdicionarItem,
} from "./organizacao";
export type { Grupo, ItemGrupo, GrupoOrganizado, FatiaItem, Organizacao, ProjecaoMeta } from "./organizacao";
export {
  perfilSchema,
  beneficioSchema,
  dividaSchema,
  gastoFixoSchema,
  metaSchema,
  validarPerfil,
  TIPOS_RENDA,
  MORADIAS,
  MORADIAS_SEM_CUSTO,
  TIPOS_DIVIDA,
  RITMOS,
  TIPOS_BENEFICIO,
  PAGOS_COM,
  RENDAS_INFORMADAS,
  METAS_TIPO,
} from "./schema";
export type { PerfilInput, PerfilValidado } from "./schema";
export {
  LIVRE_MINIMO,
  NOME_DIVIDA,
  ROTULO_DIVIDA,
  ROTULO_DEGRAU,
  ROTULO_RITMO,
  semPrazoCarasDoPlano,
} from "./textos";
export {
  simularRitmos,
  limitesDoDivisor,
  outrosPotesQueCabem,
  reescalarGrupos,
  reescalarAporteEscolhido,
  repartirEmReaisInteiros,
  pctDe,
  pctDoGuardar,
  valorDePct,
  valorDePctNoTeto,
  passoPct,
} from "./divisor";
export type { SimulacaoRitmo, LimitesDoDivisor } from "./divisor";
export {
  marcosDoPlano,
  caminhoDoPlano,
  projetarMetaNoCaminho,
  projetarMetaDoPlano,
  aportePrevistoNasMetas,
  decimoNaMeta,
  mesEstimado,
  mesCurto,
} from "./marcos";
export type { Marco, EstadoMarco, OpcoesMarcos, CaminhoDoPlano, MetaNoCaminho, DecimoNaMeta } from "./marcos";
export {
  respostaDoPlano,
  cabeMaisNaMeta,
  NOME_CURTO_DIVIDA,
  NOME_RITMO,
  textosDivisor,
  textosPote,
  textosReserva,
  textosSimulador,
  textosVale,
} from "./resposta";
export { guardarPor, simularNoTempo, PERIODOS_DA_TABELA, MAX_MESES_SIMULADOS } from "./simulador";
export {
  evolucaoMensal,
  jurosCompostos,
  MAX_MESES_JUROS,
  mesesValidos,
  porAno,
  taxaAoMes,
} from "./juros-compostos";
export type { EntradaJuros, MesDeJuros, PeriodoTaxa, ResultadoJuros } from "./juros-compostos";
export type { ParametrosSimulacao, SimulacaoNoTempo } from "./simulador";
export type {
  Resposta,
  RespostaPlano,
  AlvoResposta,
  EtapasResposta,
  RespostaCorte,
  TempoResposta,
  SegmentoRitmo,
  OpcoesResposta,
} from "./resposta";
export {
  comTotalGuardado,
  guardadoNaMetaEfetivo,
  metaComGuardadoEfetivo,
  opcoesGuardadoNaMeta,
  saldosIniciaisDaMeta,
  totalGuardadoNaMeta,
  NOME_GUARDADO_PADRAO,
} from "./guardado-meta";
export type { OpcoesGuardadoNaMeta } from "./guardado-meta";
export { cartaoDaMeta } from "./cartao-meta";
export type { CartaoMeta } from "./cartao-meta";
export {
  DATA_MINIMA,
  FUSO_BRASIL,
  dataNoFuso,
  diasEntre,
  ehDataValida,
  fimDoMes,
  formatarData,
  formatarMes,
  mesDaData,
  mesesEntre,
  somarDias,
  somarMeses,
} from "./datas";
export { diasUteisEntre, ehDiaUtil, feriadosNacionais } from "./dias-uteis";
export {
  CASAS_PRECO,
  CATALOGO_CLASSES,
  CLASSES_INVESTIMENTO,
  DIAS_QUE_RENDE,
  INDEXADORES,
  LIMITES_TAXA,
  MAX_COTACOES,
  MAX_INVESTIMENTOS,
  MAX_LANCAMENTOS,
  NOME_DIAS_QUE_RENDE,
  NOME_INDEXADOR,
  NOME_LANCAMENTO,
  SUBTIPOS,
  SUBTIPO_SEM_TAXA,
  TIPOS_LANCAMENTO,
  classeDoCatalogo,
  conferirSequencia,
  cotacaoSchemaDe,
  dadosInvestimentoSchema,
  detalheDoInvestimento,
  dinheiroDoLancamento,
  emOrdem,
  erroDeDataNoFuturo,
  formatarPreco,
  formatarQuantidade,
  lancamentoSchemaDe,
  modoDaClasse,
  posicaoAte,
  subtipoDe,
  textoDaRentabilidade,
  tituloDoInvestimento,
} from "./investimentos";
export type {
  ClasseCatalogo,
  ClasseInvestimento,
  Cotacao,
  DadosInvestimento,
  DadosLancamento,
  DiasQueRende,
  Indexador,
  Investimento,
  Lancamento,
  ModoInvestimento,
  Posicao,
  ProblemaNaSequencia,
  SubtipoCatalogo,
  TipoLancamento,
} from "./investimentos";
export {
  avaliarInvestimento,
  balancoDoPeriodo,
  evolucaoDaCarteira,
  inicioDosIndices,
  maioresPosicoes,
  porcentagensInteiras,
  resumoDaCarteira,
} from "./carteira";
export type {
  AvaliacaoInvestimento,
  BalancoDoPeriodo,
  FatiaCarteira,
  FonteDoValor,
  Indices,
  MesDaCarteira,
  PontoIndice,
  ResultadoNoPeriodo,
  ResumoCarteira,
} from "./carteira";
