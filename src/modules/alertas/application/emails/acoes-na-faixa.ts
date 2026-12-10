import type { EmailMessage } from '../../../../shared/application/ports';
import type { Veredito } from '../../../../shared/motor/analise-acao';
import { formatarData } from '../../../../shared/motor/datas';
import { formatBRL } from '../../../../shared/motor/format';
import type { ConfigDoAlerta } from '../../domain/alerta-de-acoes';
import type { AcaoNaFaixa } from '../../domain/faixa';

/*
  O e-mail do alerta de ações: as ações que ENTRARAM na faixa de nota que a
  pessoa escolheu. Função pura: sem I/O, fácil de testar e de ver o texto.

  O texto diz de onde vem a nota (os números públicos da bolsa, com as réguas
  da calculadora) e que ela não é recomendação: o alerta nomeia ações, e o
  produto nunca recomenda emissor. Os nomes dos vereditos são os da
  calculadora (components/calculadoras/analise-acao/textos.ts, no front).
*/

export const NOME_DO_VEREDITO: Record<Veredito, string> = {
  evitar: 'Evitar',
  aguardar: 'Aguardar',
  boa: 'Boa oportunidade',
};

const NOME_DO_OBJETIVO: Record<ConfigDoAlerta['objetivo'], string> = {
  dividendos: 'foco em dividendos',
  valorizacao: 'foco em valorização',
};

// o alerta só aceita 30 dias, 3 meses e 1 ano (PERIODOS); os de anos estão aqui pelo tipo do motor
const NOME_DO_PERIODO: Record<ConfigDoAlerta['periodo'], string> = {
  '30d': 'preço de 30 dias',
  '3m': 'preço de 3 meses',
  '1a': 'preço de 1 ano',
  '5a': 'preço de 5 anos',
  '10a': 'preço de 10 anos',
  tudo: 'preço de toda a história',
};

export interface EmailAcoesNaFaixaInput {
  para: string;
  /** base do frontend, com ou sem barra no fim */
  appUrl: string;
  config: ConfigDoAlerta;
  /** o pregão, "AAAA-MM-DD" */
  data: string;
  /** as que entraram na faixa (não vazio), da maior nota pra menor */
  novas: readonly AcaoNaFaixa[];
  /** quantas estão na faixa hoje, contando as novas */
  totalNaFaixa: number;
}

function escaparHtml(texto: string): string {
  return texto
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function linkDoAlerta(appUrl: string): string {
  return `${appUrl.replace(/\/+$/, '')}/conta/alertas`;
}

export function assuntoAcoesNaFaixa(novas: readonly AcaoNaFaixa[]): string {
  return novas.length === 1 ? `${novas[0]!.codigo} entrou na sua faixa de nota` : `${novas.length} ações entraram na sua faixa de nota`;
}

export function emailAcoesNaFaixa(input: EmailAcoesNaFaixaInput): EmailMessage {
  const { config, novas } = input;
  const link = linkDoAlerta(input.appUrl);
  const faixa = `nota de ${config.notaMinima} a ${config.notaMaxima}, ${NOME_DO_OBJETIVO[config.objetivo]}, ${NOME_DO_PERIODO[config.periodo]}`;
  const abertura = `Pelo fechamento da bolsa de ${formatarData(input.data)}, ${novas.length === 1 ? 'esta ação entrou' : 'estas ações entraram'} na faixa que você escolheu (${faixa}):`;
  const linha = (a: AcaoNaFaixa) =>
    `${a.codigo}${a.nome ? ` · ${a.nome}` : ''} · nota ${a.nota} (${NOME_DO_VEREDITO[a.veredito]}) · ${formatBRL(a.preco, { centavos: true })}`;
  const total =
    input.totalNaFaixa === 1 ? 'Hoje, 1 ação está na faixa.' : `Hoje, ${input.totalNaFaixa} ações estão na faixa.`;
  const deOnde =
    'A nota usa os números públicos da bolsa (brapi.dev): o preço de fechamento e P/L, ROE, dívida e dividendos do último balanço buscado, que pode ter até um mês. As réguas são as da calculadora de análise de ações do dindin. Não é recomendação de compra.';

  const text = [
    'Oi!',
    '',
    abertura,
    '',
    ...novas.map(linha),
    '',
    `${total} Veja a lista e mude o alerta:`,
    link,
    '',
    deOnde,
    '',
    'Pra parar de receber, desligue o alerta na mesma página.',
  ].join('\n');

  const html = [
    '<p>Oi!</p>',
    `<p>${escaparHtml(abertura)}</p>`,
    '<ul>',
    ...novas.map((a) => `<li><strong>${escaparHtml(a.codigo)}</strong>${escaparHtml(linha(a).slice(a.codigo.length))}</li>`),
    '</ul>',
    `<p>${escaparHtml(total)} <a href="${escaparHtml(link)}">Ver a lista e mudar o alerta</a></p>`,
    `<p style="font-size:12px;color:#666">${escaparHtml(deOnde)}</p>`,
    `<p style="font-size:12px;color:#666">Pra parar de receber, <a href="${escaparHtml(link)}">desligue o alerta</a>.</p>`,
  ].join('\n');

  return { to: input.para, subject: assuntoAcoesNaFaixa(novas), text, html };
}
