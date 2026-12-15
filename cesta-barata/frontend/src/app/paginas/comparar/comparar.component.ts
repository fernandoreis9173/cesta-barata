import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { catchError, combineLatest, debounceTime, of, switchMap, tap } from 'rxjs';
import { CardModule } from 'primeng/card';
import { TableModule } from 'primeng/table';
import { ChipModule } from 'primeng/chip';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { SelectButtonModule } from 'primeng/selectbutton';
import { CheckboxModule } from 'primeng/checkbox';
import { TagModule } from 'primeng/tag';
import { MessageModule } from 'primeng/message';
import { BaseComparacao, Comparacao, ConsultaService, embalagem } from '../../consulta.service';

const CHAVE_LISTA = 'cesta-barata:comparar';

@Component({
  selector: 'app-comparar',
  standalone: true,
  imports: [
    CurrencyPipe, FormsModule,
    CardModule, TableModule, ChipModule, ButtonModule, InputTextModule, SelectButtonModule, CheckboxModule, TagModule, MessageModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './comparar.component.html',
  styleUrl: './comparar.component.scss',
})
export class CompararComponent {
  private readonly api = inject(ConsultaService);

  readonly embalagem = embalagem;
  readonly opcoesBase = [
    { label: 'Preço por kg/L', value: 'unidade' as BaseComparacao },
    { label: 'Preço da embalagem', value: 'embalagem' as BaseComparacao },
  ];
  readonly termos = signal<string[]>(lerLista());
  readonly digitado = signal('');
  readonly base = signal<BaseComparacao>('unidade');
  readonly somenteVigentes = signal(false);
  readonly sugestoes = signal<string[]>([]);
  readonly resultado = signal<Comparacao | null>(null);
  readonly carregando = signal(false);
  readonly erro = signal(false);

  readonly vencedor = computed(() => {
    const r = this.resultado();
    return r?.mercados.find((m) => m.id === r.maisBaratoId) ?? null;
  });

  readonly sufixo = computed(() => (this.base() === 'unidade' ? 'por kg/L' : 'na embalagem'));

  constructor() {
    // Nomes já lidos, para o autocompletar.
    this.api.ofertas({}).subscribe({
      next: (lista) => {
        const nomes = new Set(lista.map((o) => o.produto.trim()));
        this.sugestoes.set([...nomes].sort((a, b) => a.localeCompare(b, 'pt-BR')));
      },
    });

    effect(() => salvarLista(this.termos()));

    combineLatest([toObservable(this.termos), toObservable(this.base), toObservable(this.somenteVigentes)])
      .pipe(
        debounceTime(150),
        switchMap(([termos, base, vigentes]) => {
          if (!termos.length) return of(null);
          this.carregando.set(true);
          return this.api.comparar(termos, base, vigentes).pipe(
            tap(() => this.erro.set(false)),
            catchError(() => {
              this.erro.set(true);
              return of(null);
            }),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe((r) => {
        this.resultado.set(r);
        this.carregando.set(false);
      });
  }

  adicionar() {
    // Aceita vários de uma vez: "calabresa, salsicha, picanha"
    const novos = this.digitado()
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    if (!novos.length) return;
    this.termos.update((lista) => {
      const existentes = new Set(lista.map((t) => t.toLowerCase()));
      return [...lista, ...novos.filter((t) => !existentes.has(t.toLowerCase()))];
    });
    this.digitado.set('');
  }

  remover(termo: string) {
    this.termos.update((lista) => lista.filter((t) => t !== termo));
  }

  limpar() {
    this.termos.set([]);
  }

  textoMesclados(mesclados: { termo: string; mesmoQue: string }[]) {
    const partes = mesclados.map((m) => `"${m.termo}" é o mesmo produto que "${m.mesmoQue}"`);
    return `${partes.join('; ')}. Comparei uma vez só.`;
  }

  /** Remove da lista os itens que o backend reconheceu como sinônimo de outro. */
  tirarRepetidos(mesclados: { termo: string }[]) {
    const repetidos = new Set(mesclados.map((m) => m.termo));
    this.termos.update((lista) => lista.filter((t) => !repetidos.has(t)));
  }

  ehMenor(termo: string, valor: number | null) {
    const menor = this.resultado()?.menorPorTermo[termo];
    return valor !== null && menor !== null && menor !== undefined && valor === menor;
  }
}

// A lista fica salva só neste navegador, por conveniência; sem armazenamento, começa vazia.
function lerLista(): string[] {
  try {
    const salvo = JSON.parse(localStorage.getItem(CHAVE_LISTA) ?? '[]');
    return Array.isArray(salvo) ? salvo.filter((t) => typeof t === 'string') : [];
  } catch {
    return [];
  }
}

function salvarLista(lista: string[]) {
  try {
    localStorage.setItem(CHAVE_LISTA, JSON.stringify(lista));
  } catch {
    /* sem armazenamento: ignora */
  }
}
