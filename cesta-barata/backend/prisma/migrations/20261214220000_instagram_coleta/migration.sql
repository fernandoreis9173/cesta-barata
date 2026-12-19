-- AlterEnum
ALTER TYPE "Origem" ADD VALUE 'INSTAGRAM';

-- AlterTable
ALTER TABLE "Supermercado" ADD COLUMN     "instagram" TEXT,
ADD COLUMN     "instagramColetadoAte" TIMESTAMP(3),
ADD COLUMN     "instagramErro" TEXT,
ADD COLUMN     "instagramUltimaColeta" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Envio" ADD COLUMN     "instagramMidiaId" TEXT,
ADD COLUMN     "ofertasRepetidas" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "ofertasVistas" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "publicadoEm" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Oferta" ADD COLUMN     "publicadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateIndex
CREATE UNIQUE INDEX "Supermercado_instagram_key" ON "Supermercado"("instagram");

-- CreateIndex
CREATE UNIQUE INDEX "Envio_instagramMidiaId_key" ON "Envio"("instagramMidiaId");

-- CreateIndex
CREATE INDEX "Oferta_supermercadoId_preco_idx" ON "Oferta"("supermercadoId", "preco");


-- Ofertas antigas: a data de publicação é a data em que foram registradas.
UPDATE "Oferta" SET "publicadaEm" = "criadaEm";
UPDATE "Envio" e SET "ofertasVistas" = COALESCE((SELECT array_agg(o."id") FROM "Oferta" o WHERE o."envioId" = e."id"), '{}');
