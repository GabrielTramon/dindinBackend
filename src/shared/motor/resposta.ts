/*
  GERADO a partir de dindinFrontend/src/domain/resposta.ts — NÃO EDITE AQUI.
  Altere no frontend e rode `yarn motor:sync` no backend.
*/

import { MARGEM_MINIMA_CORTE, MAX_RENDIMENTO_MENSAL } from "./config";
import { outrosPotesQueCabem, pctDe, pctDoGuardar, repartirEmReaisInteiros, type SimulacaoRitmo } from "./divisor";
import { metaComGuardadoEfetivo } from "./guardado-meta";
import { decimoNosProximosMeses, entradasDoDecimo } from "./decimo-terceiro";
import { decimoNaMeta, mesEstimado } from "./marcos";
import { rotuloMeta } from "./metas-catalogo";
import { projetarMeta, type Grupo, type ProjecaoMeta } from "./organizacao";
import { LIVRE_MINIMO, semPrazoCarasDoPlano, textos } from "./textos";
import type { Destino, DividaAvaliada, Meta, Plano, Ritmo, TipoDivida } from "./types";
import { arredondar, formatBRL, formatMeses, formatPct } from "./format";

/*
  As frases do cartão-resposta: a primeira coisa que a pessoa lê no plano.

  É "textos do plano" como textos.ts — números chegam prontos do motor, aqui só
  viram palavra. Uma resposta só: o objetivo em palavras, quanto por mês (e que
  % do que sobra é isso), por quanto tempo, e o que fica livre.

  Sem jargão na superfície: nada de aporte, excedente, degrau, cascata.
  Puro: sem React, sem I/O; `hoje` entra por parâmetro.
*/

/** A dívida pelo nome curto, com artigo — "o cartão", "a dívida". */
export const NOME_CURTO_DIVIDA: Record<TipoDivida, string> = {
  rotativo: "o cartão",
  cheque_especial: "o cheque especial",
  emprestimo: "o empréstimo",
  financiamento: "o financiamento",
  outra: "a dívida",
};

/** Como o ritmo aparece sozinho, com maiúscula — "Leve", "Equilibrado". */
export const NOME_RITMO: Record<Ritmo, string> = {
  leve: "Leve",
  equilibrado: "Equilibrado",
  acelerado: "Acelerado",
};

/** O tempo do cartão-resposta — o "por quanto tempo". */
export type TempoResposta =
  | {
      tipo: "prazo";
      meses: number;
      /** "dezembro de 2026" */
      mes: string;
      /** o que a tela escreve: "por 3 meses · até dezembro de 2026" */
      texto: string;
      /** pro leitor de tela: "Até o cartão zerar: 3 meses, até dezembro de 2026" */
      rotuloSr: string;
    }
  | {
      tipo: "sem-prazo";
      /** "Não zera nesse ritmo" / "Não fecha nesse ritmo" (text-warn) */
      texto: string;
      /** a frase do que acontece e do que fazer */
      frase: string;
      rotuloSr: string;
      /** quando nenhum ritmo resolve: o link que abre os detalhes na seção de dívidas */
      verDetalhes?: { rotulo: string; secao: "dividas" };
    }
  | {
      tipo: "ano";
      /** o que junta em 12 meses */
      valor: number;
      /** "em 1 ano, R$ 10.080 guardados" */
      texto: string;
      rotuloSr: string;
    }
  | {
      tipo: "parado";
      /** "Parado" */
      texto: string;
      /** "Guardando 0%, o plano não anda. Escolha um ritmo pra voltar a andar." */
      frase: string;
      rotuloSr: string;
    }
  | {
      /** o que já estava guardado pra meta paga ela sozinho */
      tipo: "pronta";
      /** "Meta já garantida" */
      texto: string;
      /** o que isso quer dizer e o que fazer agora */
      frase: string;
      rotuloSr: string;
    };

/** Um segmento do controle de ritmo. */
export interface SegmentoRitmo {
  ritmo: Ritmo;
  /** "Leve" */
  nome: string;
  /** a % do que sobra nesse ritmo, já com o piso */
  pct: number;
  /** o valor por mês nesse ritmo */
  valor: number;
  /** pro aria-describedby: "R$ 840 por mês; o cartão zera em 3 meses" */
  descricaoSr: string;
}

/**
 * O tempo do cartão em duas linhas, antes do degrau 4 e com meta: o passo de
 * agora COM NOME ("Fôlego pronto em 1 mês") e a meta com o prazo DELA — o
 * mesmo de "Sua meta" e do caminho.
 *
 * Existe porque "Montar seu fôlego · por 1 mês" era lido como "1 mês até a
 * meta", mesmo com a frase "Esse é o passo de agora" embaixo (o dono leu
 * errado duas vezes, em 28/09/2026). Número sem nome ao lado vira o número
 * da meta na cabeça de quem lê.
 */
export interface EtapasResposta {
  /** o fim do passo de agora: "Cartão quitado", "Dívidas quitadas" */
  passo: string;
  meta: {
    /** "Liberdade financeira" */
    nome: string;
    /** "em 4 meses · até janeiro de 2027", "já garantida", "sem prazo nesse ritmo" */
    texto: string;
    /** prazo acumulado, contando deste mês; null sem prazo */
    meses: number | null;
    /** "janeiro de 2027"; null sem prazo */
    mes: string | null;
    rotuloSr: string;
  };
}

/** O valor que o passo de agora quer alcançar: "Meta: R$ 40.000", "Total: R$ 3.000". */
export interface AlvoResposta {
  /** "Meta", "Total" */
  rotulo: string;
  valor: number;
  /** "faltam R$ 5.400" — só quando parte já está guardada */
  detalhe?: string;
  /** pro leitor de tela: "Meta: R$ 40.000" */
  rotuloSr: string;
}

