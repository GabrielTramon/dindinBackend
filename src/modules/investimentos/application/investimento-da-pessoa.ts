import type { Clock } from '../../../shared/application/ports';
import { NotFoundError } from '../../../shared/domain/errors';
import { dataNoFuso } from '../../../shared/motor/datas';
import type { Investimento } from '../domain/investimento';
import type { InvestimentosRepository } from '../domain/investimentos-repository';

/*
  O que todo caso de uso que mexe num investimento faz antes de mexer: achar o
  investimento da pessoa e saber que dia é hoje.
*/

export const INVESTIMENTO_NAO_ENCONTRADO = 'Investimento não encontrado.';

/** O investimento, se for da pessoa. De outra pessoa responde igual a inexistente: não confirma que o id existe. */
export async function investimentoDaPessoa(
  investimentos: InvestimentosRepository,
  investimentoId: string,
  subscriberId: string,
): Promise<Investimento> {
  const investimento = await investimentos.findById(investimentoId, subscriberId);
  if (!investimento) throw new NotFoundError(INVESTIMENTO_NAO_ENCONTRADO);
  return investimento;
}

/**
 * O instante do pedido e o dia dele no fuso do produto (dataNoFuso, do motor):
 * às 23h30 de São Paulo, 02h30 UTC do dia seguinte, ainda é hoje aqui — e a
 * compra de hoje não pode ser recusada como "depois de hoje".
 */
export function agoraEHoje(clock: Clock): { agora: Date; hoje: string } {
  const agora = clock.now();
  return { agora, hoje: dataNoFuso(agora) };
}
