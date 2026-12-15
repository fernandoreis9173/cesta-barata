import {
  ChangeDetectionStrategy, Component, DestroyRef, HostListener, OnDestroy, computed, inject, signal,
} from '@angular/core';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { EMPTY, Observable, catchError, from, mergeMap, switchMap, takeWhile, tap, timer } from 'rxjs';
import { Envio, EnviosService, Oferta, RespostaEnvio, StatusEnvio, Supermercado } from './envios.service';

const TIPOS_ACEITOS = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const STATUS_FINAIS: StatusEnvio[] = ['CONCLUIDO', 'REVISAO', 'ERRO'];
/** Quantos uploads do lote vão ao mesmo tempo; a leitura em si fica na fila do backend. */
const UPLOADS_SIMULTANEOS = 3;
const NOVO_MERCADO = '__novo';
const ROTULOS: Record<StatusEnvio | 'ENVIANDO', string> = {
  ENVIANDO: 'Enviando',
  AGUARDANDO_MERCADO: 'Falta o supermercado',
  NA_FILA: 'Na fila',
  PROCESSANDO: 'Lendo ofertas',
  CONCLUIDO: 'Pronto',
  REVISAO: 'Conferir itens',
  ERRO: 'Não deu certo',
};

interface Selecionado {
  arquivo: File;
  url: string;
}

interface ItemEnvio {
  chave: string;
  nome: string;
  preview?: string;
  envioId?: string;
  status: StatusEnvio | 'ENVIANDO';
  supermercadoId?: string;
  supermercado?: string;
  duplicado?: boolean;
  erro?: string;
  ofertas?: Oferta[];
  /** Mostra o campo para cadastrar um mercado novo dentro do card. */
  cadastrandoMercado?: boolean;
  salvandoMercado?: boolean;
  erroMercado?: string;
}

