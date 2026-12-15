import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApartadosService } from '../../services/apartados.service';
import { AuthService } from '../../services/auth.service';
import { CatalogoService } from '../../services/catalogo.service';
import { ToastService } from '../../services/toast.service';
import { Order } from '../../models/isanox.models';
import { CustomDatePickerComponent } from '../../components/custom-date-picker/custom-date-picker.component';
import { resolverColorVariante } from '../../utils/color.helper';

@Component({
  selector: 'app-mis-apartados',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, CustomDatePickerComponent],
  templateUrl: './mis-apartados.component.html',
  styleUrl: './mis-apartados.component.css',
})
export class MisApartadosComponent implements OnInit {
  private readonly apartadosService = inject(ApartadosService);
  readonly auth = inject(AuthService);
  readonly catalogo = inject(CatalogoService);
  private readonly toast = inject(ToastService);

  readonly pedidos = signal<Order[]>([]);
  readonly loading = signal(false);
  readonly expandedOrderId = signal<number | null>(null);

  // Mini-modal: Editar fecha / lugar de entrega
  readonly entregaTarget = signal<Order | null>(null);
  readonly editPorConfirmar = signal(true);
  readonly editFechaEntrega = signal('');
  readonly editLugarEntrega = signal('');
  readonly savingEntrega = signal(false);

  // Confirmación: Cancelar solicitud pendiente
  readonly cancelTarget = signal<Order | null>(null);
  readonly cancelling = signal(false);

  ngOnInit(): void {
    this.cargarPedidos();
  }

  cargarPedidos(): void {
    this.loading.set(true);
    this.apartadosService.getMisApartados().subscribe({
      next: (data) => {
        this.pedidos.set(data);
        const currentExpanded = this.expandedOrderId();
        if (data.length > 0 && (currentExpanded === null || !data.some((o) => o.id === currentExpanded))) {
          this.expandedOrderId.set(data[0].id);
        }
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.toast.error('No se pudieron cargar tus apartados.');
      },
    });
  }

  toggleOrden(orderId: number): void {
    this.expandedOrderId.update((curr) => (curr === orderId ? null : orderId));
  }

  getVariantDotColor(nombre: string, hex?: string | null): string | null {
    return resolverColorVariante(nombre, hex);
  }

  getEstadoLabel(estado: string): string {
    switch (estado) {
      case 'PENDIENTE_APROBACION':
        return 'Pendiente de aprobación';
      case 'APROBADO':
      case 'Pendiente':
        return 'Confirmado / Apartado';
      case 'ENTREGADO':
        return 'Entregado';
      case 'Liquidado':
        return 'Liquidado';
      case 'CANCELADO':
      case 'Cancelado':
        return 'Cancelado';
      default:
        return estado;
    }
  }

  getEstadoClass(estado: string): string {
    if (estado === 'PENDIENTE_APROBACION') return 'status-pending';
    if (estado === 'APROBADO' || estado === 'Pendiente') return 'status-approved';
    if (estado === 'ENTREGADO' || estado === 'Liquidado') return 'status-done';
    return 'status-cancelled';
  }

  puedeEditarEntrega(orden: Order): boolean {
    return (
      orden.estado === 'PENDIENTE_APROBACION' ||
      orden.estado === 'APROBADO' ||
      orden.estado === 'Pendiente'
    );
  }

  abrirModalEntrega(orden: Order): void {
    this.entregaTarget.set(orden);
    this.editPorConfirmar.set(orden.entrega_por_confirmar ?? true);
    this.editFechaEntrega.set(orden.fecha_entrega || '');
    this.editLugarEntrega.set(orden.lugar_entrega || '');
  }

  guardarEntrega(): void {
    const orden = this.entregaTarget();
    if (!orden || this.savingEntrega()) return;

    const porConfirmar = this.editPorConfirmar();
    this.savingEntrega.set(true);
    this.apartadosService
      .actualizarEntrega(orden.id, {
        entrega_por_confirmar: porConfirmar,
        fecha_entrega: porConfirmar ? null : this.editFechaEntrega().trim() || null,
        lugar_entrega: porConfirmar ? null : this.editLugarEntrega().trim() || null,
      })
      .subscribe({
        next: () => {
          this.savingEntrega.set(false);
          this.entregaTarget.set(null);
          this.toast.success(`Datos de entrega actualizados para el pedido #${orden.id}.`);
          this.cargarPedidos();
        },
        error: (err) => {
          this.savingEntrega.set(false);
          this.toast.error(err?.error?.detail || 'No se pudo actualizar la entrega.');
        },
      });
  }

  confirmarCancelacion(): void {
    const orden = this.cancelTarget();
    if (!orden || this.cancelling()) return;

    this.cancelling.set(true);
    this.apartadosService.cancelarSolicitudCliente(orden.id).subscribe({
      next: () => {
        this.cancelling.set(false);
        this.cancelTarget.set(null);
        this.toast.success(`Solicitud #${orden.id} cancelada correctamente.`);
        this.cargarPedidos();
      },
      error: (err) => {
        this.cancelling.set(false);
        this.cancelTarget.set(null);
        this.toast.error(err?.error?.detail || 'No se pudo cancelar la solicitud.');
      },
    });
  }
}
