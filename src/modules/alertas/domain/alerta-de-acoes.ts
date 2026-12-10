import { ValidationError } from '../../../shared/domain/errors';
import { CONFIRA_OS_CAMPOS } from '../../../shared/domain/guards';
import { REGUA, type Objetivo, type PeriodoDoPreco } from '../../../shared/motor/analise-acao';
import { somarDias } from '../../../shared/motor/datas';

/*
  O alerta de ações de uma pessoa: a faixa de nota (as mesmas notas de 0 a 100
  da calculadora de análise de ações), o foco e o período do preço — as duas
  escolhas da calculadora que mudam a nota. Um por conta.

  O e-mail sai quando uma ação ENTRA na faixa: `naFaixa` guarda o que estava
  na faixa na última varredura, e só o que não estava (e não foi avisado nos
  últimos DIAS_SEM_REPETIR_AVISO dias) vira aviso. Assim a ação que fica na
  faixa por semanas não manda e-mail todo dia, e a que sai e volta no dia
  seguinte (nota em 64, 65, 64…) não manda um por dia.

  Mudar a escolha (faixa, foco, período) ou religar o alerta zera `naFaixa`: o
  próximo e-mail traz o que está na faixa nova, menos o que já foi avisado na
  última semana.
*/

export const OBJETIVOS: readonly Objetivo[] = ['dividendos', 'valorizacao'];
export const PERIODOS: readonly PeriodoDoPreco[] = ['30d', '3m', '1a'];

/** a mesma ação não é avisada de novo antes disso */
export const DIAS_SEM_REPETIR_AVISO = 7;
/** avisos mais velhos que isso saem do registro (já não seguram nada) */
const DIAS_NO_REGISTRO = 30;

export interface ConfigDoAlerta {
  /** inteiras, de 0 a 100, mínima <= máxima */
  notaMinima: number;
  notaMaxima: number;
  objetivo: Objetivo;
  periodo: PeriodoDoPreco;
  /** desligado: guarda a escolha e não manda e-mail */
  ativo: boolean;
}

/** a tela começa daqui: a faixa do "Boa oportunidade" da calculadora, com o foco e o período que ela abre */
export const ALERTA_PADRAO: ConfigDoAlerta = {
  notaMinima: REGUA.veredito.boaDesde,
  notaMaxima: 100,
  objetivo: 'dividendos',
  periodo: '1a',
  ativo: true,
};

export interface AlertaDeAcoesProps extends ConfigDoAlerta {
  id: string;
  subscriberId: string;
  /** os códigos na faixa na última varredura, em ordem */
  naFaixa: string[];
  /** código → o dia ("AAAA-MM-DD") do último aviso */
  avisadosEm: Record<string, string>;
  /** o dia da última varredura que passou por este alerta */
  ultimaVarredura: string | null;
  criadoEm: Date;
  atualizadoEm: Date;
}

const ehNota = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 100;

/** @throws ValidationError com todas as mensagens por campo */
export function validarConfig(config: ConfigDoAlerta): ConfigDoAlerta {
  const erros: Record<string, string> = {};
  if (!ehNota(config.notaMinima)) erros.notaMinima = 'A nota vai de 0 a 100, sem casas.';
  if (!ehNota(config.notaMaxima)) erros.notaMaxima = 'A nota vai de 0 a 100, sem casas.';
  else if (ehNota(config.notaMinima) && config.notaMaxima < config.notaMinima) {
    erros.notaMaxima = 'A nota máxima precisa ser igual ou maior que a mínima.';
  }
  if (!OBJETIVOS.includes(config.objetivo)) erros.objetivo = 'Escolha dividendos ou valorização.';
  if (!PERIODOS.includes(config.periodo)) erros.periodo = 'Escolha 30 dias, 3 meses ou 1 ano.';
  if (typeof config.ativo !== 'boolean') erros.ativo = 'Diga se o alerta fica ligado.';
  if (Object.keys(erros).length > 0) throw new ValidationError(CONFIRA_OS_CAMPOS, erros);
  // campo a campo: uma chave a mais vinda de fora nunca entra
  return {
    notaMinima: config.notaMinima,
    notaMaxima: config.notaMaxima,
    objetivo: config.objetivo,
    periodo: config.periodo,
    ativo: config.ativo,
  };
}

