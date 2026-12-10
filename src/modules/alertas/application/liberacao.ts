import { ForbiddenError } from '../../../shared/domain/errors';
import type { SubscribersRepository } from '../../identidade';
import type { LiberacaoDosAlertas } from './ports';

export const ALERTA_NAO_LIBERADO = 'O alerta de ações ainda não está liberado pra sua conta.';

/** @throws ForbiddenError (403) quando a conta não está na lista dos liberados (ou sumiu) */
export async function exigirLiberacao(
  subscribers: SubscribersRepository,
  liberacao: LiberacaoDosAlertas,
  subscriberId: string,
): Promise<void> {
  const conta = await subscribers.findById(subscriberId);
  if (!conta || !liberacao.liberado(conta.email)) throw new ForbiddenError(ALERTA_NAO_LIBERADO);
}