export interface RespostaPlano {
  modo: "plano";
  /** "Seu plano · setembro de 2026" */
  eyebrow: string;
  /** o h1: "Quitar o cartão", "Juntar pra Viagem" */
  objetivo: string;
  /** o valor total a alcançar; ausente quando não há um (guardar sem meta) */
  alvo?: AlvoResposta;
  /** quanto separar por mês, em reais inteiros */
  valorMes: number;
  /** a % do que sobra */
  pct: number;
  /** "70% do que sobra" */
  pctTexto: string;
  tempo: TempoResposta;
  /**
   * antes do degrau 4, com meta e com a projeção dela: o tempo em duas linhas,
   * o passo de agora com nome e a meta com o prazo dela (EtapasResposta)
   */
  etapas?: EtapasResposta;
  /**
   * antes do degrau 4, com meta mas SEM a projeção dela (quem chama não passou
   * `projecaoMeta`): "Esse é o passo de agora. Depois, o plano segue pra Viagem."
   */
  depois?: string;
  /** quantos meses o rendimento dos potes adianta a meta; ausente quando não adianta */
  rendimentoAdianta?: number;
  /**
   * quando o 13º entra no plano: "Os prazos já contam com o 13º: em dezembro de
   * 2026, cerca de R$ 2.500 vão pra reserva." Ausente sem 13º.
   */
  decimo?: string;
  /** o que o Guardar deixa livre, em reais inteiros (fecha a soma com `valorMes`); menos de R$ 1 conta como 0 */
  livre: number;
  /** "Os outros R$ 360 são seus, sem culpa." — já descontados TODOS os potes; "Tudo o que sobra vai pros seus potes…" quando nada fica fora */
  fecho: string;
  /** a parte do vale que paga contas, à vista no topo: "+ R$ 600 de vale pagando contas"; ausente sem vale pagando */
  vale?: string;
  /** pra onde vai o "Guardar" este mês, curto: "cartão", "Viagem" */
  esteMes: string;
  /** o botão "Usar o Acelerado", quando outro ritmo tira a dívida do "sem prazo" */
  acaoSugerida?: { ritmo: Ritmo; rotulo: string };
  /** o ritmo marcado no controle; null quando a pessoa escolheu a % à mão */
  ritmoMarcado: Ritmo | null;
  segmentos: SegmentoRitmo[];
  /** a linha embaixo do controle: personalizado ou piso que mordeu; ausente quando não há o que dizer */
  linhaRitmo?: string;
  /** o aria-live da troca: "Equilibrado: separe R$ 840 por mês, 70% do que sobra. O cartão zera em 3 meses." */
  anuncio: string;
}

export interface RespostaCorte {
  modo: "corte";
  /** "Plano de corte · setembro de 2026" */
  eyebrow: string;
  /** "Fazer a conta fechar" */
  objetivo: string;
  /** quanto cortar por mês */
  valorMes: number;
  /** "pra cortar nos custos fixos" */
  linhaValor: string;
  /** o déficit de hoje (0 quando a renda empata com as contas) */
  falta: number;
  /** "Hoje falta R$ 50 por mês" / "Hoje a renda empata com as contas" */
  linhaFalta: string;
  /** "Cortando R$ 230, a conta fecha e sobram R$ 180 (10% da renda) pra começar o plano." */
  frase: string;
  /** "Por onde começar" + as 2 primeiras sugestões; as outras ficam nos detalhes */
  porOndeComecar: { titulo: string; sugestoes: string[] };
  /** "Quando sobrar dinheiro, é aqui que você divide o que sobra." */
  semDivisor: string;
}

export type Resposta = RespostaPlano | RespostaCorte;

export interface OpcoesResposta {
  /** ausente = a meta do perfil do plano */
  meta?: Meta;
  /**
   * a projeção da meta que o resto da tela usa (`caminhoDoPlano(...).meta`, com
   * os potes), em QUALQUER degrau: no 4 ela é o tempo do cartão; antes, a
   * segunda linha do tempo (EtapasResposta). Ausente = no degrau 4, projetada
   * só com o plano; antes dele, o cartão cai na frase `depois`.
   */
  projecaoMeta?: ProjecaoMeta | null;
  /** `simularRitmos(perfil)` — os três ritmos, sem a escolha manual */
  simulacoes: SimulacaoRitmo[];
  /** os potes, pra projetar a meta de cada ritmo com os mesmos potes (sem o "Guardar") */
  grupos?: Grupo[];
  hoje: Date;
}

/** "o cartão" → "O cartão" */
const maiuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** "o cartão" → "cartão" */
const semArtigo = (s: string) => s.replace(/^(o|a|os|as) /, "");

/** A dívida (ou o grupo delas) como sujeito da frase, com o verbo concordando. */
function sujeitoDividas(lista: DividaAvaliada[], plural: string) {
  const uma = lista.length === 1;
  return {
    sujeito: uma ? NOME_CURTO_DIVIDA[lista[0].tipo] : plural,
    verbo: (singular: string, pluralVerbo: string) => (uma ? singular : pluralVerbo),
  };
}

function objetivoDoPlano(plano: Plano, meta: Meta | undefined): string {
  switch (plano.degrau) {
    case 1: {
      const caras = plano.dividas.caras;
      return caras.length === 1 ? `Quitar ${NOME_CURTO_DIVIDA[caras[0].tipo]}` : "Quitar as dívidas caras";
    }
    case 3: {
      const medias = plano.dividas.medias;
      return medias.length === 1 ? `Antecipar ${NOME_CURTO_DIVIDA[medias[0].tipo]}` : "Antecipar as dívidas";
    }
    default:
      return meta ? `Juntar pra ${rotuloMeta(meta)}` : "Guardar pro que você quiser";
  }
}

/**
 * O valor que o passo de agora quer alcançar. É o "até onde" do cartão: sem
 * ele a pessoa lê "R$ 420 por 6 anos" e não sabe pra juntar quanto.
 */
