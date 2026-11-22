import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../services/api.service';
import {
  CustomerWithOrders,
  Order,
  OrderCreate,
  Product,
} from '../../models/isanox.models';

interface CartItem {
  product: Product;
  cantidad: number;
  precio_unitario: number;
}

type ClientaFilter = 'todas' | 'pendientes' | 'al_corriente';

const MESES_CORTOS = [
  'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
  'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic',
];

@Component({
  selector: 'app-apartados',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './apartados.component.html',
  styleUrl: './apartados.component.css',
})
export class ApartadosComponent implements OnInit {
  private readonly api = inject(ApiService);

  readonly clientas = signal<CustomerWithOrders[]>([]);
  readonly productos = signal<Product[]>([]);
  readonly loading = signal(false);

  readonly filtro = signal<ClientaFilter>('todas');
  readonly busqueda = signal('');
  readonly feedback = signal<{ type: 'success' | 'error'; text: string } | null>(null);

  // Estado del acordeón de 2 niveles
  readonly expandedClientaId = signal<number | null>(null);
  readonly expandedOrderId = signal<number | null>(null);

  // Contadores y métricas superiores
  readonly resumen = computed(() => {
    const lista = this.clientas();
    const conAdeudo = lista.filter((c) => c.saldo_pendiente_total > 0);
    const alCorriente = lista.filter((c) => c.saldo_pendiente_total <= 0);
    const pedidosPendientes = lista.reduce((s, c) => s + c.pedidos_pendientes_count, 0);
    const pedidosLiquidados = lista.reduce((s, c) => s + c.pedidos_liquidados_count, 0);
    const saldoTotalPendiente = lista.reduce((s, c) => s + c.saldo_pendiente_total, 0);

    return {
      totalClientas: lista.length,
      clientasConAdeudo: conAdeudo.length,
      clientasAlCorriente: alCorriente.length,
      pedidosPendientes,
      pedidosLiquidados,
      saldoTotalPendiente,
    };
  });

  readonly clientasExistentes = computed(() =>
    [...this.clientas()].sort((a, b) => a.nombre.localeCompare(b.nombre))
  );

  readonly clientasFiltradas = computed(() => {
    const f = this.filtro();
    const q = this.normalizarTexto(this.busqueda());

    return this.clientas().filter((c) => {
      if (f === 'pendientes' && c.saldo_pendiente_total <= 0) return false;
      if (f === 'al_corriente' && c.saldo_pendiente_total > 0) return false;
      if (!q) return true;

      const nombreNorm = this.normalizarTexto(c.nombre);
      const tel = (c.telefono || '').toLowerCase();
      const matchPedido = c.pedidos.some((p) => {
        const obs = this.normalizarTexto(p.observaciones || '');
        const prods = p.items
          .map((it) => this.normalizarTexto(it.product?.nombre || ''))
          .join(' ');
        return String(p.id).includes(q) || obs.includes(q) || prods.includes(q);
      });

      return nombreNorm.includes(q) || tel.includes(q) || matchPedido;
    });
  });

  // =============================================
  // MODAL: NUEVO APARTADO / VENTA DE CONTADO
  // =============================================
  readonly showNewOrderModal = signal(false);
  readonly submittingOrder = signal(false);
  readonly orderError = signal<string | null>(null);

  readonly clienteNombre = signal('');
  readonly clienteTelefono = signal('');
  readonly fechaLimite = signal('');
  readonly observaciones = signal('');
  readonly anticipo = signal<number>(0);
  readonly buscadorProducto = signal('');
  readonly carrito = signal<CartItem[]>([]);

  readonly clientaCoincidente = computed(() => {
    const q = this.normalizarTexto(this.clienteNombre());
    if (!q) return null;
    return this.clientas().find((c) => this.normalizarTexto(c.nombre) === q) || null;
  });

