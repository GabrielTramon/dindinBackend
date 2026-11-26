import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { commonSchemas } from '../infra/http/validation';
import { ValidationError } from './errors';
import { FieldErrors, hasAtMostDecimals, hasAtMostTwoDecimals, isValidMoney, validateAll } from './guards';

describe('hasAtMostTwoDecimals', () => {
  it.each([0, 0.01, 0.07, 0.29, 1.1, 2.3, 4.35, 9.95, 19.99, 150.7, 1234.56, 2500.99, 9_999_999_999.99])(
    'aceita %d',
    (v) => {
      expect(hasAtMostTwoDecimals(v)).toBe(true);
    },
  );

  it.each([19.991, 10.005, 0.004, 0.1 + 0.2, Number.NaN, Number.POSITIVE_INFINITY])('recusa %d', (v) => {
    expect(hasAtMostTwoDecimals(v)).toBe(false);
  });

  it('aceita todos os valores com centavos de R$ 0,00 a R$ 10.000,00 (a regra antiga recusava 131 mil deles)', () => {
    let recusados = 0;
    for (let centavos = 0; centavos <= 1_000_000; centavos++) {
      if (!hasAtMostTwoDecimals(centavos / 100)) recusados++;
    }
    expect(recusados).toBe(0);
  });

  it('taxa com 4 casas', () => {
    expect(hasAtMostDecimals(4.3, 4)).toBe(true);
    expect(hasAtMostDecimals(0.1234, 4)).toBe(true);
    expect(hasAtMostDecimals(0.12345, 4)).toBe(false);
  });
});

describe('isValidMoney', () => {
  it('zero só com allowZero; teto do Decimal(12,2)', () => {
    expect(isValidMoney(0)).toBe(false);
    expect(isValidMoney(0, { allowZero: true })).toBe(true);
    expect(isValidMoney(19.99)).toBe(true);
    expect(isValidMoney(-0.01, { allowZero: true })).toBe(false);
    expect(isValidMoney(10_000_000_000)).toBe(false);
  });
});

describe('commonSchemas.money / moneyOrZero', () => {
  it('aceitam centavos e recusam 3 casas com mensagem', () => {
    expect(commonSchemas.money.safeParse(19.99).success).toBe(true);
    expect(commonSchemas.moneyOrZero.safeParse(1.1).success).toBe(true);
    const r = commonSchemas.money.safeParse(10.005);
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe('No máximo 2 casas decimais');
  });
});

describe('validateAll / FieldErrors', () => {
  const schema = z.object({
    nome: z.string({ error: 'Informe o nome' }).trim().min(1, { error: 'Informe o nome' }),
    idade: z.number({ error: 'Informe a idade' }).int({ error: 'Idade inteira' }).positive({ error: 'Idade positiva' }),
  });

  /** o ValidationError lançado, pra conferir mensagem e details */
  function recusa(fn: () => unknown): ValidationError {
    try {
      fn();
    } catch (e) {
      expect(e).toBeInstanceOf(ValidationError);
      return e as ValidationError;
    }
    return expect.unreachable();
  }

  it('devolve o valor já normalizado pelo schema', () => {
    expect(validateAll(schema, { nome: '  Ana ', idade: 30 })).toEqual({ nome: 'Ana', idade: 30 });
  });

  it('recusa com TODAS as mensagens, uma por campo (a primeira de cada), e a frase de cima', () => {
    const erro = recusa(() => validateAll(schema, { nome: ' ', idade: -1.5 }));
    expect(erro.message).toBe('Confira os campos destacados.');
    expect(erro.details).toEqual({ nome: 'Informe o nome', idade: 'Idade inteira' });
  });

  it('o prefixo vai na frente do caminho; erro do objeto inteiro fica no próprio prefixo', () => {
    expect(recusa(() => validateAll(schema, { nome: 'Ana' }, 'lancamento.')).details).toEqual({
      'lancamento.idade': 'Informe a idade',
    });
    expect(recusa(() => validateAll(schema, 'não é objeto', 'cotacao.')).details).toEqual({
      cotacao: expect.any(String),
    });
    expect(Object.keys(recusa(() => validateAll(schema, null)).details ?? {})).toEqual(['_']);
  });

  it('FieldErrors junta vários schemas e mensagens à mão; campo que já tem mensagem fica com a dele', () => {
    const erros = new FieldErrors();
    expect(erros.check(schema, { nome: 'Ana', idade: 3 })).toEqual({ ok: true, data: { nome: 'Ana', idade: 3 } });
    expect(erros.check(schema, { nome: '', idade: 3 }, 'lancamento.')).toEqual({ ok: false });
    erros.add('lancamento.nome', 'outra mensagem');
    erros.add('cotacao.data', 'A data não pode ser depois de hoje');
    expect(erros.has('lancamento.nome')).toBe(true);
    expect(erros.has('lancamento.idade')).toBe(false);
    expect(recusa(() => erros.throwIfAny()).details).toEqual({
      'lancamento.nome': 'Informe o nome',
      'cotacao.data': 'A data não pode ser depois de hoje',
    });
  });

  it('sem mensagem nenhuma, throwIfAny não lança', () => {
    expect(() => new FieldErrors().throwIfAny()).not.toThrow();
  });
});
