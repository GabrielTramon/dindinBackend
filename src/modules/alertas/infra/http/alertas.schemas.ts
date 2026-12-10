import { z } from 'zod';

/*
  Formato da entrada HTTP: tipos e obrigatórios. Faixa de 0 a 100, mínima <=
  máxima e os valores do foco e do período são regra da entidade
  (validarConfig), com as mensagens da tela.
*/

export const salvarAlertaBody = z.object({
  notaMinima: z.number({ error: 'Informe a nota mínima' }),
  notaMaxima: z.number({ error: 'Informe a nota máxima' }),
  objetivo: z.string({ error: 'Escolha dividendos ou valorização' }),
  periodo: z.string({ error: 'Escolha o período do preço' }),
  ativo: z.boolean({ error: 'Diga se o alerta fica ligado' }),
});
