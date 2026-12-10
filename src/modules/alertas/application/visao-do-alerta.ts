import type { BolsaRepository } from '../../bolsa';
import type { ConfigDoAlerta } from '../domain/alerta-de-acoes';
import { notasDoDia, type AcaoNaFaixa } from '../domain/faixa';

/** O que a tela do alerta mostra: a escolha e, da última varredura concluída, as ações na faixa. */
export interface VisaoDoAlerta {
  alerta: ConfigDoAlerta & {
    /** false: a pessoa ainda não salvou; a escolha é a padrão */
    salvo: boolean;
  };
  /** null: nenhuma varredura concluída ainda */
  varredura: {
    /** o pregão */
    data: string;
    cdi: number | null;
    ipca: number | null;
    /** quantas ações tiveram nota (as líquidas com fundamentos) */
    comNota: number;
    naFaixa: AcaoNaFaixa[];
  } | null;
}

export async function visaoDoAlerta(config: ConfigDoAlerta, salvo: boolean, bolsa: BolsaRepository): Promise<VisaoDoAlerta> {
  const varredura = await bolsa.ultimaVarreduraConcluida();
  if (!varredura) return { alerta: { ...config, salvo }, varredura: null };
  const notas = notasDoDia(await bolsa.listarAnalises(), config, varredura);
  return {
    alerta: { ...config, salvo },
    varredura: { data: varredura.data, cdi: varredura.cdi, ipca: varredura.ipca, ...notas },
  };
}
