import { Component, computed, inject, input, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../services/api.service';
import { ApartadosService } from '../../services/apartados.service';
import { ToastService } from '../../services/toast.service';
import {
  CustomSelectComponent,
  CustomSelectOption,
} from '../custom-select/custom-select.component';
import { CustomDatePickerComponent } from '../custom-date-picker/custom-date-picker.component';
import {
  Product,
  ProductVariant,
  SolicitudPendienteAdmin,
} from '../../models/isanox.models';
import {
  construirUrlAprobacionWhatsApp,
  formatearFechaEntrega,
} from '../../utils/whatsapp.helper';

interface EditablePendingItem {
  key: string;
  product_id: number;
  producto_nombre: string;
  imagen_url: string | null;
  precio_unitario: number;
  variant_id: number | null;
  cantidad: number;
}

@Component({
  selector: 'app-admin-apartados-pendientes',
  standalone: true,
  imports: [CommonModule, FormsModule, CustomSelectComponent, CustomDatePickerComponent],
  templateUrl: './admin-apartados-pendientes.component.html',
  styleUrl: './admin-apartados-pendientes.component.css',
})
export class AdminApartadosPendientesComponent {
  private readonly api = inject(ApiService);
  private readonly apartadosService = inject(ApartadosService);
  private readonly toast = inject(ToastService);

  readonly solicitudes = input.required<SolicitudPendienteAdmin[]>();
  readonly productos = input.required<Product[]>();
  readonly loading = input<boolean>(false);

  readonly actualizado = output<void>();

  // Estado de aprobación
  readonly approvingId = signal<number | null>(null);

  // Modal Rechazar
  readonly rejectTarget = signal<SolicitudPendienteAdmin | null>(null);
  readonly rejectMotivo = signal('');
  readonly rejecting = signal(false);

  // Modal Editar solicitud pendiente antes de aprobar
  readonly editTarget = signal<SolicitudPendienteAdmin | null>(null);
  readonly editItems = signal<EditablePendingItem[]>([]);
  readonly editEntregaPorConfirmar = signal(true);
  readonly editFechaEntrega = signal('');
  readonly editLugarEntrega = signal('');
  readonly editObservaciones = signal('');
  readonly editSearch = signal('');
  readonly savingEdit = signal(false);
  readonly editError = signal<string | null>(null);

  readonly productosPorId = computed(() => {
    const map = new Map<number, Product>();
    for (const p of this.productos()) {
      map.set(p.id, p);
    }
    return map;
  });

  readonly productosSugeridos = computed(() => {
    const q = this.editSearch().trim().toLowerCase();
    const disponibles = this.productos().filter((p) => p.piezas_disponibles > 0);
    if (!q) return disponibles.slice(0, 8);
    return disponibles
      .filter((p) => p.nombre.toLowerCase().includes(q))
      .slice(0, 8);
  });

  readonly editTotalEstimado = computed(() =>
    this.editItems().reduce((sum, it) => sum + it.cantidad * it.precio_unitario, 0)
  );

  getImageUrl(path?: string | null): string | null {
    return this.api.getImageUrl(path);
  }

  formatFecha(fechaIso?: string | null): string {
    return formatearFechaEntrega(fechaIso);
  }

  // ---- Aprobar y Notificar por WhatsApp ----
  aprobarSolicitud(sol: SolicitudPendienteAdmin): void {
    if (this.approvingId() !== null) return;
    this.approvingId.set(sol.id);

    this.apartadosService.aprobarApartadoAdmin(sol.id).subscribe({
      next: (resp) => {
        this.approvingId.set(null);
        this.toast.success(
          `Apartado #${resp.order_id} de ${resp.cliente_nombre} aprobado, stock descontado y agregado al POS.`
        );
        // Abrir directamente resp.whatsapp_url sin re-codificarla (fallback local solo si no vino teléfono)
        const urlFinal = resp.whatsapp_url || construirUrlAprobacionWhatsApp(sol);
        if (urlFinal) {
          window.open(urlFinal, '_blank', 'noopener');
        }
        this.actualizado.emit();
      },
      error: (err) => {
        this.approvingId.set(null);
        this.toast.error(err?.error?.detail || 'No se pudo aprobar la solicitud.');
      },
    });
  }

  // ---- Editar solicitud antes de aprobar ----
  abrirModalEditar(sol: SolicitudPendienteAdmin): void {
    this.editTarget.set(sol);
    this.editItems.set(
      sol.items.map((it, idx) => ({
        key: `${it.product_id}-${it.variant_id ?? 'none'}-${idx}`,
        product_id: it.product_id,
        producto_nombre: it.producto_nombre,
        imagen_url: it.imagen_url,
        precio_unitario: it.precio_unitario,
        variant_id: it.variant_id,
        cantidad: it.cantidad,
      }))
    );
    this.editEntregaPorConfirmar.set(Boolean(sol.entrega_por_confirmar));
    this.editFechaEntrega.set(sol.fecha_entrega || '');
    this.editLugarEntrega.set(sol.lugar_entrega || '');
    this.editObservaciones.set(sol.observaciones || '');
    this.editSearch.set('');
    this.editError.set(null);
  }

  cerrarModalEditar(): void {
    this.editTarget.set(null);
    this.editError.set(null);
  }

  getVariantesDeProducto(productId: number): ProductVariant[] {
    return this.productosPorId().get(productId)?.variants || [];
  }

  getVarianteSelectOptions(productId: number): CustomSelectOption[] {
    return this.getVariantesDeProducto(productId).map((v) => ({
      value: String(v.id),
      label: `${v.nombre_variante} (${v.piezas_disponibles} disp.)`,
    }));
  }

  getStockActualItem(item: EditablePendingItem): number {
    const prod = this.productosPorId().get(item.product_id);
    if (!prod) return 0;
    if (item.variant_id != null && prod.variants && prod.variants.length > 0) {
      const v = prod.variants.find((x) => x.id === item.variant_id);
      return v ? v.piezas_disponibles : 0;
    }
    return prod.piezas_disponibles;
  }

  cambiarVarianteItem(key: string, nuevoVariantId: string | number): void {
    const vid = nuevoVariantId === '' || nuevoVariantId == null ? null : Number(nuevoVariantId);
    this.editItems.update((items) =>
      items.map((it) => (it.key === key ? { ...it, variant_id: vid } : it))
    );
  }

  cambiarCantidadItem(key: string, deltaOrValue: number, isDelta = false): void {
    this.editItems.update((items) =>
      items.map((it) => {
        if (it.key !== key) return it;
        const nextQty = isDelta ? it.cantidad + deltaOrValue : Math.floor(Number(deltaOrValue) || 1);
        return { ...it, cantidad: Math.max(1, nextQty) };
      })
    );
  }

  eliminarItemEdicion(key: string): void {
    this.editItems.update((items) => items.filter((it) => it.key !== key));
  }

  agregarProductoSustituto(prod: Product): void {
    const variantes = prod.variants || [];
    const primeraDisponible = variantes.find((v) => v.piezas_disponibles > 0) || variantes[0] || null;
    const vid = primeraDisponible ? primeraDisponible.id : null;

    const existente = this.editItems().find(
      (it) => it.product_id === prod.id && it.variant_id === vid
    );
    if (existente) {
      this.cambiarCantidadItem(existente.key, 1, true);
      return;
    }

    this.editItems.update((items) => [
      ...items,
      {
        key: `${prod.id}-${vid ?? 'none'}-${Date.now()}`,
        product_id: prod.id,
        producto_nombre: prod.nombre,
        imagen_url: prod.imagen_url,
        precio_unitario: prod.precio_publico,
        variant_id: vid,
        cantidad: 1,
      },
    ]);
  }

  guardarEdicionSolicitud(): void {
    const sol = this.editTarget();
    if (!sol || this.savingEdit()) return;

    const items = this.editItems();
    if (items.length === 0) {
      this.editError.set('El apartado debe conservar al menos 1 producto. Si ya no procede, recházalo.');
      return;
    }

    this.savingEdit.set(true);
    this.editError.set(null);

    this.apartadosService
      .editarApartadoPendienteAdmin(sol.id, {
        items: items.map((it) => ({
          product_id: it.product_id,
          variant_id: it.variant_id,
          cantidad: it.cantidad,
        })),
        entrega_por_confirmar: this.editEntregaPorConfirmar(),
        fecha_entrega: this.editEntregaPorConfirmar() ? null : this.editFechaEntrega().trim() || null,
        lugar_entrega: this.editEntregaPorConfirmar() ? null : this.editLugarEntrega().trim() || null,
        observaciones: this.editObservaciones().trim() || null,
      })
      .subscribe({
        next: () => {
          this.savingEdit.set(false);
          this.cerrarModalEditar();
          this.toast.success(`Solicitud #${sol.id} actualizada. Revisa el stock y apruébala cuando gustes.`);
          this.actualizado.emit();
        },
        error: (err) => {
          this.savingEdit.set(false);
          this.editError.set(err?.error?.detail || 'No se pudieron guardar los cambios de la solicitud.');
        },
      });
  }

  // ---- Rechazar solicitud ----
  abrirModalRechazo(sol: SolicitudPendienteAdmin): void {
    this.rejectTarget.set(sol);
    this.rejectMotivo.set('');
  }

  cerrarModalRechazo(): void {
    this.rejectTarget.set(null);
    this.rejectMotivo.set('');
  }

  confirmarRechazo(): void {
    const sol = this.rejectTarget();
    if (!sol || this.rejecting()) return;

    this.rejecting.set(true);
    this.apartadosService
      .rechazarApartadoAdmin(sol.id, this.rejectMotivo().trim() || undefined)
      .subscribe({
        next: () => {
          this.rejecting.set(false);
          this.cerrarModalRechazo();
          this.toast.info(`Solicitud #${sol.id} rechazada y cancelada sin alterar el stock.`);
          this.actualizado.emit();
        },
        error: (err) => {
          this.rejecting.set(false);
          this.toast.error(err?.error?.detail || 'No se pudo rechazar la solicitud.');
        },
      });
  }
}
