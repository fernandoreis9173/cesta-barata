import {
  BadRequestException, Body, Controller, Get, NotFoundException, Param, Patch, Post,
  UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { PrismaService } from '../prisma.service';
import { IngestaoService } from './ingestao.service';
import { LinkService } from './link.service';

@Controller('api')
export class IngestaoController {
  constructor(
    private readonly ingestao: IngestaoService,
    private readonly links: LinkService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('supermercados')
  listarSupermercados() {
    return this.prisma.supermercado.findMany({
      orderBy: { nome: 'asc' },
      select: { id: true, nome: true, apelidos: true },
    });
  }

  @Post('supermercados')
  async criarSupermercado(@Body() corpo: { nome?: string; apelidos?: string[] | string }) {
    const apelidos = Array.isArray(corpo.apelidos)
      ? corpo.apelidos
      : (corpo.apelidos ?? '').split(',');
    const mercado = await this.ingestao.criarMercado(corpo.nome ?? '', apelidos.map(String));
    return { id: mercado.id, nome: mercado.nome, apelidos: mercado.apelidos };
  }

  @Patch('envios/:id/supermercado')
  async trocarSupermercado(@Param('id') id: string, @Body('supermercadoId') supermercadoId?: string) {
    if (!supermercadoId) throw new BadRequestException('Escolha um supermercado.');
    await this.ingestao.trocarMercado(id, supermercadoId);
    return this.buscarEnvio(id);
  }

  @Post('envios/upload')
  @UseInterceptors(FileInterceptor('imagem', { limits: { fileSize: 10 * 1024 * 1024 } }))
  async enviarImagem(
    @UploadedFile() arquivo: Express.Multer.File | undefined,
    @Body('supermercadoId') supermercadoId?: string,
  ) {
    if (!arquivo) throw new BadRequestException('Nenhuma imagem recebida.');
    const { envio, duplicado } = await this.ingestao.criarEnvio({
      imagem: arquivo.buffer,
      origem: 'WEB',
      ...this.escolhaDeMercado(supermercadoId),
    });
    return { id: envio.id, status: envio.status, duplicado };
  }

  @Post('envios/link')
  async enviarLink(@Body() corpo: { url?: string; supermercadoId?: string }) {
    const url = corpo.url?.trim();
    if (!url) throw new BadRequestException('Informe um link.');
    const imagem = await this.links.baixarImagem(url);
    const { envio, duplicado } = await this.ingestao.criarEnvio({
      imagem,
      origem: 'WEB',
      linkOriginal: url,
      ...this.escolhaDeMercado(corpo.supermercadoId),
    });
    return { id: envio.id, status: envio.status, duplicado };
  }

  @Get('envios/:id')
  async buscarEnvio(@Param('id') id: string) {
    const envio = await this.prisma.envio.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        erro: true,
        criadoEm: true,
        ofertasRepetidas: true,
        ofertasVistas: true,
        supermercado: { select: { id: true, nome: true } },
      },
    });
    if (!envio) throw new NotFoundException('Envio não encontrado.');
    // Mostra também as ofertas que já existiam com o mesmo preço (só tiveram a data atualizada).
    const ofertas = await this.prisma.oferta.findMany({
      where: { OR: [{ envioId: id }, { id: { in: envio.ofertasVistas } }] },
      orderBy: { produto: 'asc' },
    });
    const { ofertasVistas: _ids, ...resto } = envio;
    return { ...resto, ofertas: ofertas.map((o) => ({ ...o, repetida: o.envioId !== id })) };
  }

  private escolhaDeMercado(id?: string) {
    return !id || id === 'auto' ? { detectarMercado: true } : { supermercadoId: id };
  }
}
