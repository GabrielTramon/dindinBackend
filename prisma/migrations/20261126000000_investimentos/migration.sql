-- Investimentos: o que a pessoa tem, como entrou e saiu (compras, vendas,
-- proventos) e quanto vale (a cotação ou o saldo que ela informa). Só existe
-- com conta — decisão do dono em 26/11/2026.
--
-- Só tabelas novas: nada do que já existe muda, e a migration pode rodar com a
-- API no ar.
--
-- O investimento é o agregado. Operações e cotações só existem dentro dele (ON
-- DELETE CASCADE em investimento_id) e são regravadas junto, numa transação, a
-- cada mudança. `versao` é o compare-and-set dessa gravação: duas abas mexendo
-- no mesmo investimento não se sobrescrevem em silêncio — a segunda recebe 409.
--
-- Datas de operação, de cotação e o vencimento são DATE, não TIMESTAMP: uma
-- compra é de um dia, não de um instante, e a data que a pessoa digitou é a que
-- volta, em qualquer fuso. `subtipo` é TEXT (o slug de SUBTIPOS do motor), e não
-- enum, pro catálogo crescer sem migration. Cotação é uma por dia: a chave
-- primária é (investimento_id, data).

-- CreateEnum
CREATE TYPE "classe_investimento" AS ENUM ('ACAO', 'FII', 'ETF', 'BDR', 'EXTERIOR', 'CRIPTO', 'TESOURO', 'RENDA_FIXA', 'FUNDO', 'PREVIDENCIA', 'OUTRO');

-- CreateEnum
CREATE TYPE "indexador" AS ENUM ('PREFIXADO', 'CDI', 'SELIC', 'IPCA');

-- CreateEnum
CREATE TYPE "tipo_lancamento" AS ENUM ('COMPRA', 'VENDA', 'PROVENTO');

-- CreateTable
CREATE TABLE "investimentos" (
    "id" TEXT NOT NULL,
    "subscriber_id" TEXT NOT NULL,
    "classe" "classe_investimento" NOT NULL,
    "codigo" TEXT,
    "nome" TEXT,
    "subtipo" TEXT,
    "emissor" TEXT,
    "indexador" "indexador",
    "taxa" DECIMAL(10,6),
    "vencimento" DATE,
    "versao" INTEGER NOT NULL DEFAULT 0,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "investimentos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lancamentos_investimento" (
    "id" TEXT NOT NULL,
    "investimento_id" TEXT NOT NULL,
    "tipo" "tipo_lancamento" NOT NULL,
    "data" DATE NOT NULL,
    "quantidade" DECIMAL(24,8),
    "preco" DECIMAL(20,8),
    "valor" DECIMAL(12,2),
    "custos" DECIMAL(12,2),
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lancamentos_investimento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cotacoes_investimento" (
    "investimento_id" TEXT NOT NULL,
    "data" DATE NOT NULL,
    "valor" DECIMAL(20,8) NOT NULL,

    CONSTRAINT "cotacoes_investimento_pkey" PRIMARY KEY ("investimento_id","data")
);

-- CreateIndex
CREATE INDEX "investimentos_subscriber_id_criado_em_idx" ON "investimentos"("subscriber_id", "criado_em");

-- CreateIndex
CREATE INDEX "lancamentos_investimento_investimento_id_data_idx" ON "lancamentos_investimento"("investimento_id", "data");

-- AddForeignKey
ALTER TABLE "investimentos" ADD CONSTRAINT "investimentos_subscriber_id_fkey" FOREIGN KEY ("subscriber_id") REFERENCES "subscribers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lancamentos_investimento" ADD CONSTRAINT "lancamentos_investimento_investimento_id_fkey" FOREIGN KEY ("investimento_id") REFERENCES "investimentos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cotacoes_investimento" ADD CONSTRAINT "cotacoes_investimento_investimento_id_fkey" FOREIGN KEY ("investimento_id") REFERENCES "investimentos"("id") ON DELETE CASCADE ON UPDATE CASCADE;
