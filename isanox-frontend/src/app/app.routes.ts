import { Routes } from '@angular/router';
import { adminGuard, clienteGuard, guestGuard } from './guards/auth.guard';

export const routes: Routes = [
  { path: '', redirectTo: 'login', pathMatch: 'full' },
  {
    path: 'tienda',
    loadComponent: () =>
      import('./pages/tienda/tienda.component').then((m) => m.TiendaComponent),
    title: 'ISANOX Beauty — Catálogo y Apartados',
  },
  {
    path: 'mis-apartados',
    loadComponent: () =>
      import('./pages/mis-apartados/mis-apartados.component').then(
        (m) => m.MisApartadosComponent
      ),
    canActivate: [clienteGuard],
    title: 'Mis Apartados — ISANOX Beauty',
  },
  {
    path: 'login',
    loadComponent: () =>
      import('./pages/login/login.component').then((m) => m.LoginComponent),
    canActivate: [guestGuard],
    title: 'Iniciar Sesión — IsaNox POS',
  },
  {
    path: 'dashboard',
    loadComponent: () =>
      import('./pages/dashboard/dashboard.component').then((m) => m.DashboardComponent),
    canActivate: [adminGuard],
    title: 'Corte Semanal — IsaNox POS',
  },
  {
    path: 'apartados',
    loadComponent: () =>
      import('./pages/apartados/apartados.component').then((m) => m.ApartadosComponent),
    canActivate: [adminGuard],
    title: 'Punto de Venta y Apartados — IsaNox POS',
  },
  {
    path: 'inventario',
    loadComponent: () =>
      import('./pages/inventario/inventario.component').then(
        (m) => m.InventarioComponent
      ),
    canActivate: [adminGuard],
    title: 'Inventario — IsaNox POS',
  },
  {
    path: 'gastos',
    loadComponent: () =>
      import('./pages/gastos/gastos.component').then((m) => m.GastosComponent),
    canActivate: [adminGuard],
    title: 'Gastos y Materia Prima — IsaNox POS',
  },
  { path: '**', redirectTo: 'login' },
];