  readonly productosDisponiblesBuscados = computed(() => {
    const q = this.normalizarTexto(this.buscadorProducto());
    const disponibles = this.productos().filter((p) => p.piezas_disponibles > 0);
    if (!q) return disponibles.slice(0, 12);
    return disponibles
      .filter(
        (p) =>
          this.normalizarTexto(p.nombre).includes(q) ||
          this.normalizarTexto(p.presentacion || '').includes(q)
      )
      .slice(0, 12);
  });

  readonly totalCarrito = computed(() =>
    this.carrito().reduce((sum, it) => sum + it.cantidad * it.precio_unitario, 0)
  );

  readonly saldoEstimado = computed(() =>
    Math.max(0, this.totalCarrito() - (Number(this.anticipo()) || 0))
  );

  // =============================================
  // MODAL: REGISTRAR ABONO
  // =============================================
  readonly abonoTarget = signal<Order | null>(null);
  readonly abonoMonto = signal<number>(0);
  readonly abonoFecha = signal(this.todayStr());
  readonly abonoNotas = signal('');
  readonly submittingAbono = signal(false);
  readonly abonoError = signal<string | null>(null);

  // =============================================
  // CONFIRMACIÓN: CANCELAR APARTADO
  // =============================================
  readonly cancelTarget = signal<Order | null>(null);
  readonly cancelling = signal(false);

  // =============================================
  // MODAL: AGREGAR PRODUCTOS A APARTADO EXISTENTE
  // =============================================
  readonly addItemsTarget = signal<Order | null>(null);
  readonly addItemsSearch = signal('');
  readonly addItemsCart = signal<CartItem[]>([]);
  readonly submittingAddItems = signal(false);
  readonly addItemsError = signal<string | null>(null);

  readonly productosParaAgregar = computed(() => {
    const q = this.normalizarTexto(this.addItemsSearch());
    const disponibles = this.productos().filter((p) => p.piezas_disponibles > 0);
    if (!q) return disponibles.slice(0, 12);
    return disponibles
      .filter(
        (p) =>
          this.normalizarTexto(p.nombre).includes(q) ||
          this.normalizarTexto(p.presentacion || '').includes(q)
      )
      .slice(0, 12);
  });

  readonly subtotalExtra = computed(() =>
    this.addItemsCart().reduce((sum, it) => sum + it.cantidad * it.precio_unitario, 0)
  );

  readonly nuevoTotalConExtra = computed(() => {
    const orden = this.addItemsTarget();
    return orden ? orden.total_orden + this.subtotalExtra() : 0;
  });

  readonly nuevoSaldoConExtra = computed(() => {
    const orden = this.addItemsTarget();
    return orden ? Math.max(0, orden.saldo_pendiente + this.subtotalExtra()) : 0;
  });

  ngOnInit(): void {
    this.cargarDatos();
  }

  cargarDatos(): void {
    this.loading.set(true);
    this.api.getClientasPedidos(false).subscribe({
      next: (data) => {
        this.clientas.set(data);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.feedback.set({
          type: 'error',
          text: 'No se pudieron cargar las clientas y pedidos desde la API.',
        });
      },
    });

    this.api.getProductos().subscribe({
      next: (res) => this.productos.set(res.productos),
    });
  }

  // ---- Acordeón Nivel 1 (Clienta) y Nivel 2 (Pedido) ----
  toggleClienta(clientaId: number): void {
    if (this.expandedClientaId() === clientaId) {
      this.expandedClientaId.set(null);
      this.expandedOrderId.set(null);
    } else {
      this.expandedClientaId.set(clientaId);
      this.expandedOrderId.set(null);
    }
  }

  togglePedido(orderId: number, event?: Event): void {
    event?.stopPropagation();
    this.expandedOrderId.update((curr) => (curr === orderId ? null : orderId));
  }

  getIniciales(nombre: string): string {
    const partes = nombre.trim().split(/\s+/).filter(Boolean);
    if (partes.length === 0) return '?';
    if (partes.length === 1) return partes[0].slice(0, 2).toUpperCase();
    return (partes[0][0] + partes[1][0]).toUpperCase();
  }

