import { BadRequestException, Injectable } from '@nestjs/common';
import { lookup } from 'node:dns/promises';
import { isIPv4 } from 'node:net';

const LIMITE_IMAGEM = 10 * 1024 * 1024;
const LIMITE_HTML = 2 * 1024 * 1024;
const MAX_REDIRECIONAMENTOS = 3;

/**
 * Baixa a imagem de um link: se o link já é uma imagem, usa direto;
 * se é uma página, procura a imagem de pré-visualização (og:image).
 *
 * Como o servidor busca URLs enviadas por usuários, bloqueia endereços
 * internos (proteção contra SSRF) e limita tamanho e redirecionamentos.
 */
@Injectable()
export class LinkService {
  async baixarImagem(url: string, tentouPagina = false): Promise<Buffer> {
    const { resposta, urlFinal } = await this.buscar(url);
    const tipo = resposta.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';

    if (tipo.startsWith('image/')) return this.lerComLimite(resposta, LIMITE_IMAGEM);

    if (tipo === 'text/html' && !tentouPagina) {
      const html = (await this.lerComLimite(resposta, LIMITE_HTML)).toString('utf8');
      const imagem = extrairImagemDaPagina(html);
      if (imagem) return this.baixarImagem(new URL(imagem, urlFinal).toString(), true);
    } else {
      await resposta.body?.cancel();
    }

    throw new BadRequestException(
      this.ehInstagram(url)
        ? 'O Instagram não liberou a imagem desse link sem login. Envie o print da tela.'
        : 'Não encontrei uma imagem nesse link. Envie o print ou o link direto da imagem.',
    );
  }

  private async buscar(url: string, saltos = 0): Promise<{ resposta: Response; urlFinal: string }> {
    let alvo: URL;
    try {
      alvo = new URL(url);
    } catch {
      throw new BadRequestException('Esse link não parece válido.');
    }
    if (!['http:', 'https:'].includes(alvo.protocol)) {
      throw new BadRequestException('Use um link que comece com http:// ou https://.');
    }
    await this.garantirEnderecoPublico(alvo.hostname);

    let resposta: Response;
    try {
      resposta = await fetch(alvo, {
        redirect: 'manual',
        signal: AbortSignal.timeout(15_000),
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; CestaBarataBot/1.0)',
          Accept: 'image/*,text/html;q=0.9',
        },
      });
    } catch {
      throw new BadRequestException('O site não respondeu. Tente de novo ou envie o print.');
    }

    if (resposta.status >= 300 && resposta.status < 400) {
      const destino = resposta.headers.get('location');
      if (!destino || saltos >= MAX_REDIRECIONAMENTOS) {
        throw new BadRequestException('O link redireciona demais. Envie o print.');
      }
      return this.buscar(new URL(destino, alvo).toString(), saltos + 1);
    }
    if (!resposta.ok) {
      throw new BadRequestException(
        this.ehInstagram(url)
          ? 'O Instagram bloqueou o acesso a esse link. Envie o print da tela.'
          : `O site respondeu com erro ${resposta.status}. Envie o print.`,
      );
    }
    return { resposta, urlFinal: alvo.toString() };
  }

  private async garantirEnderecoPublico(host: string) {
    let enderecos: { address: string }[];
    try {
      enderecos = await lookup(host.replace(/^\[|\]$/g, ''), { all: true });
    } catch {
      throw new BadRequestException('Não encontrei esse site.');
    }
    if (enderecos.some((e) => ehEnderecoInterno(e.address))) {
      throw new BadRequestException('Esse endereço não é permitido.');
    }
  }

  private async lerComLimite(resposta: Response, limite: number): Promise<Buffer> {
    const leitor = resposta.body?.getReader();
    if (!leitor) throw new BadRequestException('O link veio vazio.');
    const partes: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await leitor.read();
      if (done) break;
      total += value.length;
      if (total > limite) {
        await leitor.cancel();
        throw new BadRequestException('O arquivo do link é grande demais (máx. 10 MB).');
      }
      partes.push(value);
    }
    return Buffer.concat(partes);
  }

  private ehInstagram(url: string) {
    return /(^|\.)instagram\.com$/i.test(safeHost(url));
  }
}

function safeHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

function extrairImagemDaPagina(html: string): string | null {
  const metas = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const meta of metas) {
    if (/(property|name)\s*=\s*["'](og:image(:url|:secure_url)?|twitter:image)["']/i.test(meta)) {
      const conteudo = meta.match(/content\s*=\s*["']([^"']+)["']/i)?.[1];
      if (conteudo) return conteudo.replace(/&amp;/g, '&');
    }
  }
  return null;
}

function ehEnderecoInterno(ip: string): boolean {
  if (isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return ehEnderecoInterno(v.slice(7));
  return v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
}
