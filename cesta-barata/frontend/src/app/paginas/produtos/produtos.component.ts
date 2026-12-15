import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { catchError, debounceTime, of, switchMap, tap } from 'rxjs';
import { CardModule } from 'primeng/card';
import { TableModule } from 'primeng/table';
import { SelectModule } from 'primeng/select';
import { InputTextModule } from 'primeng/inputtext';
import { IconFieldModule } from 'primeng/iconfield';
import { InputIconModule } from 'primeng/inputicon';
import { ButtonModule } from 'primeng/button';
import { TagModule } from 'primeng/tag';
import { MessageModule } from 'primeng/message';
import { ConsultaService, FiltroOfertas, OfertaVista, embalagem, tagSituacao } from '../../consulta.service';
import { EnviosService, Supermercado } from '../../envio/envios.service';

interface Opcao {
  label: string;
  value: string;
}

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const TODOS: Opcao = { label: 'Todos', value: '' };
const FILTRO_VAZIO: FiltroOfertas = { supermercadoId: 'todos', busca: '', ano: '', mes: '', dia: '', validade: 'todas' };

@Component({
  selector: 'app-produtos',
  standalone: true,
  imports: [
    CurrencyPipe, DatePipe, FormsModule,
    CardModule, TableModule, SelectModule, InputTextModule, IconFieldModule, InputIconModule, ButtonModule, TagModule, MessageModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './produtos.component.html',
  styleUrl: './produtos.component.scss',
})
export class ProdutosComponent {
  private readonly api = inject(ConsultaService);
  private readonly envios = inject(EnviosService);

  readonly tag = tagSituacao;
  readonly embalagem = embalagem;

  readonly opcoesAno: Opcao[] = [TODOS, ...Array.from({ length: 4 }, (_, i) => String(new Date().getFullYear() - i)).map((a) => ({ label: a, value: a }))];
  readonly opcoesMes: Opcao[] = [TODOS, ...MESES.map((m, i) => ({ label: m, value: String(i + 1) }))];
  readonly opcoesDia: Opcao[] = [TODOS, ...Array.from({ length: 31 }, (_, i) => ({ label: String(i + 1), value: String(i + 1) }))];
  readonly opcoesValidade: Opcao[] = [
    { label: 'Todas', value: 'todas' },
    { label: 'Só válidas', value: 'vigentes' },
    { label: 'Só vencidas', value: 'vencidas' },
    { label: 'Sem validade informada', value: 'sem_validade' },
  ];

  readonly supermercados = signal<Supermercado[]>([]);
  readonly opcoesMercado = computed<Opcao[]>(() => [
    { label: 'Todos os supermercados', value: 'todos' },
    ...this.supermercados().map((m) => ({ label: m.nome, value: m.id })),
    { label: 'Sem supermercado', value: 'sem' },
  ]);

  readonly filtro = signal<FiltroOfertas>({
    ...FILTRO_VAZIO,
    supermercadoId: inject(ActivatedRoute).snapshot.queryParamMap.get('supermercado') ?? 'todos',
  });
  readonly ofertas = signal<OfertaVista[]>([]);
  readonly carregando = signal(true);
  readonly erro = signal(false);
  /** Página atual da tabela; volta para a primeira quando o filtro muda. */
  readonly primeiro = signal(0);

  /** Coluna "Supermercado" só faz sentido quando a tabela mistura mercados. */
  readonly variosMercados = computed(() => this.filtro().supermercadoId === 'todos');
  readonly temFiltro = computed(() => JSON.stringify(this.filtro()) !== JSON.stringify(FILTRO_VAZIO));

  /** Ao buscar por nome, destaca a oferta mais barata por kg/L entre as encontradas. */
  readonly maisBarataId = computed(() => {
    if (!this.filtro().busca.trim() || this.ofertas().length < 2) return null;
    return [...this.ofertas()].sort((a, b) => (a.precoPorUnidade ?? a.preco) - (b.precoPorUnidade ?? b.preco))[0].id;
  });

  readonly nomeDoMercado = computed(() => this.opcoesMercado().find((o) => o.value === this.filtro().supermercadoId)?.label ?? '');

  constructor() {
    this.envios.supermercados().subscribe({ next: (l) => this.supermercados.set(l), error: () => this.erro.set(true) });

    toObservable(this.filtro)
      .pipe(
        debounceTime(250), // espera a pessoa parar de digitar
        tap(() => this.carregando.set(true)),
        switchMap((f) =>
          this.api.ofertas(f).pipe(
            tap(() => this.erro.set(false)),
            catchError(() => {
              this.erro.set(true);
              return of([] as OfertaVista[]);
            }),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((lista) => {
        this.ofertas.set(lista);
        this.primeiro.set(0);
        this.carregando.set(false);
      });
  }

  mudar<K extends keyof FiltroOfertas>(campo: K, valor: FiltroOfertas[K] | null) {
    this.filtro.update((f) => ({ ...f, [campo]: valor ?? FILTRO_VAZIO[campo] }));
  }

  limpar() {
    this.filtro.set(FILTRO_VAZIO);
  }
}
