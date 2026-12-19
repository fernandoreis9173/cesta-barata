import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { IngestaoService } from '../ingestao/ingestao.service';
import { LinkService } from '../ingestao/link.service';
import { InstagramApiService } from './instagram-api.service';

/** Na primeira coleta de um perfil, volta só alguns dias (encartes mais velhos já venceram). */
const DIAS_INICIAIS = Number(process.env.INSTAGRAM_DIAS_INICIAIS ?? 3);

export interface ResumoColeta {
  supermercado: string;
  perfil: string;
  imagens: number;
  novas: number;
  repetidas: number;
  erro?: string;
}

/**
 * Coleta noturna: para cada supermercado com perfil do Instagram, baixa as imagens dos posts
 * publicados desde a última coleta e manda cada uma para a mesma fila de leitura dos envios manuais.
 */
@Injectable()
export class ColetaInstagramService {
  private readonly log = new Logger(ColetaInstagramService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly api: InstagramApiService,
    private readonly ingestao: IngestaoService,
    private readonly links: LinkService,
  ) {}

  async coletarTodos(): Promise<ResumoColeta[]> {
    const mercados = await this.prisma.supermercado.findMany({
      where: { instagram: { not: null } },
      orderBy: { nome: 'asc' },
    });
    const resumos: ResumoColeta[] = [];
    for (const m of mercados) resumos.push(await this.coletar(m.id)); // um por vez: respeita o limite da API
    return resumos;
  }

  async coletar(supermercadoId: string): Promise<ResumoColeta> {
    const mercado = await this.prisma.supermercado.findUnique({ where: { id: supermercadoId } });
    if (!mercado?.instagram) throw new BadRequestException('Esse supermercado não tem perfil do Instagram.');

    const resumo: ResumoColeta = { supermercado: mercado.nome, perfil: mercado.instagram, imagens: 0, novas: 0, repetidas: 0 };
    const desde = mercado.instagramColetadoAte ?? new Date(Date.now() - DIAS_INICIAIS * 24 * 60 * 60 * 1000);
    let coletadoAte = desde;
    let emAndamento: Date | null = null; // data do post sendo baixado (um carrossel tem várias imagens)

    try {
      const imagens = await this.api.imagensDesde(mercado.instagram, desde);
      resumo.imagens = imagens.length;

      for (const img of imagens) {
        emAndamento = img.publicadoEm;
        const jaColetada = await this.prisma.envio.findUnique({ where: { instagramMidiaId: img.midiaId } });
        if (!jaColetada) {
          const imagem = await this.links.baixarImagem(img.url);
          const { duplicado } = await this.ingestao.criarEnvio({
            imagem,
            origem: 'INSTAGRAM',
            supermercadoId: mercado.id,
            linkOriginal: img.permalink ?? undefined,
            publicadoEm: img.publicadoEm,
            instagramMidiaId: img.midiaId,
          });
          if (duplicado) resumo.repetidas++;
          else resumo.novas++;
        }
      }
      coletadoAte = imagens.at(-1)?.publicadoEm ?? desde;
    } catch (erro) {
      // Avança só até o último post terminado por inteiro: a próxima coleta refaz o post que falhou.
      if (emAndamento) coletadoAte = new Date(Math.max(desde.getTime(), emAndamento.getTime() - 1));
      resumo.erro = erro instanceof Error ? erro.message : String(erro);
      this.log.warn(`Coleta de @${mercado.instagram} falhou: ${resumo.erro}`);
    }

    await this.prisma.supermercado.update({
      where: { id: mercado.id },
      data: { instagramColetadoAte: coletadoAte, instagramUltimaColeta: new Date(), instagramErro: resumo.erro ?? null },
    });
    this.log.log(
      `@${mercado.instagram}: ${resumo.imagens} imagens, ${resumo.novas} enviadas para leitura, ${resumo.repetidas} repetidas`,
    );
    return resumo;
  }
}

/** Aceita "@perfil", "perfil" ou o link do perfil; devolve só o nome de usuário. */
export function limparPerfil(valor: string): string | null {
  let v = valor.trim();
  if (!v) return null;
  const doLink = v.match(/instagram\.com\/([^/?#]+)/i);
  if (doLink) v = doLink[1];
  v = v.replace(/^@/, '').toLowerCase();
  if (!/^[a-z0-9._]{1,30}$/.test(v)) {
    throw new BadRequestException('Perfil inválido. Use só o @ do Instagram, por exemplo: @atacadao.manaus');
  }
  return v;
}
