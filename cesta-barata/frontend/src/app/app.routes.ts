import { Routes } from '@angular/router';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
  {
    path: 'dashboard',
    title: 'Dashboard · Cesta Barata',
    loadComponent: () => import('./paginas/dashboard/dashboard.component').then((m) => m.DashboardComponent),
  },
  {
    path: 'enviar',
    title: 'Enviar ofertas · Cesta Barata',
    loadComponent: () => import('./envio/envio.component').then((m) => m.EnvioComponent),
  },
  {
    path: 'produtos',
    title: 'Produtos · Cesta Barata',
    loadComponent: () => import('./paginas/produtos/produtos.component').then((m) => m.ProdutosComponent),
  },
  {
    path: 'comparar',
    title: 'Comparar preços · Cesta Barata',
    loadComponent: () => import('./paginas/comparar/comparar.component').then((m) => m.CompararComponent),
  },
  {
    path: 'instagram',
    title: 'Instagram · Cesta Barata',
    loadComponent: () => import('./paginas/instagram/instagram.component').then((m) => m.InstagramComponent),
  },
  { path: '**', redirectTo: 'dashboard' },
];
