-- CreateEnum
CREATE TYPE "Origem" AS ENUM ('WEB', 'TELEGRAM');

-- CreateEnum
CREATE TYPE "StatusEnvio" AS ENUM ('AGUARDANDO_MERCADO', 'NA_FILA', 'PROCESSANDO', 'CONCLUIDO', 'REVISAO', 'ERRO');

-- CreateTable
CREATE TABLE "Supermercado" (
    "id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "apelidos" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "Supermercado_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Envio" (
    "id" TEXT NOT NULL,
    "origem" "Origem" NOT NULL,
    "status" "StatusEnvio" NOT NULL,
    "arquivo" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "linkOriginal" TEXT,
    "telegramChatId" TEXT,
    "erro" TEXT,
    "supermercadoId" TEXT,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Envio_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Oferta" (
    "id" TEXT NOT NULL,
    "envioId" TEXT NOT NULL,
    "supermercadoId" TEXT,
    "produto" TEXT NOT NULL,
    "marca" TEXT,
    "quantidade" DOUBLE PRECISION,
    "unidade" TEXT,
    "preco" DECIMAL(10,2) NOT NULL,
    "unidadeBase" TEXT,
    "precoPorUnidade" DECIMAL(10,2),
    "condicao" TEXT,
    "validadeAte" TIMESTAMP(3),
    "confianca" DOUBLE PRECISION NOT NULL,
    "revisar" BOOLEAN NOT NULL DEFAULT false,
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Oferta_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Supermercado_nome_key" ON "Supermercado"("nome");

-- CreateIndex
CREATE INDEX "Envio_hash_idx" ON "Envio"("hash");

-- CreateIndex
CREATE INDEX "Oferta_supermercadoId_validadeAte_idx" ON "Oferta"("supermercadoId", "validadeAte");

-- AddForeignKey
ALTER TABLE "Envio" ADD CONSTRAINT "Envio_supermercadoId_fkey" FOREIGN KEY ("supermercadoId") REFERENCES "Supermercado"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Oferta" ADD CONSTRAINT "Oferta_envioId_fkey" FOREIGN KEY ("envioId") REFERENCES "Envio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Oferta" ADD CONSTRAINT "Oferta_supermercadoId_fkey" FOREIGN KEY ("supermercadoId") REFERENCES "Supermercado"("id") ON DELETE SET NULL ON UPDATE CASCADE;
