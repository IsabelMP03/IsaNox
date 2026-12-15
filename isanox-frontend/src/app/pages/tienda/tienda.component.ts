import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { CatalogoService } from '../../services/catalogo.service';
import { CarritoService } from '../../services/carrito.service';
import { ToastService } from '../../services/toast.service';
import { CatalogoProducto, CatalogoVariante } from '../../models/isanox.models';
import { ScrollRevealDirective } from '../../directives/scroll-reveal.directive';
import { esColorClaro, resolverColorVariante } from '../../utils/color.helper';

export interface SeccionCatalogo {
  titulo: string;
  productos: CatalogoProducto[];
}

@Component({
  selector: 'app-tienda',
  standalone: true,
  imports: [CommonModule, FormsModule, ScrollRevealDirective],
  templateUrl: './tienda.component.html',
  styleUrl: './tienda.component.css',
})
export class TiendaComponent implements OnInit {
  readonly catalogoService = inject(CatalogoService);
  readonly carrito = inject(CarritoService);
  private readonly toast = inject(ToastService);

  readonly productos = signal<CatalogoProducto[]>([]);
  readonly loading = signal(false);
  readonly categoriaActiva = signal<string>('Todo');
  readonly subcategoriaActiva = signal<string>('Todas');

  // Selección de variante y cantidad por producto
  readonly selectedVariantMap = signal<Record<number, number | null>>({});
  readonly quantityMap = signal<Record<number, number>>({});

  // Punto 9: asegurar en frontend que nunca se muestren productos con stock_total <= 0
  readonly productosDisponibles = computed(() =>
    this.productos().filter((p) => p.stock_total > 0)
  );

  readonly categorias = computed(() => {
    const set = new Set<string>();
    for (const p of this.productosDisponibles()) {
      const cat = (p.categoria || 'General').trim() || 'General';
      set.add(cat);
    }
    const ordenadas = Array.from(set).sort((a, b) => {
      if (a.toLowerCase() === 'general') return 1;
      if (b.toLowerCase() === 'general') return -1;
      return a.localeCompare(b, 'es', { sensitivity: 'base' });
    });
    return ['Todo', ...ordenadas];
  });

  readonly subcategorias = computed(() => {
    const cat = this.categoriaActiva();
    if (cat === 'Todo') return [];
    const set = new Set<string>();
    for (const p of this.productosDisponibles()) {
      const pCat = (p.categoria || 'General').trim() || 'General';
      if (pCat === cat && p.subcategoria && p.subcategoria.trim()) {
        set.add(p.subcategoria.trim());
      }
    }
    if (set.size === 0) return [];
    return [
      'Todas',
      ...Array.from(set).sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' })),
    ];
  });

  readonly productosFiltrados = computed(() => {
    const cat = this.categoriaActiva();
    const sub = this.subcategoriaActiva();
    const q = this.normalizar(this.catalogoService.searchTerm());

    return this.productosDisponibles().filter((p) => {
      const pCat = (p.categoria || 'General').trim() || 'General';
      const pSub = (p.subcategoria || '').trim();

      if (cat !== 'Todo' && pCat !== cat) return false;
      if (cat !== 'Todo' && sub !== 'Todas' && pSub !== sub) return false;

      if (!q) return true;
      const inName = this.normalizar(p.nombre).includes(q);
      const inDesc = this.normalizar(p.descripcion || '').includes(q);
      const inCat = this.normalizar(pCat).includes(q);
      const inSub = this.normalizar(pSub).includes(q);
      const inVar = p.variantes.some((v) => this.normalizar(v.nombre_variante).includes(q));
      return inName || inDesc || inCat || inSub || inVar;
    });
  });

  /**
   * Punto 5: Agrupación visual por secciones con encabezados grandes.
   * - En "Todo": agrupa por Categoría.
   * - En una Categoría con subcategorías y "Todas" seleccionado: agrupa por Subcategoría.
   * - En una Subcategoría específica o categoría sin subcategorías: muestra una sección limpia.
   */
  readonly seccionesCatalogo = computed<SeccionCatalogo[]>(() => {
    const lista = this.productosFiltrados();
    if (lista.length === 0) return [];

    const cat = this.categoriaActiva();
    const sub = this.subcategoriaActiva();

    if (cat === 'Todo') {
      const grupos = new Map<string, CatalogoProducto[]>();
      for (const p of lista) {
        const key = (p.categoria || 'General').trim() || 'General';
        const arr = grupos.get(key) || [];
        arr.push(p);
        grupos.set(key, arr);
      }
      return Array.from(grupos.entries())
        .sort(([a], [b]) => {
          if (a.toLowerCase() === 'general') return 1;
          if (b.toLowerCase() === 'general') return -1;
          return a.localeCompare(b, 'es', { sensitivity: 'base' });
        })
        .map(([titulo, productos]) => ({ titulo, productos }));
    }

    if (sub === 'Todas' && this.subcategorias().length > 1) {
      const grupos = new Map<string, CatalogoProducto[]>();
      for (const p of lista) {
        const key = (p.subcategoria || '').trim() || `Otros en ${cat}`;
        const arr = grupos.get(key) || [];
        arr.push(p);
        grupos.set(key, arr);
      }
      return Array.from(grupos.entries())
        .sort(([a], [b]) => {
          if (a.startsWith('Otros en ')) return 1;
          if (b.startsWith('Otros en ')) return -1;
          return a.localeCompare(b, 'es', { sensitivity: 'base' });
        })
        .map(([titulo, productos]) => ({ titulo, productos }));
    }

    const tituloUnico = sub !== 'Todas' ? `${cat} · ${sub}` : cat;
    return [{ titulo: tituloUnico, productos: lista }];
  });