function alvoDoPlano(plano: Plano, meta: Meta | undefined): AlvoResposta | undefined {
  const com = (rotulo: string, valor: number, falta?: number, jaTem?: number): AlvoResposta | undefined => {
    if (!(valor > 0)) return undefined;
    const detalhe =
      jaTem !== undefined && jaTem > 0
        ? `já tem ${formatBRL(Math.min(jaTem, valor))}`
        : falta !== undefined && falta > 0 && falta < valor
          ? `faltam ${formatBRL(falta)}`
          : undefined;
    return {
      rotulo,
      valor,
      ...(detalhe ? { detalhe } : {}),
      rotuloSr: `${rotulo}: ${formatBRL(valor)}${detalhe ? `, ${detalhe}` : ""}`,
    };
  };
  // os degraus 0 (fôlego) e 2 (reserva) saíram da cascata em 26/11/2026: caem no da meta
  switch (plano.degrau) {
    case 1:
      return com("Total", plano.dividas.totalCaras);
    case 3:
      return com("Total", plano.dividas.totalMedias);
    default:
      // o que já estava guardado pra meta: a pessoa vê que não parte do zero
      return meta ? com("Meta", meta.valorAlvo, undefined, plano.guardadoNaMeta) : undefined;
  }
}

/** Guardar ou separar: o dinheiro que paga dívida não é "guardado". */
const verboDoMes = (plano: Plano) => (plano.degrau === 1 || plano.degrau === 3 ? "separe" : "guarde");

/** "Até o cartão zerar" — o rótulo do prazo, pro leitor de tela. */
function rotuloAte(plano: Plano, meta: Meta | undefined): string {
  const { caras, medias } = plano.dividas;
  switch (plano.degrau) {
    case 1:
      return caras.length === 1 ? `Até ${NOME_CURTO_DIVIDA[caras[0].tipo]} zerar` : "Até as dívidas caras zerarem";
    case 3:
      return medias.length === 1 ? `Até ${NOME_CURTO_DIVIDA[medias[0].tipo]} acabar` : "Até as dívidas acabarem";
    default:
      return meta ? `Até a meta ${rotuloMeta(meta)}` : "Em 1 ano";
  }
}

/** "Cartão quitado", "Dívida quitada" — o fim de uma dívida só, com o gênero do nome. */
function quitado(nome: string): string {
  return `${maiuscula(semArtigo(nome))} ${nome.startsWith("a ") ? "quitada" : "quitado"}`;
}

/**
 * O fim do passo de agora, com nome: é o que vai do lado do prazo quando a
 * meta aparece embaixo. Mesma regra do rótulo do leitor de tela (`rotuloAte`).
 */
function nomeDoPasso(plano: Plano): string {
  const { caras, medias } = plano.dividas;
  switch (plano.degrau) {
    case 1:
      return caras.length === 1 ? quitado(NOME_CURTO_DIVIDA[caras[0].tipo]) : "Dívidas caras quitadas";
    case 3:
      return medias.length === 1 ? quitado(NOME_CURTO_DIVIDA[medias[0].tipo]) : "Dívidas quitadas";
    default:
      return "Meta";
  }
}

/** A segunda linha do tempo: a meta com o prazo dela, lido da projeção do caminho. */
function etapasDoPlano(plano: Plano, meta: Meta, projecao: ProjecaoMeta): EtapasResposta {
  const nome = rotuloMeta(meta);
  const passo = nomeDoPasso(plano);
  if (projecao.meses === 0) {
    return {
      passo,
      meta: { nome, texto: "já garantida", meses: 0, mes: null, rotuloSr: `${nome}: já garantida com o que você guardou` },
    };
  }
  if (projecao.meses === null || projecao.mesEstimado === null) {
    return {
      passo,
      meta: { nome, texto: "sem prazo nesse ritmo", meses: null, mes: null, rotuloSr: `${nome}: sem prazo nesse ritmo` },
    };
  }
  const prazo = formatMeses(projecao.meses);
  return {
    passo,
    meta: {
      nome,
      texto: `em ${prazo} · até ${projecao.mesEstimado}`,
      meses: projecao.meses,
      mes: projecao.mesEstimado,
      rotuloSr: `${nome}: ${prazo}, até ${projecao.mesEstimado}`,
    },
  };
}

/** A frase curta do prazo pro aria-live e pros segmentos: "o cartão zera em 3 meses". */
function prazoCurto(plano: Plano, meta: Meta | undefined, tempo: TempoResposta): string {
  if (tempo.tipo === "parado") return "o plano não anda";
  if (tempo.tipo === "pronta") return "a meta já está garantida com o que você guardou";
  if (tempo.tipo === "ano") return `em 1 ano, ${formatBRL(tempo.valor)} guardados`;
  const { caras, medias } = plano.dividas;
  const prazo = tempo.tipo === "prazo" ? `em ${formatMeses(tempo.meses)}` : null;
  switch (plano.degrau) {
    case 1: {
      const { sujeito, verbo } = sujeitoDividas(caras, "as dívidas caras");
      return prazo ? `${sujeito} ${verbo("zera", "zeram")} ${prazo}` : `${sujeito} não ${verbo("zera", "zeram")} nesse ritmo`;
    }
    case 3: {
      const { sujeito, verbo } = sujeitoDividas(medias, "as dívidas");
      return prazo ? `${sujeito} ${verbo("acaba", "acabam")} ${prazo}` : `${sujeito} não ${verbo("acaba", "acabam")} nesse ritmo`;
    }
    default:
      return prazo
        ? meta ? `você chega na meta ${rotuloMeta(meta)} ${prazo}` : `você chega lá ${prazo}`
        : "a meta não fecha nesse ritmo";
  }
}

/**
 * A frase das dívidas caras sem prazo é a MESMA de `semPrazoCaras` em
 * textos.ts (via `semPrazoCarasDoPlano`), pra nunca contradizer os próximos
 * passos. Aqui só se decide a ação: o botão do ritmo que resolve, ou — quando
 * nenhum resolve — o link pros detalhes de renegociação.
 */
