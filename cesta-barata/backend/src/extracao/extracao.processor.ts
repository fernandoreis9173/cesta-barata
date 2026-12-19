import { Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { PrismaService } from '../prisma.service';
import { ArmazenamentoService } from '../armazenamento/armazenamento.service';
import { IngestaoService } from '../ingestao/ingestao.service';
import { TelegramService } from '../telegram/telegram.service';
import { LeitorOfertasService, OfertaLida } from './leitor-ofertas.service';
import { OfertaNova, RegistroOfertasService } from './registro-ofertas.service';
import { FILA_EXTRACAO, LIMIAR_CONFIANCA } from './constantes';
import { precoPorUnidade } from '../util/preco';
import { formatarReais } from '../util/texto';

@Processor(FILA_EXTRACAO, { concurrency: 2 })
export class ExtracaoProcessor extends WorkerHost {
  private readonly log = new Logger(ExtracaoProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly armazenamento: ArmazenamentoService,
    private readonly leitor: LeitorOfertasService,
    private readonly ingestao: IngestaoService,
    private readonly telegram: TelegramService,
    private readonly registro: RegistroOfertasService,
  ) {
    super();
  }

  async process(job: Job<{ envioId: string }>) {
    const envio = await this.prisma.envio.findUnique({
      where: { id: job.data.envioId },
      include: { supermercado: true },
    });
    if (!envio) return;

    await this.prisma.envio.update({ where: { id: envio.id }, data: { status: 'PROCESSANDO', erro: null } });

    try {
      const imagem = await this.armazenamento.ler(envio.arquivo);
      // Post do Instagram: "hoje" é o dia em que foi publicado (validades como "até domingo" contam dali).
      const publicadaEm = envio.publicadoEm ?? envio.criadoEm;
      const leitura = await this.leitor.ler(imagem, {
        hoje: publicadaEm.toISOString().slice(0, 10),
        mercado: envio.supermercado?.nome,
      });

      let supermercado = envio.supermercado;
      if (!supermercado && leitura.supermercadoDetectado) {
        // Nome lido na imagem: usa o cadastro existente ou cadastra o mercado na hora.
        supermercado = await this.ingestao.encontrarOuCriarMercado(leitura.supermercadoDetectado);
      }

      const ofertas = leitura.ofertas.map((o): OfertaNova => {
        const normalizado = precoPorUnidade(o.preco, o.quantidade, o.unidade);
        return {
          supermercadoId: supermercado?.id ?? null,
          produto: o.produto,
          marca: o.marca,
          quantidade: o.quantidade,
          unidade: o.unidade,
          preco: o.preco,
          unidadeBase: normalizado?.unidadeBase ?? null,
          precoPorUnidade: normalizado?.valor ?? null,
          condicao: o.condicao,
          validadeAte: paraData(o.validade ?? leitura.validadeGeral),
          confianca: o.confianca,
          revisar: o.confianca < LIMIAR_CONFIANCA || !supermercado,
        };
      });

      // Mesmo produto com o mesmo preço já cadastrado: só atualiza a data de publicação.
      const registro = await this.registro.registrar(envio.id, ofertas, publicadaEm);
      const { paraRevisar } = registro;

      await this.prisma.envio.update({
        where: { id: envio.id },
        data: {
          status: ofertas.length === 0 || paraRevisar > 0 ? 'REVISAO' : 'CONCLUIDO',
          supermercadoId: supermercado?.id ?? null,
          ofertasRepetidas: registro.repetidas,
          ofertasVistas: registro.ids,
        },
      });

      if (envio.telegramChatId) {
        await this.telegram.notificar(
          envio.telegramChatId,
          resumo(supermercado?.nome ?? leitura.supermercadoDetectado, leitura.ofertas, paraRevisar, !supermercado, registro.repetidas),
        );
      }
    } catch (erro) {
      const ultimaTentativa = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      const mensagem = erro instanceof Error ? erro.message : String(erro);
      this.log.error(`Falha ao ler envio ${envio.id}: ${mensagem}`);
      await this.prisma.envio.update({
        where: { id: envio.id },
        data: { status: ultimaTentativa ? 'ERRO' : 'NA_FILA', erro: mensagem },
      });
      if (ultimaTentativa && envio.telegramChatId) {
        await this.telegram.notificar(envio.telegramChatId, '❌ Não consegui ler essa imagem. Tente enviar de novo daqui a pouco.');
      }
      throw erro; // o BullMQ cuida das novas tentativas
    }
  }
}

function paraData(valor: string | null): Date | null {
  if (!valor) return null;
  const data = new Date(`${valor}T23:59:59`);
  return Number.isNaN(data.getTime()) ? null : data;
}

function resumo(
  mercado: string | null,
  ofertas: OfertaLida[],
  paraRevisar: number,
  semMercado: boolean,
  repetidas: number,
): string {
  if (ofertas.length === 0) {
    return '⚠️ Não encontrei preços legíveis nessa imagem. Se ela tiver ofertas, tente um print mais nítido.';
  }
  const linhas = ofertas.slice(0, 12).map((o) => {
    const porKg = o.unidade === 'kg' && o.quantidade === 1 ? '/kg' : '';
    return `• ${o.produto}: ${formatarReais(o.preco)}${porKg}${o.condicao ? ` (${o.condicao})` : ''}`;
  });
  const partes = [
    `✅ ${ofertas.length} ofertas lidas${mercado ? ` do ${mercado}` : ''}:`,
    ...linhas,
  ];
  if (ofertas.length > 12) partes.push(`…e mais ${ofertas.length - 12}.`);
  if (repetidas > 0) partes.push(`\nℹ️ ${repetidas} já estavam cadastradas com o mesmo preço: só atualizei a data.`);
  if (semMercado) partes.push('\n⚠️ Não identifiquei o supermercado. As ofertas ficaram para revisão.');
  else if (paraRevisar > 0) partes.push(`\n⚠️ ${paraRevisar} itens com leitura duvidosa ficaram para revisão.`);
  return partes.join('\n');
}
