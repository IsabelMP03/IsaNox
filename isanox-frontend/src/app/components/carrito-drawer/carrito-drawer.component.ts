import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { CarritoService } from '../../services/carrito.service';
import { AuthService } from '../../services/auth.service';
import { ApartadosService } from '../../services/apartados.service';
import { ToastService } from '../../services/toast.service';
import { CustomDatePickerComponent } from '../custom-date-picker/custom-date-picker.component';

@Component({
  selector: 'app-carrito-drawer',
  standalone: true,
  imports: [CommonModule, FormsModule, CustomDatePickerComponent],
  templateUrl: './carrito-drawer.component.html',
  styleUrl: './carrito-drawer.component.css',
})
export class CarritoDrawerComponent {
  readonly carrito = inject(CarritoService);
  readonly auth = inject(AuthService);
  private readonly apartados = inject(ApartadosService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);

  readonly entregaPorConfirmar = signal(true);
  readonly fechaEntrega = signal('');
  readonly lugarEntrega = signal('');
  readonly observaciones = signal('');
  readonly submitting = signal(false);

  apartarAhora(): void {
    if (this.carrito.items().length === 0 || this.submitting()) return;

    if (!this.auth.isAuthenticated()) {
      this.carrito.cerrarDrawer();
      this.toast.info('Inicia sesión o crea tu cuenta para confirmar tu apartado.');
      this.router.navigate(['/login'], {
        queryParams: { returnUrl: '/tienda', openCart: '1' },
      });
      return;
    }

    if (!this.auth.isCliente()) {
      this.toast.info(
        'Estás conectada como administradora. Usa una cuenta de clienta para probar el apartado web.'
      );
      return;
    }

    this.enviarApartado();
  }

  private enviarApartado(): void {
    if (!this.auth.isCliente()) return;
    const items = this.carrito.items();
    if (items.length === 0) return;

    const porConfirmar = this.entregaPorConfirmar();
    this.submitting.set(true);

    this.apartados
      .crearApartadoCliente({
        items: items.map((i) => ({
          product_id: i.product_id,
          variant_id: i.variant_id,
          cantidad: i.cantidad,
        })),
        entrega_por_confirmar: porConfirmar,
        fecha_entrega: porConfirmar ? null : this.fechaEntrega().trim() || null,
        lugar_entrega: porConfirmar ? null : this.lugarEntrega().trim() || null,
        observaciones: this.observaciones().trim() || null,
      })
      .subscribe({
        next: (orden) => {
          this.submitting.set(false);
          this.carrito.vaciar();
          this.carrito.cerrarDrawer();
          this.entregaPorConfirmar.set(true);
          this.fechaEntrega.set('');
          this.lugarEntrega.set('');
          this.observaciones.set('');
          this.toast.success(
            `¡Solicitud #${orden.id} enviada! Te avisaremos por WhatsApp en cuanto quede aprobada.`
          );
          this.router.navigate(['/mis-apartados']);
        },
        error: (err) => {
          this.submitting.set(false);
          this.toast.error(
            err?.error?.detail || 'No se pudo enviar tu solicitud de apartado.'
          );
        },
      });
  }
}
