import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../services/api.service';
import {
  EXPENSE_CATEGORIES,
  Expense,
  ExpenseCategory,
} from '../../models/isanox.models';

@Component({
  selector: 'app-gastos',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './gastos.component.html',
  styleUrl: './gastos.component.css',
})
export class GastosComponent implements OnInit {
  private readonly api = inject(ApiService);

  readonly categorias = EXPENSE_CATEGORIES;
  readonly gastos = signal<Expense[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);

  readonly filtroCategoria = signal<'Todas' | ExpenseCategory>('Todas');
  readonly busqueda = signal('');
  readonly feedback = signal<{ type: 'success' | 'error'; text: string } | null>(null);

  // Formulario nuevo gasto
  readonly concepto = signal('');
  readonly cantidadComprada = signal('1 pieza');
  readonly costoTotal = signal<number | null>(null);
  readonly categoria = signal<ExpenseCategory>('Materiales de entrega');
  readonly esRecuperable = signal(false);
  readonly fecha = signal(this.todayStr());

  readonly resumen = computed(() => {
    const lista = this.gastos();
    return {
      totalGeneral: lista.reduce((acc, g) => acc + g.costo_total, 0),
      totalRecuperable: lista
        .filter((g) => g.es_recuperable)
        .reduce((acc, g) => acc + g.costo_total, 0),
      totalOperativo: lista
        .filter((g) => g.categoria === 'Gasto operativo diario')
        .reduce((acc, g) => acc + g.costo_total, 0),
      cantidad: lista.length,
    };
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

  ngOnInit(): void {
    this.cargarGastos();
  }

  cargarGastos(): void {
    this.loading.set(true);
    this.api.getGastos().subscribe({
      next: (data) => {
        this.gastos.set(data);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.feedback.set({
          type: 'error',
          text: 'No se pudo cargar el historial de gastos desde la API.',
        });
      },
    });
  }

  registrarGasto(): void {
    this.feedback.set(null);
    const concepto = this.concepto().trim();
    const costo = Number(this.costoTotal());

    if (!concepto) {
      this.feedback.set({ type: 'error', text: 'Ingresa el concepto del gasto.' });
      return;
    }
    if (!costo || costo <= 0) {
      this.feedback.set({ type: 'error', text: 'El costo total debe ser mayor a $0.' });
      return;
    }

    this.saving.set(true);
    this.api
      .createGasto({
        concepto,
        cantidad_comprada: this.cantidadComprada().trim() || '1 pieza',
        costo_total: costo,
        categoria: this.categoria(),
        es_recuperable: this.esRecuperable(),
        fecha: this.fecha() || this.todayStr(),
      })
      .subscribe({
        next: (created) => {
          this.saving.set(false);
          this.concepto.set('');
          this.cantidadComprada.set('1 pieza');
          this.costoTotal.set(null);
          this.esRecuperable.set(false);
          this.fecha.set(this.todayStr());
          this.feedback.set({
            type: 'success',
            text: `Gasto "${created.concepto}" por $${created.costo_total.toFixed(2)} registrado correctamente.`,
          });
          this.cargarGastos();
        },
        error: (err) => {
          this.saving.set(false);
          this.feedback.set({
            type: 'error',
            text: err?.error?.detail || 'No se pudo registrar el gasto.',
          });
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
