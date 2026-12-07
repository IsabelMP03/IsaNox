import { Component, OnInit, inject, signal } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from './services/auth.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App implements OnInit {
  readonly auth = inject(AuthService);
  readonly mobileMenuOpen = signal(false);

  ngOnInit(): void {
    if (this.auth.isAuthenticated()) {
      this.auth.refreshMe().subscribe({
        error: () => {
          // El authInterceptor maneja automáticamente el 401
        },
      });
    }
  }

  toggleMenu(): void {
    this.mobileMenuOpen.update((v) => !v);
  }

  closeMenu(): void {
    this.mobileMenuOpen.set(false);
  }

  cerrarSesion(): void {
    this.closeMenu();
    this.auth.logout(true);
  }
}
