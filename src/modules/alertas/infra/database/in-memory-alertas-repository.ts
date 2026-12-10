import { BusinessRuleError, ConflictError } from '../../../../shared/domain/errors';
import { AlertaDeAcoes, type AlertaDeAcoesProps } from '../../domain/alerta-de-acoes';
import type { AlertasRepository } from '../../domain/alertas-repository';

/*
  Repositório em memória que se comporta como o Postgres (regras gerais em
  categorias/infra/database/in-memory-categorias-repository.ts):
  - guarda structuredClone do snapshot e devolve instâncias novas;
  - emula a unique (subscriberId) e a FK pro subscriber, por callback;
  - na atualização, o `save` grava só a escolha (e o naFaixa que ela zera),
    como o `update` do upsert do Prisma;
  - reservarVarredura compara e grava sem nenhum await no meio: no event loop
    do Node, nada roda entre a comparação e a escrita — é o equivalente do WHERE.

  O contrato (alertas-repository.contract.ts) roda contra esta classe e contra
  a do Prisma.
*/

export interface InMemoryAlertasOptions {
  /** "o subscriber existe?" — emula a FK; o container liga no repositório de subscribers */
  subscriberExists?: (subscriberId: string) => Promise<boolean>;
}

const ALERTA_JA_EXISTE = 'Essa conta já tem um alerta de ações.';
const CONTA_INEXISTENTE = 'Essa conta não existe mais.';

export class InMemoryAlertasRepository implements AlertasRepository {
  private readonly rows = new Map<string, AlertaDeAcoesProps>();
  private readonly subscriberExists: (subscriberId: string) => Promise<boolean>;

  constructor(options: InMemoryAlertasOptions = {}) {
    this.subscriberExists = options.subscriberExists ?? (async () => true);
  }

  private restore(props: AlertaDeAcoesProps): AlertaDeAcoes {
    return AlertaDeAcoes.restaurar(structuredClone(props));
  }

  async findBySubscriber(subscriberId: string): Promise<AlertaDeAcoes | null> {
    const row = [...this.rows.values()].find((a) => a.subscriberId === subscriberId);
    return row ? this.restore(row) : null;
  }

  async save(alerta: AlertaDeAcoes): Promise<void> {
    const props = alerta.toSnapshot();
    const atual = this.rows.get(props.id);
    if (atual) {
      this.rows.set(props.id, {
        ...atual,
        notaMinima: props.notaMinima,
        notaMaxima: props.notaMaxima,
        objetivo: props.objetivo,
        periodo: props.periodo,
        ativo: props.ativo,
        naFaixa: [...props.naFaixa],
        atualizadoEm: new Date(props.atualizadoEm),
      });
      return;
    }
    // FK antes (tem await); a unique e a escrita depois, sem await no meio
    if (!(await this.subscriberExists(props.subscriberId))) throw new BusinessRuleError(CONTA_INEXISTENTE);
    if ([...this.rows.values()].some((a) => a.subscriberId === props.subscriberId)) throw new ConflictError(ALERTA_JA_EXISTE);
    this.rows.set(props.id, structuredClone(props));
  }

  async deleteBySubscriber(subscriberId: string): Promise<void> {
    for (const [id, a] of this.rows) if (a.subscriberId === subscriberId) this.rows.delete(id);
  }

  async listAtivos(): Promise<AlertaDeAcoes[]> {
    return [...this.rows.values()]
      .filter((a) => a.ativo)
      .sort((a, b) => a.criadoEm.getTime() - b.criadoEm.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((a) => this.restore(a));
  }

  async reservarVarredura(id: string, anterior: string | null, data: string): Promise<boolean> {
    const row = this.rows.get(id);
    if (!row || row.ultimaVarredura !== anterior) return false;
    row.ultimaVarredura = data;
    return true;
  }

  async liberarVarredura(id: string, data: string, anterior: string | null): Promise<void> {
    const row = this.rows.get(id);
    if (row && row.ultimaVarredura === data) row.ultimaVarredura = anterior;
  }

  async salvarVarredura(alerta: AlertaDeAcoes): Promise<void> {
    const props = alerta.toSnapshot();
    const row = this.rows.get(props.id);
    if (!row) return;
    row.naFaixa = [...props.naFaixa];
    row.avisadosEm = { ...props.avisadosEm };
    row.ultimaVarredura = props.ultimaVarredura;
  }
}
