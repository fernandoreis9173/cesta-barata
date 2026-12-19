import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { switchMap, timer } from 'rxjs';
import { CardModule } from 'primeng/card';
import { TableModule } from 'primeng/table';
import { InputTextModule } from 'primeng/inputtext';
import { ButtonModule } from 'primeng/button';
import { TagModule } from 'primeng/tag';
import { MessageModule } from 'primeng/message';
import { EnviosService } from '../../envio/envios.service';
import { InstagramService, MercadoInstagram, SituacaoInstagram } from './instagram.service';

@Component({
  selector: 'app-instagram',
  standalone: true,
  imports: [DatePipe, FormsModule, CardModule, TableModule, InputTextModule, ButtonModule, TagModule, MessageModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './instagram.component.html',
  styleUrl: './instagram.component.scss',
})
export class InstagramComponent {
  private readonly api = inject(InstagramService);
  private readonly envios = inject(EnviosService);
  private readonly destroy = inject(DestroyRef);

  readonly dados = signal<SituacaoInstagram | null>(null);
  readonly erroCarga = signal(false);
  readonly mensagem = signal<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);
  /** Perfis digitados e ainda não salvos, por supermercado. */
  readonly editando = signal<Record<string, string>>({});
  readonly salvando = signal<string | null>(null);

  novoNome = '';
  novoPerfil = '';

  constructor() {
    // Atualiza a cada 15 s: mostra o resultado de uma coleta que está rodando.
    timer(0, 15_000)
      .pipe(switchMap(() => this.api.situacao()), takeUntilDestroyed(this.destroy))
      .subscribe({
        next: (d) => {
          this.dados.set(d);
          this.erroCarga.set(false);
        },
        error: () => this.erroCarga.set(true),
      });
  }

  valorDe(m: MercadoInstagram): string {
    return this.editando()[m.id] ?? (m.instagram ? `@${m.instagram}` : '');
  }

  digitar(m: MercadoInstagram, valor: string) {
    this.editando.update((e) => ({ ...e, [m.id]: valor }));
  }

  alterado(m: MercadoInstagram): boolean {
    const digitado = this.editando()[m.id];
    return digitado !== undefined && digitado.trim().replace(/^@/, '').toLowerCase() !== (m.instagram ?? '');
  }

  salvar(m: MercadoInstagram) {
    this.salvando.set(m.id);
    this.api.definirPerfil(m.id, this.valorDe(m)).subscribe({
      next: (r) => {
        this.editando.update(({ [m.id]: _, ...resto }) => resto);
        this.atualizarMercado(m.id, { instagram: r.instagram, instagramErro: null, instagramColetadoAte: null });
        this.avisar('ok', r.instagram ? `${m.nome} será coletado em @${r.instagram}.` : `${m.nome} não será mais coletado.`);
        this.salvando.set(null);
      },
      error: (e) => {
        this.avisar('erro', textoDoErro(e));
        this.salvando.set(null);
      },
    });
  }

  /** Cadastra um supermercado novo já com o perfil do Instagram. */
  adicionar() {
    const nome = this.novoNome.trim();
    const perfil = this.novoPerfil.trim();
    if (!nome || !perfil) return;
    this.envios
      .criarSupermercado(nome, [perfil])
      .pipe(switchMap((m) => this.api.definirPerfil(m.id, perfil)))
      .subscribe({
        next: () => {
          this.novoNome = '';
          this.novoPerfil = '';
          this.avisar('ok', `${nome} cadastrado. Ele entra na próxima coleta.`);
          this.recarregar();
        },
        error: (e) => {
          this.avisar('erro', textoDoErro(e));
          this.recarregar(); // o supermercado pode ter sido criado mesmo com perfil inválido
        },
      });
  }

  coletar(m?: MercadoInstagram) {
    this.api.coletarAgora(m?.id).subscribe({
      next: () => {
        this.avisar('ok', m ? `Coletando @${m.instagram}… as ofertas aparecem em Produtos em alguns minutos.` : 'Coleta iniciada para todos os perfis.');
        this.dados.update((d) => (d ? { ...d, coletando: true } : d));
      },
      error: (e) => this.avisar('erro', textoDoErro(e)),
    });
  }

  recarregar() {
    this.api.situacao().subscribe({ next: (d) => this.dados.set(d) });
  }

  acompanhados(d: SituacaoInstagram): number {
    return d.mercados.filter((m) => m.instagram).length;
  }

  private atualizarMercado(id: string, dados: Partial<MercadoInstagram>) {
    this.dados.update((d) => (d ? { ...d, mercados: d.mercados.map((m) => (m.id === id ? { ...m, ...dados } : m)) } : d));
  }

  private avisar(tipo: 'ok' | 'erro', texto: string) {
    this.mensagem.set({ tipo, texto });
  }
}

function textoDoErro(e: unknown): string {
  if (e instanceof HttpErrorResponse) {
    const msg = e.error?.message;
    if (typeof msg === 'string') return msg;
    if (Array.isArray(msg)) return msg.join(' ');
    if (e.status === 0) return 'O backend não respondeu. Confira se ele está rodando.';
  }
  return 'Algo deu errado. Tente de novo.';
}
