import type { AnaliseDaAcao, CotacaoDiaria, FundamentosDaAcao, JurosDoDia, Varredura } from './bolsa';

/**
 * Os números da bolsa guardados. Dado público: nenhum método recebe dono, e a
 * exclusão de conta não passa por aqui. Tudo o que entra chega conferido pelo
 * domínio (preços em no máximo CASAS_PRECO casas, juros em CASAS_JUROS).
 */
export interface BolsaRepository {
  /**
   * Guarda os preços de uma vez (atômico). Idempotente: o (código, pregão) que
   * já está guardado fica como está; no mesmo lote, vale o primeiro.
   */
  salvarCotacoes(cotacoes: readonly CotacaoDiaria[]): Promise<void>;

  /** os preços de `desde` em diante (inclusive), por código e depois por data */
  listarCotacoesDesde(desde: string): Promise<CotacaoDiaria[]>;

  /** apaga os preços de antes de `data` (exclusive) */
  apagarCotacoesAntesDe(data: string): Promise<void>;

  /** grava os fundamentos da ação, trocando os que havia */
  salvarFundamentos(fundamentos: FundamentosDaAcao): Promise<void>;

  /** todos os fundamentos guardados, por código */
  listarFundamentos(): Promise<FundamentosDaAcao[]>;

  /** troca TODAS as análises pelas do pregão `data` (atômico: quem lê vê as de antes ou as novas, nunca metade) */
  trocarAnalises(data: string, analises: readonly AnaliseDaAcao[]): Promise<void>;

  /** as análises da última troca, por código */
  listarAnalises(): Promise<AnaliseDaAcao[]>;

  /** soma pedidos feitos à fonte no dia (cria a varredura do dia, não concluída, se ainda não existe) */
  registrarPedidos(data: string, quantos: number): Promise<void>;

  /** os pedidos feitos à fonte nos dias do mês ("AAAA-MM") */
  pedidosNoMes(mes: string): Promise<number>;

  buscarVarredura(data: string): Promise<Varredura | null>;

  /** marca a varredura do dia como concluída, com as réguas da renda fixa (cria se não existe) */
  concluirVarredura(data: string, juros: JurosDoDia, concluidaEm: Date): Promise<void>;

  /** a concluída de data mais recente; null sem nenhuma */
  ultimaVarreduraConcluida(): Promise<Varredura | null>;
}
