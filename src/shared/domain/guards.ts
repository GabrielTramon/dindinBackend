import type { z } from 'zod';
import { ValidationError } from './errors';

/*
  Guardas usadas pelas entidades pra proteger invariantes.

  Sempre que existe regra equivalente no motor (src/shared/motor/schema.ts),
  a entidade valida COM o schema do motor — mesmos limites e mesmas mensagens
  do frontend. Duas regras parecidas escritas à mão divergem na primeira
  mudança.
*/

export function invalid(field: string, message: string): never {
  throw new ValidationError(message, { [field]: message });
}

export function ensure(condition: boolean, field: string, message: string): asserts condition {
  if (!condition) invalid(field, message);
}

/** Valida um campo com um schema zod e devolve o valor já normalizado. */
export function validateField<S extends z.ZodType>(schema: S, value: unknown, field: string): z.output<S> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const path = issue?.path.length ? `${field}.${issue.path.map(String).join('.')}` : field;
  const message = issue?.message ?? 'Valor inválido';
  throw new ValidationError(message, { [path]: message });
}

/** A frase de cima quando a entrada tem campo errado; o `details` diz quais (a mesma da validação HTTP). */
export const CONFIRA_OS_CAMPOS = 'Confira os campos destacados.';

/**
 * Junta as mensagens de TODOS os campos errados antes de recusar — de um schema
 * ou de várias partes do mesmo pedido (os dados, a primeira operação, a
 * cotação) —, pra tela destacar tudo de uma vez em vez de um campo por envio.
 *
 * A chave é `prefixo` + o caminho do zod unido por "." (prefixo "lancamento."
 * + ["quantidade"] → "lancamento.quantidade"). Fica a primeira mensagem de
 * cada campo, como na validação HTTP.
 */
export class FieldErrors {
  private readonly details: Record<string, string> = {};

  /**
   * Valida com o schema e devolve o valor já normalizado (o que o schema
   * transforma: maiúsculas, espaços, "" → ausente). Quando algum campo não
   * passa, guarda as mensagens e devolve `{ ok: false }`.
   */
  check<S extends z.ZodType>(schema: S, value: unknown, prefix = ''): { ok: true; data: z.output<S> } | { ok: false } {
    const result = schema.safeParse(value);
    if (result.success) return { ok: true, data: result.data };
    for (const issue of result.error.issues) {
      const path = issue.path.map(String).join('.');
      // erro do objeto inteiro (sem caminho) fica no próprio prefixo, ou em "_"
      this.add(path ? `${prefix}${path}` : prefix.replace(/\.$/, '') || '_', issue.message);
    }
    return { ok: false };
  }

  /** Mensagem que o schema não sabe dar (ex.: data depois de hoje); campo que já tem mensagem fica com a dele. */
  add(field: string, message: string): void {
    if (!(field in this.details)) this.details[field] = message;
  }

  has(field: string): boolean {
    return field in this.details;
  }

  /** @throws ValidationError('Confira os campos destacados.', details) quando juntou alguma mensagem */
  throwIfAny(): void {
    if (Object.keys(this.details).length > 0) throw new ValidationError(CONFIRA_OS_CAMPOS, { ...this.details });
  }
}

/**
 * Valida com um schema zod e devolve o valor já normalizado. Diferente de
 * `validateField`, recusa com TODAS as mensagens, uma por campo (ver FieldErrors).
 *
 * @throws ValidationError('Confira os campos destacados.', details)
 */
export function validateAll<S extends z.ZodType>(schema: S, value: unknown, prefix = ''): z.output<S> {
  const errors = new FieldErrors();
  const result = errors.check(schema, value, prefix);
  if (result.ok) return result.data;
  errors.throwIfAny();
  // o zod sempre explica a recusa com pelo menos uma mensagem; isto não acontece
  throw new ValidationError(CONFIRA_OS_CAMPOS);
}

/** Tira espaço das pontas e junta espaços repetidos: "  Clube   do  bairro " → "Clube do bairro". */
export function normalizeName(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

/** Teto do Decimal(12,2) do banco. */
export const MAX_MONEY = 9_999_999_999.99;

/**
 * No máximo `casas` casas decimais.
 *
 * Não multiplica: 19.99 * 100 = 1998.9999999999998 em ponto flutuante, e a
 * comparação com Math.round recusava ~13% dos valores válidos (R$ 19,99,
 * R$ 1,10, R$ 0,07). toFixed arredonda pro decimal mais próximo e só volta
 * igual quando o número já tinha no máximo essas casas. Valores até o teto
 * nunca caem em notação exponencial no toFixed.
 */
export function hasAtMostDecimals(value: number, casas: number): boolean {
  return Number.isFinite(value) && Number(value.toFixed(casas)) === value;
}

export function hasAtMostTwoDecimals(value: number): boolean {
  return hasAtMostDecimals(value, 2);
}

export function isValidMoney(value: number, { allowZero = false } = {}): boolean {
  return (
    Number.isFinite(value) &&
    (allowZero ? value >= 0 : value > 0) &&
    value <= MAX_MONEY &&
    hasAtMostTwoDecimals(value)
  );
}

/**
 * Garante 2 casas num valor que já passou pela validação do motor. O Postgres
 * arredondaria 10.005 pra 10.01 em silêncio; a memória guardaria 10.005 — os
 * dois modos divergiriam.
 */
export function ensureMoneyPrecision(value: number, field: string): void {
  ensure(hasAtMostTwoDecimals(value), field, 'No máximo 2 casas decimais');
}
