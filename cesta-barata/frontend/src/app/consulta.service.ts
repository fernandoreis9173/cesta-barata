import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';

export type Situacao = 'vigente' | 'vencida' | 'sem_validade';
export type FiltroValidade = 'todas' | 'vigentes' | 'vencidas' | 'sem_validade';
export type BaseComparacao = 'unidade' | 'embalagem';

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
  validadeAte: string | null;
  situacao: Situacao;
  criadaEm: string;
  publicadaEm: string;
  revisar: boolean;
  supermercado: { id: string; nome: string } | null;
}

export interface Dashboard {
  totais: {
    supermercados: number;
    ofertas: number;
    vigentes: number;
    vencidas: number;
    paraRevisar: number;
    semSupermercado: number;
    envios: number;
    enviosComErro: number;
  };
  porMercado: { id: string; nome: string; ofertas: number; vigentes: number; ultimaOferta: string | null }[];
  ultimasOfertas: OfertaVista[];
}

export interface FiltroOfertas {
  supermercadoId: string;
  busca: string;
  ano: string;
  mes: string;
  dia: string;
  validade: FiltroValidade;
}

export interface ItemComparado {
  termo: string;
  oferta: OfertaVista | null;
  valor: number | null;
  opcoes: number;
}

export interface Comparacao {
  termos: string[];
  /** Itens da lista que são o mesmo produto de outro (sinônimos) e foram comparados uma vez só. */
  mesclados: { termo: string; mesmoQue: string }[];
  base: BaseComparacao;
  somenteVigentes: boolean;
  /** Só existe quando algum supermercado tem a lista inteira. */
  maisBaratoId: string | null;
  menorPorTermo: Record<string, number | null>;
  melhorPorTermo: { termo: string; supermercado: string | null; produto: string | null; valor: number | null }[];
  /** Soma do mais barato de cada produto, comprando cada um onde é mais barato. */
  totalMisturando: number;
  mercados: { id: string; nome: string; itens: ItemComparado[]; encontrados: number; total: number; completo: boolean }[];
}

/** Situação da validade para o p-tag: sempre ícone + texto, nunca só a cor. */
export const ROTULO_SITUACAO: Record<Situacao, { icone: string; texto: string; severidade: 'success' | 'danger' | 'secondary' }> = {
  vigente: { icone: 'pi pi-check', texto: 'Válida', severidade: 'success' },
  vencida: { icone: 'pi pi-times', texto: 'Vencida', severidade: 'danger' },
  sem_validade: { icone: 'pi pi-minus', texto: 'Sem validade', severidade: 'secondary' },
};

export function tagSituacao(s: Situacao) {
  return ROTULO_SITUACAO[s] ?? ROTULO_SITUACAO.sem_validade;
}

/** "500 g", "1 kg", "56 g" — tamanho da embalagem para mostrar ao lado do preço. */
export function embalagem(o: Pick<OfertaVista, 'quantidade' | 'unidade'>): string {
  if (!o.quantidade || !o.unidade) return '—';
  return `${o.quantidade.toLocaleString('pt-BR')} ${o.unidade}`;
}

@Injectable({ providedIn: 'root' })
export class ConsultaService {
  private readonly http = inject(HttpClient);

  dashboard() {
    return this.http.get<Dashboard>('/api/dashboard');
  }

  ofertas(f: Partial<FiltroOfertas>) {
    let params = new HttpParams();
    for (const [chave, valor] of Object.entries(f)) {
      if (valor) params = params.set(chave, String(valor));
    }
    return this.http.get<OfertaVista[]>('/api/ofertas', { params });
  }

  comparar(termos: string[], base: BaseComparacao, somenteVigentes: boolean) {
    const params = new HttpParams()
      .set('produtos', termos.join(','))
      .set('base', base)
      .set('vigentes', String(somenteVigentes));
    return this.http.get<Comparacao>('/api/comparar', { params });
  }
}
