import { analisarAcao, type EntradaAnalise, type Objetivo, type PeriodoDoPreco } from '../../../shared/motor/analise-acao';
import type { DadosDaAcao } from '../../../shared/motor/dados-da-acao';
import type { AnaliseDaAcao, JurosDoDia } from './bolsa';

/*
  A nota de cada ação da última varredura, pela MESMA conta da calculadora
  (analisarAcao, do motor), com a entrada montada como a busca pelo código
  monta na tela: o número que a busca não trouxe fica vazio — e campo vazio
  nunca sobe a nota. Sem os obrigatórios (preço, faixa do período, P/L, ROE…),
  a ação fica sem nota e fora da lista.

  Quem usa: o alerta de ações por e-mail (módulo alertas, a faixa de cada
  conta) e o filtro da calculadora (GET /bolsa/notas). Morava no alertas até
  10/12/2026; veio pra cá quando o filtro passou a precisar dela.
*/

const ouVazio = <T>(v: T | null | undefined): T | undefined => (v === null ? undefined : v);

/** Os números da ação → a entrada da calculadora, pro foco e o período escolhidos, com as réguas da renda fixa do dia. */
export function entradaDaAnalise(dados: DadosDaAcao, objetivo: Objetivo, periodo: PeriodoDoPreco, juros: JurosDoDia): EntradaAnalise {
  const faixa = dados.periodos[periodo];
  return {
    objetivo,
    periodo,
    bancoOuSeguradora: dados.bancoOuSeguradora ?? false,
    precoAtual: dados.preco,
    minima: faixa?.minima,
    maxima: faixa?.maxima,
    valorizacao: ouVazio(faixa?.valorizacao),
    pl: ouVazio(dados.pl),
    roe: ouVazio(dados.roe),
    dividaEbitda: ouVazio(dados.dividaEbitda),
    dy: ouVazio(dados.dy),
    cdi: ouVazio(juros.cdi),
    ipca: ouVazio(juros.ipca),
    lucros: ouVazio(dados.lucros),
  };
}

/**
 * Uma linha do filtro: só o que a tela mostra e filtra. Os números crus da
 * fonte (preço, P/L, ROE…) não saem daqui: os termos da brapi proíbem servir
 * os dados dela como espelho; a nota é conta do dindin, e o DY é o filtro que
 * a pessoa pediu.
 */
export interface NotaDaAcao {
  codigo: string;
  nome: string | null;
  /** inteira, de 0 a 100 */
  nota: number;
  /** em %; null = a fonte não trouxe */
  dy: number | null;
}

/** As ações com nota, da maior pra menor (empate: por código). */
export function notasDaBolsa(
  analises: readonly AnaliseDaAcao[],
  objetivo: Objetivo,
  periodo: PeriodoDoPreco,
  juros: JurosDoDia,
): NotaDaAcao[] {
  const notas: NotaDaAcao[] = [];
  for (const { codigo, dados } of analises) {
    const resultado = analisarAcao(entradaDaAnalise(dados, objetivo, periodo, juros));
    if (!resultado) continue;
    notas.push({ codigo, nome: dados.nome, nota: resultado.nota, dy: dados.dy });
  }
  return notas.sort((a, b) => b.nota - a.nota || a.codigo.localeCompare(b.codigo));
}