function semPrazoDasCaras(plano: Plano): { frase: string; acao?: { ritmo: Ritmo; rotulo: string }; nenhum: boolean } {
  const frase = semPrazoCarasDoPlano(plano);
  const d = plano.diagnosticoCaras;
  if (d?.ritmoQueResolve && d.mesesNoRitmoQueResolve !== null) {
    const ritmo = d.ritmoQueResolve;
    return { frase, acao: { ritmo, rotulo: `Usar o ${NOME_RITMO[ritmo]}` }, nenhum: false };
  }
  return { frase, nenhum: true };
}

/**
 * Ainda existe uma "fatia maior" pra dar à meta? Não com o Guardar em 100% do
 * que sobra, nem — no degrau 4 — com tudo o que sobra já indo pra meta (o
 * Guardar e os potes marcados). Aí a única saída honesta é rever o valor dela.
 */
export function cabeMaisNaMeta(plano: Plano, aporteMensalDaMeta: number): boolean {
  if (plano.livre < LIVRE_MINIMO) return false;
  return plano.degrau !== 4 || plano.resumo.excedente - aporteMensalDaMeta >= LIVRE_MINIMO;
}

function tempoDoPlano(
  plano: Plano,
  meta: Meta | undefined,
  projecaoMeta: ProjecaoMeta | null | undefined,
  hoje: Date,
): { tempo: TempoResposta; acao?: { ritmo: Ritmo; rotulo: string } } {
  const ate = rotuloAte(plano, meta);

  // o que já estava guardado pra meta paga ela sozinho: não há prazo a mostrar
  if (plano.degrau === 4 && meta && projecaoMeta?.meses === 0) {
    const nome = rotuloMeta(meta);
    return {
      tempo: {
        tipo: "pronta",
        texto: "Meta já garantida",
        frase: `O que você já guardou pra ${nome} (${formatBRL(projecaoMeta.jaGuardado)}) já cobre os ${formatBRL(meta.valorAlvo)}. Quer outra meta? Troque em Ajustar respostas.`,
        rotuloSr: `${ate}: já garantida com o que você guardou`,
      },
    };
  }

  // no degrau 4 os potes marcados — e o já guardado rendendo — levam à meta
  // mesmo com o Guardar em 0%: "Parado" só quando nada se mexe
  const potesLevamAMeta =
    plano.degrau === 4 &&
    meta !== undefined &&
    ((projecaoMeta?.aporteMensal ?? 0) > 0 || (projecaoMeta?.meses ?? null) !== null);

  // com o 13º no plano, o Guardar em 0% ainda anda: uma vez por ano, em dezembro
  if (plano.aporte <= 0 && !potesLevamAMeta && entradasDoDecimo(plano.decimoTerceiro) === null) {
    return {
      tempo: {
        tipo: "parado",
        texto: "Parado",
        frase: "Guardando 0%, o plano não anda. Escolha um ritmo pra voltar a andar.",
        rotuloSr: `${ate}: parado, guardando 0%`,
      },
    };
  }

  if (plano.degrau === 4 && !meta) {
    // o 13º que cai nos próximos 12 meses entra junto
    const valor = plano.aporte * 12 + decimoNosProximosMeses(plano.decimoTerceiro, 12);
    return {
      tempo: {
        tipo: "ano",
        valor,
        texto: `em 1 ano, ${formatBRL(valor)} guardados`,
        rotuloSr: `Em 1 ano: ${formatBRL(valor)} guardados pro que você quiser`,
      },
    };
  }

  let meses: number | null;
  switch (plano.degrau) {
    case 1:
      meses = plano.dividas.mesesParaQuitarCaras;
      break;
    case 3:
      meses = plano.dividas.mesesParaQuitarMedias;
      break;
    default:
      meses =
        projecaoMeta !== undefined && projecaoMeta !== null
          ? projecaoMeta.meses
          : meta
            ? projetarMeta(meta, [], plano.aporte, hoje, decimoNaMeta(plano)).meses
            : null;
      break;
  }

  const mes = meses === null ? null : mesEstimado(hoje, meses);
  if (meses !== null && mes !== null) {
    return {
      tempo: {
        tipo: "prazo",
        meses,
        mes,
        texto: `por ${formatMeses(meses)} · até ${mes}`,
        rotuloSr: `${ate}: ${formatMeses(meses)}, até ${mes}`,
      },
    };
  }

  if (plano.degrau === 1) {
    const { frase, acao, nenhum } = semPrazoDasCaras(plano);
    return {
      tempo: {
        tipo: "sem-prazo",
        texto: "Não zera nesse ritmo",
        frase,
        rotuloSr: `${ate}: não zera nesse ritmo`,
        ...(nenhum ? { verDetalhes: { rotulo: "Ver como nos detalhes", secao: "dividas" as const } } : {}),
      },
      ...(acao ? { acao } : {}),
    };
  }

  if (plano.degrau === 4 && meta) {
    const porMes = projecaoMeta?.aporteMensal ?? plano.aporte;
    return {
      tempo: {
        tipo: "sem-prazo",
        texto: "Não fecha nesse ritmo",
        frase: textos.metaNaoFecha(porMes, rotuloMeta(meta), cabeMaisNaMeta(plano, porMes)),
        rotuloSr: `${ate}: não fecha nesse ritmo`,
      },
    };
  }

  const texto = plano.degrau === 3 ? "Não acaba nesse ritmo" : "Não completa nesse ritmo";
  // com o Guardar em 100% não existe "fatia maior": a saída é mexer na conta
  const frase =
    plano.livre >= LIVRE_MINIMO
      ? "Nesse ritmo, esse passo não fecha. Guarde uma fatia maior do que sobra pra ele andar."
      : plano.degrau === 3
        ? "Mesmo com tudo o que sobra, esse passo não fecha. Renegociar a taxa da dívida é o que muda a conta."
        : "Mesmo com tudo o que sobra, esse passo não fecha. Abrir espaço nos custos fixos é o que muda a conta.";
  return {
    tempo: {
      tipo: "sem-prazo",
      texto,
      frase,
      rotuloSr: `${ate}: ${texto.toLowerCase()}`,
    },
  };
}

