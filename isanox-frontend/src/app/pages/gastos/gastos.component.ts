import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../services/api.service';
import { ToastService } from '../../services/toast.service';
import {
  CustomSelectComponent,
  CustomSelectOption,
} from '../../components/custom-select/custom-select.component';
import { CustomDatePickerComponent } from '../../components/custom-date-picker/custom-date-picker.component';
import {
  EXPENSE_CATEGORIES,
  Expense,
  ExpenseCategory,
  ExpenseSummary,
} from '../../models/isanox.models';

type OrigenDinero = 'personal' | 'negocio' | 'mixto';

@Component({
  selector: 'app-gastos',
  standalone: true,
  imports: [CommonModule, FormsModule, CustomSelectComponent, CustomDatePickerComponent],
  templateUrl: './gastos.component.html',
  styleUrl: './gastos.component.css',
})
export class GastosComponent implements OnInit {
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);

  readonly categorias = EXPENSE_CATEGORIES;
  readonly categoriaOptions: CustomSelectOption[] = EXPENSE_CATEGORIES.map((c) => ({
    value: c,
    label: c,
  }));
  readonly gastos = signal<Expense[]>([]);
  readonly resumen = signal<ExpenseSummary>({
    total_aportacion_personal: 0,
    total_recuperado_cortes: 0,
    falta_por_recuperar: 0,
    porcentaje_recuperado: 0,
    total_inversion_mercancia: 0,
    mercancia_desde_ventas: 0,
    mercancia_aportacion_personal: 0,
    total_gastos_operativos: 0,
    total_general: 0,
    cantidad_movimientos: 0,
  });

  readonly loading = signal(false);
  readonly saving = signal(false);

  readonly filtroCategoria = signal<'Todas' | ExpenseCategory>('Todas');
  readonly busqueda = signal('');

  // Formulario unificado de nuevo movimiento
  readonly concepto = signal('');
  readonly cantidadComprada = signal('1 pieza');
  readonly categoria = signal<ExpenseCategory>('Materiales de entrega');
  readonly fecha = signal(this.todayStr());
  readonly origenDinero = signal<OrigenDinero>('personal');
  readonly costoUnico = signal<number | null>(null);
  readonly mixtoNegocio = signal<number | null>(null);
  readonly mixtoPersonal = signal<number | null>(null);

  readonly totalMixtoPreview = computed(
    () => (Number(this.mixtoNegocio()) || 0) + (Number(this.mixtoPersonal()) || 0)
  );

  readonly inversionRecuperada = computed(() => {
    const r = this.resumen();
    return r.total_aportacion_personal > 0 && r.falta_por_recuperar <= 0;
  });

  readonly gastosFiltrados = computed(() => {
    const cat = this.filtroCategoria();
    const q = this.busqueda().trim().toLowerCase();

    return this.gastos().filter((g) => {
      if (cat !== 'Todas' && g.categoria !== cat) return false;
      if (!q) return true;
      return (
        g.concepto.toLowerCase().includes(q) ||
        g.categoria.toLowerCase().includes(q) ||
        (g.cantidad_comprada || '').toLowerCase().includes(q)
      );
    });
  });

  // Modal Editar Movimiento
  readonly editTarget = signal<Expense | null>(null);
  readonly editConcepto = signal('');
  readonly editCantidad = signal('');
  readonly editCategoria = signal<ExpenseCategory>('Materiales de entrega');
  readonly editFecha = signal('');
  readonly editOrigen = signal<OrigenDinero>('personal');
  readonly editCostoUnico = signal<number | null>(null);
  readonly editMixtoNegocio = signal<number | null>(null);
  readonly editMixtoPersonal = signal<number | null>(null);
  readonly savingEdit = signal(false);
  readonly editError = signal<string | null>(null);

  readonly editTotalMixtoPreview = computed(
    () => (Number(this.editMixtoNegocio()) || 0) + (Number(this.editMixtoPersonal()) || 0)
  );

  // Modal Confirmar Eliminación
  readonly deleteTarget = signal<Expense | null>(null);
  readonly deleting = signal(false);

  ngOnInit(): void {
    this.cargarGastos();
  }

  cargarGastos(): void {
    this.loading.set(true);
    this.api.getGastos().subscribe({
      next: (res) => {
        this.resumen.set(res.resumen);
        this.gastos.set(res.gastos);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.toast.error('No se pudo cargar el historial de gastos desde la API.');
      },
    });
  }

  onCategoriaSelect(val: string): void {
    this.onCategoriaChange(val as ExpenseCategory);
  }

  onEditCategoriaSelect(val: string): void {
    this.editCategoria.set(val as ExpenseCategory);
  }

  onCategoriaChange(cat: ExpenseCategory): void {
    this.categoria.set(cat);
    if (cat === 'Gasto operativo diario') {
      this.origenDinero.set('negocio');
    } else if (cat === 'Materiales de entrega' || cat === 'Publicidad y herramientas digitales') {
      this.origenDinero.set('personal');
    }
  }

  registrarGasto(): void {
    const concepto = this.concepto().trim();
    if (!concepto) {
      this.toast.error('Ingresa el concepto del movimiento.');
      return;
    }

    const origen = this.origenDinero();
    let montoVentas = 0;
    let montoPersonal = 0;

    if (origen === 'mixto') {
      montoVentas = Math.max(0, Number(this.mixtoNegocio()) || 0);
      montoPersonal = Math.max(0, Number(this.mixtoPersonal()) || 0);
    } else {
      const monto = Number(this.costoUnico());
      if (!monto || monto <= 0) {
        this.toast.error('El monto total debe ser mayor a $0.');
        return;
      }
      if (origen === 'personal') {
        montoPersonal = monto;
      } else {
        montoVentas = monto;
      }
    }

    const total = Number((montoVentas + montoPersonal).toFixed(2));
    if (total <= 0) {
      this.toast.error('Ingresa al menos un monto mayor a $0 en el desglose.');
      return;
    }

    this.saving.set(true);
    this.api
      .createGasto({
        concepto,
        cantidad_comprada: this.cantidadComprada().trim() || '1 pieza',
        costo_total: total,
        monto_ventas: montoVentas,
        monto_aportacion_personal: montoPersonal,
        categoria: this.categoria(),
        es_recuperable: montoPersonal > 0,
        fecha: this.fecha() || this.todayStr(),
      })
      .subscribe({
        next: (created) => {
          this.saving.set(false);
          this.concepto.set('');
          this.cantidadComprada.set('1 pieza');
          this.costoUnico.set(null);
          this.mixtoNegocio.set(null);
          this.mixtoPersonal.set(null);
          this.fecha.set(this.todayStr());
          this.toast.success(
            `Movimiento "${created.concepto}" por $${created.costo_total.toFixed(2)} registrado.`
          );
          this.cargarGastos();
        },
        error: (err) => {
          this.saving.set(false);
          this.toast.error(err?.error?.detail || 'No se pudo registrar el movimiento.');
        },
      });
  }

  // ---- Editar Movimiento ----
  abrirModalEditar(gasto: Expense): void {
    this.editTarget.set(gasto);
    this.editConcepto.set(gasto.concepto);
    this.editCantidad.set(gasto.cantidad_comprada || '');
    this.editCategoria.set(gasto.categoria);
    this.editFecha.set(gasto.fecha);
    this.editError.set(null);

    if (gasto.monto_ventas > 0 && gasto.monto_aportacion_personal > 0) {
      this.editOrigen.set('mixto');
      this.editMixtoNegocio.set(gasto.monto_ventas);
      this.editMixtoPersonal.set(gasto.monto_aportacion_personal);
      this.editCostoUnico.set(gasto.costo_total);
    } else if (gasto.monto_aportacion_personal > 0 || gasto.es_recuperable) {
      this.editOrigen.set('personal');
      this.editCostoUnico.set(gasto.costo_total);
      this.editMixtoNegocio.set(0);
      this.editMixtoPersonal.set(gasto.costo_total);
    } else {
      this.editOrigen.set('negocio');
      this.editCostoUnico.set(gasto.costo_total);
      this.editMixtoNegocio.set(gasto.costo_total);
      this.editMixtoPersonal.set(0);
    }
  }

  cerrarModalEditar(): void {
    this.editTarget.set(null);
  }

  guardarEdicion(): void {
    const target = this.editTarget();
    if (!target) return;
    this.editError.set(null);

    const concepto = this.editConcepto().trim();
    if (!concepto) {
      this.editError.set('El concepto no puede estar vacío.');
      return;
    }

    const origen = this.editOrigen();
    let montoVentas = 0;
    let montoPersonal = 0;

    if (origen === 'mixto') {
      montoVentas = Math.max(0, Number(this.editMixtoNegocio()) || 0);
      montoPersonal = Math.max(0, Number(this.editMixtoPersonal()) || 0);
    } else {
      const monto = Number(this.editCostoUnico());
      if (!monto || monto <= 0) {
        this.editError.set('El costo total debe ser mayor a $0.');
        return;
      }
      if (origen === 'personal') {
        montoPersonal = monto;
      } else {
        montoVentas = monto;
      }
    }

    const total = Number((montoVentas + montoPersonal).toFixed(2));
    if (total <= 0) {
      this.editError.set('El total del movimiento debe ser mayor a $0.');
      return;
    }

    this.savingEdit.set(true);
    this.api
      .updateGasto(target.id, {
        concepto,
        cantidad_comprada: this.editCantidad().trim() || '1 pieza',
        categoria: this.editCategoria(),
        fecha: this.editFecha() || target.fecha,
        costo_total: total,
        monto_ventas: montoVentas,
        monto_aportacion_personal: montoPersonal,
        es_recuperable: montoPersonal > 0,
      })
      .subscribe({
        next: (updated) => {
          this.savingEdit.set(false);
          this.editTarget.set(null);
          this.toast.success(
            `Movimiento "${updated.concepto}" actualizado a $${updated.costo_total.toFixed(2)}.`
          );
          this.cargarGastos();
        },
        error: (err) => {
          this.savingEdit.set(false);
          this.editError.set(err?.error?.detail || 'No se pudo actualizar el movimiento.');
        },
      });
  }

  // ---- Eliminar Movimiento ----
  pedirEliminacion(gasto: Expense): void {
    this.deleteTarget.set(gasto);
  }

  confirmarEliminacion(): void {
    const target = this.deleteTarget();
    if (!target) return;

    this.deleting.set(true);
    this.api.deleteGasto(target.id).subscribe({
      next: () => {
        this.deleting.set(false);
        this.deleteTarget.set(null);
        this.toast.success(`Movimiento "${target.concepto}" eliminado del historial.`);
        this.cargarGastos();
      },
      error: (err) => {
        this.deleting.set(false);
        this.deleteTarget.set(null);
        this.toast.error(err?.error?.detail || 'No se pudo eliminar el movimiento.');
      },
    });
  }

  private todayStr(): string {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
}
