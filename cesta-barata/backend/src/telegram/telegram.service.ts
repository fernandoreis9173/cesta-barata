import { HttpException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Context, Markup, Telegraf } from 'telegraf';
import { message } from 'telegraf/filters';
import { PrismaService } from '../prisma.service';
import { IngestaoService } from '../ingestao/ingestao.service';
import { LinkService } from '../ingestao/link.service';

const BOAS_VINDAS = `Oi! Me mande ofertas de supermercado e eu leio os preços para você.

Você pode enviar:
• o print de um story, post ou encarte
• a imagem como arquivo (fica mais nítida)
• um link de encarte ou imagem

Dica: escreva o nome do supermercado na legenda e eu já pulo a pergunta.`;

@Injectable()
export class TelegramService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(TelegramService.name);
  private bot?: Telegraf;
  private readonly permitidos = new Set(
    (process.env.TELEGRAM_CHATS_PERMITIDOS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  );

  constructor(
    private readonly ingestao: IngestaoService,
    private readonly links: LinkService,
    private readonly prisma: PrismaService,
  ) {}

  onModuleInit() {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token) {
      this.log.warn('TELEGRAM_BOT_TOKEN não definido: bot desligado.');
      return;
    }
    this.bot = new Telegraf(token);
    this.configurar(this.bot);
    // Long polling, bom para desenvolvimento. Em produção, prefira webhook.
    this.bot.launch().catch((e) => this.log.error(`Bot parou: ${e}`));
    this.log.log('Bot do Telegram iniciado.');
  }

  onModuleDestroy() {
    this.bot?.stop('encerrando');
  }

  async notificar(chatId: string, texto: string) {
    try {
      await this.bot?.telegram.sendMessage(chatId, texto);
    } catch (e) {
      this.log.warn(`Não consegui avisar o chat ${chatId}: ${e}`);
    }
  }

  private configurar(bot: Telegraf) {
    // Disponível para todos, para descobrir o ID e colocar na lista de permitidos.
    bot.command('id', (ctx) => ctx.reply(`O ID deste chat é ${ctx.chat.id}`));

    bot.use(async (ctx, next) => {
      const id = String(ctx.chat?.id ?? '');
      if (this.permitidos.size > 0 && !this.permitidos.has(id)) {
        if (ctx.message) await ctx.reply('Este bot é privado. Peça acesso ao administrador.');
        return;
      }
      return next();
    });

    bot.start((ctx) => ctx.reply(BOAS_VINDAS));
    bot.help((ctx) => ctx.reply(BOAS_VINDAS));

    bot.on(message('photo'), async (ctx) => {
      const foto = ctx.message.photo.at(-1)!; // a última é a de maior resolução
      await this.receberArquivo(ctx, foto.file_id, ctx.message.caption);
    });

    bot.on(message('document'), async (ctx) => {
      const doc = ctx.message.document;
      if (!doc.mime_type?.startsWith('image/')) {
        await ctx.reply('Esse arquivo não é uma imagem. Envie JPG, PNG ou WEBP, ou um link.');
        return;
      }
      await this.receberArquivo(ctx, doc.file_id, ctx.message.caption);
    });

    bot.on(message('text'), async (ctx) => {
      const url = ctx.message.text.match(/https?:\/\/\S+/i)?.[0];
      if (!url) {
        await ctx.reply('Envie o print da oferta ou um link. Digite /start para ver as opções.');
        return;
      }
      await ctx.reply('🔎 Buscando a imagem do link…');
      const imagem = await this.links.baixarImagem(url);
      const legenda = ctx.message.text.replace(url, '').trim();
      await this.registrar(ctx, imagem, legenda, url);
    });

    // Botões "De qual supermercado é?": dados no formato m:<envioId>:<mercadoId|auto>
    bot.action(/^m:([^:]+):([^:]+)$/, async (ctx) => {
      const [, envioId, escolha] = ctx.match;
      await ctx.answerCbQuery();
      const mercadoId = escolha === 'auto' ? null : escolha;
      const ok = await this.ingestao.definirMercado(envioId, mercadoId);
      if (!ok) return;
      const mercado = mercadoId ? await this.prisma.supermercado.findUnique({ where: { id: mercadoId } }) : null;
      await ctx.editMessageText(
        mercado
          ? `📥 ${mercado.nome}. Lendo as ofertas…`
          : '📥 Vou descobrir o supermercado pela imagem. Lendo as ofertas…',
      );
    });

    bot.catch(async (erro, ctx) => {
      this.log.error(erro);
      const texto =
        erro instanceof HttpException ? erro.message : 'Algo deu errado ao receber isso. Tente de novo.';
      await ctx.reply(`❌ ${texto}`).catch(() => undefined);
    });
  }

  private async receberArquivo(ctx: Context, fileId: string, legenda?: string) {
    const link = await ctx.telegram.getFileLink(fileId);
    const resposta = await fetch(link);
    if (!resposta.ok) throw new Error(`Falha ao baixar do Telegram: ${resposta.status}`);
    const imagem = Buffer.from(await resposta.arrayBuffer());
    await this.registrar(ctx, imagem, legenda);
  }

  private async registrar(ctx: Context, imagem: Buffer, legenda?: string, linkOriginal?: string) {
    const mercado = await this.ingestao.encontrarMercadoPorTexto(legenda);
    const { envio, duplicado } = await this.ingestao.criarEnvio({
      imagem,
      origem: 'TELEGRAM',
      telegramChatId: String(ctx.chat!.id),
      supermercadoId: mercado?.id,
      linkOriginal,
    });

    if (duplicado) {
      await ctx.reply('Essa imagem já foi enviada nos últimos 7 dias, então não vou ler de novo.');
      return;
    }
    if (mercado) {
      await ctx.reply(`📥 ${mercado.nome}. Lendo as ofertas…`);
      return;
    }

    const mercados = await this.prisma.supermercado.findMany({ orderBy: { nome: 'asc' } });
    const botoes = mercados.map((m) => Markup.button.callback(m.nome, `m:${envio.id}:${m.id}`));
    const linhas: (typeof botoes)[] = [];
    for (let i = 0; i < botoes.length; i += 2) linhas.push(botoes.slice(i, i + 2));
    linhas.push([Markup.button.callback('🤖 Descobrir pela imagem', `m:${envio.id}:auto`)]);

    await ctx.reply('De qual supermercado é essa oferta?', Markup.inlineKeyboard(linhas));
  }
}
