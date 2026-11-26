import { describe, expect, it } from 'vitest';
import { dateOnlyFromDb, dateOnlyToDb } from './date-only';

describe('date-only (coluna DATE ⇄ "AAAA-MM-DD")', () => {
  it.each(['2026-01-01', '2026-12-31', '2028-02-29', '1970-01-01'])('%s vai como meia-noite UTC e volta igual', (data) => {
    const noBanco = dateOnlyToDb(data);
    expect(noBanco.toISOString()).toBe(`${data}T00:00:00.000Z`);
    expect(dateOnlyFromDb(noBanco)).toBe(data);
  });

  it('a volta lê o dia em UTC: a meia-noite UTC do dia 1º é dia 1º em qualquer fuso do processo', () => {
    expect(dateOnlyFromDb(new Date('2026-01-01T00:00:00.000Z'))).toBe('2026-01-01');
    expect(dateOnlyFromDb(new Date('2026-12-31T00:00:00.000Z'))).toBe('2026-12-31');
  });

  it('fora do formato é defeito de quem chamou, não vira data errada no banco', () => {
    expect(() => dateOnlyToDb('31/12/2026')).toThrow('AAAA-MM-DD');
    expect(() => dateOnlyToDb('2026-12-31T10:00:00Z')).toThrow('AAAA-MM-DD');
  });
});
