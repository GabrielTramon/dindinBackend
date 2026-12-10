import type { ClasseInvestimento, DiasQueRende, Indexador, Investimento, TipoLancamento } from '../../domain/investimento';

/*
  O investimento como o cliente vê: inteiro, com as operações (na ordem do
  motor) e as cotações (por data). Toda mudança dentro dele devolve isto — a
  tela troca o cartão sem recalcular ordem nenhuma.

  Opcional ausente sai como `null` (o domínio só conhece undefined, o JSON
  não). Nunca sai o dono (subscriberId) nem a versão do compare-and-set: são
  do servidor.
*/

export interface LancamentoResponse {
  id: string;
  tipo: TipoLancamento;
  data: string;
  quantidade: number | null;
  preco: number | null;
  valor: number | null;
  custos: number | null;
}

export interface CotacaoResponse {
  data: string;
  valor: number;
}

export interface InvestimentoResponse {
  id: string;
  classe: ClasseInvestimento;
  codigo: string | null;
  nome: string | null;
  subtipo: string | null;
  emissor: string | null;
  indexador: Indexador | null;
  taxa: number | null;
  /** null = dias úteis */
  rendeEm: DiasQueRende | null;
  vencimento: string | null;
  lancamentos: LancamentoResponse[];
  cotacoes: CotacaoResponse[];
  criadoEm: string;
  atualizadoEm: string;
}

export function presentInvestimento(investimento: Investimento): InvestimentoResponse {
  return {
    id: investimento.id,
    classe: investimento.classe,
    codigo: investimento.codigo ?? null,
    nome: investimento.nome ?? null,
    subtipo: investimento.subtipo ?? null,
    emissor: investimento.emissor ?? null,
    indexador: investimento.indexador ?? null,
    taxa: investimento.taxa ?? null,
    rendeEm: investimento.rendeEm ?? null,
    vencimento: investimento.vencimento ?? null,
    lancamentos: investimento.lancamentos.map((l) => ({
      id: l.id,
      tipo: l.tipo,
      data: l.data,
      quantidade: l.quantidade ?? null,
      preco: l.preco ?? null,
      valor: l.valor ?? null,
      custos: l.custos ?? null,
    })),
    cotacoes: investimento.cotacoes.map((c) => ({ data: c.data, valor: c.valor })),
    criadoEm: investimento.criadoEm.toISOString(),
    atualizadoEm: investimento.atualizadoEm.toISOString(),
  };
}

export function presentInvestimentos(investimentos: readonly Investimento[]): { items: InvestimentoResponse[] } {
  return { items: investimentos.map(presentInvestimento) };
}
