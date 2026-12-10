import type { AlertaDeAcoes } from './alerta-de-acoes';

export interface AlertasRepository {
  findBySubscriber(subscriberId: string): Promise<AlertaDeAcoes | null>;

  /**
   * Grava o alerta inteiro (cria ou troca). Um por conta: outro id pro mesmo
   * subscriber é ConflictError; conta que não existe é BusinessRuleError.
   */
  save(alerta: AlertaDeAcoes): Promise<void>;

  /** apaga o alerta da pessoa (não ter é ok) */
  deleteBySubscriber(subscriberId: string): Promise<void>;

  /** os alertas ligados, por criação (desempate por id) */
  listAtivos(): Promise<AlertaDeAcoes[]>;

  /**
   * Compare-and-set: marca que a varredura `data` passou pelo alerta, SÓ se a
   * última ainda for `anterior`. false = outra execução chegou antes (ou o
   * alerta sumiu). É o que impede duas execuções sobrepostas de mandar o mesmo
   * e-mail duas vezes.
   */
  reservarVarredura(id: string, anterior: string | null, data: string): Promise<boolean>;

  /** desfaz a reserva (o e-mail não saiu): volta pra `anterior` se a última ainda for `data` */
  liberarVarredura(id: string, data: string, anterior: string | null): Promise<void>;

  /**
   * Grava só o que a varredura mudou (naFaixa, avisadosEm, ultimaVarredura),
   * sem tocar na escolha da pessoa — que pode ter mudado no meio do envio.
   */
  salvarVarredura(alerta: AlertaDeAcoes): Promise<void>;
}