function mesmaEscolha(a: ConfigDoAlerta, b: ConfigDoAlerta): boolean {
  return a.notaMinima === b.notaMinima && a.notaMaxima === b.notaMaxima && a.objetivo === b.objetivo && a.periodo === b.periodo;
}

export class AlertaDeAcoes {
  private constructor(private props: AlertaDeAcoesProps) {}

  static criar(input: { id: string; subscriberId: string; config: ConfigDoAlerta; agora: Date }): AlertaDeAcoes {
    return new AlertaDeAcoes({
      id: input.id,
      subscriberId: input.subscriberId,
      ...validarConfig(input.config),
      naFaixa: [],
      avisadosEm: {},
      ultimaVarredura: null,
      criadoEm: new Date(input.agora),
      atualizadoEm: new Date(input.agora),
    });
  }

  static restaurar(props: AlertaDeAcoesProps): AlertaDeAcoes {
    return new AlertaDeAcoes(structuredClone(props));
  }

  get id() { return this.props.id; }
  get subscriberId() { return this.props.subscriberId; }
  get notaMinima() { return this.props.notaMinima; }
  get notaMaxima() { return this.props.notaMaxima; }
  get objetivo() { return this.props.objetivo; }
  get periodo() { return this.props.periodo; }
  get ativo() { return this.props.ativo; }
  get naFaixa(): readonly string[] { return [...this.props.naFaixa]; }
  get avisadosEm(): Readonly<Record<string, string>> { return { ...this.props.avisadosEm }; }
  get ultimaVarredura() { return this.props.ultimaVarredura; }
  get criadoEm() { return new Date(this.props.criadoEm); }
  get atualizadoEm() { return new Date(this.props.atualizadoEm); }

  get config(): ConfigDoAlerta {
    const { notaMinima, notaMaxima, objetivo, periodo, ativo } = this.props;
    return { notaMinima, notaMaxima, objetivo, periodo, ativo };
  }

  /** Troca a escolha inteira. Escolha nova ou alerta religado: o próximo e-mail parte do zero. */
  configurar(config: ConfigDoAlerta, agora: Date): void {
    const nova = validarConfig(config);
    const recomeca = !mesmaEscolha(nova, this.props) || (nova.ativo && !this.props.ativo);
    this.props = { ...this.props, ...nova, atualizadoEm: new Date(agora) };
    if (recomeca) this.props.naFaixa = [];
  }

  /**
   * A varredura do dia `data`, com os códigos na faixa hoje. Devolve os que
   * ENTRARAM (não estavam na última e não foram avisados nos últimos
   * DIAS_SEM_REPETIR_AVISO dias), em ordem, já marcados como avisados hoje.
   * A mesma data de novo não devolve nada.
   */
  registrarVarredura(data: string, naFaixaHoje: readonly string[]): string[] {
    if (this.props.ultimaVarredura === data) return [];
    const hoje = [...new Set(naFaixaHoje)].sort();
    const antes = new Set(this.props.naFaixa);
    const seguraAte = somarDias(data, -DIAS_SEM_REPETIR_AVISO);
    const novas = hoje.filter((codigo) => !antes.has(codigo) && !((this.props.avisadosEm[codigo] ?? '') > seguraAte));

    const esquecerAntesDe = somarDias(data, -DIAS_NO_REGISTRO);
    const avisadosEm: Record<string, string> = {};
    for (const [codigo, dia] of Object.entries(this.props.avisadosEm)) if (dia >= esquecerAntesDe) avisadosEm[codigo] = dia;
    for (const codigo of novas) avisadosEm[codigo] = data;

    this.props.naFaixa = hoje;
    this.props.avisadosEm = avisadosEm;
    this.props.ultimaVarredura = data;
    return novas;
  }

  toSnapshot(): AlertaDeAcoesProps {
    return structuredClone(this.props);
  }
}
