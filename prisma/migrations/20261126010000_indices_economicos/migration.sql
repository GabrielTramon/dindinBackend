-- Índices oficiais: o cache do Banco Central que responde GET /indices.
--
-- CDI e Selic (a taxa de cada dia útil) e IPCA (a inflação de cada mês, datada
-- no dia 1º), em FRAÇÃO — 0,050788% ao dia é 0.00050788 —, como o motor usa
-- pra fazer a renda fixa pós-fixada render na carteira. A rota responde sempre
-- daqui e só completa o que falta na API SGS do Banco Central: ela nunca
-- depende dele estar no ar.
--
-- Dado público, de ninguém: sem FK pra subscribers, fora da exportação LGPD e
-- da exclusão de conta. Uma linha por série e dia (a chave primária); linha
-- gravada não muda (INSERT ... ON CONFLICT DO NOTHING). DECIMAL(14,10): as
-- taxas têm no máximo 8 casas em fração, e o domínio limita a 10 — o banco
-- nunca arredonda nada calado.
--
-- Só uma tabela nova: nada do que já existe muda, e a migration pode rodar com
-- a API no ar.

-- CreateEnum
CREATE TYPE "serie_indice" AS ENUM ('CDI', 'SELIC', 'IPCA');

-- CreateTable
CREATE TABLE "indices_economicos" (
    "serie" "serie_indice" NOT NULL,
    "data" DATE NOT NULL,
    "valor" DECIMAL(14,10) NOT NULL,

    CONSTRAINT "indices_economicos_pkey" PRIMARY KEY ("serie","data")
);
