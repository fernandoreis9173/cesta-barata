import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';

export type StatusEnvio = 'AGUARDANDO_MERCADO' | 'NA_FILA' | 'PROCESSANDO' | 'CONCLUIDO' | 'REVISAO' | 'ERRO';

export interface Supermercado {
  id: string;
  nome: string;
  apelidos?: string[];
}

/** O Prisma devolve campos Decimal como texto ("39.9"); o CurrencyPipe aceita os dois. */
export interface Oferta {
  id: string;
  produto: string;
  marca: string | null;
  preco: number | string;
  unidadeBase: string | null;
  precoPorUnidade: number | string | null;
  condicao: string | null;
  validadeAte: string | null;
  revisar: boolean;
  /** Já existia com o mesmo preço: só a data de publicação foi atualizada. */
  repetida?: boolean;
}

export interface Envio {
  id: string;
  status: StatusEnvio;
  erro: string | null;
  supermercado: Supermercado | null;
  ofertas: Oferta[];
  ofertasRepetidas?: number;
}

export interface RespostaEnvio {
  id: string;
  status: StatusEnvio;
  duplicado: boolean;
}

@Injectable({ providedIn: 'root' })
export class EnviosService {
  private readonly http = inject(HttpClient);
  private readonly api = '/api';

  supermercados() {
    return this.http.get<Supermercado[]>(`${this.api}/supermercados`);
  }

  criarSupermercado(nome: string, apelidos: string[]) {
    return this.http.post<Supermercado>(`${this.api}/supermercados`, { nome, apelidos });
  }

  /** Liga o envio (e todas as ofertas dele) a outro supermercado. */
  trocarSupermercado(envioId: string, supermercadoId: string) {
    return this.http.patch<Envio>(`${this.api}/envios/${envioId}/supermercado`, { supermercadoId });
  }

  enviarImagem(arquivo: File, supermercadoId: string) {
    const form = new FormData();
    form.append('imagem', arquivo);
    form.append('supermercadoId', supermercadoId);
    return this.http.post<RespostaEnvio>(`${this.api}/envios/upload`, form);
  }

  enviarLink(url: string, supermercadoId: string) {
    return this.http.post<RespostaEnvio>(`${this.api}/envios/link`, { url, supermercadoId });
  }

  buscar(id: string) {
    return this.http.get<Envio>(`${this.api}/envios/${id}`);
  }
}