@Component({
  selector: 'app-envio',
  standalone: true,
  imports: [CurrencyPipe, DatePipe],
  templateUrl: './envio.component.html',
  styleUrl: './envio.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EnvioComponent implements OnDestroy {
  private readonly api = inject(EnviosService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly urlsCriadas: string[] = [];

  readonly novoMercadoValor = NOVO_MERCADO;
  readonly modo = signal<'imagem' | 'link'>('imagem');
  readonly supermercados = signal<Supermercado[]>([]);
  readonly servidorFora = signal(false);
  readonly mercadoId = signal('auto');
  readonly selecionados = signal<Selecionado[]>([]);
  readonly link = signal('');
  readonly arrastando = signal(false);
  readonly aviso = signal<string | null>(null);
  readonly itens = signal<ItemEnvio[]>([]);

  // Formulário "Adicionar supermercado"
  readonly formMercadoAberto = signal(false);
  readonly nomeNovoMercado = signal('');
  readonly apelidosNovoMercado = signal('');
  readonly salvandoNovoMercado = signal(false);
  readonly mensagemMercado = signal<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);

  readonly podeEnviar = computed(() =>
    this.modo() === 'imagem' ? this.selecionados().length > 0 : /^https?:\/\/\S+$/i.test(this.link().trim()),
  );

  /** Resumo do lote: quantos estão em andamento, prontos e com erro. */
  readonly resumo = computed(() => {
    const lista = this.itens();
    const prontos = lista.filter((i) => i.status === 'CONCLUIDO' || i.status === 'REVISAO').length;
    const erros = lista.filter((i) => i.status === 'ERRO').length;
    return { total: lista.length, prontos, erros, andamento: lista.length - prontos - erros };
  });

  constructor() {
    this.carregarMercados();
  }

  /** Ctrl+V de um print em qualquer lugar da página. */
  @HostListener('document:paste', ['$event'])
  aoColar(evento: ClipboardEvent) {
    const arquivos = Array.from(evento.clipboardData?.files ?? []);
    if (arquivos.some((a) => a.type.startsWith('image/'))) {
      this.modo.set('imagem');
      this.adicionar(arquivos);
    }
  }

  aoArrastar(evento: DragEvent) {
    evento.preventDefault();
    this.arrastando.set(true);
  }

  aoSoltar(evento: DragEvent) {
    evento.preventDefault();
    this.arrastando.set(false);
    this.adicionar(Array.from(evento.dataTransfer?.files ?? []));
  }

  aoEscolher(evento: Event) {
    const input = evento.target as HTMLInputElement;
    this.adicionar(Array.from(input.files ?? []));
    input.value = '';
  }

  remover(indice: number) {
    this.selecionados.update((lista) => lista.filter((_, i) => i !== indice));
  }

  limparSelecao() {
    this.selecionados.set([]);
    this.aviso.set(null);
  }

  rotulo(status: ItemEnvio['status']) {
    return ROTULOS[status];
  }

  finalizado(item: ItemEnvio) {
    return item.status === 'CONCLUIDO' || item.status === 'REVISAO';
  }

  enviar() {
    if (!this.podeEnviar()) return;
    const mercado = this.mercadoId();

    if (this.modo() === 'imagem') {
      const lote = this.selecionados().map((s) => ({
        chave: this.novoItem({ nome: s.arquivo.name, preview: s.url }),
        envio$: this.api.enviarImagem(s.arquivo, mercado),
      }));
      this.selecionados.set([]);
      this.enviarLote(lote);
    } else {
      const url = this.link().trim();
      this.enviarLote([{ chave: this.novoItem({ nome: url }), envio$: this.api.enviarLink(url, mercado) }]);
      this.link.set('');
    }
  }

  // ---------- Supermercados ----------

  criarMercado() {
    const nome = this.nomeNovoMercado().trim();
    if (!nome) return;
    this.salvandoNovoMercado.set(true);
    this.mensagemMercado.set(null);
    this.api.criarSupermercado(nome, separarApelidos(this.apelidosNovoMercado())).subscribe({
      next: (m) => {
        this.incluirMercado(m);
        this.mercadoId.set(m.id); // já fica escolhido para os próximos envios
        this.nomeNovoMercado.set('');
        this.apelidosNovoMercado.set('');
        this.salvandoNovoMercado.set(false);
        this.mensagemMercado.set({ tipo: 'ok', texto: `"${m.nome}" cadastrado e selecionado para os próximos envios.` });
      },
      error: (erro: HttpErrorResponse) => {
        this.salvandoNovoMercado.set(false);
        this.mensagemMercado.set({ tipo: 'erro', texto: mensagemDeErro(erro, 'Não foi possível cadastrar.') });
      },
    });
  }

  /** Seletor dentro do card: liga o envio e todas as ofertas dele ao mercado escolhido. */
  escolherMercadoDoEnvio(item: ItemEnvio, valor: string) {
    if (valor === NOVO_MERCADO) {
      this.atualizar(item.chave, { cadastrandoMercado: true, erroMercado: undefined });
      return;
    }
    if (!item.envioId || !valor || valor === item.supermercadoId) return;
    this.salvarMercadoDoEnvio(item, this.api.trocarSupermercado(item.envioId, valor));
  }

  cadastrarMercadoDoEnvio(item: ItemEnvio, nome: string) {
    const limpo = nome.trim();
    if (!limpo || !item.envioId) return;
    const envioId = item.envioId;
    this.salvarMercadoDoEnvio(
      item,
      this.api.criarSupermercado(limpo, []).pipe(
        tap((m) => this.incluirMercado(m)),
        switchMap((m) => this.api.trocarSupermercado(envioId, m.id)),
      ),
    );
  }

  cancelarCadastroNoEnvio(item: ItemEnvio) {
    this.atualizar(item.chave, { cadastrandoMercado: false, erroMercado: undefined });
  }

  ngOnDestroy() {
    this.urlsCriadas.forEach((u) => URL.revokeObjectURL(u));
  }

  // ---------- Internos ----------

  private carregarMercados() {
    this.api
      .supermercados()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (lista) => {
          this.servidorFora.set(false);
          this.supermercados.set(lista);
        },
        // Sem tratar o erro, a tela inteira para de atualizar quando o backend está fora.
        error: () => this.servidorFora.set(true),
      });
  }

  private incluirMercado(m: Supermercado) {
    this.supermercados.update((lista) =>
      [...lista.filter((x) => x.id !== m.id), m].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')),
    );
  }

  private salvarMercadoDoEnvio(item: ItemEnvio, acao$: Observable<Envio>) {
    this.atualizar(item.chave, { salvandoMercado: true, erroMercado: undefined });
    acao$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (e) =>
        this.atualizar(item.chave, {
          ...this.dadosDoEnvio(e),
          salvandoMercado: false,
          cadastrandoMercado: false,
        }),
      error: (erro: HttpErrorResponse) =>
        this.atualizar(item.chave, {
          salvandoMercado: false,
          erroMercado: mensagemDeErro(erro, 'Não foi possível trocar o supermercado.'),
        }),
    });
  }

  private adicionar(arquivos: File[]) {
    const validos = arquivos.filter((a) => TIPOS_ACEITOS.includes(a.type));
    const recusados = arquivos.length - validos.length;
    this.aviso.set(recusados > 0 ? `${recusados} arquivo(s) ignorado(s). Use JPG, PNG, WEBP ou GIF.` : null);

    const novos = validos.map((arquivo) => {
      const url = URL.createObjectURL(arquivo);
      this.urlsCriadas.push(url);
      return { arquivo, url };
    });
    this.selecionados.update((lista) => [...lista, ...novos]);
  }

  private novoItem(dados: { nome: string; preview?: string }): string {
    const chave = crypto.randomUUID();
    this.itens.update((lista) => [{ chave, status: 'ENVIANDO', ...dados }, ...lista]);
    return chave;
  }

  private atualizar(chave: string, mudancas: Partial<ItemEnvio>) {
    this.itens.update((lista) => lista.map((i) => (i.chave === chave ? { ...i, ...mudancas } : i)));
  }

  private dadosDoEnvio(e: Envio): Partial<ItemEnvio> {
    return {
      status: e.status,
      supermercadoId: e.supermercado?.id,
      supermercado: e.supermercado?.nome,
      ofertas: e.ofertas,
      erro: e.status === 'ERRO' ? e.erro ?? 'A leitura falhou. Tente enviar de novo.' : undefined,
    };
  }

  /** Faz os uploads do lote, no máximo UPLOADS_SIMULTANEOS por vez, e acompanha cada leitura. */
  private enviarLote(lote: { chave: string; envio$: Observable<RespostaEnvio> }[]) {
    from(lote)
      .pipe(
        mergeMap(
          ({ chave, envio$ }) =>
            envio$.pipe(
              tap((r) => this.acompanhar(chave, r)),
              catchError((erro: HttpErrorResponse) => {
                this.atualizar(chave, {
                  status: 'ERRO',
                  erro: mensagemDeErro(erro, 'Não foi possível enviar. Verifique a conexão e tente de novo.'),
                });
                return EMPTY;
              }),
            ),
          UPLOADS_SIMULTANEOS,
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe();
  }

  /** Consulta o status a cada 2,5 s até a leitura terminar. */
  private acompanhar(chave: string, r: RespostaEnvio) {
    this.atualizar(chave, { envioId: r.id, status: r.status, duplicado: r.duplicado });
    timer(0, 2500)
      .pipe(
        switchMap(() => this.api.buscar(r.id)),
        takeWhile((e) => !STATUS_FINAIS.includes(e.status), true),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (e) => {
          this.atualizar(chave, this.dadosDoEnvio(e));
          // A leitura pode ter cadastrado um mercado novo: atualiza a lista dos seletores.
          if (STATUS_FINAIS.includes(e.status)) this.carregarMercados();
        },
        error: (erro: HttpErrorResponse) =>
          this.atualizar(chave, { status: 'ERRO', erro: mensagemDeErro(erro, 'Perdi a conexão com o servidor.') }),
      });
  }
}

function separarApelidos(texto: string): string[] {
  return texto.split(',').map((a) => a.trim()).filter(Boolean);
}

function mensagemDeErro(erro: HttpErrorResponse, padrao: string): string {
  const msg = erro.error?.message;
  return typeof msg === 'string' ? msg : Array.isArray(msg) ? msg.join(' ') : padrao;
}
