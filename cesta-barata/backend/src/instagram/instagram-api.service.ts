import { Injectable } from '@nestjs/common';

export interface MidiaInstagram {
  id: string;
  media_type: 'IMAGE' | 'VIDEO' | 'CAROUSEL_ALBUM';
  media_url?: string;
  permalink?: string;
  caption?: string;
  timestamp: string;
  children?: { data: { id: string; media_type: string; media_url?: string }[] };
}

/** Uma imagem pronta para baixar (um post simples ou cada foto de um carrossel). */
export interface ImagemDoPost {
  midiaId: string;
  url: string;
  permalink: string | null;
  publicadoEm: Date;
}

interface RespostaDescoberta {
  business_discovery?: {
    media?: { data: MidiaInstagram[]; paging?: { cursors?: { after?: string } } };
  };
  error?: { message: string; code: number };
}

const CAMPOS_MIDIA = 'id,media_type,media_url,permalink,caption,timestamp,children{id,media_type,media_url}';
const POR_PAGINA = 25;
const MAX_PAGINAS = 4;

export class ErroInstagram extends Error {
  constructor(
    mensagem: string,
    readonly codigo?: number,
  ) {
    super(mensagem);
  }
}

/**
 * Lê os posts públicos de perfis comerciais pela API oficial da Meta (Business Discovery).
 *
 * Precisa de uma conta Instagram Profissional (Empresa ou Criador) ligada a uma Página do Facebook,
 * de um app na Meta for Developers e de um token com instagram_basic + pages_show_list.
 * Só funciona para perfis que também são Profissionais (supermercados quase sempre são).
 * Stories não aparecem nessa API: só posts do feed (imagens e carrosséis).
 */
@Injectable()
export class InstagramApiService {
  private get token() {
    return process.env.INSTAGRAM_TOKEN?.trim() ?? '';
  }

  private get contaId() {
    return process.env.INSTAGRAM_USER_ID?.trim() ?? '';
  }

  private get versao() {
    return process.env.INSTAGRAM_API_VERSAO?.trim() || 'v23.0';
  }

  get configurado(): boolean {
    return Boolean(this.token && this.contaId);
  }

  /** Imagens dos posts publicados depois de `desde`, da mais antiga para a mais nova. */
  async imagensDesde(perfil: string, desde: Date): Promise<ImagemDoPost[]> {
    if (!this.configurado) {
      throw new ErroInstagram('Instagram não configurado: preencha INSTAGRAM_TOKEN e INSTAGRAM_USER_ID no .env.');
    }

    const posts: MidiaInstagram[] = [];
    let cursor: string | undefined;
    for (let pagina = 0; pagina < MAX_PAGINAS; pagina++) {
      const { data, proximo } = await this.buscarPagina(perfil, cursor);
      const novos = data.filter((m) => new Date(m.timestamp) > desde);
      posts.push(...novos);
      // A API devolve do mais novo para o mais antigo: parou de ter post novo, para de paginar.
      if (novos.length < data.length || !proximo) break;
      cursor = proximo;
    }

    return posts
      .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
      .flatMap((post) => imagensDe(post));
  }

  private async buscarPagina(perfil: string, cursor?: string) {
    const midia = cursor ? `media.after(${cursor}).limit(${POR_PAGINA})` : `media.limit(${POR_PAGINA})`;
    const url = new URL(`https://graph.facebook.com/${this.versao}/${encodeURIComponent(this.contaId)}`);
    url.searchParams.set('fields', `business_discovery.username(${perfil}){${midia}{${CAMPOS_MIDIA}}}`);
    url.searchParams.set('access_token', this.token);

    let resposta: Response;
    try {
      resposta = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    } catch {
      throw new ErroInstagram('A API do Instagram não respondeu.');
    }
    const corpo = (await resposta.json().catch(() => ({}))) as RespostaDescoberta;
    if (!resposta.ok || corpo.error) throw new ErroInstagram(explicarErro(corpo.error, perfil), corpo.error?.code);

    const media = corpo.business_discovery?.media;
    return { data: media?.data ?? [], proximo: media?.paging?.cursors?.after };
  }
}

function imagensDe(post: MidiaInstagram): ImagemDoPost[] {
  const base = { permalink: post.permalink ?? null, publicadoEm: new Date(post.timestamp) };
  if (post.media_type === 'IMAGE' && post.media_url) {
    return [{ ...base, midiaId: post.id, url: post.media_url }];
  }
  if (post.media_type === 'CAROUSEL_ALBUM') {
    const fotos = (post.children?.data ?? []).filter((c) => c.media_type === 'IMAGE' && c.media_url);
    if (fotos.length) return fotos.map((c) => ({ ...base, midiaId: c.id, url: c.media_url! }));
    if (post.media_url) return [{ ...base, midiaId: post.id, url: post.media_url }];
  }
  return []; // vídeos e reels ficam de fora: o card de preço quase sempre é imagem
}

function explicarErro(erro: RespostaDescoberta['error'], perfil: string): string {
  if (!erro) return 'A API do Instagram respondeu com erro.';
  if (erro.code === 190) return 'O token do Instagram expirou ou é inválido. Gere outro e atualize INSTAGRAM_TOKEN.';
  if (erro.code === 4 || erro.code === 17 || erro.code === 32) {
    return 'Limite de chamadas da API do Instagram atingido. A próxima coleta tenta de novo.';
  }
  if (erro.code === 110 || /business_discovery|cannot be found|does not exist/i.test(erro.message)) {
    return `Não encontrei o perfil @${perfil}, ou ele não é uma conta Profissional (Empresa/Criador).`;
  }
  return `Instagram: ${erro.message}`;
}
