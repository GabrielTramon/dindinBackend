import type {
  ClasseInvestimento as ClasseDb,
  CotacaoInvestimento as CotacaoRow,
  DiasQueRende as DiasQueRendeDb,
  Indexador as IndexadorDb,
  Investimento as InvestimentoRow,
  LancamentoInvestimento as LancamentoRow,
  TipoLancamento as TipoDb,
} from '../../../../generated/prisma/client';
import { dateOnlyFromDb, dateOnlyToDb } from '../../../../shared/infra/database/date-only';
import { decimalToNumber, numberToDecimal } from '../../../../shared/infra/database/decimal';
import { emOrdem } from '../../../../shared/motor/investimentos';
import {
  Investimento,
  type ClasseInvestimento,
  type CotacaoProps,
  type DiasQueRende,
  type Indexador,
  type LancamentoProps,
  type TipoLancamento,
} from '../../domain/investimento';

/*
  Linhas do Prisma ⇄ agregado. O investimento chega com as operações e as
  cotações junto (include) e volta como três listas, porque `createMany` não
  grava aninhado.

  - enums: banco MAIÚSCULO (RENDA_FIXA) ⇄ minúsculo no domínio e na API (renda_fixa);
  - Decimal ⇄ number (decimal.ts): taxa (10,6), quantidade (24,8), preço e
    cotação (20,8), valor e custos (12,2). A entidade já confere as casas com o
    motor, então o banco nunca arredonda nada na gravação;
  - DATE ⇄ "AAAA-MM-DD" só por date-only.ts;
  - coluna NULA vira chave AUSENTE (nunca `null` no domínio); na ida, ausente
    vira `null` — é o null que apaga a coluna numa alteração.
*/

export type InvestimentoComFilhos = InvestimentoRow & { lancamentos: LancamentoRow[]; cotacoes: CotacaoRow[] };

const paraDominio = <T extends string>(valor: string): T => valor.toLowerCase() as T;
const paraBanco = <T extends string>(valor: string): T => valor.toUpperCase() as T;

/** A chave só existe com valor: coluna NULA não vira `null` no domínio. */
function seHouver<K extends string, V>(chave: K, valor: V | null): Partial<Record<K, V>> {
  return valor === null ? {} : ({ [chave]: valor } as Partial<Record<K, V>>);
}

const porData = (a: CotacaoProps, b: CotacaoProps) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0);

function lancamentoToDomain(row: LancamentoRow): LancamentoProps {
  return {
    id: row.id,
    tipo: paraDominio<TipoLancamento>(row.tipo),
    data: dateOnlyFromDb(row.data),
    ...seHouver('quantidade', decimalToNumber(row.quantidade)),
    ...seHouver('preco', decimalToNumber(row.preco)),
    ...seHouver('valor', decimalToNumber(row.valor)),
    ...seHouver('custos', decimalToNumber(row.custos)),
    criadoEm: row.criadoEm,
  };
}

export function toDomain(row: InvestimentoComFilhos): Investimento {
  return Investimento.restaurar({
    id: row.id,
    subscriberId: row.subscriberId,
    classe: paraDominio<ClasseInvestimento>(row.classe),
    ...seHouver('codigo', row.codigo),
    ...seHouver('nome', row.nome),
    ...seHouver('subtipo', row.subtipo),
    ...seHouver('emissor', row.emissor),
    ...seHouver('indexador', row.indexador === null ? null : paraDominio<Indexador>(row.indexador)),
    ...seHouver('taxa', decimalToNumber(row.taxa)),
    ...seHouver('rendeEm', row.rendeEm === null ? null : paraDominio<DiasQueRende>(row.rendeEm)),
    ...seHouver('vencimento', row.vencimento === null ? null : dateOnlyFromDb(row.vencimento)),
    /*
      A ordem das operações é a do motor (emOrdem), aplicada aqui e não no ORDER
      BY: o desempate por id tem que ser o mesmo do JavaScript (e do modo
      memória), e a ordem do enum no Postgres não precisa virar contrato.
    */
    lancamentos: emOrdem(row.lancamentos.map(lancamentoToDomain)),
    cotacoes: row.cotacoes.map((c) => ({ data: dateOnlyFromDb(c.data), valor: decimalToNumber(c.valor) })).sort(porData),
    versao: row.versao,
    criadoEm: row.criadoEm,
    atualizadoEm: row.atualizadoEm,
  });
}

export function toPersistence(investimento: Investimento) {
  const i = investimento.toSnapshot();
  return {
    investimento: {
      id: i.id,
      subscriberId: i.subscriberId,
      classe: paraBanco<ClasseDb>(i.classe),
      codigo: i.codigo ?? null,
      nome: i.nome ?? null,
      subtipo: i.subtipo ?? null,
      emissor: i.emissor ?? null,
      indexador: i.indexador === undefined ? null : paraBanco<IndexadorDb>(i.indexador),
      taxa: numberToDecimal(i.taxa ?? null),
      rendeEm: i.rendeEm === undefined ? null : paraBanco<DiasQueRendeDb>(i.rendeEm),
      vencimento: i.vencimento === undefined ? null : dateOnlyToDb(i.vencimento),
      criadoEm: i.criadoEm,
      // passado explicitamente: com valor informado o @updatedAt do Prisma não troca pelo relógio do banco
      atualizadoEm: i.atualizadoEm,
    },
    // sem investimentoId: quem grava sabe de quem são (aninhado no create, ou no createMany)
    lancamentos: i.lancamentos.map((l) => ({
      id: l.id,
      tipo: paraBanco<TipoDb>(l.tipo),
      data: dateOnlyToDb(l.data),
      quantidade: numberToDecimal(l.quantidade ?? null),
      preco: numberToDecimal(l.preco ?? null),
      valor: numberToDecimal(l.valor ?? null),
      custos: numberToDecimal(l.custos ?? null),
      criadoEm: l.criadoEm,
    })),
    cotacoes: i.cotacoes.map((c) => ({ data: dateOnlyToDb(c.data), valor: numberToDecimal(c.valor) })),
  };
}
