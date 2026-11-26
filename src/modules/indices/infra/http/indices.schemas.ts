import { z } from 'zod';

/*
  Formato da entrada HTTP. Se o dia existe, se vem depois de hoje e o piso de
  2000-01-01 são regra do caso de uso (desdeDaConsulta), com o relógio dele.
*/

export const indicesQuery = z.object({
  desde: z.string({ error: 'Informe a data' }).regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'Data inválida' }),
});
