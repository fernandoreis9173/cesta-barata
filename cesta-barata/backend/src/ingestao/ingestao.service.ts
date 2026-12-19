import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { Envio, Origem, Supermercado } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { ArmazenamentoService } from '../armazenamento/armazenamento.service';
import { FILA_EXTRACAO, LIMIAR_CONFIANCA } from '../extracao/constantes';
import { normalizar } from '../util/texto';
import { RegistroOfertasService } from '../extracao/registro-ofertas.service';

const FORMATOS_ACEITOS = new Set(['jpeg', 'png', 'webp', 'gif']);
const JANELA_DUPLICADOS_MS = 7 * 24 * 60 * 60 * 1000;

/** Tira espaços extras e limita o tamanho; o nome é exibido como foi digitado ou lido. */
function limparNome(nome: string): string {
  return nome.replace(/\s+/g, ' ').trim().slice(0, 80);
}

export interface NovoEnvio {
  imagem: Buffer;
  origem: Origem;
  supermercadoId?: string | null;
  /** true = a IA tenta descobrir o supermercado pela imagem */
  detectarMercado?: boolean;
  telegramChatId?: string;
  linkOriginal?: string;
  /** Quando a imagem foi publicada (post do Instagram). Padrão: agora. */
  publicadoEm?: Date;
  /** Id da mídia no Instagram (cada imagem de um carrossel tem o seu). */
  instagramMidiaId?: string;
}

/**
 * Ponto único de entrada: o bot do Telegram e a API web chamam este serviço,
 * então as regras (formato, duplicados, fila) ficam iguais para os dois.
 */
