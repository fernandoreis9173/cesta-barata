import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

/**
 * Guarda as imagens em disco. Em produção, troque por S3, R2 ou similar
 * mantendo os mesmos dois métodos.
 */
@Injectable()
export class ArmazenamentoService {
  private readonly pasta = resolve(process.env.STORAGE_DIR ?? './uploads');

  async salvar(conteudo: Buffer, extensao: string): Promise<string> {
    const dia = new Date().toISOString().slice(0, 10);
    const nome = `${dia}/${randomUUID()}.${extensao}`;
    const caminho = join(this.pasta, nome);
    await mkdir(dirname(caminho), { recursive: true });
    await writeFile(caminho, conteudo);
    return nome;
  }

  ler(nome: string): Promise<Buffer> {
    return readFile(join(this.pasta, nome));
  }
}
