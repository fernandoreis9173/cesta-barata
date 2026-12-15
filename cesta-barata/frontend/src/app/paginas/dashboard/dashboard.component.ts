import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { CardModule } from 'primeng/card';
import { TableModule } from 'primeng/table';
import { TagModule } from 'primeng/tag';
import { MessageModule } from 'primeng/message';
import { SkeletonModule } from 'primeng/skeleton';
import { ConsultaService, Dashboard, embalagem, tagSituacao } from '../../consulta.service';

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CurrencyPipe, DatePipe, RouterLink, CardModule, TableModule, TagModule, MessageModule, SkeletonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.scss',
})
export class DashboardComponent {
  private readonly api = inject(ConsultaService);

  readonly dados = signal<Dashboard | null>(null);
  readonly erro = signal(false);
  readonly tag = tagSituacao;
  readonly embalagem = embalagem;
  readonly esqueleto = [1, 2, 3, 4];

  constructor() {
    this.api.dashboard().subscribe({
      next: (d) => this.dados.set(d),
      error: () => this.erro.set(true),
    });
  }
}