@Injectable()
export class IngestaoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly armazenamento: ArmazenamentoService,
    private readonly registro: RegistroOfertasService,
    @InjectQueue(FILA_EXTRACAO) private readonly fila: Queue,
  ) {}

  async criarEnvio(dados: NovoEnvio): Promise<{ envio: Envio; duplicado: boolean }> {
    const hash = createHash('sha256').update(dados.imagem).digest('hex');

    // A mesma imagem encaminhada de novo não é lida (nem paga) duas vezes.
    // Não reaproveita leituras que falharam nem as do modo simulado: essas devem ser lidas de verdade.
    const existente = await this.prisma.envio.findFirst({
      where: {
        hash,
        criadoEm: { gte: new Date(Date.now() - JANELA_DUPLICADOS_MS) },
        status: { not: 'ERRO' },
        NOT: { ofertas: { some: { produto: { startsWith: '[SIMULADO]' } } } },
      },
      orderBy: { criadoEm: 'desc' },
    });
    if (existente) {
      // Mesma imagem = mesmos valores: as ofertas que ela gerou só ganham a nova data de publicação.
      await this.registro.atualizarPublicacao(existente.ofertasVistas, dados.publicadoEm ?? new Date());
      return { envio: existente, duplicado: true };
    }

    if (dados.supermercadoId) {
      const mercado = await this.prisma.supermercado.findUnique({ where: { id: dados.supermercadoId } });
      if (!mercado) throw new BadRequestException('Supermercado não encontrado.');
    }

    const jpeg = await this.prepararImagem(dados.imagem);
    const arquivo = await this.armazenamento.salvar(jpeg, 'jpg');
    const pronto = Boolean(dados.supermercadoId || dados.detectarMercado);

    const envio = await this.prisma.envio.create({
      data: {
        origem: dados.origem,
        status: pronto ? 'NA_FILA' : 'AGUARDANDO_MERCADO',
        arquivo,
        hash,
        supermercadoId: dados.supermercadoId ?? null,
        telegramChatId: dados.telegramChatId,
        linkOriginal: dados.linkOriginal,
        publicadoEm: dados.publicadoEm,
        instagramMidiaId: dados.instagramMidiaId,
      },
    });

    if (pronto) await this.enfileirar(envio.id);
    return { envio, duplicado: false };
  }

  /** Usado pelo bot quando a pessoa toca no botão do supermercado. */
  async definirMercado(envioId: string, supermercadoId: string | null): Promise<boolean> {
    const { count } = await this.prisma.envio.updateMany({
      where: { id: envioId, status: 'AGUARDANDO_MERCADO' },
      data: { status: 'NA_FILA', supermercadoId },
    });
    if (count === 0) return false; // botão tocado duas vezes
    await this.enfileirar(envioId);
    return true;
  }

  /**
   * Procura o nome ou um apelido do supermercado dentro de um texto (legenda, @perfil, nome lido na imagem).
   * Com `parcial`, também aceita o contrário: "Baratão da Carne" lido na imagem encontra o cadastro
   * "Baratão da Carne Supermercado". Só para nomes lidos pela IA; numa legenda, "carne" não deve virar um mercado.
   */
  async encontrarMercadoPorTexto(texto?: string | null, parcial = false): Promise<Supermercado | null> {
    if (!texto?.trim()) return null;
    const lido = normalizar(texto);
    if (!lido) return null;
    const alvo = ` ${lido} `;
    const mercados = await this.prisma.supermercado.findMany();
    return (
      mercados.find((m) =>
        [m.nome, ...m.apelidos].some((nome) => {
          const n = normalizar(nome);
          if (!n) return false;
          return alvo.includes(` ${n} `) || (parcial && lido.length >= 4 && ` ${n} `.includes(alvo));
        }),
      ) ?? null
    );
  }

  /** Usa o supermercado já cadastrado com esse nome ou cadastra um novo (nome lido pela IA na imagem). */
  async encontrarOuCriarMercado(nomeLido: string): Promise<Supermercado | null> {
    const existente = await this.encontrarMercadoPorTexto(nomeLido, true);
    if (existente) return existente;
    const nome = limparNome(nomeLido);
    if (!nome) return null;
    // Outro envio do mesmo lote pode ter cadastrado o mesmo mercado ao mesmo tempo.
    return this.criarMercado(nome, []).catch(() => this.encontrarMercadoPorTexto(nome, true));
  }

  async criarMercado(nome: string, apelidos: string[]): Promise<Supermercado> {
    const nomeLimpo = limparNome(nome);
    if (!nomeLimpo) throw new BadRequestException('Informe o nome do supermercado.');
    if (await this.encontrarMercadoExato(nomeLimpo)) {
      throw new ConflictException(`O supermercado "${nomeLimpo}" já está cadastrado.`);
    }
    const listaApelidos = [...new Set([nomeLimpo, ...apelidos].map((a) => a.trim()).filter(Boolean))];
    return this.prisma.supermercado.create({ data: { nome: nomeLimpo, apelidos: listaApelidos } });
  }

  /**
   * Troca o supermercado de um envio já lido e leva junto todas as ofertas dele.
   * Com o mercado definido, só fica para revisão o que a IA leu com pouca confiança.
   */
  async trocarMercado(envioId: string, supermercadoId: string) {
    const envio = await this.prisma.envio.findUnique({ where: { id: envioId } });
    if (!envio) throw new NotFoundException('Envio não encontrado.');
    if (!['CONCLUIDO', 'REVISAO'].includes(envio.status)) {
      throw new ConflictException('Aguarde a leitura terminar para trocar o supermercado.');
    }
    const mercado = await this.prisma.supermercado.findUnique({ where: { id: supermercadoId } });
    if (!mercado) throw new BadRequestException('Supermercado não encontrado.');

    await this.prisma.$transaction([
      this.prisma.oferta.updateMany({ where: { envioId }, data: { supermercadoId } }),
      this.prisma.oferta.updateMany({ where: { envioId, confianca: { lt: LIMIAR_CONFIANCA } }, data: { revisar: true } }),
      this.prisma.oferta.updateMany({ where: { envioId, confianca: { gte: LIMIAR_CONFIANCA } }, data: { revisar: false } }),
    ]);
    const total = await this.prisma.oferta.count({ where: { envioId } });
    const paraRevisar = await this.prisma.oferta.count({ where: { envioId, revisar: true } });
    await this.prisma.envio.update({
      where: { id: envioId },
      data: { supermercadoId, status: total === 0 || paraRevisar > 0 ? 'REVISAO' : 'CONCLUIDO' },
    });
  }

  private async encontrarMercadoExato(nome: string): Promise<Supermercado | null> {
    const alvo = normalizar(nome);
    const mercados = await this.prisma.supermercado.findMany();
    return mercados.find((m) => [m.nome, ...m.apelidos].some((a) => normalizar(a) === alvo)) ?? null;
  }

  private async enfileirar(envioId: string) {
    await this.fila.add(
      'ler-ofertas',
      { envioId },
      { attempts: 3, backoff: { type: 'exponential', delay: 10_000 }, removeOnComplete: 1000 },
    );
  }

  /** Aceita JPG/PNG/WEBP/GIF, corrige rotação e reduz para no máximo 2000 px (suficiente para a IA ler). */
  private async prepararImagem(original: Buffer): Promise<Buffer> {
    try {
      const { format } = await sharp(original).metadata();
      if (!format || !FORMATOS_ACEITOS.has(format)) throw new Error('formato');
      return await sharp(original)
        .rotate()
        .resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 88 })
        .toBuffer();
    } catch {
      throw new BadRequestException('Não reconheci essa imagem. Envie em JPG, PNG, WEBP ou GIF.');
    }
  }
}
