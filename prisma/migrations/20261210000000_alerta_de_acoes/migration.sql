-- Alerta de ações: os números públicos da bolsa (bolsa_*) e a faixa de nota
-- que a pessoa quer receber por e-mail (alertas_acoes).
--
-- bolsa_*: dado público da B3 (fonte brapi.dev), de ninguém: sem FK pra
-- subscribers, fora da exportação LGPD e da exclusão de conta. Um job por dia
-- útil grava o fechamento de todas as ações (bolsa_cotacoes), busca os
-- fundamentos de cada uma num rodízio mensal (bolsa_fundamentos), guarda a
-- análise do dia (bolsa_analises) e conta os pedidos à brapi
-- (bolsa_varreduras), que tem cota mensal. Preços em DECIMAL(18,6): o domínio
-- arredonda em 6 casas antes, e o banco nunca arredonda nada calado.
--
-- alertas_acoes: um por conta (UNIQUE subscriber_id), apagado junto com a
-- conta (ON DELETE CASCADE, e a exclusão LGPD também apaga antes).
--
-- Só tabelas e tipos novos: nada do que já existe muda, e a migration pode
-- rodar com a API no ar.

-- CreateEnum
CREATE TYPE "objetivo_do_alerta" AS ENUM ('DIVIDENDOS', 'VALORIZACAO');

-- CreateEnum
CREATE TYPE "periodo_do_alerta" AS ENUM ('TRINTA_DIAS', 'TRES_MESES', 'UM_ANO');

-- CreateTable
CREATE TABLE "bolsa_cotacoes" (
    "codigo" TEXT NOT NULL,
    "data" DATE NOT NULL,
    "fechamento" DECIMAL(18,6) NOT NULL,
    "minima" DECIMAL(18,6),
    "maxima" DECIMAL(18,6),
    "fechamento_ajustado" DECIMAL(18,6),
    "volume" BIGINT,

    CONSTRAINT "bolsa_cotacoes_pkey" PRIMARY KEY ("codigo","data")
);

-- CreateTable
CREATE TABLE "bolsa_fundamentos" (
    "codigo" TEXT NOT NULL,
    "acao" JSONB NOT NULL,
    "buscado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bolsa_fundamentos_pkey" PRIMARY KEY ("codigo")
);

-- CreateTable
CREATE TABLE "bolsa_analises" (
    "codigo" TEXT NOT NULL,
    "data" DATE NOT NULL,
    "dados" JSONB NOT NULL,

    CONSTRAINT "bolsa_analises_pkey" PRIMARY KEY ("codigo")
);

-- CreateTable
CREATE TABLE "bolsa_varreduras" (
    "data" DATE NOT NULL,
    "pedidos" INTEGER NOT NULL DEFAULT 0,
    "cdi" DECIMAL(8,4),
    "ipca" DECIMAL(8,4),
    "concluida_em" TIMESTAMP(3),

    CONSTRAINT "bolsa_varreduras_pkey" PRIMARY KEY ("data")
);

-- CreateTable
CREATE TABLE "alertas_acoes" (
    "id" TEXT NOT NULL,
    "subscriber_id" TEXT NOT NULL,
    "nota_minima" INTEGER NOT NULL,
    "nota_maxima" INTEGER NOT NULL,
    "objetivo" "objetivo_do_alerta" NOT NULL,
    "periodo" "periodo_do_alerta" NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "na_faixa" TEXT[],
    "avisados_em" JSONB NOT NULL DEFAULT '{}',
    "ultima_varredura" DATE,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "alertas_acoes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "bolsa_cotacoes_data_idx" ON "bolsa_cotacoes"("data");

-- CreateIndex
CREATE UNIQUE INDEX "alertas_acoes_subscriber_id_key" ON "alertas_acoes"("subscriber_id");

-- AddForeignKey
ALTER TABLE "alertas_acoes" ADD CONSTRAINT "alertas_acoes_subscriber_id_fkey" FOREIGN KEY ("subscriber_id") REFERENCES "subscribers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