/** "pro cartão", "pra reserva", "pra Viagem" — pra onde vai o 13º quando cai. */
function praOnde(destino: Destino, plano: Plano, meta: Meta | undefined): string {
  const contrair = (s: string) => s.replace(/^o /, "pro ").replace(/^a /, "pra ").replace(/^os /, "pros ").replace(/^as /, "pras ");
  switch (destino) {
    case "folego":
      return "pro fôlego";
    case "divida_cara":
      return plano.dividas.caras.length === 1 ? contrair(NOME_CURTO_DIVIDA[plano.dividas.caras[0].tipo]) : "pras dívidas caras";
    case "reserva":
      return "pra reserva";
    case "divida_media":
      return plano.dividas.medias.length === 1 ? contrair(NOME_CURTO_DIVIDA[plano.dividas.medias[0].tipo]) : "pras dívidas";
    case "metas":
      return meta ? `pra ${rotuloMeta(meta)}` : "pro que você guarda";
  }
}

/**
 * A linha do 13º no cartão: os prazos de cima já contam com ele, e a pessoa
 * precisa saber de onde veio a diferença. Sem data (primeiroMes null) ele não
 * entrou nos prazos, então não há o que dizer.
 */
function linhaDoDecimo(plano: Plano, meta: Meta | undefined, hoje: Date): string | undefined {
  const d = plano.decimoTerceiro;
  if (d === null || d.primeiroMes === null || d.destino === null) return undefined;
  const mes = mesEstimado(hoje, d.primeiroMes - 1);
  if (mes === null) return undefined;
  return `Os prazos já contam com o 13º: em ${mes}, cerca de ${formatBRL(d.valor)} vão ${praOnde(d.destino, plano, meta)}.`;
}

/** Pra onde vai o "Guardar" este mês, em poucas palavras: "cartão", "fôlego, reserva e metas". */
function esteMesDoPlano(plano: Plano, meta: Meta | undefined): string {
  const partes = plano.alocacoes.map((a) => {
    switch (a.destino) {
      case "folego":
        return "fôlego";
      case "divida_cara":
        return plano.dividas.caras.length === 1 ? semArtigo(NOME_CURTO_DIVIDA[plano.dividas.caras[0].tipo]) : "dívidas caras";
      case "reserva":
        return "reserva";
      case "divida_media":
        return plano.dividas.medias.length === 1
          ? semArtigo(NOME_CURTO_DIVIDA[plano.dividas.medias[0].tipo])
          : "dívidas";
      case "metas":
        return meta ? rotuloMeta(meta) : "metas";
    }
  });
  if (partes.length === 0) return "nada ainda";
  if (partes.length === 1) return partes[0];
  return `${partes.slice(0, -1).join(", ")} e ${partes.at(-1)}`;
}

function respostaDeCorte(plano: Plano, eyebrowMes: string): RespostaCorte {
  const corte = plano.corte;
  const deficit = Math.max(0, corte?.deficit ?? 0);
  const metaCorte = corte?.metaCorte ?? 0;
  const margem = plano.resumo.renda * MARGEM_MINIMA_CORTE;
  const pctMargem = Math.round(MARGEM_MINIMA_CORTE * 100);
  return {
    modo: "corte",
    eyebrow: `Plano de corte · ${eyebrowMes}`,
    objetivo: "Fazer a conta fechar",
    valorMes: metaCorte,
    linhaValor: deficit > 0 ? "pra cortar nos custos fixos" : "pra abrir nos custos fixos",
    falta: deficit,
    linhaFalta: deficit > 0 ? `Hoje falta ${formatBRL(deficit)} por mês` : "Hoje a renda empata com as contas",
    frase:
      deficit > 0
        ? `Cortando ${formatBRL(metaCorte)}, a conta fecha e sobram ${formatBRL(margem)} (${pctMargem}% da renda) pra começar o plano.`
        : `Abrindo ${formatBRL(metaCorte)} nos custos, sobram ${formatBRL(margem)} (${pctMargem}% da renda) pra começar o plano.`,
    porOndeComecar: { titulo: "Por onde começar", sugestoes: (corte?.sugestoes ?? []).slice(0, 2) },
    semDivisor: "Quando sobrar dinheiro, é aqui que você divide o que sobra.",
  };
}

/**
 * A resposta do plano em palavras: o que o cartão do topo da tela mostra.
 *
 * `simulacoes` vem de `simularRitmos(perfil)`: é de lá que saem as % do
 * controle de ritmo (sempre sem a escolha manual). `projecaoMeta` é a mesma
 * projeção que o resto da tela usa, pra o prazo da meta não divergir.
 */
