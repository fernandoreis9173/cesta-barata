import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { normalizar } from '../util/texto';

/** Uma oferta pronta para gravar (já com preço por unidade e supermercado). */
export type OfertaNova = Omit<Prisma.OfertaCreateManyInput, 'envioId' | 'publicadaEm' | 'criadaEm' | 'id'> & {
  preco: number;
};

export interface ResultadoRegistro {
  /** Ofertas novas gravadas por este envio. */
  criadas: number;
  /** Ofertas que já existiam com o mesmo preço: só a data de publicação mudou. */
  repetidas: number;
  /** Quantas das novas ficaram para revisão. */
  paraRevisar: number;
  /** Ids de todas as ofertas tocadas (novas + atualizadas). */
  ids: string[];
}

/**
 * Grava as ofertas lidas de um envio.
 *
 * Regra: se o mesmo supermercado já tem a mesma oferta (mesmo produto, marca, embalagem,
 * condição e preço), não cria outra: só atualiza a data de publicação (e a validade, se a nova for maior).
 * Preço diferente vira uma oferta nova, e o histórico de preços fica guardado.
 */
@Injectable()
export class RegistroOfertasService {
  constructor(private readonly prisma: PrismaService) {}

  async registrar(envioId: string, ofertas: OfertaNova[], publicadaEm: Date): Promise<ResultadoRegistro> {
    // A mesma oferta repetida dentro de uma imagem conta uma vez só.
    const unicas = new Map<string, OfertaNova>();
    for (const o of ofertas) {
      const preco = arredondar(o.preco);
      const chave = `${chaveDe(o)}|${preco}`;
      if (!unicas.has(chave)) unicas.set(chave, { ...o, preco });
    }

    return this.prisma.$transaction(async (tx) => {
      // Se o job for repetido, apaga o que ele mesmo criou antes; as atualizações de data são idempotentes.
      await tx.oferta.deleteMany({ where: { envioId } });

      const resultado: ResultadoRegistro = { criadas: 0, repetidas: 0, paraRevisar: 0, ids: [] };
      for (const nova of unicas.values()) {
        const existente = nova.supermercadoId ? await this.buscarIgual(tx, envioId, nova) : null;

        if (existente) {
          await tx.oferta.update({
            where: { id: existente.id },
            data: {
              publicadaEm: maisRecente(existente.publicadaEm, publicadaEm),
              validadeAte: maisRecente(existente.validadeAte, toDate(nova.validadeAte)),
            },
          });
          resultado.repetidas++;
          resultado.ids.push(existente.id);
          continue;
        }

        const criada = await tx.oferta.create({ data: { ...nova, envioId, publicadaEm }, select: { id: true } });
        resultado.criadas++;
        if (nova.revisar) resultado.paraRevisar++;
        resultado.ids.push(criada.id);
      }
      return resultado;
    });
  }

  /**
   * A mesma imagem chegou de novo (mesmo hash): os valores são os mesmos,
   * então só atualiza a data de publicação das ofertas que ela já tinha gerado.
   */
  async atualizarPublicacao(ids: string[], publicadaEm: Date): Promise<number> {
    if (!ids.length) return 0;
    const { count } = await this.prisma.oferta.updateMany({
      where: { id: { in: ids }, publicadaEm: { lt: publicadaEm } },
      data: { publicadaEm },
    });
    return count;
  }

  private async buscarIgual(tx: Prisma.TransactionClient, envioId: string, nova: OfertaNova) {
    const candidatas = await tx.oferta.findMany({
      where: { supermercadoId: nova.supermercadoId, preco: nova.preco, envioId: { not: envioId } },
      orderBy: { publicadaEm: 'desc' },
      select: {
        id: true, produto: true, marca: true, quantidade: true, unidade: true, condicao: true,
        publicadaEm: true, validadeAte: true,
      },
    });
    const chave = chaveDe(nova);
    return candidatas.find((c) => chaveDe(c) === chave) ?? null;
  }
}

interface Identidade {
  produto: string;
  marca?: string | null;
  quantidade?: number | null;
  unidade?: string | null;
  condicao?: string | null;
}

/** O que faz duas leituras serem "a mesma oferta" (além do preço). */
function chaveDe(o: Identidade): string {
  return [
    normalizar(o.produto),
    normalizar(o.marca ?? ''),
    o.quantidade ?? '',
    (o.unidade ?? '').toLowerCase(),
    normalizar(o.condicao ?? ''),
  ].join('|');
}

function arredondar(valor: number): number {
  return Math.round(valor * 100) / 100;
}

function toDate(valor: Date | string | null | undefined): Date | null {
  if (!valor) return null;
  return valor instanceof Date ? valor : new Date(valor);
}

function maisRecente<T extends Date | null>(atual: T, nova: Date | null): T | Date {
  if (!nova) return atual;
  if (!atual) return nova;
  return nova.getTime() > atual.getTime() ? nova : atual;
}
