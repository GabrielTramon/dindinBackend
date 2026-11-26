import { ValidationError } from '../../../shared/domain/errors';
import { CONFIRA_OS_CAMPOS } from '../../../shared/domain/guards';
import { ehDataValida, mesDaData, somarDias, somarMeses } from '../../../shared/motor/datas';
import { erroDeDataNoFuturo } from '../../../shared/motor/investimentos';

/*
  Os índices oficiais que fazem a renda fixa pós-fixada render na carteira
  (motor/carteira.ts): CDI e Selic, a taxa de cada dia útil; IPCA, a inflação
  de cada mês. Dado PÚBLICO, do Banco Central — de ninguém: não entra na
  exportação LGPD nem na exclusão de conta.

  O formato é o do motor (`PontoIndice`): data "AAAA-MM-DD" (o dia útil; no
  IPCA, o primeiro dia do mês) e a taxa do período em FRAÇÃO — o Banco Central
  publica em %: 0,050788% ao dia é 0.00050788.
*/

export const SERIES_INDICE = ['cdi', 'selic', 'ipca'] as const;
export type SerieIndice = (typeof SERIES_INDICE)[number];

export interface PontoIndice {
  /** CDI e Selic: o dia útil; IPCA: o primeiro dia do mês ("2026-10-01") */
  data: string;
  /** a taxa do período em fração: ao dia (CDI, Selic) ou ao mês (IPCA) */
  valor: number;
}

export type IndicesPorSerie = Record<SerieIndice, PontoIndice[]>;

/** Ninguém precisa de índice de antes disso: `desde` mais antigo vira esta data. */
export const DATA_MINIMA_INDICES = '2000-01-01';

/** Casas guardadas (Decimal(14,10) no banco): com mais, o banco arredondaria calado e a memória divergiria. */
export const CASAS_INDICE = 10;

/** Uma taxa de 100% num dia (ou num mês) não é índice, é erro: nenhuma série chega perto. */
const TAXA_MAXIMA = 1;

const ehMensal = (serie: SerieIndice) => serie === 'ipca';

/** "2026-11-25" → "2026-11-01" */
export function inicioDoMes(data: string): string {
  return `${mesDaData(data)}-01`;
}

/** Desde quando a série é pedida: CDI e Selic desde `desde`; o IPCA desde o MÊS de `desde`. */
export function inicioDaSerie(serie: SerieIndice, desde: string): string {
  return ehMensal(serie) ? inicioDoMes(desde) : desde;
}

/** O primeiro dia que pode ter dado novo depois de `ultima`: o dia seguinte, ou o 1º do mês seguinte (IPCA). */
export function proximaData(serie: SerieIndice, ultima: string): string {
  return ehMensal(serie) ? `${somarMeses(mesDaData(ultima), 1)}-01` : somarDias(ultima, 1);
}

/**
 * O `desde` que vale pra consulta: antes de DATA_MINIMA_INDICES vira ela.
 *
 * @throws ValidationError data que não existe, ou depois de hoje (no fuso do produto, que vem de fora)
 */
export function desdeDaConsulta(desde: string, hoje: string): string {
  if (!ehDataValida(desde)) throw new ValidationError(CONFIRA_OS_CAMPOS, { desde: 'Data inválida' });
  const noFuturo = erroDeDataNoFuturo(desde, hoje);
  if (noFuturo) throw new ValidationError(CONFIRA_OS_CAMPOS, { desde: noFuturo });
  return desde < DATA_MINIMA_INDICES ? DATA_MINIMA_INDICES : desde;
}

/**
 * O que dá pra guardar do que a fonte devolveu pro trecho de `de` a `ate`: data
 * que existe e cai no trecho (no IPCA, o 1º do mês), taxa finita e plausível,
 * em no máximo CASAS_INDICE casas; uma por data, em ordem. O resto fica de
 * fora: a fonte é de fora, e o cache é pra sempre.
 */
export function pontosParaGuardar(
  serie: SerieIndice,
  pontos: readonly PontoIndice[],
  de: string,
  ate: string,
): PontoIndice[] {
  const porData = new Map<string, number>();
  for (const ponto of pontos) {
    if (typeof ponto?.data !== 'string' || !ehDataValida(ponto.data)) continue;
    const data = ehMensal(serie) ? inicioDoMes(ponto.data) : ponto.data;
    const valor = ponto.valor;
    if (data < de || data > ate || porData.has(data)) continue;
    if (typeof valor !== 'number' || !Number.isFinite(valor) || Math.abs(valor) >= TAXA_MAXIMA) continue;
    // toFixed devolve o decimal mais próximo; o Number dele é o mesmo número que o banco devolve
    porData.set(data, Number(valor.toFixed(CASAS_INDICE)));
  }
  return [...porData]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([data, valor]) => ({ data, valor }));
}
