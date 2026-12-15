import { Injectable, computed, inject, signal } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import { CarritoItem, CatalogoProducto, CatalogoVariante } from '../models/isanox.models';
import { ToastService } from './toast.service';

const CART_STORAGE_KEY = 'isanox_cart';

@Injectable({
  providedIn: 'root',
})
export class CarritoService {
  private readonly toast = inject(ToastService);

  readonly items = signal<CarritoItem[]>(this.readCart());
  readonly drawerAbierto = signal(false);
  readonly cartPulse = signal(false);

  private pulseTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly itemsSubject = new BehaviorSubject<CarritoItem[]>(this.items());
  private readonly totalPiezasSubject = new BehaviorSubject<number>(
    this.calcTotalPiezas(this.items())
  );
  private readonly totalMontoSubject = new BehaviorSubject<number>(
    this.calcTotalMonto(this.items())
  );
  private readonly drawerSubject = new BehaviorSubject<boolean>(false);

  readonly items$ = this.itemsSubject.asObservable();
  readonly totalPiezas$ = this.totalPiezasSubject.asObservable();
  readonly totalMonto$ = this.totalMontoSubject.asObservable();
  readonly drawerAbierto$ = this.drawerSubject.asObservable();

  readonly totalPiezas = computed(() => this.calcTotalPiezas(this.items()));
  readonly totalMonto = computed(() => this.calcTotalMonto(this.items()));

  abrirDrawer(): void {
    this.drawerAbierto.set(true);
    this.drawerSubject.next(true);
  }

  cerrarDrawer(): void {
    this.drawerAbierto.set(false);
    this.drawerSubject.next(false);
  }

  toggleDrawer(): void {
    const next = !this.drawerAbierto();
    this.drawerAbierto.set(next);
    this.drawerSubject.next(next);
  }

  agregarProducto(
    producto: CatalogoProducto,
    variante: CatalogoVariante | null,
    cantidad: number = 1
  ): boolean {
    const qty = Math.max(1, Math.floor(cantidad));
    const stockMax = variante ? variante.stock : producto.stock_total;
    const label = variante
      ? `${producto.nombre} (${variante.nombre_variante})`
      : producto.nombre;

    if (stockMax <= 0) {
      this.toast.error(`"${label}" está agotado por el momento.`);
      return false;
    }

    const cartKey = `${producto.id}-${variante ? variante.id : 'base'}`;
    const lista = this.items();
    const existente = lista.find((i) => i.cartKey === cartKey);

    if (existente) {
      const nuevaCant = existente.cantidad + qty;
      if (nuevaCant > stockMax) {
        this.toast.info(`Solo hay ${stockMax} piezas disponibles de "${label}".`);
        if (existente.cantidad < stockMax) {
          this.save(
            lista.map((i) =>
              i.cartKey === cartKey
                ? { ...i, cantidad: stockMax, stock_maximo: stockMax }
                : i
            )
          );
        }
        return false;
      }
      this.save(
        lista.map((i) =>
          i.cartKey === cartKey
            ? { ...i, cantidad: nuevaCant, stock_maximo: stockMax }
            : i
        )
      );
      this.triggerCartPulse();
      this.toast.success(`Agregado: ${qty}× ${label} a tu apartado.`);
      return true;
    }

    const finalQty = Math.min(qty, stockMax);
    if (qty > stockMax) {
      this.toast.info(`Se ajustó a ${stockMax} piezas (máximo disponible de "${label}").`);
    }

    const nuevo: CarritoItem = {
      cartKey,
      product_id: producto.id,
      nombre: producto.nombre,
      imagen_url: variante?.imagen_url || producto.imagen_url,
      precio_venta: producto.precio_venta,
      variant_id: variante ? variante.id : null,
      nombre_variante: variante ? variante.nombre_variante : null,
      color_hex: variante ? variante.color_hex : null,
      cantidad: finalQty,
      stock_maximo: stockMax,
    };

    this.save([...lista, nuevo]);
    this.triggerCartPulse();
    this.toast.success(`Agregado: ${finalQty}× ${label} a tu apartado.`);
    return true;
  }

  private triggerCartPulse(): void {
    this.cartPulse.set(false);
    if (this.pulseTimer !== null) {
      clearTimeout(this.pulseTimer);
    }
    setTimeout(() => {
      this.cartPulse.set(true);
      this.pulseTimer = setTimeout(() => {
        this.cartPulse.set(false);
        this.pulseTimer = null;
      }, 480);
    }, 10);
  }

  incrementar(cartKey: string): void {
    const lista = this.items();
    const item = lista.find((i) => i.cartKey === cartKey);
    if (!item) return;

    if (item.cantidad >= item.stock_maximo) {
      const label = item.nombre_variante
        ? `${item.nombre} (${item.nombre_variante})`
        : item.nombre;
      this.toast.info(`Alcanzaste el límite disponible (${item.stock_maximo}) para "${label}".`);
      return;
    }

    this.save(
      lista.map((i) => (i.cartKey === cartKey ? { ...i, cantidad: i.cantidad + 1 } : i))
    );
  }

  decrementar(cartKey: string): void {
    const lista = this.items();
    const item = lista.find((i) => i.cartKey === cartKey);
    if (!item) return;

    if (item.cantidad <= 1) {
      this.eliminar(cartKey);
      return;
    }

    this.save(
      lista.map((i) => (i.cartKey === cartKey ? { ...i, cantidad: i.cantidad - 1 } : i))
    );
  }

  eliminar(cartKey: string): void {
    this.save(this.items().filter((i) => i.cartKey !== cartKey));
  }

  vaciar(): void {
    this.save([]);
  }

  private save(next: CarritoItem[]): void {
    this.items.set(next);
    this.itemsSubject.next(next);
    this.totalPiezasSubject.next(this.calcTotalPiezas(next));
    this.totalMontoSubject.next(this.calcTotalMonto(next));
    try {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignorar si storage no está disponible
    }
  }

  private readCart(): CarritoItem[] {
    try {
      const raw = localStorage.getItem(CART_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as CarritoItem[]) : [];
    } catch {
      return [];
    }
  }

  private calcTotalPiezas(items: CarritoItem[]): number {
    return items.reduce((sum, i) => sum + i.cantidad, 0);
  }

  private calcTotalMonto(items: CarritoItem[]): number {
    return Number(items.reduce((sum, i) => sum + i.cantidad * i.precio_venta, 0).toFixed(2));
  }
}