export function respostaDoPlano(plano: Plano, opcoes: OpcoesResposta): Resposta {
  const { simulacoes, hoje } = opcoes;
  const metaBruta = opcoes.meta ?? plano.perfil.meta;
  // os potes do que já está guardado nunca passam do guardado do perfil
  const meta = metaBruta && metaComGuardadoEfetivo(metaBruta, plano.perfil.guardado);
  const eyebrowMes = mesEstimado(hoje, 0) ?? "";

  if (plano.modoCorte) return respostaDeCorte(plano, eyebrowMes);

  const excedente = plano.resumo.excedente;
  /*
    Menos de R$ 1 livre é resíduo de centavos (sobra 1.000,55 com o Guardar em
    1.000 inteiros), não dinheiro: vale zero no livre e na %, senão o cartão
    diria "100%" e "os outros R$ 1 são seus" ao mesmo tempo.
  */
  const semLivre = plano.livre < LIVRE_MINIMO;
  const [valorMesInteiro, livreInteiro] = repartirEmReaisInteiros([plano.aporte, plano.livre], excedente);
  const valorMes = semLivre ? Math.round(plano.aporte) : valorMesInteiro;
  const livre = semLivre ? 0 : livreInteiro;
  // a mesma % que o divisor mostra na linha do Guardar (resíduo de centavos conta como 100%)
  const pct = pctDoGuardar(plano.aporte, excedente);
  const doPlano = tempoDoPlano(plano, meta, opcoes.projecaoMeta, hoje);
  const { acao } = doPlano;
  // antes da meta, com a projeção dela: o prazo de agora ganha nome e a meta vem embaixo
  const etapas =
    plano.degrau < 4 && meta && opcoes.projecaoMeta ? etapasDoPlano(plano, meta, opcoes.projecaoMeta) : undefined;
  const tempo: TempoResposta =
    etapas && doPlano.tempo.tipo === "prazo"
      ? { ...doPlano.tempo, texto: `${etapas.passo} em ${formatMeses(doPlano.tempo.meses)} · até ${doPlano.tempo.mes}` }
      : doPlano.tempo;
  const personalizado = plano.perfil.aporteEscolhido !== undefined;

  const grupos = opcoes.grupos ?? [];
  const potesSemGuardar = grupos.filter((g) => !g.doSistema);
  const sistema = grupos.find((g) => g.doSistema);
  const segmentos: SegmentoRitmo[] = simulacoes.map((s) => {
    // os outros potes de cada ritmo são os que a troca de ritmo gravaria: encolhidos quando não cabem
    const potes = outrosPotesQueCabem(s.plano, grupos) ?? potesSemGuardar;
    // o "Guardar" de cada ritmo rende a mesma taxa do de hoje: a taxa é do pote, não do valor
    // o 13º de cada ritmo vai pra meta com a mesma regra do caminho (decimoNaMeta)
    const decimo = decimoNaMeta(s.plano, grupos);
    const projecao =
      s.plano.degrau === 4 && meta
        ? sistema?.contaParaMeta
          ? projetarMeta(meta, [...potes, { ...sistema, valor: s.plano.aporte }], 0, hoje, decimo)
          : projetarMeta(meta, potes, s.plano.aporte, hoje, decimo)
        : undefined;
    const t = tempoDoPlano(s.plano, meta, projecao, hoje).tempo;
    return {
      ritmo: s.ritmo,
      nome: NOME_RITMO[s.ritmo],
      pct: s.pct,
      valor: s.plano.aporte,
      descricaoSr: `${formatBRL(s.plano.aporte)} por mês; ${prazoCurto(s.plano, meta, t)}`,
    };
  });

  let linhaRitmo: string | undefined;
  if (personalizado) {
    linhaRitmo = `Você escolheu ${pct}% à mão. Toque num ritmo pra voltar ao sugerido.`;
  } else if (plano.piso.mordeu) {
    // o piso é da SUGESTÃO: à mão a pessoa pode ir até 100%, e a frase diz como
    const pctTeto = pctDe(plano.piso.teto, excedente);
    const piso = Math.max(0, excedente - plano.piso.teto);
    linhaRitmo = `O ${NOME_RITMO[plano.ritmo]} sugere até ${pctTeto}% pra deixar ${formatBRL(piso)} livres. Quer guardar mais? Suba a % do Guardar.`;
  }

  // o que os juros dos potes adiantam na meta: a recompensa visível de preencher o rendimento
  const adianta =
    plano.degrau === 4 && tempo.tipo === "prazo" && opcoes.projecaoMeta?.semRendimento != null
      ? opcoes.projecaoMeta.semRendimento - tempo.meses
      : 0;
  const alvo = alvoDoPlano(plano, meta);
  const decimo = linhaDoDecimo(plano, meta, hoje);

  /*
    O fecho fala do que fica fora de TODOS os potes, não só do Guardar: com os
    potes ocupando o resto, "os outros R$ 360 são seus" contradizia o divisor
    ("Pra você 0%"). Sem potes (ou todos em zero), é o livre de sempre.
  */
  const somaOutros = potesSemGuardar.reduce(
    (acc, g) => acc + (Number.isFinite(g.valor) ? Math.max(0, g.valor) : 0),
    0,
  );
  const foraDosPotes = somaOutros > 0 ? arredondar(excedente - plano.aporte - somaOutros) : livre;
  const fecho =
    foraDosPotes < LIVRE_MINIMO
      ? "Tudo o que sobra vai pros seus potes este mês."
      : somaOutros > 0
        ? `Os ${formatBRL(foraDosPotes)} que ficam fora dos potes são seus, sem culpa.`
        : `Os outros ${formatBRL(foraDosPotes)} são seus, sem culpa.`;

  const quem = personalizado ? "Do seu jeito" : NOME_RITMO[plano.ritmo];
  const anuncio = `${quem}: ${verboDoMes(plano)} ${formatBRL(valorMes)} por mês, ${pct}% do que sobra. ${maiuscula(prazoCurto(plano, meta, tempo))}.`;

  return {
    modo: "plano",
    eyebrow: `Seu plano · ${eyebrowMes}`,
    objetivo: objetivoDoPlano(plano, meta),
    ...(alvo ? { alvo } : {}),
    valorMes,
    pct,
    pctTexto: `${pct}% do que sobra`,
    tempo,
    ...(adianta > 0 ? { rendimentoAdianta: adianta } : {}),
    ...(decimo ? { decimo } : {}),
    ...(etapas
      ? { etapas }
      : plano.degrau < 4 && meta
        ? { depois: `Esse é o passo de agora. Depois, o plano segue pra ${rotuloMeta(meta)}.` }
        : {}),
    livre,
    fecho,
    ...(plano.beneficios.pagaGastos >= 1 ? { vale: textosVale.noTopo(plano.beneficios.pagaGastos) } : {}),
    esteMes: esteMesDoPlano(plano, meta),
    ...(acao ? { acaoSugerida: acao } : {}),
    ritmoMarcado: personalizado ? null : plano.ritmo,
    segmentos,
    ...(linhaRitmo ? { linhaRitmo } : {}),
    anuncio,
  };
}

