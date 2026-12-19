import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';

export interface MercadoInstagram {
  id: string;
  nome: string;
  instagram: string | null;
  instagramUltimaColeta: string | null;
  instagramColetadoAte: string | null;
  instagramErro: string | null;
}

export interface SituacaoInstagram {
  configurado: boolean;
  horario: string;
  fuso: string;
  proximaColeta: string | null;
  coletando: boolean;
  mercados: MercadoInstagram[];
}

@Injectable({ providedIn: 'root' })
export class InstagramService {
  private readonly http = inject(HttpClient);

  situacao() {
    return this.http.get<SituacaoInstagram>('/api/instagram');
  }

  /** Vazio remove o perfil (o supermercado deixa de ser coletado). */
  definirPerfil(supermercadoId: string, instagram: string) {
    return this.http.patch<{ id: string; instagram: string | null }>(
      `/api/supermercados/${supermercadoId}/instagram`,
      { instagram },
    );
  }

  coletarAgora(supermercadoId?: string) {
    return this.http.post<{ ok: boolean }>('/api/instagram/coletar', { supermercadoId });
  }
}
