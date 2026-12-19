import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { normalizar } from '../util/texto';
import { Conceito, casa, conceitoDe, especificidade, exato } from '../catalogo/conceito';

export type Situacao = 'vigente' | 'vencida' | 'sem_validade';
export type FiltroValidade = 'todas' | 'vigentes' | 'vencidas' | 'sem_validade';
/** unidade = compara o preço por kg/L/un; embalagem = compara o preço de etiqueta. */
export type BaseComparacao = 'unidade' | 'embalagem';

export interface FiltroOfertas {
  /** id do mercado, "todos" ou "sem" (ofertas sem supermercado ligado) */
  supermercadoId?: string;
  busca?: string;
  ano?: number;
  mes?: number; // 1 a 12
  dia?: number;
  validade?: FiltroValidade;
}

export interface OfertaVista {
  id: string;
  produto: string;
  marca: string | null;
  quantidade: number | null;
  unidade: string | null;
  preco: number;
  precoPorUnidade: number | null;
  unidadeBase: string | null;
  condicao: string | null;
  validadeAte: Date | null;
  situacao: Situacao;
  criadaEm: Date;
  /** Última vez que a oferta (mesmo preço) foi publicada. */
  publicadaEm: Date;
  revisar: boolean;
  supermercado: { id: string; nome: string } | null;
}

const COM_MERCADO = { supermercado: { select: { id: true, nome: true } } } satisfies Prisma.OfertaInclude;
type OfertaComMercado = Prisma.OfertaGetPayload<{ include: typeof COM_MERCADO }>;

@Injectable()
export class ConsultaService {
  constructor(private readonly prisma: PrismaService) {}

  async dashboard() {
    const [mercados, ofertas, envios] = await Promise.all([
      this.prisma.supermercado.findMany({ orderBy: { nome: 'asc' }, select: { id: true, nome: true } }),
      this.prisma.oferta.findMany({ include: COM_MERCADO, orderBy: { publicadaEm: 'desc' } }),
      this.prisma.envio.groupBy({ by: ['status'], _count: { _all: true } }),
    ]);
    const vistas = ofertas.map(paraVista);

    const porMercado = mercados.map((m) => {
      const doMercado = vistas.filter((o) => o.supermercado?.id === m.id);
      return {
        id: m.id,
        nome: m.nome,
        ofertas: doMercado.length,
        vigentes: doMercado.filter((o) => o.situacao !== 'vencida').length,
        ultimaOferta: doMercado[0]?.publicadaEm ?? null,
      };
    });

    const totalEnvios = envios.reduce((soma, e) => soma + e._count._all, 0);
    const enviosCom = (status: string) => envios.find((e) => e.status === status)?._count._all ?? 0;

    return {
      totais: {
        supermercados: mercados.length,
        ofertas: vistas.length,
        vigentes: vistas.filter((o) => o.situacao === 'vigente').length,
        vencidas: vistas.filter((o) => o.situacao === 'vencida').length,
        paraRevisar: vistas.filter((o) => o.revisar).length,
        semSupermercado: vistas.filter((o) => !o.supermercado).length,
        envios: totalEnvios,
        enviosComErro: enviosCom('ERRO'),
      },
      porMercado,
      ultimasOfertas: vistas.slice(0, 8),
    };
  }

  async listarOfertas(filtro: FiltroOfertas): Promise<OfertaVista[]> {
    const where: Prisma.OfertaWhereInput = {};
    if (filtro.supermercadoId === 'sem') where.supermercadoId = null;
    else if (filtro.supermercadoId && filtro.supermercadoId !== 'todos') where.supermercadoId = filtro.supermercadoId;

    const ofertas = await this.prisma.oferta.findMany({ where, include: COM_MERCADO, orderBy: { produto: 'asc' } });
    const casa = criarBusca(filtro.busca);

    return ofertas
      .map(paraVista)
      .filter((o) => casa(o))
      .filter((o) => naData(o.publicadaEm, filtro))
      .filter((o) => naValidade(o.situacao, filtro.validade));
  }