  getResumenPedidosTexto(c: CustomerWithOrders): string {
    const partes: string[] = [];
    if (c.pedidos_pendientes_count > 0) {
      partes.push(
        `${c.pedidos_pendientes_count} ${c.pedidos_pendientes_count === 1 ? 'Pendiente' : 'Pendientes'}`
      );
    }
    if (c.pedidos_liquidados_count > 0) {
      partes.push(
        `${c.pedidos_liquidados_count} ${c.pedidos_liquidados_count === 1 ? 'Liquidado' : 'Liquidados'}`
      );
    }
    if (c.pedidos_cancelados_count > 0) {
      partes.push(
        `${c.pedidos_cancelados_count} ${c.pedidos_cancelados_count === 1 ? 'Cancelado' : 'Cancelados'}`
      );
    }
    return partes.length > 0 ? partes.join(' · ') : 'Sin pedidos';
  }

  formatFechaCorta(fechaIso: string): string {
    if (!fechaIso) return '';
    const parts = fechaIso.split('-');
    if (parts.length !== 3) return fechaIso;
    const mesIdx = Number(parts[1]) - 1;
    const dia = parts[2];
    const mes = MESES_CORTOS[mesIdx] || parts[1];
    return `${dia} ${mes}`;
  }

  getPorcentajePagado(orden: Order): number {
    if (!orden.total_orden || orden.total_orden <= 0) return 0;
    return Math.min(100, Math.round((orden.total_pagado / orden.total_orden) * 100));
  }

  // ---- Modal Nuevo Apartado / Venta ----
  abrirModalNuevo(clienta?: CustomerWithOrders, event?: Event): void {
    event?.stopPropagation();
    this.clienteNombre.set(clienta ? clienta.nombre : '');
    this.clienteTelefono.set(clienta?.telefono || '');
    this.fechaLimite.set('');
    this.observaciones.set('');
    this.anticipo.set(0);
    this.buscadorProducto.set('');
    this.carrito.set([]);
    this.orderError.set(null);
    this.showNewOrderModal.set(true);
  }

  onClienteNombreChange(valor: string): void {
    this.clienteNombre.set(valor);
    const match = this.clientaCoincidente();
    if (match?.telefono && !this.clienteTelefono().trim()) {
      this.clienteTelefono.set(match.telefono);
    }
  }

  cerrarModalNuevo(): void {
    this.showNewOrderModal.set(false);
  }

  agregarAlCarrito(prod: Product): void {
    this.orderError.set(null);
    const actual = this.carrito();
    const existente = actual.find((i) => i.product.id === prod.id);
    if (existente) {
      if (existente.cantidad >= prod.piezas_disponibles) {
        this.orderError.set(
          `Stock máximo alcanzado para "${prod.nombre}" (${prod.piezas_disponibles} disponibles).`
        );
        return;
      }
      this.carrito.set(
        actual.map((i) =>
          i.product.id === prod.id ? { ...i, cantidad: i.cantidad + 1 } : i
        )
      );
    } else {
      this.carrito.set([
        ...actual,
        { product: prod, cantidad: 1, precio_unitario: prod.precio_publico },
      ]);
    }
  }

  actualizarCantidad(productId: number, nuevaCant: number): void {
    const cant = Math.floor(Number(nuevaCant) || 0);
    if (cant <= 0) {
      this.quitarDelCarrito(productId);
      return;
    }
    this.carrito.update((items) =>
      items.map((item) => {
        if (item.product.id !== productId) return item;
        const limitada = Math.min(cant, item.product.piezas_disponibles);
        if (cant > item.product.piezas_disponibles) {
          this.orderError.set(
            `Solo hay ${item.product.piezas_disponibles} piezas disponibles de "${item.product.nombre}".`
          );
        }
        return { ...item, cantidad: limitada };
      })
    );
  }

  actualizarPrecioUnitario(productId: number, nuevoPrecio: number): void {
    const precio = Math.max(0, Number(nuevoPrecio) || 0);
    this.carrito.update((items) =>
      items.map((item) =>
        item.product.id === productId ? { ...item, precio_unitario: precio } : item
      )
    );
  }

  quitarDelCarrito(productId: number): void {
    this.carrito.update((items) => items.filter((i) => i.product.id !== productId));
  }

