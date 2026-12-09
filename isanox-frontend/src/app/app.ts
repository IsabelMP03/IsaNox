import { Component, OnInit, inject, signal } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from './services/auth.service';
import { ToastContainerComponent } from './components/toast-container/toast-container.component';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, ToastContainerComponent],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App implements OnInit {
  readonly auth = inject(AuthService);
  readonly mobileMenuOpen = signal(false);
  readonly sidebarExpanded = signal(false);

  ngOnInit(): void {
    if (this.auth.isAuthenticated()) {
      this.auth.refreshMe().subscribe({
        error: () => {
          // El authInterceptor maneja automáticamente el 401
        },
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
    this.sidebarExpanded.set(false);
    this.closeMenu();
    this.auth.logout(true);
  }
}
