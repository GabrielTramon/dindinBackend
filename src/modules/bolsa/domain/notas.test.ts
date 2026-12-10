import { describe, expect, it } from 'vitest';
import { analisarAcao } from '../../../shared/motor/analise-acao';
import type { DadosDaAcao } from '../../../shared/motor/dados-da-acao';
import { entradaDaAnalise, notasDaBolsa } from './notas';

// códigos de mentira, como em todo exemplo do dindin
const dados = (codigo: string, extra: Partial<DadosDaAcao> = {}): DadosDaAcao => ({
  codigo,
  nome: `Empresa ${codigo}`,
  preco: 20,
  precoEm: null,
  periodos: { '1a': { minima: 18, maxima: 30, valorizacao: 10 }, '3m': { minima: 19, maxima: 22, valorizacao: -3 } },
  pl: 8,
  roe: 20,
  dividaEbitda: 1,
  dy: 7,
  bancoOuSeguradora: false,
  lucros: null,
  ...extra,
});
const JUROS = { cdi: 14.9, ipca: 4.5 };

describe('notasDaBolsa', () => {
  const analises = [
    { codigo: 'EFGH3', data: '2026-12-10', dados: dados('EFGH3', { pl: 30 }) },
    { codigo: 'ABCD3', data: '2026-12-10', dados: dados('ABCD3') },
    { codigo: 'IJKL4', data: '2026-12-10', dados: dados('IJKL4', { dy: null }) },
    // sem P/L não há nota: fica fora
    { codigo: 'MNOP3', data: '2026-12-10', dados: dados('MNOP3', { pl: null }) },
  ];

  it('a nota da calculadora (a mesma conta do alerta), da maior pra menor, só com o que a tela usa', () => {
    const notas = notasDaBolsa(analises, 'dividendos', '1a', JUROS);
    expect(notas.map((n) => n.codigo)).toEqual(['ABCD3', 'IJKL4', 'EFGH3']);
    const esperada = analisarAcao(entradaDaAnalise(analises[1]!.dados, 'dividendos', '1a', JUROS))!.nota;
    expect(notas[0]).toEqual({ codigo: 'ABCD3', nome: 'Empresa ABCD3', nota: esperada, dy: 7 });
    expect(notas[1]!.dy).toBeNull();
    // nada dos números crus da fonte
    expect(Object.keys(notas[0]!).sort()).toEqual(['codigo', 'dy', 'nome', 'nota']);
  });

  it('o foco e o período mudam a nota; empate fica por código', () => {
    const porAno = notasDaBolsa(analises, 'valorizacao', '1a', JUROS);
    const porTrimestre = notasDaBolsa(analises, 'valorizacao', '3m', JUROS);
    expect(porAno.find((n) => n.codigo === 'ABCD3')!.nota).not.toBe(porTrimestre.find((n) => n.codigo === 'ABCD3')!.nota);
    // no foco em valorização o DY não pesa: ABCD3 e IJKL4 empatam
    expect(porAno.slice(0, 2).map((n) => n.codigo)).toEqual(['ABCD3', 'IJKL4']);
    expect(porAno[0]!.nota).toBe(porAno[1]!.nota);
  });

  it('período que a análise não tem: a ação fica sem nota', () => {
    expect(notasDaBolsa(analises, 'dividendos', '30d', JUROS)).toEqual([]);
  });
});