  marcarVentaDeContado(): void {
    this.anticipo.set(Number(this.totalCarrito().toFixed(2)));
  }

  guardarNuevaOrden(): void {
    this.orderError.set(null);
    const nombre = this.clienteNombre().trim();
    if (!nombre) {
      this.orderError.set('Ingresa el nombre de la clienta.');
      return;
    }
    if (this.carrito().length === 0) {
      this.orderError.set('Agrega al menos un producto al pedido.');
      return;
    }

    const payload: OrderCreate = {
      cliente_nombre: nombre,
      telefono: this.clienteTelefono().trim() || null,
      fecha_creacion: this.todayStr(),
      fecha_limite: this.fechaLimite() || null,
      anticipo: Number(this.anticipo()) || 0,
      observaciones: this.observaciones().trim() || null,
      items: this.carrito().map((c) => ({
        product_id: c.product.id,
        cantidad: c.cantidad,
        precio_unitario: c.precio_unitario,
      })),
    };

    this.submittingOrder.set(true);
    this.api.createApartado(payload).subscribe({
      next: (created) => {
        this.submittingOrder.set(false);
        this.showNewOrderModal.set(false);
        this.expandedClientaId.set(created.customer_id);
        this.expandedOrderId.set(created.id);
        this.feedback.set({
          type: 'success',
          text:
            created.estado === 'Liquidado'
              ? `Venta de contado #${created.id} registrada para ${nombre} por $${created.total_orden.toFixed(2)}.`
              : `Apartado #${created.id} creado para ${nombre}. Saldo pendiente: $${created.saldo_pendiente.toFixed(2)}.`,
        });
        this.cargarDatos();
      },
      error: (err) => {
        this.submittingOrder.set(false);
        this.orderError.set(err?.error?.detail || 'No se pudo registrar el pedido.');
      },
    });
  }

  // ---- Modal Registrar Abono ----
  abrirModalAbono(orden: Order, event?: Event): void {
    event?.stopPropagation();
    this.abonoTarget.set(orden);
    this.abonoMonto.set(orden.saldo_pendiente);
    this.abonoFecha.set(this.todayStr());
    this.abonoNotas.set('');
    this.abonoError.set(null);
  }

  cerrarModalAbono(): void {
    this.abonoTarget.set(null);
  }

  confirmarAbono(): void {
    const orden = this.abonoTarget();
    if (!orden) return;

    const monto = Number(this.abonoMonto());
    if (!monto || monto <= 0) {
      this.abonoError.set('El monto del abono debe ser mayor a $0.');
      return;
    }

    this.submittingAbono.set(true);
    this.abonoError.set(null);

    this.api
      .registrarAbono(orden.id, {
        monto,
        fecha: this.abonoFecha() || this.todayStr(),
        notas: this.abonoNotas().trim() || 'Abono a apartado',
      })
      .subscribe({
        next: (res) => {
          this.submittingAbono.set(false);
          this.abonoTarget.set(null);
          this.feedback.set({
            type: 'success',
            text:
              res.estado === 'Liquidado'
                ? `¡Pedido #${orden.id} de ${orden.customer?.nombre} liquidado por completo!`
                : `Abono de $${monto.toFixed(2)} registrado. Nuevo saldo: $${res.nuevo_saldo.toFixed(2)}.`,
          });
          this.cargarDatos();
        },
        error: (err) => {
          this.submittingAbono.set(false);
          this.abonoError.set(err?.error?.detail || 'No se pudo registrar el abono.');
        },
      });
  }

  // ---- Modal Cancelar Apartado ----
  pedirCancelacion(orden: Order, event?: Event): void {
    event?.stopPropagation();
    this.cancelTarget.set(orden);
  }

