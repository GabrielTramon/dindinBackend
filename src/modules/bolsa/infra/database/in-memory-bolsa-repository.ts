import { mesDaData } from '../../../../shared/motor/datas';
import type { AnaliseDaAcao, CotacaoDiaria, FundamentosDaAcao, JurosDoDia, Varredura } from '../../domain/bolsa';
import type { BolsaRepository } from '../../domain/bolsa-repository';

/*
  Os números da bolsa em memória, com o comportamento do Postgres: chave
  primária (código, pregão) nos preços com INSERT ... ON CONFLICT DO NOTHING
  (no mesmo lote vale o primeiro), upsert nos fundamentos, troca inteira das
  análises e a soma dos pedidos por dia. Guarda e devolve cópias
  (structuredClone): o que sai daqui nunca é o objeto guardado.

  O mesmo contrato (bolsa-repository.contract.ts) roda contra esta classe e
  contra a do Prisma.
*/

const porTexto = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export class InMemoryBolsaRepository implements BolsaRepository {
  private readonly cotacoes = new Map<string, CotacaoDiaria>();
  private readonly fundamentos = new Map<string, FundamentosDaAcao>();
  private analises: AnaliseDaAcao[] = [];
  private readonly varreduras = new Map<string, Varredura>();

  async salvarCotacoes(cotacoes: readonly CotacaoDiaria[]): Promise<void> {
    for (const c of cotacoes) {
      const chave = `${c.codigo}|${c.data}`;
      if (!this.cotacoes.has(chave)) this.cotacoes.set(chave, structuredClone(c));
    }
  }

  async listarCotacoesDesde(desde: string): Promise<CotacaoDiaria[]> {
    return [...this.cotacoes.values()]
      .filter((c) => c.data >= desde)
      .sort((a, b) => porTexto(a.codigo, b.codigo) || porTexto(a.data, b.data))
      .map((c) => structuredClone(c));
  }

  async apagarCotacoesAntesDe(data: string): Promise<void> {
    for (const [chave, c] of this.cotacoes) if (c.data < data) this.cotacoes.delete(chave);
  }

  async salvarFundamentos(fundamentos: FundamentosDaAcao): Promise<void> {
    this.fundamentos.set(fundamentos.codigo, structuredClone(fundamentos));
  }

  async listarFundamentos(): Promise<FundamentosDaAcao[]> {
    return [...this.fundamentos.values()].sort((a, b) => porTexto(a.codigo, b.codigo)).map((f) => structuredClone(f));
  }

  async trocarAnalises(data: string, analises: readonly AnaliseDaAcao[]): Promise<void> {
    this.analises = analises.map((a) => structuredClone({ ...a, data }));
  }

  async listarAnalises(): Promise<AnaliseDaAcao[]> {
    return [...this.analises].sort((a, b) => porTexto(a.codigo, b.codigo)).map((a) => structuredClone(a));
  }

  private varreduraDe(data: string): Varredura {
    let v = this.varreduras.get(data);
    if (!v) {
      v = { data, pedidos: 0, cdi: null, ipca: null, concluidaEm: null };
      this.varreduras.set(data, v);
    }
    return v;
  }

  async registrarPedidos(data: string, quantos: number): Promise<void> {
    this.varreduraDe(data).pedidos += quantos;
  }

  async pedidosNoMes(mes: string): Promise<number> {
    let total = 0;
    for (const v of this.varreduras.values()) if (mesDaData(v.data) === mes) total += v.pedidos;
    return total;
  }

  async buscarVarredura(data: string): Promise<Varredura | null> {
    const v = this.varreduras.get(data);
    return v ? structuredClone(v) : null;
  }

  async concluirVarredura(data: string, juros: JurosDoDia, concluidaEm: Date): Promise<void> {
    const v = this.varreduraDe(data);
    v.cdi = juros.cdi;
    v.ipca = juros.ipca;
    v.concluidaEm = new Date(concluidaEm);
  }

  async ultimaVarreduraConcluida(): Promise<Varredura | null> {
    const concluidas = [...this.varreduras.values()].filter((v) => v.concluidaEm !== null).sort((a, b) => porTexto(b.data, a.data));
    return concluidas[0] ? structuredClone(concluidas[0]) : null;
  }
}