/*
  As frases do divisor ("Divida o que sobra"). Moram aqui junto com as do
  cartão pra tela não inventar texto: números entram, frase sai.
*/
export const textosDivisor = {
  titulo: "Divida o que sobra",
  /** "R$ 2.800 − R$ 1.600 de contas = R$ 1.200 pra dividir" */
  /** `vales` é a parte dos vales que paga gasto fixo (Resumo.beneficios); 0 some da frase */
  equacao: (renda: number, contas: number, base: number, vales = 0) =>
    vales > 0
      ? `${formatBRL(renda)} + ${formatBRL(vales)} de vale − ${formatBRL(contas)} de contas = ${formatBRL(base)} pra dividir`
      : `${formatBRL(renda)} − ${formatBRL(contas)} de contas = ${formatBRL(base)} pra dividir`,
  /** a conta de onde vem a sobra, embaixo do número grande: "R$ 2.800 − R$ 1.600 de contas" */
  deOnde: (renda: number, contas: number, vales = 0) =>
    vales > 0
      ? `${formatBRL(renda)} + ${formatBRL(vales)} de vale − ${formatBRL(contas)} de contas`
      : `${formatBRL(renda)} − ${formatBRL(contas)} de contas`,
  /** o rótulo do número grande do divisor ("R$ 1.200 pra dividir") */
  praDividir: "pra dividir",
  ajuda: "Tudo em porcentagem: se o salário mudar, a divisão acompanha.",
  /** subtítulo do Guardar: "este mês: cartão" */
  guardarEsteMes: (esteMes: string) => `este mês: ${esteMes}`,
  /** subtítulo do Pra você: sem mínimo, só diz o que é */
  praVoce: (reais: number) => (reais > 0 ? "livre pro dia a dia" : "tudo foi pros potes"),
  /** aria-live quando os potes ocupam tudo */
  anuncioTudoDividido: "Tudo o que sobra está nos potes. Pra dar mais a um, tire de outro.",
  /** digitou acima do que cabe no pote */
  maximoAgora: (pctMax: number) =>
    pctMax >= 100 ? "O máximo é 100%: é tudo o que sobra." : `O máximo agora é ${pctMax}%: o resto já está nos outros potes.`,
  /** digitou em R$ acima do que cabe no pote */
  maximoEmReais: (max: number, tudo: boolean) =>
    tudo ? `O máximo é ${formatBRL(max)}: é tudo o que sobra.` : `O máximo agora é ${formatBRL(max)}: o resto já está nos outros potes.`,
  /** dado antigo que passa da sobra (a sobra diminuiu) */
  passouDaSobra: (excesso: number) => `Seus potes passam do que sobra em ${formatBRL(excesso)}.`,
  ajustar: "Ajustar proporcionalmente",
  potesDiminuiram: (ritmo: Ritmo) => `Os outros potes diminuíram pra caber o ${NOME_RITMO[ritmo]}.`,
  poteRemovido: (nome: string) => `Pote ${nome} removido.`,
  semEspaco: "Todo o % livre já está dividido. O pote novo começa em 0%: tire um pouco de outro pra ele.",
  limitePotes: "Chegou no limite de 6 potes. Junte os menores num só.",
  voltarProRitmo: (ritmo: Ritmo, pct: number) => `Voltar pro ${NOME_RITMO[ritmo]} (${pct}%)`,
} as const;

/*
  As frases das linhas de pote e das gavetas do divisor (rendimento, "Entra na
  meta", pote novo). A tela só escolhe qual (recadoDoRendimento, em
  components/resultado/pote-comum.ts); o texto mora aqui.
*/
export const textosPote = {
  /** o campo de rendimento travou no teto (digitou 7, ficou 5) */
  maxRendimento: `O máximo aqui é ${formatPct(MAX_RENDIMENTO_MENSAL)} ao mês.`,
  /** o pote rende, mas a pessoa ainda não escolheu meta */
  rendimentoSemMeta: "Esse rendimento entra na conta quando você escolher uma meta: é no prazo dela que ele aparece.",
  /** o pote rende, mas não entra na meta */
  ligarEntraNaMeta: (nomeMeta: string) =>
    `Pra esse rendimento encurtar o prazo, ligue “Entra na meta ${nomeMeta}” nas opções do pote (⋯).`,
  /** o rendimento do "Guardar" antes do degrau de metas */
  guardarAntesDaMeta: (nomeMeta: string) =>
    `Por enquanto o Guardar paga o que vem antes da meta (as dívidas). Esse rendimento entra no prazo da meta ${nomeMeta} quando o plano chegar nela.`,
  /** a ajuda do "Entra na meta" do "Guardar" antes do degrau de metas */
  guardarAindaNaoEntra: (nomeMeta: string) =>
    `Por enquanto o Guardar paga o que vem antes da meta. Ele passa a somar no tempo até a ${nomeMeta} quando o plano chegar nela.`,
  /** a descrição da gaveta "Novo pote" */
  poteNovoComeca: (pct: number, valor: number) =>
    pct > 0
      ? `Escolha um nome. Ele começa com ${pct}% e você ajusta depois.`
      : `Escolha um nome. Ele começa com ${formatBRL(valor)} e você ajusta depois.`,
} as const;

