import { Routes } from '@angular/router';
import { DashboardComponent } from './pages/dashboard/dashboard.component';
import { ApartadosComponent } from './pages/apartados/apartados.component';
import { InventarioComponent } from './pages/inventario/inventario.component';
import { GastosComponent } from './pages/gastos/gastos.component';
import { LoginComponent } from './pages/login/login.component';
import { authGuard, guestGuard } from './guards/auth.guard';

export const routes: Routes = [
  {
    path: 'login',
    component: LoginComponent,
    canActivate: [guestGuard],
    title: 'Iniciar Sesión — IsaNox POS',
  },
  { path: '', redirectTo: 'dashboard', pathMatch: 'full' },
  {
    path: 'dashboard',
    component: DashboardComponent,
    canActivate: [authGuard],
    title: 'Corte Semanal — IsaNox POS',
  },
  {
    path: 'apartados',
    component: ApartadosComponent,
    canActivate: [authGuard],
    title: 'Punto de Venta y Apartados — IsaNox POS',
  },
  {
    path: 'inventario',
    component: InventarioComponent,
    canActivate: [authGuard],
    title: 'Inventario — IsaNox POS',
  },
  {
    path: 'gastos',
    component: GastosComponent,
    canActivate: [authGuard],
    title: 'Gastos y Materia Prima — IsaNox POS',
  },
  { path: '**', redirectTo: 'dashboard' },
];
