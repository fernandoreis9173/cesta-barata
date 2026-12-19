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
import { RegistroOfertasService } from './extracao/registro-ofertas.service';
import { InstagramApiService } from './instagram/instagram-api.service';
import { ColetaInstagramService } from './instagram/coleta-instagram.service';
import { ColetaInstagramProcessor, FILA_INSTAGRAM } from './instagram/coleta-instagram.processor';
import { InstagramController } from './instagram/instagram.controller';

@Module({
  imports: [
    BullModule.forRoot({
      connection: {
        host: process.env.REDIS_HOST ?? 'localhost',
        port: Number(process.env.REDIS_PORT ?? 6379),
      },
    }),
    BullModule.registerQueue({ name: FILA_EXTRACAO }, { name: FILA_INSTAGRAM }),
  ],
  controllers: [IngestaoController, ConsultaController, InstagramController],
  providers: [
    PrismaService,
    ConsultaService,
    ArmazenamentoService,
    IngestaoService,
    LinkService,
    LeitorOfertasService,
    TelegramService,
    ExtracaoProcessor,
    RegistroOfertasService,
    InstagramApiService,
    ColetaInstagramService,
    ColetaInstagramProcessor,
  ],
})
export class AppModule {}
