import type { Clock } from '../../../shared/application/ports';
import type { UseCase } from '../../../shared/application/use-case';
import { dataNoFuso, mesDaData } from '../../../shared/motor/datas';
import { dadosDaBrapi } from '../../../shared/motor/dados-da-acao';
import { ehDiaUtil } from '../../../shared/motor/dias-uteis';
import {
  acaoDoDia,
  cotacoesDaLista,
  filaDeFundamentos,
  inicioDoGuardado,
  jurosParaGuardar,
  porCodigo,
  REGRAS_DA_BOLSA,
  semPregao,
  semVelas,
  universoLiquido,
  velasDaBrapi,
  type AnaliseDaAcao,
  type FundamentosDaAcao,
  type JurosDoDia,
} from '../domain/bolsa';
import type { BolsaRepository } from '../domain/bolsa-repository';
import type { BolsaLogger, FonteDaBolsa, FonteDeJuros } from './ports';

/*
  A varredura do dia útil, depois do fechamento da bolsa:

  1. a LISTA (um pedido): o fechamento e o volume de todas as ações, guardados;
  2. o UNIVERSO: as ações com volume financeiro médio de pelo menos
     REGRAS_DA_BOLSA.volumeMinimo — as outras ficam fora do alerta;
  3. o RODÍZIO: até `fundamentosPorDia` ações do universo sem fundamentos ou
     com fundamentos de mais de um mês, um pedido cada (que traz as velas dos
     últimos 3 meses junto);
  4. os JUROS do dia (CDI e IPCA, do Banco Central, sem cota);
  5. a ANÁLISE de cada ação do universo com fundamentos, pela mesma tradução
     da calculadora (dadosDaBrapi), trocando as do pregão anterior.

  A COTA: a soma dos pedidos do mês fica no banco (bolsa_varreduras), e a
  varredura não passa de `cotaMensal` — o resto da cota da brapi fica pro site.
  Todo pedido é contado assim que volta, deu certo ou não.

  Idempotente: varredura concluída no dia não roda de novo (situação
  "ja-feita"). Uma que parou no meio (fonte fora do ar, erro de banco) roda de
  novo do começo: os preços e os fundamentos já gravados ficam (gravar de novo
  não duplica nada), e só a lista é pedida outra vez.

  Fim de semana, feriado nacional e dia em que a lista repete o último pregão
  (feriado só da B3) não são pregão: nada é gravado.
*/

export interface AtualizarBolsaConfig {
  /** teto de pedidos à fonte no mês */
  cotaMensal: number;
  /** teto de fundamentos buscados por dia (padrão: REGRAS_DA_BOLSA.fundamentosPorDia) */
  fundamentosPorDia?: number;
}

export type SituacaoDaVarredura =
  /** as análises do dia estão prontas */
  | 'feita'
  /** já estavam prontas (outra execução) */
  | 'ja-feita'
  /** fim de semana, feriado, ou a bolsa não abriu */
  | 'sem-pregao'
  /** não há fonte (sem token) */
  | 'sem-fonte'
  /** a cota do mês acabou antes da lista */
  | 'cota-do-mes'
  /** a lista não veio: nada mudou, a próxima execução tenta de novo */
  | 'fonte-fora-do-ar';

export interface RelatorioDaBolsa {
  /** o dia (São Paulo) */
  data: string;
  situacao: SituacaoDaVarredura;
  /** pedidos feitos à fonte nesta execução */
  pedidos: number;
  /** pedidos do mês, contando os desta execução */
  pedidosNoMes: number;
  /** ações (e units) na lista do dia */
  acoesNaLista: number;
  /** as que passaram pelo volume mínimo */
  universo: number;
  fundamentosBuscados: number;
  /** a fonte não achou a ação ou falhou */
  fundamentosFalharam: number;
  /** análises do dia gravadas */
  analises: number;
  juros: JurosDoDia | null;
}

/** busca que a fonte recusou por limite, token ou plano: as próximas também seriam recusadas */
const PARA_O_RODIZIO = new Set(['limite', 'sem-token', 'plano']);

export class AtualizarBolsaUseCase implements UseCase<void, RelatorioDaBolsa> {
  constructor(
    private readonly bolsa: BolsaRepository,
    private readonly fonte: FonteDaBolsa,
    private readonly fonteDeJuros: FonteDeJuros,
    private readonly logger: BolsaLogger,
    private readonly clock: Clock,
    private readonly config: AtualizarBolsaConfig,
  ) {}

