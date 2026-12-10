import { z } from 'zod';
import { commonSchemas } from '../../../../shared/infra/http/validation';
import { CLASSES_INVESTIMENTO, DIAS_QUE_RENDE, INDEXADORES, TIPOS_LANCAMENTO } from '../../../../shared/motor/investimentos';

/*
  Formato da entrada HTTP: tipos e tetos. A regra — o que cada classe aceita,
  tamanhos, casas decimais, a data que não pode ser depois de hoje, a venda que
  não passa do que a pessoa tinha — é do motor, aplicada pelo domínio
  (Investimento), com TODAS as mensagens de uma vez. As mensagens de tipo aqui
  são as mesmas do motor.

  `null` em opcional é o formulário vazio:
  - na criação, vira ausência (no domínio, opcional é sempre undefined);
  - na alteração, continua null — é o null que limpa o campo (ausente não mexe).
  Chave desconhecida (subscriberId, id, versao) é descartada: o dono vem do token.
*/

/** teto de qualquer texto: o motor corta bem antes (60 no nome, 12 no código); isto só barra o absurdo */
const TETO_TEXTO = 200;

const texto = (erro: string) =>
  z.string({ error: erro }).max(TETO_TEXTO, { error: `No máximo ${TETO_TEXTO} caracteres` });
const numero = (erro: string) => z.number({ error: erro });

const classe = z.enum(CLASSES_INVESTIMENTO, { error: 'Escolha o tipo de investimento' });
const indexador = z.enum(INDEXADORES, { error: 'Escolha como rende' });
const rendeEm = z.enum(DIAS_QUE_RENDE, { error: 'Escolha em que dias rende' });
const tipo = z.enum(TIPOS_LANCAMENTO, { error: 'Escolha o que aconteceu' });

/** criação: null do formulário vazio = ausente */
const opcional = <S extends z.ZodType>(schema: S) => schema.nullish().transform((valor) => valor ?? undefined);
/** alteração: ausente não mexe, null limpa */
const limpavel = <S extends z.ZodType>(schema: S) => schema.nullable().optional();

/** "AAAA-MM-DD" no caminho (a cotação de um dia); se o dia existe, quem diz é o motor */
const dataNoCaminho = z.string({ error: 'Data inválida' }).regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'Data inválida' });

export const investimentoParams = z.object({ id: commonSchemas.id });
export const lancamentoParams = z.object({ id: commonSchemas.id, lancamentoId: commonSchemas.id });
export const cotacaoParams = z.object({ id: commonSchemas.id, data: dataNoCaminho });

/** uma operação inteira (POST cria, PUT substitui: o que não veio deixa de existir nela) */
export const lancamentoBody = z.object({
  tipo,
  data: texto('Informe a data'),
  quantidade: opcional(numero('Informe a quantidade')),
  preco: opcional(numero('Informe o preço')),
  valor: opcional(numero('Informe o valor em reais')),
  custos: opcional(numero('Informe as taxas em reais')),
});

export const criarInvestimentoBody = z.object({
  classe,
  codigo: opcional(texto('Informe o código')),
  nome: opcional(texto('Informe um texto')),
  subtipo: opcional(texto('Informe um texto')),
  emissor: opcional(texto('Informe um texto')),
  indexador: opcional(indexador),
  taxa: opcional(numero('Informe a taxa como número')),
  rendeEm: opcional(rendeEm),
  vencimento: opcional(texto('Informe a data')),
  /** a primeira operação, no mesmo pedido */
  lancamento: opcional(lancamentoBody),
  /** o preço (cotas) ou o saldo (valor) de um dia */
  cotacao: opcional(z.object({ data: texto('Informe a data'), valor: numero('Informe o valor como número') })),
});

/** ausente não mexe; null limpa — menos a classe, que não se limpa */
export const alterarInvestimentoBody = z
  .object({
    classe: classe.optional(),
    codigo: limpavel(texto('Informe o código')),
    nome: limpavel(texto('Informe um texto')),
    subtipo: limpavel(texto('Informe um texto')),
    emissor: limpavel(texto('Informe um texto')),
    indexador: limpavel(indexador),
    taxa: limpavel(numero('Informe a taxa como número')),
    rendeEm: limpavel(rendeEm),
    vencimento: limpavel(texto('Informe a data')),
  })
  .refine((body) => Object.values(body).some((valor) => valor !== undefined), {
    error: 'Informe pelo menos um campo pra alterar',
  });

/** a cotação (ou o saldo) do dia que está no caminho */
export const cotacaoBody = z.object({ valor: numero('Informe o valor como número') });

export type CriarInvestimentoBody = z.infer<typeof criarInvestimentoBody>;
export type AlterarInvestimentoBody = z.infer<typeof alterarInvestimentoBody>;
export type LancamentoBody = z.infer<typeof lancamentoBody>;
