import { z } from 'zod';

/** o foco e o período da nota; o alerta e a varredura só têm 30 dias, 3 meses e 1 ano (os de anos são só da calculadora) */
export const notasDaBolsaQuery = z.object({
  objetivo: z.enum(['dividendos', 'valorizacao'], { error: 'Escolha dividendos ou valorização' }).default('dividendos'),
  periodo: z.enum(['30d', '3m', '1a'], { error: 'Escolha o período: 30d, 3m ou 1a' }).default('1a'),
});
