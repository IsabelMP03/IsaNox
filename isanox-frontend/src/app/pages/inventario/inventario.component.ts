import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../services/api.service';
import { InventorySummary, Product } from '../../models/isanox.models';

type InventoryFilter = 'todos' | 'stock_bajo' | 'costo_cero';

@Component({
  selector: 'app-inventario',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './inventario.component.html',
  styleUrl: './inventario.component.css',
})
export class InventarioComponent implements OnInit {
  private readonly api = inject(ApiService);

  readonly resumen = signal<InventorySummary | null>(null);
  readonly productos = signal<Product[]>([]);
  readonly loading = signal(false);

  readonly busqueda = signal('');
  readonly filtro = signal<InventoryFilter>('todos');
  readonly feedback = signal<{ type: 'success' | 'error'; text: string } | null>(null);

  // Contadores de alertas
  readonly alertas = computed(() => {
    const lista = this.productos();
    return {
      total: lista.length,
      stockBajo: lista.filter((p) => p.piezas_disponibles <= 2).length,
      costoCero: lista.filter((p) => p.costo_por_pieza <= 0).length,
    };
  });

  readonly productosFiltrados = computed(() => {
    const q = this.busqueda().trim().toLowerCase();
    const f = this.filtro();

    return this.productos().filter((p) => {
      if (f === 'stock_bajo' && p.piezas_disponibles > 2) return false;
      if (f === 'costo_cero' && p.costo_por_pieza > 0) return false;
      if (!q) return true;
      return (
        p.nombre.toLowerCase().includes(q) ||
        (p.presentacion || '').toLowerCase().includes(q)
      );
    });
  });

  // Modal Agregar / Editar Producto
  readonly showModal = signal(false);
  readonly editingProduct = signal<Product | null>(null);
  readonly saving = signal(false);
  readonly modalError = signal<string | null>(null);

  readonly formNombre = signal('');
  readonly formPresentacion = signal('Paquete completo');
  readonly formPrecioPublico = signal<number>(0);
  readonly formPrecioPaquete = signal<number>(0);
  readonly formPiezasPorPaquete = signal<number>(1);
  readonly formPiezasDisponibles = signal<number>(0);

  readonly costoPiezaPreview = computed(() => {
    const pzas = Number(this.formPiezasPorPaquete()) || 0;
    const paq = Number(this.formPrecioPaquete()) || 0;
    return pzas > 0 ? paq / pzas : 0;
  });

  readonly margenPiezaPreview = computed(() => {
    const pub = Number(this.formPrecioPublico()) || 0;
    return pub - this.costoPiezaPreview();
  });

  ngOnInit(): void {
    this.cargarInventario();
  }

  cargarInventario(): void {
    this.loading.set(true);
    this.api.getProductos().subscribe({
      next: (res) => {
        this.resumen.set(res.resumen);
        this.productos.set(res.productos);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.feedback.set({
          type: 'error',
          text: 'No se pudo cargar el inventario desde la API.',
        });
      },
    });
  }

  abrirModalNuevo(): void {
    this.editingProduct.set(null);
    this.formNombre.set('');
    this.formPresentacion.set('Paquete completo');
    this.formPrecioPublico.set(0);
    this.formPrecioPaquete.set(0);
    this.formPiezasPorPaquete.set(12);
    this.formPiezasDisponibles.set(0);
    this.modalError.set(null);
    this.showModal.set(true);
  }

  abrirModalEditar(prod: Product): void {
    this.editingProduct.set(prod);
    this.formNombre.set(prod.nombre);
    this.formPresentacion.set(prod.presentacion || 'Paquete completo');
    this.formPrecioPublico.set(prod.precio_publico);
    this.formPrecioPaquete.set(prod.precio_paquete);
    this.formPiezasPorPaquete.set(prod.piezas_por_paquete || 1);
    this.formPiezasDisponibles.set(prod.piezas_disponibles);
    this.modalError.set(null);
    this.showModal.set(true);
  }

  cerrarModal(): void {
    this.showModal.set(false);
  }

  guardarProducto(): void {
    this.modalError.set(null);
    const nombre = this.formNombre().trim();
    if (!nombre) {
      this.modalError.set('El nombre del producto es obligatorio.');
      return;
    }
    const pzasPaq = Number(this.formPiezasPorPaquete());
    if (!pzasPaq || pzasPaq <= 0) {
      this.modalError.set('Las piezas por paquete deben ser mayores a 0.');
      return;
    }

    const editando = this.editingProduct();
    this.saving.set(true);

    if (editando) {
      this.api
        .updateProducto(editando.id, {
          nombre,
          presentacion: this.formPresentacion().trim(),
          precio_publico: Number(this.formPrecioPublico()) || 0,
          precio_paquete: Number(this.formPrecioPaquete()) || 0,
          piezas_por_paquete: pzasPaq,
          piezas_disponibles: Math.max(0, Math.floor(Number(this.formPiezasDisponibles()) || 0)),
        })
        .subscribe({
          next: (updated) => {
            this.saving.set(false);
            this.showModal.set(false);
            this.feedback.set({
              type: 'success',
              text: `"${updated.nombre}" actualizado. Costo unitario: $${updated.costo_por_pieza.toFixed(2)}.`,
            });
            this.cargarInventario();
          },
          error: (err) => {
            this.saving.set(false);
            this.modalError.set(err?.error?.detail || 'No se pudo actualizar el producto.');
          },
        });
    } else {
      this.api
        .createProducto({
          nombre,
          presentacion: this.formPresentacion().trim() || 'Paquete completo',
          precio_publico: Number(this.formPrecioPublico()) || 0,
          precio_paquete: Number(this.formPrecioPaquete()) || 0,
          piezas_por_paquete: pzasPaq,
          piezas_disponibles: Math.max(0, Math.floor(Number(this.formPiezasDisponibles()) || 0)),
        })
        .subscribe({
          next: (created) => {
            this.saving.set(false);
            this.showModal.set(false);
            this.feedback.set({
              type: 'success',
              text: `Producto "${created.nombre}" agregado al inventario.`,
            });
            this.cargarInventario();
          },
          error: (err) => {
            this.saving.set(false);
            this.modalError.set(err?.error?.detail || 'No se pudo crear el producto.');
          },
        });
    }
  }
}