  /**
   * Para cada supermercado, acha a oferta mais barata de cada produto pedido e soma tudo.
   * O mais barato só é escolhido entre os que têm a lista inteira: somar produtos diferentes não compara nada.
   */
  async comparar(termos: string[], base: BaseComparacao, somenteVigentes: boolean) {
    // Sinônimos viram um produto só: "Picanha" e "Picanha bovina" não podem contar duas vezes.
    const lista: string[] = [];
    const conceitos: Conceito[] = [];
    const mesclados: { termo: string; mesmoQue: string }[] = [];
    for (const termo of termos.map((t) => t.trim()).filter(Boolean).slice(0, 20)) {
      const c = conceitoDe(termo);
      if (!c.nucleo.length) continue;
      const igual = conceitos.findIndex((x) => x.chave === c.chave);
      if (igual >= 0) {
        mesclados.push({ termo, mesmoQue: lista[igual] });
        continue;
      }
      lista.push(termo);
      conceitos.push(c);
    }

    const [mercados, ofertas] = await Promise.all([
      this.prisma.supermercado.findMany({ orderBy: { nome: 'asc' }, select: { id: true, nome: true } }),
      this.prisma.oferta.findMany({ where: { supermercadoId: { not: null } }, include: COM_MERCADO }),
    ]);
    const vistas = ofertas
      .map(paraVista)
      .filter((o) => !somenteVigentes || o.situacao !== 'vencida')
      .map((o) => ({ oferta: o, conceito: conceitoDe(o.produto) }));
    const valorDe = (o: OfertaVista) => (base === 'unidade' ? o.precoPorUnidade ?? o.preco : o.preco);
    // Os termos mais específicos escolhem primeiro ("linguiça calabresa" antes de "linguiça").
    const ordemDeEscolha = conceitos.map((_, i) => i).sort((a, b) => especificidade(conceitos[b]) - especificidade(conceitos[a]));

    const linhas = mercados.map((m) => {
      const doMercado = vistas.filter((v) => v.oferta.supermercado?.id === m.id);
      const usadas = new Set<string>(); // uma oferta atende um termo só
      const escolhidos = new Array<{ termo: string; oferta: OfertaVista | null; valor: number | null; opcoes: number }>(lista.length);

      for (const i of ordemDeEscolha) {
        const termo = conceitos[i];
        const candidatas = doMercado.filter((v) => !usadas.has(v.oferta.id) && casa(termo, v.conceito));
        // Produto exato ("Ossobuco") vale mais que um que só contém a palavra ("Peito com ossobuco").
        const exatas = candidatas.filter((v) => exato(termo, v.conceito));
        const melhor = (exatas.length ? exatas : candidatas).map((v) => v.oferta).sort((a, b) => valorDe(a) - valorDe(b))[0] ?? null;
        if (melhor) usadas.add(melhor.id);
        escolhidos[i] = { termo: lista[i], oferta: melhor, valor: melhor ? valorDe(melhor) : null, opcoes: candidatas.length };
      }
      const itens = escolhidos;
      const encontrados = itens.filter((i) => i.oferta).length;
      const total = arredondar(itens.reduce((soma, i) => soma + (i.valor ?? 0), 0));
      return { id: m.id, nome: m.nome, itens, encontrados, total, completo: encontrados === lista.length };
    });

    const vencedor = [...linhas.filter((l) => l.completo && lista.length > 0)].sort((a, b) => a.total - b.total)[0] ?? null;

    const menorPorTermo = Object.fromEntries(
      lista.map((termo, i) => {
        const valores = linhas.map((l) => l.itens[i].valor).filter((v): v is number => v !== null);
        return [termo, valores.length ? Math.min(...valores) : null];
      }),
    );

    /** Onde cada produto sai mais barato; somado, é a lista montada em vários mercados. */
    const melhorPorTermo = lista.map((termo, i) => {
      const melhor = linhas
        .filter((l) => l.itens[i].valor !== null)
        .sort((a, b) => (a.itens[i].valor ?? 0) - (b.itens[i].valor ?? 0))[0];
      return melhor
        ? { termo, supermercado: melhor.nome, produto: melhor.itens[i].oferta!.produto, valor: melhor.itens[i].valor }
        : { termo, supermercado: null, produto: null, valor: null };
    });
    const encontradosNaSoma = melhorPorTermo.filter((m) => m.valor !== null);

    linhas.sort((a, b) => b.encontrados - a.encontrados || a.total - b.total || a.nome.localeCompare(b.nome));
    return {
      termos: lista,
      mesclados,
      base,
      somenteVigentes,
      maisBaratoId: vencedor?.id ?? null,
      menorPorTermo,
      melhorPorTermo,
      totalMisturando: arredondar(encontradosNaSoma.reduce((s, m) => s + (m.valor ?? 0), 0)),
      mercados: linhas,
    };
  }
}

function paraVista(o: OfertaComMercado): OfertaVista {
  return {
    id: o.id,
    produto: o.produto,
    marca: o.marca,
    quantidade: o.quantidade,
    unidade: o.unidade,
    preco: Number(o.preco),
    precoPorUnidade: o.precoPorUnidade === null ? null : Number(o.precoPorUnidade),
    unidadeBase: o.unidadeBase,
    condicao: o.condicao,
    validadeAte: o.validadeAte,
    situacao: !o.validadeAte ? 'sem_validade' : o.validadeAte.getTime() < Date.now() ? 'vencida' : 'vigente',
    criadaEm: o.criadaEm,
    publicadaEm: o.publicadaEm,
    revisar: o.revisar,
    supermercado: o.supermercado,
  };
}

/**
 * Acha a oferta se todas as palavras digitadas aparecem no produto ou na marca (sem ligar para acento),
 * ou se o produto é o mesmo pelos sinônimos ("salcicha" acha "Salsicha", "contra filé" acha "Contrafilé").
 */
function criarBusca(busca?: string) {
  const palavras = normalizar(busca ?? '').split(' ').filter(Boolean);
  if (!palavras.length) return () => true;
  const termo = conceitoDe(busca ?? '');
  return (o: OfertaVista) => {
    const texto = ` ${normalizar(`${o.produto} ${o.marca ?? ''}`)} `;
    if (palavras.every((p) => texto.includes(p))) return true;
    return termo.nucleo.length > 0 && casa({ ...termo, especie: null }, conceitoDe(o.produto));
  };
}

/** Ano, mês e dia em que a oferta foi registrada, no fuso do servidor. */
function naData(data: Date, f: FiltroOfertas): boolean {
  if (f.ano && data.getFullYear() !== f.ano) return false;
  if (f.mes && data.getMonth() + 1 !== f.mes) return false;
  if (f.dia && data.getDate() !== f.dia) return false;
  return true;
}

function naValidade(situacao: Situacao, filtro?: FiltroValidade): boolean {
  switch (filtro) {
    case 'vigentes':
      return situacao !== 'vencida'; // sem validade informada conta como válida
    case 'vencidas':
      return situacao === 'vencida';
    case 'sem_validade':
      return situacao === 'sem_validade';
    default:
      return true;
  }
}

function arredondar(valor: number) {
  return Math.round(valor * 100) / 100;
}
