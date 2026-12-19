import { BadRequestException, Body, ConflictException, Controller, Get, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { PrismaService } from '../prisma.service';
import { InstagramApiService } from './instagram-api.service';
import { limparPerfil } from './coleta-instagram.service';
import { AGENDA_NOTURNA, FILA_INSTAGRAM, horarioColeta } from './coleta-instagram.processor';

@Controller('api')
export class InstagramController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly api: InstagramApiService,
    @InjectQueue(FILA_INSTAGRAM) private readonly fila: Queue,
  ) {}

  /** Situação da coleta: configuração, próximo horário e o estado de cada supermercado. */
  @Get('instagram')
  async situacao() {
    const [mercados, agenda, rodando] = await Promise.all([
      this.prisma.supermercado.findMany({
        orderBy: { nome: 'asc' },
        select: {
          id: true, nome: true, instagram: true,
          instagramUltimaColeta: true, instagramColetadoAte: true, instagramErro: true,
        },
      }),
      this.fila.getJobScheduler(AGENDA_NOTURNA).catch(() => null),
      this.fila.getActiveCount(),
    ]);
    const { pattern, tz } = horarioColeta();
    return {
      configurado: this.api.configurado,
      horario: pattern,
      fuso: tz,
      proximaColeta: agenda?.next ? new Date(agenda.next) : null,
      coletando: rodando > 0,
      mercados,
    };
  }

  /** Define (ou remove, com valor vazio) o perfil do Instagram acompanhado de um supermercado. */
  @Patch('supermercados/:id/instagram')
  async definirPerfil(@Param('id') id: string, @Body('instagram') instagram?: string) {
    const perfil = limparPerfil(instagram ?? '');
    try {
      return await this.prisma.supermercado.update({
        where: { id },
        // Perfil novo: começa do zero (últimos dias), sem herdar a posição do perfil anterior.
        data: { instagram: perfil, instagramColetadoAte: null, instagramErro: null },
        select: { id: true, nome: true, instagram: true },
      });
    } catch (erro) {
      if (erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === 'P2002') {
        throw new ConflictException(`O perfil @${perfil} já está ligado a outro supermercado.`);
      }
      if (erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === 'P2025') {
        throw new NotFoundException('Supermercado não encontrado.');
      }
      throw erro;
    }
  }

  /** Roda a coleta agora (de todos, ou de um supermercado), sem esperar a noite. */
  @Post('instagram/coletar')
  async coletarAgora(@Body('supermercadoId') supermercadoId?: string) {
    if (!this.api.configurado) {
      throw new BadRequestException('Configure INSTAGRAM_TOKEN e INSTAGRAM_USER_ID no .env do backend antes de coletar.');
    }
    // jobId fixo: clicar duas vezes não enfileira duas coletas iguais.
    await this.fila.add(
      'coletar',
      { supermercadoId },
      { jobId: `manual-${supermercadoId ?? 'todos'}`, removeOnComplete: true, removeOnFail: true },
    );
    return { ok: true };
  }
}
