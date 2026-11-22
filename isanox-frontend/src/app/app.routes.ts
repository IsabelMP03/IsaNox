import { Routes } from '@angular/router';
import { DashboardComponent } from './pages/dashboard/dashboard.component';
import { ApartadosComponent } from './pages/apartados/apartados.component';
import { InventarioComponent } from './pages/inventario/inventario.component';
import { GastosComponent } from './pages/gastos/gastos.component';

export const routes: Routes = [
  { path: '', redirectTo: 'dashboard', pathMatch: 'full' },
  { path: 'dashboard', component: DashboardComponent, title: 'Corte Semanal — IsaNox POS' },
  { path: 'apartados', component: ApartadosComponent, title: 'Punto de Venta y Apartados — IsaNox POS' },
  { path: 'inventario', component: InventarioComponent, title: 'Inventario — IsaNox POS' },
  { path: 'gastos', component: GastosComponent, title: 'Gastos y Materia Prima — IsaNox POS' },
  { path: '**', redirectTo: 'dashboard' },
];
