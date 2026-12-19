import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';

interface ItemMenu {
  rota: string;
  rotulo: string;
  icone: string; // classe do primeicons
}

const MENU: ItemMenu[] = [
  { rota: '/dashboard', rotulo: 'Dashboard', icone: 'pi pi-th-large' },
  { rota: '/enviar', rotulo: 'Enviar ofertas', icone: 'pi pi-upload' },
  { rota: '/produtos', rotulo: 'Produtos', icone: 'pi pi-list' },
  { rota: '/comparar', rotulo: 'Comparar preços', icone: 'pi pi-chart-bar' },
  { rota: '/instagram', rotulo: 'Instagram', icone: 'pi pi-instagram' },
];

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="layout">
      <aside class="lateral">
        <a class="marca" routerLink="/dashboard">
          <span class="marca-selo" aria-hidden="true">R$</span>
          <span>Cesta Barata</span>
        </a>
        <nav aria-label="Menu principal">
          @for (item of menu; track item.rota) {
            <a [routerLink]="item.rota" routerLinkActive="ativo" [attr.aria-label]="item.rotulo">
              <i [class]="item.icone" aria-hidden="true"></i>
              <span>{{ item.rotulo }}</span>
            </a>
          }
        </nav>
      </aside>
      <main class="conteudo">
        <router-outlet />
      </main>
    </div>
  `,
  styles: `
    .layout {
      display: grid;
      grid-template-columns: 15rem 1fr;
      min-height: 100vh;
    }

    .lateral {
      position: sticky;
      top: 0;
      height: 100vh;
      display: flex;
      flex-direction: column;
      gap: 1.5rem;
      padding: 1.25rem 0.75rem;
      background: var(--lateral);
      color: var(--lateral-tinta);
    }

    .marca {
      display: flex;
      align-items: center;
      gap: 0.6rem;
      padding: 0 0.5rem;
      color: inherit;
      text-decoration: none;
      font-family: var(--titulo);
      font-size: 1.6rem;
      font-weight: 700;
    }

    .marca-selo {
      display: grid;
      place-items: center;
      width: 2.2rem;
      height: 2.2rem;
      border-radius: 0.4rem 0.4rem 0.4rem 0.9rem;
      background: var(--etiqueta);
      color: var(--etiqueta-tinta);
      font-size: 1rem;
    }

    nav {
      display: grid;
      gap: 0.25rem;
    }

    nav a {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      padding: 0.65rem 0.75rem;
      border-radius: 0.5rem;
      color: var(--lateral-suave);
      text-decoration: none;
      font-weight: 600;

      i {
        font-size: 1.15rem;
        width: 1.25rem;
        text-align: center;
        flex-shrink: 0;
      }

      &:hover {
        color: var(--lateral-tinta);
        background: var(--lateral-ativo);
      }

      &:focus-visible {
        outline: 3px solid var(--etiqueta);
        outline-offset: 1px;
      }

      &.ativo {
        color: var(--lateral-tinta);
        background: var(--lateral-ativo);
        box-shadow: inset 3px 0 0 var(--etiqueta);
      }
    }

    .conteudo {
      min-width: 0;
    }

    /* Telas estreitas: o menu vira uma barra no topo, só com os ícones e rótulos curtos. */
    @media (max-width: 52rem) {
      .layout {
        grid-template-columns: 1fr;
      }

      .lateral {
        position: sticky;
        z-index: 10;
        height: auto;
        flex-direction: row;
        align-items: center;
        gap: 0.5rem;
        padding: 0.5rem 1rem;
      }

      .marca span:last-child {
        display: none;
      }

      nav {
        display: flex;
        flex: 1;
        justify-content: space-around;
      }

      nav a {
        flex-direction: column;
        gap: 0.15rem;
        padding: 0.4rem 0.5rem;
        font-size: 0.72rem;
        text-align: center;

        &.ativo {
          box-shadow: inset 0 -3px 0 var(--etiqueta);
        }
      }
    }
  `,
})
export class AppComponent {
  readonly menu = MENU;
}