  async execute(): Promise<RelatorioDaBolsa> {
    const agora = this.clock.now();
    const hoje = dataNoFuso(agora);
    const relatorio: RelatorioDaBolsa = {
      data: hoje,
      situacao: 'feita',
      pedidos: 0,
      pedidosNoMes: 0,
      acoesNaLista: 0,
      universo: 0,
      fundamentosBuscados: 0,
      fundamentosFalharam: 0,
      analises: 0,
      juros: null,
    };
    const terminar = (situacao: SituacaoDaVarredura) => ({ ...relatorio, situacao });

    if (!ehDiaUtil(hoje)) return terminar('sem-pregao');
    if (!this.fonte.ligada) return terminar('sem-fonte');

    let usados = await this.bolsa.pedidosNoMes(mesDaData(hoje));
    relatorio.pedidosNoMes = usados;
    if ((await this.bolsa.buscarVarredura(hoje))?.concluidaEm) return terminar('ja-feita');
    if (usados >= this.config.cotaMensal) return terminar('cota-do-mes');

    const contar = async (pedidos: number) => {
      if (pedidos <= 0) return;
      await this.bolsa.registrarPedidos(hoje, pedidos);
      usados += pedidos;
      relatorio.pedidos += pedidos;
      relatorio.pedidosNoMes = usados;
    };

    // 1. a lista
    const lista = await this.fonte.listar();
    await contar(1);
    if (lista.tipo === 'fora-do-ar') {
      this.logger.warn('A lista da bolsa não veio', { motivo: lista.motivo, data: hoje });
      return terminar('fonte-fora-do-ar');
    }
    const deHoje = cotacoesDaLista(lista.itens, hoje);
    relatorio.acoesNaLista = deHoje.length;

    const guardadas = (await this.bolsa.listarCotacoesDesde(inicioDoGuardado(hoje))).filter((c) => c.data < hoje);
    const ultimoPregao = guardadas.reduce<string | null>((ultimo, c) => (ultimo === null || c.data > ultimo ? c.data : ultimo), null);
    if (semPregao(deHoje, guardadas.filter((c) => c.data === ultimoPregao))) return terminar('sem-pregao');
    await this.bolsa.salvarCotacoes(deHoje);

    // 2. o universo
    const universo = universoLiquido(deHoje, porCodigo(await this.bolsa.listarCotacoesDesde(inicioDoGuardado(hoje))));
    relatorio.universo = universo.length;

    // 3. o rodízio dos fundamentos
    const fundamentos = new Map((await this.bolsa.listarFundamentos()).map((f) => [f.codigo, f]));
    const fila = filaDeFundamentos(universo, new Map([...fundamentos].map(([codigo, f]) => [codigo, f.buscadoEm])), agora);
    const porDia = this.config.fundamentosPorDia ?? REGRAS_DA_BOLSA.fundamentosPorDia;
    for (const codigo of fila) {
      if (relatorio.fundamentosBuscados + relatorio.fundamentosFalharam >= porDia) break;
      if (usados >= this.config.cotaMensal) break;

      const { pedidos, resultado } = await this.fonte.buscar(codigo);
      await contar(pedidos);
      if (resultado.tipo === 'fora-do-ar') {
        relatorio.fundamentosFalharam++;
        this.logger.warn('A busca da ação falhou', { codigo, motivo: resultado.motivo, data: hoje });
        if (PARA_O_RODIZIO.has(resultado.motivo)) break;
        continue;
      }
      // a fonte não conhece a ação: guarda vazio, pra ela esperar o mês inteiro como as outras
      const novo: FundamentosDaAcao = {
        codigo,
        acao: resultado.tipo === 'achou' ? semVelas(resultado.acao) : { symbol: codigo },
        buscadoEm: agora,
      };
      await this.bolsa.salvarFundamentos(novo);
      fundamentos.set(codigo, novo);
      if (resultado.tipo === 'achou') {
        await this.bolsa.salvarCotacoes(velasDaBrapi(codigo, resultado.acao, hoje));
        relatorio.fundamentosBuscados++;
      } else {
        relatorio.fundamentosFalharam++;
      }
    }

    // 4. os juros do dia
    let juros: JurosDoDia = { cdi: null, ipca: null };
    try {
      juros = jurosParaGuardar(await this.fonteDeJuros.buscar());
    } catch (erro) {
      this.logger.warn('Os juros do dia não vieram', { erro: erro instanceof Error ? erro.message : String(erro) });
    }
    relatorio.juros = juros;

    // 5. as análises
    const cotacoes = porCodigo(await this.bolsa.listarCotacoesDesde(inicioDoGuardado(hoje)));
    const precos = new Map(deHoje.map((c) => [c.codigo, c.fechamento]));
    const analises: AnaliseDaAcao[] = [];
    for (const codigo of universo) {
      const doCodigo = fundamentos.get(codigo);
      const preco = precos.get(codigo);
      if (!doCodigo || preco === undefined) continue;
      const dados = dadosDaBrapi(acaoDoDia(doCodigo, cotacoes.get(codigo) ?? [], preco, agora), codigo, agora);
      if (dados) analises.push({ codigo, data: hoje, dados });
    }
    await this.bolsa.trocarAnalises(hoje, analises);
    await this.bolsa.concluirVarredura(hoje, juros, agora);
    await this.bolsa.apagarCotacoesAntesDe(inicioDoGuardado(hoje));
    relatorio.analises = analises.length;

    return terminar('feita');
  }
}
