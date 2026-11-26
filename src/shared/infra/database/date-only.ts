/*
  Coluna DATE (um dia do calendário, sem hora nem fuso) ⇄ "AAAA-MM-DD", o
  formato do domínio (motor/datas.ts): uma compra é de um dia, não de um
  instante, e a data que a pessoa digitou é a que volta.

  O Prisma só troca Date com o banco, então o dia viaja como a meia-noite UTC
  dele — nos dois sentidos, e a conversão mora só aqui:
  - ida: o @prisma/adapter-pg manda pro Postgres só a parte da data, lida em
    UTC ("2026-01-01T00:00:00.000Z" vira '2026-01-01');
  - volta: o adapter entrega o texto da coluna ("2026-01-01") e o client do
    Prisma faz dele a meia-noite UTC desse dia. O dia sai em UTC.

  Nada depende do fuso do processo nem do banco. O teste de integração do
  repositório de investimentos confere com o valor cru que o Prisma devolve.
*/

const FORMATO = /^\d{4}-\d{2}-\d{2}$/;

/** "2026-01-01" → a meia-noite UTC desse dia, pro Prisma gravar na coluna DATE. */
export function dateOnlyToDb(data: string): Date {
  // o domínio só deixa chegar aqui data validada; fora do formato é defeito, não entrada
  if (!FORMATO.test(data)) throw new Error(`Data fora do formato AAAA-MM-DD: ${data}`);
  return new Date(`${data}T00:00:00.000Z`);
}

/** O Date que o Prisma devolve de uma coluna DATE → "AAAA-MM-DD". */
export function dateOnlyFromDb(date: Date): string {
  return date.toISOString().slice(0, 10);
}
