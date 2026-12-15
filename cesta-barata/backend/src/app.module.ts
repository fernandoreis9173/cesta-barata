import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { PrismaService } from './prisma.service';
import { ArmazenamentoService } from './armazenamento/armazenamento.service';
import { IngestaoController } from './ingestao/ingestao.controller';
import { IngestaoService } from './ingestao/ingestao.service';
import { LinkService } from './ingestao/link.service';
import { LeitorOfertasService } from './extracao/leitor-ofertas.service';
import { ExtracaoProcessor } from './extracao/extracao.processor';
import { TelegramService } from './telegram/telegram.service';
import { FILA_EXTRACAO } from './extracao/constantes';
import { ConsultaController } from './consulta/consulta.controller';
import { ConsultaService } from './consulta/consulta.service';

@Module({
  imports: [
    BullModule.forRoot({
      connection: {
        host: process.env.REDIS_HOST ?? 'localhost',
        port: Number(process.env.REDIS_PORT ?? 6379),
      },
    }),
    BullModule.registerQueue({ name: FILA_EXTRACAO }),
  ],
  controllers: [IngestaoController, ConsultaController],
  providers: [
    PrismaService,
    ConsultaService,
    ArmazenamentoService,
    IngestaoService,
    LinkService,
    LeitorOfertasService,
    TelegramService,
    ExtracaoProcessor,
  ],
})
export class AppModule {}
