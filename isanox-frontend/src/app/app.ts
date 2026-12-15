import { Component, OnInit, computed, inject, signal } from '@angular/core';
import {
  NavigationEnd,
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from '@angular/router';
import { FormsModule } from '@angular/forms';
import { filter } from 'rxjs';
import { AuthService } from './services/auth.service';
import { ApartadosService } from './services/apartados.service';
import { CarritoService } from './services/carrito.service';
import { CatalogoService } from './services/catalogo.service';
import { InactivityService } from './services/inactivity.service';
import { ToastContainerComponent } from './components/toast-container/toast-container.component';
import { CarritoDrawerComponent } from './components/carrito-drawer/carrito-drawer.component';
import { PerfilClienteDrawerComponent } from './components/perfil-cliente-drawer/perfil-cliente-drawer.component';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    FormsModule,
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    ToastContainerComponent,
    CarritoDrawerComponent,
    PerfilClienteDrawerComponent,
  ],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App implements OnInit {
  readonly auth = inject(AuthService);
  readonly apartadosService = inject(ApartadosService);
  readonly carrito = inject(CarritoService);
  readonly catalogo = inject(CatalogoService);
  private readonly inactivity = inject(InactivityService);
  private readonly router = inject(Router);

  constructor() {
    this.inactivity.init();
  }

  readonly mobileMenuOpen = signal(false);
  readonly sidebarExpanded = signal(false);
  readonly perfilDrawerOpen = signal(false);
  readonly currentUrl = signal(this.router.url || '/login');

  readonly isStoreRoute = computed(() => {
    const url = this.currentUrl();
    return url.startsWith('/tienda') || url.startsWith('/mis-apartados');
  });

  readonly isAdminLayout = computed(() => {
    const url = this.currentUrl();
    return this.auth.isAdmin() && !this.isStoreRoute() && !url.startsWith('/login');
  });

  ngOnInit(): void {
    this.router.events
      .pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd))
      .subscribe((e) => {
        this.currentUrl.set(e.urlAfterRedirects || e.url);
        if (this.auth.isAdmin()) {
          this.apartadosService.refreshPendientesCount();
        }
      });

    if (this.auth.isAuthenticated()) {
      this.auth.refreshMe().subscribe({
        next: () => {
          if (this.auth.isAdmin()) {
            this.apartadosService.refreshPendientesCount();
          }
        },
        error: () => {
          // El authInterceptor maneja automáticamente el 401
        },
      });
    }
  }

  onStoreSearch(value: string): void {
    this.catalogo.searchTerm.set(value);
    if (!this.currentUrl().startsWith('/tienda')) {
      this.router.navigate(['/tienda']);
    }
  }

  irAMisApartados(): void {
    if (this.auth.isCliente()) {
      this.router.navigate(['/mis-apartados']);
    } else if (this.auth.isAdmin()) {
      this.router.navigate(['/apartados']);
    } else {
      this.router.navigate(['/login'], {
        queryParams: { returnUrl: '/mis-apartados' },
      });
    }
  }

  abrirCuentaOPerfil(): void {
    if (this.auth.isCliente()) {
      this.perfilDrawerOpen.set(true);
    } else if (this.auth.isAdmin()) {
      this.router.navigate(['/dashboard']);
    } else {
      this.router.navigate(['/login'], {
        queryParams: { returnUrl: this.currentUrl() || '/tienda' },
      });
    }
  }

  onSidebarMouseEnter(): void {
    this.sidebarExpanded.set(true);
  }

  onSidebarMouseLeave(): void {
    this.sidebarExpanded.set(false);
  }

  onNavClick(): void {
    this.sidebarExpanded.set(false);
    this.mobileMenuOpen.set(false);
  }

  toggleMenu(): void {
    this.mobileMenuOpen.update((v) => !v);
  }

  closeMenu(): void {
    this.mobileMenuOpen.set(false);
  }

  cerrarSesion(): void {
    const wasAdmin = this.auth.isAdmin();
    this.sidebarExpanded.set(false);
    this.closeMenu();
    this.auth.logout(wasAdmin ? '/login' : '/tienda');
  }
}
