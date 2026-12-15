import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../../services/auth.service';
import { CarritoService } from '../../services/carrito.service';
import { ToastService } from '../../services/toast.service';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './login.component.html',
  styleUrl: './login.component.css',
})
export class LoginComponent implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly carrito = inject(CarritoService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly activeTab = signal<'login' | 'register'>('login');

  // Login fields
  readonly username = signal('');
  readonly password = signal('');
  readonly showPassword = signal(false);

  // Register fields (clientas)
  readonly regNombre = signal('');
  readonly regTelefono = signal('');
  readonly regPassword = signal('');
  readonly showRegPassword = signal(false);

  readonly loading = signal(false);
  readonly error = signal<string | null>(null);

  private returnUrl = '/tienda';
  private openCartAfterAuth = false;

  ngOnInit(): void {
    const qp = this.route.snapshot.queryParamMap;
    if (qp.get('tab') === 'register') {
      this.activeTab.set('register');
    }
    const ret = qp.get('returnUrl');
    if (ret && ret.startsWith('/')) {
      this.returnUrl = ret;
    }
    this.openCartAfterAuth = qp.get('openCart') === '1';
  }

  cambiarTab(tab: 'login' | 'register'): void {
    this.activeTab.set(tab);
    this.error.set(null);
  }

  onTelefonoInput(val: string): void {
    this.regTelefono.set(val.replace(/\D/g, '').slice(0, 10));
  }

  iniciarSesion(): void {
    this.error.set(null);
    const identificador = this.username().trim();
    const pass = this.password();

    if (!identificador || !pass) {
      this.error.set('Ingresa tu teléfono (10 dígitos) o usuario y tu contraseña.');
      return;
    }

    this.loading.set(true);
    this.auth.loginInteligente(identificador, pass).subscribe({
      next: (res) => {
        this.loading.set(false);
        this.toast.success(`¡Bienvenida, ${res.user.nombre}!`);
        if (res.user.role === 'admin' || res.user.rol === 'admin') {
          this.router.navigate(['/dashboard']);
        } else {
          this.navegarPostAuthCliente();
        }
      },
      error: (err) => {
        this.loading.set(false);
        this.error.set(
          err?.error?.detail ||
            'No se pudo iniciar sesión. Verifica tus credenciales o la conexión con la API.'
        );
      },
    });
  }

  crearCuenta(): void {
    this.error.set(null);
    const nombre = this.regNombre().trim();
    const tel = this.regTelefono().trim();
    const pass = this.regPassword();

    if (nombre.length < 2) {
      this.error.set('Ingresa tu nombre completo.');
      return;
    }
    if (!/^\d{10}$/.test(tel)) {
      this.error.set('Ingresa tu número de WhatsApp / teléfono a 10 dígitos.');
      return;
    }
    if (pass.length < 4) {
      this.error.set('La contraseña debe tener al menos 4 caracteres.');
      return;
    }

    this.loading.set(true);
    this.auth.registerCliente(nombre, tel, pass).subscribe({
      next: (res) => {
        this.loading.set(false);
        this.toast.success(`¡Cuenta creada! Bienvenida a ISANOX, ${res.user.nombre}.`);
        this.navegarPostAuthCliente();
      },
      error: (err) => {
        this.loading.set(false);
        this.error.set(err?.error?.detail || 'No se pudo crear tu cuenta.');
      },
    });
  }

  private navegarPostAuthCliente(): void {
    const dest = this.returnUrl || '/tienda';
    this.router.navigateByUrl(dest).then(() => {
      if (this.openCartAfterAuth) {
        this.carrito.abrirDrawer();
      }
    });
  }
}
