import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../services/auth.service';
import { ToastService } from '../../services/toast.service';

@Component({
  selector: 'app-auth-cliente-modal',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './auth-cliente-modal.component.html',
  styleUrl: './auth-cliente-modal.component.css',
})
export class AuthClienteModalComponent {
  readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);

  // Login fields
  readonly loginIdentificador = signal('');
  readonly loginPassword = signal('');

  // Register fields
  readonly regNombre = signal('');
  readonly regTelefono = signal('');
  readonly regPassword = signal('');

  readonly showPassword = signal(false);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);

  switchTab(tab: 'login' | 'register'): void {
    this.error.set(null);
    this.auth.authModalTab.set(tab);
  }

  cerrar(): void {
    this.error.set(null);
    this.auth.closeAuthModal(true);
  }

  onPhoneInput(value: string, target: 'login' | 'register'): void {
    if (target === 'register') {
      const digits = value.replace(/\D/g, '').slice(0, 10);
      this.regTelefono.set(digits);
    } else {
      this.loginIdentificador.set(value);
    }
  }

  submitLogin(): void {
    this.error.set(null);
    const id = this.loginIdentificador().trim();
    const pass = this.loginPassword();

    if (!id || !pass) {
      this.error.set('Ingresa tu teléfono (10 dígitos) y contraseña.');
      return;
    }

    this.loading.set(true);
    this.auth.loginInteligente(id, pass).subscribe({
      next: (res) => {
        this.loading.set(false);
        this.loginIdentificador.set('');
        this.loginPassword.set('');
        this.toast.success(`¡Bienvenida, ${res.user.nombre}!`);

        if (res.user.role === 'admin' || res.user.rol === 'admin') {
          this.auth.closeAuthModal(true);
          this.router.navigate(['/dashboard']);
        } else {
          this.auth.runPendingAuthCallback();
        }
      },
      error: (err) => {
        this.loading.set(false);
        this.error.set(
          err?.error?.detail || 'No se pudo iniciar sesión. Verifica tus datos.'
        );
      },
    });
  }

  submitRegister(): void {
    this.error.set(null);
    const nombre = this.regNombre().trim();
    const telefono = this.regTelefono().trim();
    const password = this.regPassword();

    if (nombre.length < 2) {
      this.error.set('Ingresa tu nombre completo (mínimo 2 letras).');
      return;
    }
    if (!/^\d{10}$/.test(telefono)) {
      this.error.set('El teléfono debe tener exactamente 10 dígitos.');
      return;
    }
    if (password.length < 4) {
      this.error.set('La contraseña debe tener al menos 4 caracteres.');
      return;
    }

    this.loading.set(true);
    this.auth.registerCliente(nombre, telefono, password).subscribe({
      next: (res) => {
        this.loading.set(false);
        this.regNombre.set('');
        this.regTelefono.set('');
        this.regPassword.set('');
        this.toast.success(`¡Cuenta lista, ${res.user.nombre}!`);
        this.auth.runPendingAuthCallback();
      },
      error: (err) => {
        this.loading.set(false);
        this.error.set(
          err?.error?.detail || 'No se pudo crear la cuenta. Intenta nuevamente.'
        );
      },
    });
  }
}
