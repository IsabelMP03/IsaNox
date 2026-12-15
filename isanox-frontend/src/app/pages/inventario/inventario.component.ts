import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { forkJoin, Observable, of } from 'rxjs';
import { ApiService } from '../../services/api.service';
import { ToastService } from '../../services/toast.service';
import { InventorySummary, Product, ProductVariant } from '../../models/isanox.models';
import {
  CustomSelectComponent,
  CustomSelectOption,
} from '../../components/custom-select/custom-select.component';
import {
  PALETA_COLORES_RAPIDA,
  QuickColorSwatch,
  resolverColorVariante,
} from '../../utils/color.helper';

type InventoryFilter = 'todos' | 'optimos' | 'stock_bajo' | 'costo_cero';

const PRESENTACIONES_DEFAULT = [
  'Por pieza',
  'Medio paquete',
  'Paquete completo',
  'Media caja',
  'Caja completa',
];

interface VariantDraft {
  id?: number;
  tempKey: string;
  nombre_variante: string;
  color_hex: string | null;
  piezas_disponibles: number;
  piezas_apartadas?: number;
  piezas_vendidas?: number;
  originalNombre?: string;
  originalStock?: number;
  originalColorHex?: string | null;
  colorManual?: boolean;
}

@Component({
  selector: 'app-inventario',
  standalone: true,
  imports: [CommonModule, FormsModule, CustomSelectComponent],
  templateUrl: './inventario.component.html',
  styleUrl: './inventario.component.css',
})
export class InventarioComponent implements OnInit {
  readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);

  readonly paletaRapida: QuickColorSwatch[] = PALETA_COLORES_RAPIDA;
  readonly presentacionesOpciones = PRESENTACIONES_DEFAULT;

  readonly resumen = signal<InventorySummary | null>(null);
  readonly productos = signal<Product[]>([]);
  readonly loading = signal(false);

  readonly busqueda = signal('');
  readonly filtro = signal<InventoryFilter>('todos');

  // Subida rápida de foto desde tabla (con preview inmediato)
  readonly uploadingPhotoId = signal<number | null>(null);
  readonly localPhotoPreviews = signal<Record<number, string>>({});

  // Contadores de alertas
  readonly alertas = computed(() => {
    const lista = this.productos();
    return {
      total: lista.length,
      optimos: lista.filter((p) => p.costo_por_pieza > 0 && p.piezas_disponibles > 2).length,
      stockBajo: lista.filter((p) => p.piezas_disponibles <= 2).length,
      costoCero: lista.filter((p) => p.costo_por_pieza <= 0).length,
    };
  });

  // Categorías dinámicas (sin lista hardcodeada) y subcategorías dependientes por categoría
  readonly categoriasPersonalizadas = signal<string[]>([]);
  readonly subcategoriasPorCategoriaPersonalizadas = signal<Record<string, string[]>>({});

  readonly categoriasDisponibles = computed(() => {
    const map = new Map<string, string>();
    for (const p of this.productos()) {
      const cat = (p.categoria || '').trim();
      if (cat) {
        const key = this.normalizarClave(cat);
        if (!map.has(key)) map.set(key, cat);
      }
    }
    for (const c of this.categoriasPersonalizadas()) {
      const cat = c.trim();
      if (cat) {
        const key = this.normalizarClave(cat);
        if (!map.has(key)) map.set(key, cat);
      }
    }
    return Array.from(map.values()).sort((a, b) =>
      a.localeCompare(b, 'es', { sensitivity: 'base' })
    );
  });

  readonly categoriaSelectOptions = computed<CustomSelectOption[]>(() =>
    this.categoriasDisponibles().map((c) => ({ value: c, label: c }))
  );

  readonly subcategoriasDisponibles = computed(() => {
    const catKey = this.normalizarClave(this.formCategoria());
    if (!catKey) return [];

    const map = new Map<string, string>();
    for (const p of this.productos()) {
      const pCatKey = this.normalizarClave(p.categoria || '');
      const sub = (p.subcategoria || '').trim();
      if (pCatKey === catKey && sub) {
        const sKey = this.normalizarClave(sub);
        if (!map.has(sKey)) map.set(sKey, sub);
      }
    }

    const extras = this.subcategoriasPorCategoriaPersonalizadas()[catKey] || [];
    for (const s of extras) {
      const sub = s.trim();
      if (sub) {
        const sKey = this.normalizarClave(sub);
        if (!map.has(sKey)) map.set(sKey, sub);
      }
    }

    return Array.from(map.values()).sort((a, b) =>
      a.localeCompare(b, 'es', { sensitivity: 'base' })
    );
  });

  readonly subcategoriaSelectOptions = computed<CustomSelectOption[]>(() => [
    { value: '', label: 'Sin subcategoría' },
    ...this.subcategoriasDisponibles().map((s) => ({ value: s, label: s })),
  ]);

  readonly productosFiltrados = computed(() => {
    const q = this.busqueda().trim().toLowerCase();
    const f = this.filtro();

    return [...this.productos()]
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' }))
      .filter((p) => {
        if (f === 'optimos' && !(p.costo_por_pieza > 0 && p.piezas_disponibles > 2)) return false;
        if (f === 'stock_bajo' && p.piezas_disponibles > 2) return false;
        if (f === 'costo_cero' && p.costo_por_pieza > 0) return false;
        if (!q) return true;
        const matchVariante = (p.variants || []).some((v) =>
          v.nombre_variante.toLowerCase().includes(q)
        );
        return (
          p.nombre.toLowerCase().includes(q) ||
          (p.categoria || '').toLowerCase().includes(q) ||
          (p.subcategoria || '').toLowerCase().includes(q) ||
          (p.presentacion_compra || p.presentacion || '').toLowerCase().includes(q) ||
          matchVariante
        );
      });
  });

  // Modal Agregar / Editar Producto + Variantes + Foto
  readonly showModal = signal(false);
  readonly editingProduct = signal<Product | null>(null);
  readonly saving = signal(false);
  readonly modalError = signal<string | null>(null);

  readonly formNombre = signal('');
  readonly formCategoria = signal('');
  readonly formSubcategoria = signal('');
  readonly formPresentacionCompra = signal('Paquete completo');
  readonly formPrecioPublico = signal<number>(0);
  readonly formPrecioPaquete = signal<number>(0);
  readonly formPiezasPorPaquete = signal<number>(1);
  readonly formPiezasDisponibles = signal<number>(0);

  // Inputs rápidos "+ Nueva" para categoría y subcategoría
  readonly addingNewCategoria = signal(false);
  readonly nuevaCategoriaInput = signal('');
  readonly addingNewSubcategoria = signal(false);
  readonly nuevaSubcategoriaInput = signal('');

  // Variantes dinámicas en el modal
  readonly variantDrafts = signal<VariantDraft[]>([]);
  readonly removedVariantIds = signal<number[]>([]);

  // Foto seleccionada en el modal
  readonly modalPhotoFile = signal<File | null>(null);
  readonly modalPhotoPreview = signal<string | null>(null);

  readonly hasDraftVariants = computed(() => this.variantDrafts().length > 0);

  readonly stockTotalCalculado = computed(() => {
    const drafts = this.variantDrafts();
    if (drafts.length > 0) {
      return drafts.reduce(
        (sum, v) => sum + Math.max(0, Math.floor(Number(v.piezas_disponibles) || 0)),
        0
      );
    }
    return Math.max(0, Math.floor(Number(this.formPiezasDisponibles()) || 0));
  });

  readonly costoPiezaPreview = computed(() => {
    const pzas = Number(this.formPiezasPorPaquete()) || 0;
    const paq = Number(this.formPrecioPaquete()) || 0;
    return pzas > 0 ? paq / pzas : 0;
  });

  readonly margenPiezaPreview = computed(() => {
    const pub = Number(this.formPrecioPublico()) || 0;
    return pub - this.costoPiezaPreview();
  });

  private draftCounter = 0;

  ngOnInit(): void {
    this.cargarInventario();
  }

  cargarInventario(): void {
    this.loading.set(true);
    this.api.getProductos().subscribe({
      next: (res) => {
        this.resumen.set(res.resumen);
        const ordenados = [...res.productos].sort((a, b) =>
          a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' })
        );
        this.productos.set(ordenados);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.toast.error('No se pudo cargar el inventario desde la API.');
      },
    });
  }

  getProductThumb(prod: Product): string | null {
    const localPreview = this.localPhotoPreviews()[prod.id];
    if (localPreview) return localPreview;
    return this.api.getImageUrl(prod.imagen_url);
  }

  getVariantColorDot(v: ProductVariant): string | null {
    return resolverColorVariante(v.nombre_variante, v.color_hex);
  }

  onQuickPhotoSelected(prod: Product, event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    const previewUrl = URL.createObjectURL(file);
    this.localPhotoPreviews.update((prev) => ({ ...prev, [prod.id]: previewUrl }));
    this.uploadingPhotoId.set(prod.id);

    this.api.uploadProductoImagen(prod.id, file).subscribe({
      next: (res) => {
        this.uploadingPhotoId.set(null);
        this.productos.update((list) =>
          list.map((p) => (p.id === prod.id ? { ...p, imagen_url: res.imagen_url } : p))
        );
        this.localPhotoPreviews.update((prev) => {
          const copy = { ...prev };
          delete copy[prod.id];
          return copy;
        });
        URL.revokeObjectURL(previewUrl);
        this.toast.success(`Foto actualizada para "${prod.nombre}".`);
      },
      error: (err) => {
        this.uploadingPhotoId.set(null);
        this.localPhotoPreviews.update((prev) => {
          const copy = { ...prev };
          delete copy[prod.id];
          return copy;
        });
        URL.revokeObjectURL(previewUrl);
        this.toast.error(err?.error?.detail || 'No se pudo subir la imagen del producto.');
      },
    });
  }

  // ---- Selección dependiente y creación rápida de Categoría / Subcategoría ----
  onCategoriaChange(nuevaCat: string): void {
    this.formCategoria.set(nuevaCat);
    const subActual = this.formSubcategoria().trim();
    if (subActual) {
      const validas = this.subcategoriasDisponibles().map((s) => this.normalizarClave(s));
      if (!validas.includes(this.normalizarClave(subActual))) {
        this.formSubcategoria.set('');
      }
    }
  }

  confirmarNuevaCategoria(): void {
    const nueva = this.nuevaCategoriaInput().trim();
    if (!nueva) {
      this.addingNewCategoria.set(false);
      return;
    }
    this.categoriasPersonalizadas.update((list) => [...list, nueva]);
    this.onCategoriaChange(nueva);
    this.nuevaCategoriaInput.set('');
    this.addingNewCategoria.set(false);
  }

  confirmarNuevaSubcategoria(): void {
    const nueva = this.nuevaSubcategoriaInput().trim();
    if (!nueva) {
      this.addingNewSubcategoria.set(false);
      return;
    }
    const catKey = this.normalizarClave(this.formCategoria());
    if (!catKey) {
      this.toast.info('Selecciona o crea primero una categoría antes de agregar una subcategoría.');
      return;
    }
    this.subcategoriasPorCategoriaPersonalizadas.update((map) => ({
      ...map,
      [catKey]: [...(map[catKey] || []), nueva],
    }));
    this.formSubcategoria.set(nueva);
    this.nuevaSubcategoriaInput.set('');
    this.addingNewSubcategoria.set(false);
  }

  abrirModalNuevo(): void {
    this.editingProduct.set(null);
    this.formNombre.set('');
    const existentes = this.categoriasDisponibles();
    this.formCategoria.set(existentes.length > 0 ? existentes[0] : '');
    this.formSubcategoria.set('');
    this.formPresentacionCompra.set('Paquete completo');
    this.formPrecioPublico.set(0);
    this.formPrecioPaquete.set(0);
    this.formPiezasPorPaquete.set(12);
    this.formPiezasDisponibles.set(0);
    this.addingNewCategoria.set(false);
    this.nuevaCategoriaInput.set('');
    this.addingNewSubcategoria.set(false);
    this.nuevaSubcategoriaInput.set('');
    this.variantDrafts.set([]);
    this.removedVariantIds.set([]);
    this.modalPhotoFile.set(null);
    this.modalPhotoPreview.set(null);
    this.modalError.set(null);
    this.showModal.set(true);
  }

  abrirModalEditar(prod: Product): void {
    this.editingProduct.set(prod);
    this.formNombre.set(prod.nombre);
    this.formCategoria.set((prod.categoria || '').trim());
    this.formSubcategoria.set((prod.subcategoria || '').trim());
    this.formPresentacionCompra.set(
      prod.presentacion_compra || prod.presentacion || 'Paquete completo'
    );
    this.formPrecioPublico.set(prod.precio_publico);
    this.formPrecioPaquete.set(prod.precio_paquete);
    this.formPiezasPorPaquete.set(prod.piezas_por_paquete || 1);
    this.formPiezasDisponibles.set(prod.piezas_disponibles);
    this.addingNewCategoria.set(false);
    this.nuevaCategoriaInput.set('');
    this.addingNewSubcategoria.set(false);
    this.nuevaSubcategoriaInput.set('');
    this.variantDrafts.set(
      (prod.variants || []).map((v: ProductVariant) => ({
        id: v.id,
        tempKey: `existing-${v.id}`,
        nombre_variante: v.nombre_variante,
        color_hex: v.color_hex || null,
        piezas_disponibles: v.piezas_disponibles,
        piezas_apartadas: v.piezas_apartadas,
        piezas_vendidas: v.piezas_vendidas,
        originalNombre: v.nombre_variante,
        originalStock: v.piezas_disponibles,
        originalColorHex: v.color_hex || null,
        colorManual: Boolean(v.color_hex),
      }))
    );
    this.removedVariantIds.set([]);
    this.modalPhotoFile.set(null);
    this.modalPhotoPreview.set(this.api.getImageUrl(prod.imagen_url));
    this.modalError.set(null);
    this.showModal.set(true);
  }

  cerrarModal(): void {
    this.showModal.set(false);
  }

  onModalPhotoSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.modalPhotoFile.set(file);
    this.modalPhotoPreview.set(URL.createObjectURL(file));
  }

  agregarFilaVariante(): void {
    this.draftCounter += 1;
    this.variantDrafts.update((list) => [
      ...list,
      {
        tempKey: `new-${this.draftCounter}`,
        nombre_variante: '',
        color_hex: null,
        piezas_disponibles: 1,
        colorManual: false,
      },
    ]);
  }

  actualizarNombreVariante(tempKey: string, nombre: string): void {
    this.variantDrafts.update((list) =>
      list.map((v) => {
        if (v.tempKey !== tempKey) return v;
        const autoHex = !v.colorManual ? resolverColorVariante(nombre, null) : v.color_hex;
        return {
          ...v,
          nombre_variante: nombre,
          color_hex: autoHex,
        };
      })
    );
  }

  actualizarColorVariante(tempKey: string, hex: string): void {
    this.variantDrafts.update((list) =>
      list.map((v) =>
        v.tempKey === tempKey ? { ...v, color_hex: hex, colorManual: true } : v
      )
    );
  }

  limpiarColorVariante(tempKey: string): void {
    this.variantDrafts.update((list) =>
      list.map((v) =>
        v.tempKey === tempKey ? { ...v, color_hex: null, colorManual: true } : v
      )
    );
  }

  actualizarStockVariante(tempKey: string, piezas: number): void {
    const val = Math.max(0, Math.floor(Number(piezas) || 0));
    this.variantDrafts.update((list) =>
      list.map((v) => (v.tempKey === tempKey ? { ...v, piezas_disponibles: val } : v))
    );
  }

  quitarFilaVariante(draft: VariantDraft): void {
    if (draft.id) {
      this.removedVariantIds.update((ids) => [...ids, draft.id!]);
    }
    this.variantDrafts.update((list) => list.filter((v) => v.tempKey !== draft.tempKey));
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

    const drafts = this.variantDrafts();
    const seen = new Set<string>();
    for (const d of drafts) {
      const cleanName = d.nombre_variante.trim();
      if (!cleanName) {
        this.modalError.set(
          'Escribe un nombre para cada color o modelo agregado (o elimina la fila vacía).'
        );
        return;
      }
      const key = cleanName.toLowerCase();
      if (seen.has(key)) {
        this.modalError.set(`El color/modelo "${cleanName}" está repetido.`);
        return;
      }
      seen.add(key);
    }

    const categoria = this.formCategoria().trim() || 'General';
    const subcategoria = this.formSubcategoria().trim() || null;
    const presentacionCompra = this.formPresentacionCompra().trim() || 'Paquete completo';

    const editando = this.editingProduct();
    const fotoPendiente = this.modalPhotoFile();
    this.saving.set(true);

    if (!editando) {
      this.api
        .createProducto({
          nombre,
          categoria,
          subcategoria,
          presentacion: presentacionCompra,
          presentacion_compra: presentacionCompra,
          precio_publico: Number(this.formPrecioPublico()) || 0,
          precio_paquete: Number(this.formPrecioPaquete()) || 0,
          piezas_por_paquete: pzasPaq,
          piezas_disponibles: this.stockTotalCalculado(),
          variantes: drafts.map((d) => ({
            nombre_variante: d.nombre_variante.trim(),
            color_hex: d.color_hex || null,
            piezas_disponibles: Math.max(0, Math.floor(Number(d.piezas_disponibles) || 0)),
          })),
        })
        .subscribe({
          next: (created) => {
            if (fotoPendiente) {
              this.api.uploadProductoImagen(created.id, fotoPendiente).subscribe({
                next: () => this.finalizarGuardado(`Producto "${created.nombre}" creado con foto.`),
                error: () =>
                  this.finalizarGuardado(
                    `Producto "${created.nombre}" creado, pero no se pudo subir la foto.`
                  ),
              });
            } else {
              this.finalizarGuardado(`Producto "${created.nombre}" agregado al inventario.`);
            }
          },
          error: (err) => {
            this.saving.set(false);
            this.modalError.set(err?.error?.detail || 'No se pudo crear el producto.');
          },
        });
    } else {
      this.api
        .updateProducto(editando.id, {
          nombre,
          categoria,
          subcategoria: subcategoria ?? '',
          presentacion: presentacionCompra,
          presentacion_compra: presentacionCompra,
          precio_publico: Number(this.formPrecioPublico()) || 0,
          precio_paquete: Number(this.formPrecioPaquete()) || 0,
          piezas_por_paquete: pzasPaq,
          piezas_disponibles: this.stockTotalCalculado(),
        })
        .subscribe({
          next: (updated) => {
            const ops: Observable<unknown>[] = [];

            for (const delId of this.removedVariantIds()) {
              ops.push(this.api.deleteVariante(delId));
            }

            for (const d of drafts) {
              const cleanName = d.nombre_variante.trim();
              const cleanStock = Math.max(0, Math.floor(Number(d.piezas_disponibles) || 0));
              const cleanHex = d.color_hex || null;
              if (!d.id) {
                ops.push(
                  this.api.createVariante(editando.id, {
                    nombre_variante: cleanName,
                    color_hex: cleanHex,
                    piezas_disponibles: cleanStock,
                  })
                );
              } else if (
                cleanName !== d.originalNombre ||
                cleanStock !== d.originalStock ||
                cleanHex !== (d.originalColorHex || null)
              ) {
                ops.push(
                  this.api.updateVariante(d.id, {
                    nombre_variante: cleanName,
                    color_hex: cleanHex ?? '',
                    piezas_disponibles: cleanStock,
                  })
                );
              }
            }

            if (fotoPendiente) {
              ops.push(this.api.uploadProductoImagen(editando.id, fotoPendiente));
            }

            const runner$: Observable<unknown> = ops.length > 0 ? forkJoin(ops) : of(null);
            runner$.subscribe({
              next: () => {
                this.finalizarGuardado(
                  `"${updated.nombre}" actualizado. Costo unitario: $${updated.costo_por_pieza.toFixed(2)}.`
                );
              },
              error: (err: { error?: { detail?: string } }) => {
                this.saving.set(false);
                this.modalError.set(
                  err?.error?.detail ||
                    'Se guardó el producto, pero hubo un error al actualizar una variante o la foto.'
                );
                this.cargarInventario();
              },
            });
          },
          error: (err) => {
            this.saving.set(false);
            this.modalError.set(err?.error?.detail || 'No se pudo actualizar el producto.');
          },
        });
    }
  }

  private finalizarGuardado(mensaje: string): void {
    this.saving.set(false);
    this.showModal.set(false);
    this.toast.success(mensaje);
    this.cargarInventario();
  }

  private normalizarClave(texto: string): string {
    return texto
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  }
}
