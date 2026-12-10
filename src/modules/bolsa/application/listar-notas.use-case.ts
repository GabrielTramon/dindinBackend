import type { UseCase } from '../../../shared/application/use-case';
import type { Objetivo, PeriodoDoPreco } from '../../../shared/motor/analise-acao';
import type { BolsaRepository } from '../domain/bolsa-repository';
import { notasDaBolsa, type NotaDaAcao } from '../domain/notas';

/*
  O filtro da calculadora de análise de ações (pedido do dono, 10/12/2026:
  "filtrar por nota da ação e por DY acima de X"): a nota de cada ação da
  última varredura concluída, pro foco e o período escolhidos, com o CDI e a
  inflação daquele dia. A tela filtra (nota mínima, DY mínimo) no navegador.

  Só as ações da varredura: as com R$ 1 mi por dia ou mais e fundamentos
  buscados (o rodízio leva umas semanas pra passar por todas). Sem varredura
  concluída, a lista vem vazia e `data` null.
*/

export interface ListarNotasInput {
  objetivo: Objetivo;
  periodo: PeriodoDoPreco;
}

export interface NotasDaVarredura {
  /** o pregão da varredura ("AAAA-MM-DD"); null = nenhuma concluída ainda */
  data: string | null;
  /** as réguas da nota, em %: CDI ao ano e IPCA de 12 meses (null = o Banco Central não respondeu) */
  cdi: number | null;
  ipca: number | null;
  acoes: NotaDaAcao[];
}

export class ListarNotasDaBolsaUseCase implements UseCase<ListarNotasInput, NotasDaVarredura> {
  constructor(private readonly bolsa: BolsaRepository) {}

  async execute({ objetivo, periodo }: ListarNotasInput): Promise<NotasDaVarredura> {
    const varredura = await this.bolsa.ultimaVarreduraConcluida();
    if (!varredura) return { data: null, cdi: null, ipca: null, acoes: [] };
    const juros = { cdi: varredura.cdi, ipca: varredura.ipca };
    const analises = await this.bolsa.listarAnalises();
    return { data: varredura.data, ...juros, acoes: notasDaBolsa(analises, objetivo, periodo, juros) };
  }
}