/*
  A reserva de emergência como SUGESTÃO (Plano.reservaSugerida). Desde
  26/11/2026 ela não é passo do plano (decisão do dono: o fôlego e a reserva
  "só complicam o entendimento"): é um pote que a pessoa monta se quiser, e
  nunca atrasa a meta nem a dívida.
*/
export const textosReserva = {
  titulo: "Reserva de emergência",
  /** o selo do lado do título */
  opcional: "opcional",
  /** "Bom ter R$ 4.800 guardados pra um imprevisto: 3 meses dos seus custos." */
  quanto: (alvo: number, multiplicador: number) =>
    `Bom ter ${formatBRL(alvo)} guardados pra um imprevisto: ${multiplicador} meses dos seus custos.`,
  naoAtrasa: "Não atrasa a meta nem a dívida: é um pote seu, que você monta se quiser.",
  /** o que já está guardado fora da meta, quando há */
  foraDaMeta: (valor: number, coberta: boolean) =>
    coberta
      ? `O que você tem guardado fora da meta (${formatBRL(valor)}) já cobre isso.`
      : valor >= 1
        ? `Você já tem ${formatBRL(valor)} guardados fora da meta.`
        : null,
  criar: "Criar o pote Reserva",
  /** a situação na barra dos detalhes */
  situacao: (alvo: number, foraDaMeta: number, coberta: boolean) =>
    coberta ? "Coberta pelo que está fora da meta" : `Faltam ${formatBRL(alvo - foraDaMeta)}, se quiser montar`,
  /** o nome da barra dos detalhes */
  barra: (multiplicador: number) => `Reserva sugerida · ${multiplicador} meses dos seus custos`,
};

/*
  O vale à vista (pedido do dono, 26/11/2026: "não tem nenhum lugar onde eu
  consiga ver o meu vale, parecendo que meu salário é só esse"). O bloco "Seu
  vale" da aba Dividir mostra quanto é, quanto paga das contas e, em cada
  conta, quem paga: o salário ou o vale (`GastoFixo.pagoCom`).
*/
export const textosVale = {
  titulo: "Seu vale",
  pergunta: "Quem paga cada conta?",
  ajuda: "Marque o que o vale paga. O resto sai do salário.",
  /** "O vale paga R$ 600 das suas contas: esse tanto do salário fica livre." */
  paga: (valor: number) =>
    valor >= 1
      ? `O vale paga ${formatBRL(valor)} das suas contas: esse tanto do salário fica livre.`
      : "Hoje o vale não paga nenhuma conta da lista: escolha embaixo quais ele paga.",
  pagoCom: "Pago com",
  salario: "Salário",
  /** quando o vale não cobre a conta inteira: "o VR cobre R$ 300 de R$ 450" */
  parcial: (sigla: string, pago: number, total: number) => `o ${sigla} cobre ${formatBRL(pago)} de ${formatBRL(total)}`,
  /** a linha do cartão do topo: "+ R$ 600 de vale pagando contas" */
  noTopo: (valor: number) => `+ ${formatBRL(valor)} de vale pagando contas`,
  /** o grupo de cada conta, pro leitor de tela */
  grupo: (nome: string) => `Quem paga ${nome}`,
};

/*
  As frases do simulador "E se você mantiver?" (simulador.ts). É um simulador,
  não o plano: diz isso, e diz que valor de hoje não é valor de daqui a 10 anos.
*/
export const textosSimulador = {
  titulo: "E se você mantiver?",
  ajuda: "Mude o que já tem, o valor, o rendimento ou o tempo pra comparar. Nada aqui muda o seu plano.",
  /** "Em 3 anos" — o rótulo do resultado do tempo escolhido */
  em: (meses: number) => (meses > 0 ? `Em ${formatMeses(meses)}` : "Escolha um tempo"),
  /** "R$ 90.000 guardados + R$ 7.200 de rendimento" */
  detalhe: (guardado: number, rendimento: number) =>
    rendimento >= 1
      ? `${formatBRL(guardado)} guardados + ${formatBRL(rendimento)} de rendimento`
      : `${formatBRL(guardado)} guardados, sem rendimento`,
  /** o 13º entra na conta como no plano, e dá pra tirar */
  decimo: (valor: number) => `Somar o 13º (${formatBRL(valor)} todo dezembro)`,
  /** antes de a dívida zerar, o valor do mês paga ela: a conta é do que você separa */
  divida: "Enquanto a dívida não zera, esse valor vai pra ela. A conta abaixo é o total que você separa.",
  semRendimento: "Sem rendimento, é só o que você guarda. Se esse dinheiro rende, diga quanto ao mês pra ver a diferença.",
  inflacao: "Valores de hoje, sem descontar a inflação: daqui a alguns anos, o mesmo dinheiro compra menos.",
  voltarAoPlano: (valor: number) => `Voltar pro valor do plano (${formatBRL(valor)})`,
  /** o link pra calculadora, que faz a mesma conta sem o plano */
  calculadora: "Abrir a calculadora de juros compostos",
  /**
   * a linha com o que a conta está usando, enquanto os campos ficam fechados:
   * "R$ 840 por mês · começando com R$ 1.000 · rendendo 0,8% ao mês · com o 13º"
   */
  resumo: (o: { porMes: number; inicial: number; taxaMensal: number; decimo: boolean }) =>
    [
      `${formatBRL(o.porMes)} por mês`,
      o.inicial > 0 ? `começando com ${formatBRL(o.inicial)}` : null,
      o.taxaMensal > 0
        ? `rendendo ${(o.taxaMensal * 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}% ao mês`
        : "sem rendimento",
      o.decimo ? "com o 13º" : null,
    ]
      .filter(Boolean)
      .join(" · "),
  /** o botão que abre os campos (o que já tem, o valor, o rendimento, o tempo) */
  mudarValores: "Mudar os valores",
  /** as duas partes da barra do resultado */
  guardados: (valor: number) => `${formatBRL(valor)} guardados`,
  deRendimento: (valor: number) => `${formatBRL(valor)} de rendimento`,
  /** o grupo dos atalhos de tempo, pro leitor de tela */
  periodos: "Quanto tempo",
};
