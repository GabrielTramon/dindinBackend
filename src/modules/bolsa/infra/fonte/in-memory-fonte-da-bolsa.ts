import type { AcaoDaBrapi } from '../../../../shared/motor/dados-da-acao';
import type { ItemDaLista } from '../../domain/bolsa';
import type { AcaoDaFonte, FonteDaBolsa, ListaDaFonte, MotivoForaDoAr } from '../../application/ports';

/*
  Dublê da brapi pros testes e pro e2e: a lista e as ações que o teste
  "publicou", e quantas vezes cada coisa foi pedida. `foraDoAr` faz a próxima
  lista ou busca falhar com o motivo dado. Nenhum teste bate na brapi de verdade.
*/

export class InMemoryFonteDaBolsa implements FonteDaBolsa {
  readonly ligada = true;
  lista: ItemDaLista[];
  acoes: Map<string, AcaoDaBrapi>;
  /** a lista e cada busca falham com este motivo enquanto ele estiver aqui */
  foraDoAr: MotivoForaDoAr | null = null;
  /** quantos pedidos a próxima busca conta (o plano que recusa uma forma faz a busca tentar de novo) */
  pedidosPorBusca = 1;
  readonly pedidos: string[] = [];

  constructor(lista: ItemDaLista[] = [], acoes: Record<string, AcaoDaBrapi> = {}) {
    this.lista = lista;
    this.acoes = new Map(Object.entries(acoes));
  }

  async listar(): Promise<ListaDaFonte> {
    this.pedidos.push('lista');
    if (this.foraDoAr) return { tipo: 'fora-do-ar', motivo: this.foraDoAr };
    return { tipo: 'ok', itens: structuredClone(this.lista) };
  }

  async buscar(codigo: string): Promise<{ pedidos: number; resultado: AcaoDaFonte }> {
    this.pedidos.push(codigo);
    if (this.foraDoAr) return { pedidos: 1, resultado: { tipo: 'fora-do-ar', motivo: this.foraDoAr } };
    const acao = this.acoes.get(codigo);
    return {
      pedidos: this.pedidosPorBusca,
      resultado: acao ? { tipo: 'achou', acao: structuredClone(acao) } : { tipo: 'nao-achou' },
    };
  }
}

/** Sem fonte (sem BRAPI_TOKEN, ou BOLSA_PROVEDOR=nenhum): a varredura nem começa. */
export class SemFonteDaBolsa implements FonteDaBolsa {
  readonly ligada = false;

  async listar(): Promise<ListaDaFonte> {
    return { tipo: 'fora-do-ar', motivo: 'sem-token' };
  }

  async buscar(): Promise<{ pedidos: number; resultado: AcaoDaFonte }> {
    return { pedidos: 0, resultado: { tipo: 'fora-do-ar', motivo: 'sem-token' } };
  }
}
