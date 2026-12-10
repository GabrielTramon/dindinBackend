import { analisarAcao, type Veredito } from '../../../shared/motor/analise-acao';
import { entradaDaAnalise, type AnaliseDaAcao, type JurosDoDia } from '../../bolsa';
import type { ConfigDoAlerta } from './alerta-de-acoes';

/*
  A nota de cada ação do dia, pela MESMA conta da calculadora (analisarAcao,
  do motor), com a entrada montada como a busca pelo código monta na tela: o
  número que a busca não trouxe fica vazio — e campo vazio nunca sobe a nota.
  Sem os obrigatórios (preço, faixa do período, P/L, ROE…), a ação fica sem
  nota e fora da lista.
*/

export interface AcaoNaFaixa {
  codigo: string;
  nome: string | null;
  /** inteira, de 0 a 100 */
  nota: number;
  veredito: Veredito;
  preco: number;
}

export interface NotasDoDia {
  /** quantas ações tiveram nota */
  comNota: number;
  /** as que caíram na faixa, da maior nota pra menor (empate: por código) */
  naFaixa: AcaoNaFaixa[];
}

// a entrada da calculadora mora no módulo bolsa desde 10/12/2026 (o filtro da calculadora usa a mesma)
export { entradaDaAnalise };

export function notasDoDia(analises: readonly AnaliseDaAcao[], config: ConfigDoAlerta, juros: JurosDoDia): NotasDoDia {
  let comNota = 0;
  const naFaixa: AcaoNaFaixa[] = [];
  for (const { codigo, dados } of analises) {
    const resultado = analisarAcao(entradaDaAnalise(dados, config.objetivo, config.periodo, juros));
    if (!resultado) continue;
    comNota++;
    if (resultado.nota < config.notaMinima || resultado.nota > config.notaMaxima) continue;
    naFaixa.push({ codigo, nome: dados.nome, nota: resultado.nota, veredito: resultado.veredito, preco: dados.preco });
  }
  naFaixa.sort((a, b) => b.nota - a.nota || a.codigo.localeCompare(b.codigo));
  return { comNota, naFaixa };
}
