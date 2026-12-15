import { Component, inject, input, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../services/auth.service';
import { ToastService } from '../../services/toast.service';

@Component({
  selector: 'app-perfil-cliente-drawer',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './perfil-cliente-drawer.component.html',
  styleUrl: './perfil-cliente-drawer.component.css',
})
export class PerfilClienteDrawerComponent {
  readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);

  readonly abierto = input<boolean>(false);
  readonly cerrar = output<void>();

  readonly passFormOpen = signal(false);
  readonly nuevaPassword = signal('');
  readonly confirmarPassword = signal('');
  readonly showNewPass = signal(false);
  readonly showConfirmPass = signal(false);
  readonly savingPass = signal(false);
  readonly passError = signal<string | null>(null);

  getInicial(nombre?: string | null): string {
    const limpio = (nombre || '').trim();
    return limpio ? limpio[0].toUpperCase() : 'I';
  }

  irAMisApartados(): void {
    this.cerrar.emit();
    this.router.navigate(['/mis-apartados']);
  }

  togglePassForm(): void {
    this.passFormOpen.update((v) => !v);
    this.passError.set(null);
    this.nuevaPassword.set('');
    this.confirmarPassword.set('');
  }

  guardarNuevaPassword(): void {
    this.passError.set(null);
    const p1 = this.nuevaPassword();
    const p2 = this.confirmarPassword();

    if (p1.length < 4) {
      this.passError.set('La contraseña debe tener al menos 4 caracteres.');
      return;
    }
    if (p1 !== p2) {
      this.passError.set('Las contraseñas no coinciden.');
      return;
    }

    this.savingPass.set(true);
    this.auth.cambiarPasswordCliente(p1).subscribe({
      next: () => {
        this.savingPass.set(false);
        this.passFormOpen.set(false);
        this.nuevaPassword.set('');
        this.confirmarPassword.set('');
        this.toast.success('Tu contraseña se actualizó correctamente.');
      },
      error: (err) => {
        this.savingPass.set(false);
        this.passError.set(err?.error?.detail || 'No se pudo cambiar la contraseña.');
      },
    });
  }

  cerrarSesion(): void {
    this.cerrar.emit();
    this.auth.logout('/login');
  }
}

