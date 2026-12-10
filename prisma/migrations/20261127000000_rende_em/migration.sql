-- Em que dias a taxa de um investimento rende (pedido do dono, 27/11/2026: "se
-- rende todos os dias, se é só dia útil"): só nos dias úteis (base 252) ou
-- todo dia, fim de semana e feriado também (base 365).
--
-- Só acrescenta uma coluna que aceita NULL: NULL = dias úteis, então o que já
-- estava gravado continua rendendo igual, e a migration pode rodar com a API no
-- ar (a API de antes não lê a coluna).

-- CreateEnum
CREATE TYPE "dias_que_rende" AS ENUM ('UTEIS', 'CORRIDOS');

-- AlterTable
ALTER TABLE "investimentos" ADD COLUMN "rende_em" "dias_que_rende";
