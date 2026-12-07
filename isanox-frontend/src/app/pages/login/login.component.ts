import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../services/auth.service';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './login.component.html',
  styleUrl: './login.component.css',
})
export class LoginComponent {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  readonly username = signal('');
  readonly password = signal('');
  readonly showPassword = signal(false);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);

  iniciarSesion(): void {
    this.error.set(null);
    const user = this.username().trim();
    const pass = this.password();

    if (!user || !pass) {
      this.error.set('Ingresa tu usuario y contraseña para entrar.');
      return;
    }

    this.loading.set(true);
    this.auth.login(user, pass).subscribe({
      next: () => {
        this.loading.set(false);
        this.router.navigate(['/dashboard']);
      },
      error: (err) => {
        this.loading.set(false);
        this.error.set(
          err?.error?.detail || 'No se pudo iniciar sesión. Verifica tus credenciales o la conexión con la API.'
        );
      },
    });
  }
}
