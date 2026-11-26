import type { Clock } from '../../../shared/application/ports';
import type { UseCase } from '../../../shared/application/use-case';
import { dataNoFuso, somarDias } from '../../../shared/motor/datas';
import {
  SERIES_INDICE,
  desdeDaConsulta,
  inicioDaSerie,
  pontosParaGuardar,
  proximaData,
  type IndicesPorSerie,
  type PontoIndice,
  type SerieIndice,
} from '../domain/indice';
import type { IndicesRepository } from '../domain/indices-repository';
import type { IndicesLogger, IndicesProvider } from './ports';

/** No máximo uma busca por série na fonte a cada meia hora, por processo. */
export const INTERVALO_ENTRE_BUSCAS_MS = 30 * 60 * 1000;

export interface ObterIndicesInput {
  /** "AAAA-MM-DD": de quando a carteira precisa (o dado mais antigo dos investimentos pós-fixados) */
  desde: string;
}

/** um trecho de datas que falta no cache, as duas pontas inclusive */
type Trecho = readonly [de: string, ate: string];

interface Tentativa {
  /** quando a série foi buscada (ms) */
  em: number;
  /** o início mais antigo já pedido dentro da meia hora dessa busca */
  inicio: string;
}

function descrever(erro: unknown): unknown {
  return erro instanceof Error ? { name: erro.name, message: erro.message } : String(erro);
}

/*
  GET /indices: a resposta é SEMPRE o cache do banco; a fonte (o Banco Central)
  só completa o cache. Por isso a rota nunca depende dela estar no ar.

  - Busca só o que falta: antes do primeiro dado guardado (até o `desde`
    pedido) e depois do último (até hoje). O miolo nunca é buscado de novo.
  - No máximo UMA busca por série a cada meia hora, neste processo — fora do ar
    ou não, o Banco Central não é martelado e a rota não espera um tempo limite
    a cada pedido. A exceção é um `desde` mais antigo do que o já pedido nessa
    meia hora: aí busca na hora, e só o trecho de antes. Sem ela, quem cadastra
    um investimento antigo logo depois do primeiro ficaria até meia hora (mais a
    hora de cache do navegador) sem índice no período antigo.
  - Fonte fora do ar, lenta ou com resposta estranha: vai pro log e a série
    volta com o que já tem (vazia, se não tem nada). Nunca 500 por causa dela.
  - O banco é lido e gravado em sequência; só a ida à fonte é em paralelo (com
    o Banco Central lento, a espera é a da série mais lenta, não a soma). Fora
    de transação de propósito: uma busca que falhou não desfaz as outras.

  `hoje` é o dia em São Paulo (dataNoFuso), do relógio injetado — o mesmo que
  marca as tentativas, e que os testes adiantam pra passar a meia hora.
*/
export class ObterIndicesUseCase implements UseCase<ObterIndicesInput, IndicesPorSerie> {
  private readonly tentativas = new Map<SerieIndice, Tentativa>();

  constructor(
    private readonly indices: IndicesRepository,
    private readonly provider: IndicesProvider,
    private readonly logger: IndicesLogger,
    private readonly clock: Clock,
  ) {}

  async execute({ desde }: ObterIndicesInput): Promise<IndicesPorSerie> {
    const agora = this.clock.now();
    const hoje = dataNoFuso(agora);
    const inicio = desdeDaConsulta(desde, hoje);

    const faltas: Array<{ serie: SerieIndice; trechos: Trecho[] }> = [];
    for (const serie of SERIES_INDICE) {
      const trechos = await this.trechosQueFaltam(serie, inicioDaSerie(serie, inicio), hoje, agora.getTime());
      if (trechos.length > 0) faltas.push({ serie, trechos });
    }

    const buscados = await Promise.all(faltas.map(({ serie, trechos }) => this.buscar(serie, trechos)));
    for (const { serie, pontos } of buscados) {
      if (pontos.length > 0) await this.indices.saveAll(serie, pontos);
    }

    return {
      cdi: await this.indices.listSince('cdi', inicioDaSerie('cdi', inicio)),
      selic: await this.indices.listSince('selic', inicioDaSerie('selic', inicio)),
      ipca: await this.indices.listSince('ipca', inicioDaSerie('ipca', inicio)),
    };
  }

  /**
   * Os trechos que faltam no cache da série. A tentativa é reservada ANTES de
   * ir ao banco: dois pedidos ao mesmo tempo não buscam a mesma série duas vezes.
   */
  private async trechosQueFaltam(serie: SerieIndice, inicio: string, hoje: string, agoraMs: number): Promise<Trecho[]> {
    const anterior = this.tentativas.get(serie);
    const recente = anterior !== undefined && agoraMs - anterior.em < INTERVALO_ENTRE_BUSCAS_MS;
    if (recente) {
      if (inicio >= anterior.inicio) return [];
      // um início mais antigo: só o trecho de antes; a atualização do fim continua na meia hora dela
      this.tentativas.set(serie, { em: anterior.em, inicio });
    } else {
      this.tentativas.set(serie, { em: agoraMs, inicio });
    }

    const primeira = await this.indices.firstDate(serie);
    if (primeira === null) return [[inicio, hoje]];

    const trechos: Trecho[] = [];
    if (inicio < primeira) trechos.push([inicio, somarDias(primeira, -1)]);
    if (!recente) {
      const ultima = (await this.indices.lastDate(serie)) ?? primeira;
      const proxima = proximaData(serie, ultima);
      if (proxima <= hoje) trechos.push([proxima, hoje]);
    }
    return trechos;
  }

  /** Os trechos de uma série, na fonte. A primeira falha encerra a série: com a fonte fora do ar, a próxima também cairia. */
  private async buscar(serie: SerieIndice, trechos: readonly Trecho[]): Promise<{ serie: SerieIndice; pontos: PontoIndice[] }> {
    const pontos: PontoIndice[] = [];
    for (const [de, ate] of trechos) {
      try {
        pontos.push(...pontosParaGuardar(serie, await this.provider.buscar(serie, de, ate), de, ate));
      } catch (erro) {
        this.registrar('Não deu pra buscar o índice na fonte; a resposta segue com o que está guardado', {
          serie,
          de,
          ate,
          erro: descrever(erro),
        });
        break;
      }
    }
    return { serie, pontos };
  }

  private registrar(message: string, context: Record<string, unknown>): void {
    try {
      this.logger.warn(message, context);
    } catch {
      // um log quebrado não pode virar 500 numa rota que promete nunca dar 500 por causa da fonte
    }
  }
}
