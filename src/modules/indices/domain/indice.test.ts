import { describe, expect, it } from 'vitest';
import { ValidationError } from '../../../shared/domain/errors';
import { desdeDaConsulta, inicioDaSerie, inicioDoMes, pontosParaGuardar, proximaData } from './indice';

describe('índices: datas', () => {
  it('o IPCA é pedido desde o mês de `desde`; CDI e Selic desde o próprio dia', () => {
    expect(inicioDoMes('2026-11-25')).toBe('2026-11-01');
    expect(inicioDaSerie('ipca', '2026-09-15')).toBe('2026-09-01');
    expect(inicioDaSerie('cdi', '2026-09-15')).toBe('2026-09-15');
    expect(inicioDaSerie('selic', '2026-09-15')).toBe('2026-09-15');
  });

  it('depois do último dado: o dia seguinte; no IPCA, o 1º do mês seguinte (virando o ano)', () => {
    expect(proximaData('cdi', '2026-11-25')).toBe('2026-11-26');
    expect(proximaData('selic', '2026-12-31')).toBe('2027-01-01');
    expect(proximaData('ipca', '2026-10-01')).toBe('2026-11-01');
    expect(proximaData('ipca', '2026-12-01')).toBe('2027-01-01');
  });
});

describe('desdeDaConsulta', () => {
  const recusa = (desde: string, hoje = '2026-11-26') => {
    try {
      desdeDaConsulta(desde, hoje);
    } catch (e) {
      expect(e).toBeInstanceOf(ValidationError);
      return (e as ValidationError).details;
    }
    return expect.unreachable();
  };

  it('vale de 2000-01-01 até hoje; antes de 2000 vira 2000-01-01', () => {
    expect(desdeDaConsulta('2026-11-26', '2026-11-26')).toBe('2026-11-26');
    expect(desdeDaConsulta('2000-01-01', '2026-11-26')).toBe('2000-01-01');
    expect(desdeDaConsulta('1999-12-31', '2026-11-26')).toBe('2000-01-01');
    expect(desdeDaConsulta('1950-06-15', '2026-11-26')).toBe('2000-01-01');
  });

  it('depois de hoje, ou data que não existe → 400 no campo desde', () => {
    expect(recusa('2026-11-27')).toEqual({ desde: 'A data não pode ser depois de hoje' });
    expect(recusa('2026-02-30')).toEqual({ desde: 'Data inválida' });
    expect(recusa('26/11/2026')).toEqual({ desde: 'Data inválida' });
  });
});

describe('pontosParaGuardar', () => {
  it('só o período pedido, uma por data (vale a primeira), em ordem e em 10 casas', () => {
    expect(
      pontosParaGuardar(
        'cdi',
        [
          { data: '2026-11-25', valor: 0.00050788 },
          { data: '2026-11-18', valor: 0.0005 },
          { data: '2026-11-19', valor: 0.0005078799999999999 },
          { data: '2026-11-19', valor: 0.9 },
          { data: '2026-11-26', valor: 0.0005 },
        ],
        '2026-11-19',
        '2026-11-25',
      ),
    ).toEqual([
      { data: '2026-11-19', valor: 0.00050788 },
      { data: '2026-11-25', valor: 0.00050788 },
    ]);
  });

  it('IPCA vai pro 1º do mês; data que não existe, taxa não finita ou absurda ficam de fora', () => {
    expect(
      pontosParaGuardar(
        'ipca',
        [
          { data: '2026-10-15', valor: 0.0014 },
          { data: '2026-09-01', valor: Number.NaN },
          { data: '2026-08-01', valor: 1.5 },
          { data: '2026-07-01', valor: -0.0032 },
          { data: '2026-02-30', valor: 0.001 },
          { data: 'ontem', valor: 0.001 },
        ],
        '2026-01-01',
        '2026-11-26',
      ),
    ).toEqual([
      { data: '2026-07-01', valor: -0.0032 },
      { data: '2026-10-01', valor: 0.0014 },
    ]);
  });
});