  ngOnInit(): void {
    this.cargarCatalogo();
  }

  seleccionarCategoria(cat: string): void {
    this.categoriaActiva.set(cat);
    this.subcategoriaActiva.set('Todas');
  }

  cargarCatalogo(): void {
    this.loading.set(true);
    this.catalogoService.getCatalogo().subscribe({
      next: (lista) => {
        const conStock = lista.filter((p) => p.stock_total > 0);
        this.productos.set(conStock);
        const varMap: Record<number, number | null> = {};
        const qtyMap: Record<number, number> = {};
        for (const p of conStock) {
          if (p.variantes.length > 0) {
            const firstAvail = p.variantes.find((v) => v.stock > 0);
            varMap[p.id] = firstAvail ? firstAvail.id : null;
          } else {
            varMap[p.id] = null;
          }
          qtyMap[p.id] = 1;
        }
        this.selectedVariantMap.set(varMap);
        this.quantityMap.set(qtyMap);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.toast.error('No se pudo cargar el catálogo de IsaNox. Intenta de nuevo.');
      },
    });
  }

  getSelectedVariant(prod: CatalogoProducto): CatalogoVariante | null {
    if (!prod.variantes || prod.variantes.length === 0) return null;
    const vid = this.selectedVariantMap()[prod.id];
    if (vid == null) return null;
    return prod.variantes.find((v) => v.id === vid) || null;
  }

  selectVariant(prod: CatalogoProducto, variante: CatalogoVariante): void {
    if (variante.stock <= 0) return;
    this.selectedVariantMap.update((m) => ({ ...m, [prod.id]: variante.id }));
    this.quantityMap.update((m) => {
      const current = m[prod.id] || 1;
      return { ...m, [prod.id]: Math.min(current, Math.max(1, variante.stock)) };
    });
  }

  getStockDisponible(prod: CatalogoProducto): number {
    if (prod.variantes.length > 0) {
      const sel = this.getSelectedVariant(prod);
      return sel ? sel.stock : 0;
    }
    return prod.stock_total;
  }

  getCantidad(prodId: number): number {
    return this.quantityMap()[prodId] || 1;
  }

  cambiarCantidad(prod: CatalogoProducto, delta: number): void {
    const maxStock = this.getStockDisponible(prod);
    if (maxStock <= 0) return;
    const actual = this.getCantidad(prod.id);
    const siguiente = Math.max(1, Math.min(maxStock, actual + delta));
    this.quantityMap.update((m) => ({ ...m, [prod.id]: siguiente }));
  }

  // Punto 8: color real desde color_hex o diccionario inteligente por nombre
  getSwatchColor(v: CatalogoVariante): string | null {
    return resolverColorVariante(v.nombre_variante, v.color_hex);
  }

  isLightSwatch(hex: string | null): boolean {
    return esColorClaro(hex);
  }

  getSwatchModelLabel(nombre: string): string {
    const clean = nombre.trim();
    const numMatch = clean.match(/\d{1,3}/);
    if (numMatch) {
      return numMatch[0];
    }
    return clean.slice(0, 3).toUpperCase();
  }

  agregarAlApartado(prod: CatalogoProducto): void {
    const tieneVariantes = prod.variantes.length > 0;
    const variante = this.getSelectedVariant(prod);

    if (tieneVariantes && !variante) {
      this.toast.info(`Elige primero un tono o modelo disponible para "${prod.nombre}".`);
      return;
    }

    const stock = this.getStockDisponible(prod);
    if (stock <= 0) {
      this.toast.error(`"${prod.nombre}" no tiene piezas disponibles por el momento.`);
      return;
    }

    const qty = this.getCantidad(prod.id);
    const added = this.carrito.agregarProducto(prod, variante, qty);
    if (added) {
      this.quantityMap.update((m) => ({ ...m, [prod.id]: 1 }));
    }
  }

  limpiarFiltros(): void {
    this.categoriaActiva.set('Todo');
    this.subcategoriaActiva.set('Todas');
    this.catalogoService.searchTerm.set('');
  }

  private normalizar(txt: string): string {
    return txt
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  }
}