  confirmarCancelacion(): void {
    const orden = this.cancelTarget();
    if (!orden) return;

    this.cancelling.set(true);
    this.api.cancelarApartado(orden.id).subscribe({
      next: () => {
        this.cancelling.set(false);
        this.cancelTarget.set(null);
        this.feedback.set({
          type: 'success',
          text: `Pedido #${orden.id} cancelado. Las piezas apartadas regresaron a stock disponible.`,
        });
        this.cargarDatos();
      },
      error: (err) => {
        this.cancelling.set(false);
        this.cancelTarget.set(null);
        this.feedback.set({
          type: 'error',
          text: err?.error?.detail || 'No se pudo cancelar el apartado.',
        });
      },
    });
  }

  // ---- Modal Agregar Productos a Apartado Existente ----
  abrirModalAgregarProductos(orden: Order, event?: Event): void {
    event?.stopPropagation();
    this.addItemsTarget.set(orden);
    this.addItemsSearch.set('');
    this.addItemsCart.set([]);
    this.addItemsError.set(null);
  }

  cerrarModalAgregarProductos(): void {
    this.addItemsTarget.set(null);
  }

  agregarProductoExtra(prod: Product): void {
    this.addItemsError.set(null);
    const actual = this.addItemsCart();
    const existente = actual.find((i) => i.product.id === prod.id);
    if (existente) {
      if (existente.cantidad >= prod.piezas_disponibles) {
        this.addItemsError.set(
          `Stock máximo alcanzado para "${prod.nombre}" (${prod.piezas_disponibles} disponibles).`
        );
        return;
      }
      this.addItemsCart.set(
        actual.map((i) =>
          i.product.id === prod.id ? { ...i, cantidad: i.cantidad + 1 } : i
        )
      );
    } else {
      this.addItemsCart.set([
        ...actual,
        { product: prod, cantidad: 1, precio_unitario: prod.precio_publico },
      ]);
    }
  }

  actualizarCantidadExtra(productId: number, nuevaCant: number): void {
    const cant = Math.floor(Number(nuevaCant) || 0);
    if (cant <= 0) {
      this.quitarProductoExtra(productId);
      return;
    }
    this.addItemsCart.update((items) =>
      items.map((item) => {
        if (item.product.id !== productId) return item;
        const limitada = Math.min(cant, item.product.piezas_disponibles);
        if (cant > item.product.piezas_disponibles) {
          this.addItemsError.set(
            `Solo hay ${item.product.piezas_disponibles} piezas disponibles de "${item.product.nombre}".`
          );
        }
        return { ...item, cantidad: limitada };
      })
    );
  }

  actualizarPrecioExtra(productId: number, nuevoPrecio: number): void {
    const precio = Math.max(0, Number(nuevoPrecio) || 0);
    this.addItemsCart.update((items) =>
      items.map((item) =>
        item.product.id === productId ? { ...item, precio_unitario: precio } : item
      )
    );
  }

  quitarProductoExtra(productId: number): void {
    this.addItemsCart.update((items) => items.filter((i) => i.product.id !== productId));
  }

  confirmarAgregarProductos(): void {
    const orden = this.addItemsTarget();
    if (!orden || this.addItemsCart().length === 0) return;

    this.submittingAddItems.set(true);
    this.addItemsError.set(null);

    this.api
      .agregarProductosApartado(
        orden.id,
        this.addItemsCart().map((c) => ({
          product_id: c.product.id,
          cantidad: c.cantidad,
          precio_unitario: c.precio_unitario,
        }))
      )
      .subscribe({
        next: (res) => {
          this.submittingAddItems.set(false);
          this.addItemsTarget.set(null);
          this.feedback.set({
            type: 'success',
            text: `Se agregaron $${res.monto_agregado.toFixed(2)} al pedido #${orden.id} de ${orden.customer?.nombre}. Nuevo saldo pendiente: $${res.nuevo_saldo.toFixed(2)}.`,
          });
          this.cargarDatos();
        },
        error: (err) => {
          this.submittingAddItems.set(false);
          this.addItemsError.set(
            err?.error?.detail || 'No se pudieron agregar los productos al apartado.'
          );
        },
      });
  }

  private normalizarTexto(texto: string): string {
    return texto
      .trim()
      .replace(/\s+/g, ' ')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  }

  private todayStr(): string {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
}
