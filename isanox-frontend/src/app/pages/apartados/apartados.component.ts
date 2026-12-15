import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../services/api.service';
import { ApartadosService } from '../../services/apartados.service';
import { ToastService } from '../../services/toast.service';
import { AdminApartadosPendientesComponent } from '../../components/admin-apartados-pendientes/admin-apartados-pendientes.component';
import { CustomDatePickerComponent } from '../../components/custom-date-picker/custom-date-picker.component';
import {
  AuthUser,
  CustomerWithOrders,
  Order,
  OrderCreate,
  Product,
  ProductVariant,
  ResetPasswordResponse,
  SolicitudPendienteAdmin,
} from '../../models/isanox.models';

interface CartItem {
  cartKey: string;
  product: Product;
  variant: ProductVariant | null;
  maxStock: number;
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
  imports: [CommonModule, FormsModule, AdminApartadosPendientesComponent, CustomDatePickerComponent],
  templateUrl: './apartados.component.html',
  styleUrl: './apartados.component.css',
})
export class ApartadosComponent implements OnInit {
  readonly api = inject(ApiService);
  private readonly apartadosService = inject(ApartadosService);
  private readonly toast = inject(ToastService);

  readonly vistaActiva = signal<'clientas' | 'solicitudes_web'>('clientas');
  readonly clientas = signal<CustomerWithOrders[]>([]);
  readonly productos = signal<Product[]>([]);
  readonly loading = signal(false);

  // Bandeja de solicitudes web pendientes y cuentas de clientas
  readonly solicitudesPendientes = signal<SolicitudPendienteAdmin[]>([]);
  readonly loadingSolicitudes = signal(false);

  readonly cuentasWeb = signal<AuthUser[]>([]);
  readonly resettingUserId = signal<number | null>(null);
  readonly resetResult = signal<ResetPasswordResponse | null>(null);
  readonly entregandoId = signal<number | null>(null);

  readonly cuentasWebPorCustomer = computed(() => {
    const map = new Map<number, AuthUser>();
    for (const u of this.cuentasWeb()) {
      if (u.customer_id != null) {
        map.set(u.customer_id, u);
      }
    }
    return map;
  });

  readonly filtro = signal<ClientaFilter>('todas');
  readonly busqueda = signal('');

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
          .map((it) =>
            this.normalizarTexto(
              `${it.product?.nombre || ''} ${it.variant?.nombre_variante || ''}`
            )
          )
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
  readonly pendingVariantProduct = signal<Product | null>(null);

  readonly clientaCoincidente = computed(() => {
    const q = this.normalizarTexto(this.clienteNombre());
    if (!q) return null;
    return this.clientas().find((c) => this.normalizarTexto(c.nombre) === q) || null;
  });

  readonly productosDisponiblesBuscados = computed(() => {
    const q = this.normalizarTexto(this.buscadorProducto());
    const disponibles = [...this.productos()]
      .filter((p) => p.piezas_disponibles > 0)
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' }));
    if (!q) return disponibles.slice(0, 16);
    return disponibles
      .filter((p) => {
        const matchVar = (p.variants || []).some((v) =>
          this.normalizarTexto(v.nombre_variante).includes(q)
        );
        return (
          this.normalizarTexto(p.nombre).includes(q) ||
          this.normalizarTexto(p.presentacion || '').includes(q) ||
          matchVar
        );
      })
      .slice(0, 16);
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
  readonly pendingExtraVariantProduct = signal<Product | null>(null);
  readonly submittingAddItems = signal(false);
  readonly addItemsError = signal<string | null>(null);

  readonly productosParaAgregar = computed(() => {
    const q = this.normalizarTexto(this.addItemsSearch());
    const disponibles = [...this.productos()]
      .filter((p) => p.piezas_disponibles > 0)
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' }));
    if (!q) return disponibles.slice(0, 16);
    return disponibles
      .filter((p) => {
        const matchVar = (p.variants || []).some((v) =>
          this.normalizarTexto(v.nombre_variante).includes(q)
        );
        return (
          this.normalizarTexto(p.nombre).includes(q) ||
          this.normalizarTexto(p.presentacion || '').includes(q) ||
          matchVar
        );
      })
      .slice(0, 16);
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
        this.toast.error('No se pudieron cargar las clientas y pedidos desde la API.');
      },
    });

    this.api.getProductos().subscribe({
      next: (res) => {
        const ordenados = [...res.productos].sort((a, b) =>
          a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' })
        );
        this.productos.set(ordenados);
      },
    });

    this.cargarSolicitudesPendientes();
    this.cargarCuentasWeb();
  }

  cargarSolicitudesPendientes(): void {
    this.loadingSolicitudes.set(true);
    this.apartadosService.getPendientesAdmin().subscribe({
      next: (lista) => {
        this.solicitudesPendientes.set(lista);
        this.loadingSolicitudes.set(false);
      },
      error: () => {
        this.loadingSolicitudes.set(false);
      },
    });
  }

  cargarCuentasWeb(): void {
    this.apartadosService.getCuentasClientesAdmin().subscribe({
      next: (lista) => this.cuentasWeb.set(lista),
      error: () => {},
    });
  }

  getCuentaWeb(customerId: number): AuthUser | undefined {
    return this.cuentasWebPorCustomer().get(customerId);
  }

  getProductImage(prod?: Product | null): string | null {
    return this.api.getImageUrl(prod?.imagen_url);
  }

  getItemImageUrl(imagenUrl: string | null | undefined): string | null {
    return this.api.getImageUrl(imagenUrl);
  }

  isEstadoPendienteActivo(estado: string): boolean {
    return estado === 'Pendiente' || estado === 'APROBADO';
  }

  isEstadoCompletado(estado: string): boolean {
    return estado === 'Liquidado' || estado === 'ENTREGADO';
  }

  isEstadoCancelado(estado: string): boolean {
    return estado === 'Cancelado' || estado === 'CANCELADO';
  }

  etiquetaEstado(estado: string): string {
    switch (estado) {
      case 'PENDIENTE_APROBACION':
        return 'Por aprobar';
      case 'APROBADO':
        return 'Aprobado';
      case 'ENTREGADO':
        return 'Entregado';
      case 'CANCELADO':
        return 'Cancelado';
      default:
        return estado;
    }
  }

  marcarEntregado(orden: Order, event?: Event): void {
    event?.stopPropagation();
    if (this.entregandoId() !== null) return;
    this.entregandoId.set(orden.id);
    this.apartadosService.marcarEntregadoAdmin(orden.id).subscribe({
      next: () => {
        this.entregandoId.set(null);
        this.toast.success(`Pedido #${orden.id} marcado como Entregado.`);
        this.cargarDatos();
      },
      error: (err) => {
        this.entregandoId.set(null);
        this.toast.error(err?.error?.detail || 'No se pudo marcar como entregado.');
      },
    });
  }

  restablecerClaveCliente(cuenta: AuthUser, event?: Event): void {
    event?.stopPropagation();
    if (this.resettingUserId() !== null) return;
    this.resettingUserId.set(cuenta.id);
    this.apartadosService.resetPasswordClienteAdmin(cuenta.id).subscribe({
      next: (resp) => {
        this.resettingUserId.set(null);
        this.resetResult.set(resp);
        this.toast.success(`Clave temporal generada para ${resp.cliente_nombre}.`);
        if (resp.whatsapp_url) {
          window.open(resp.whatsapp_url, '_blank', 'noopener');
        }
      },
      error: (err) => {
        this.resettingUserId.set(null);
        this.toast.error(err?.error?.detail || 'No se pudo restablecer la contraseña.');
      },
    });
  }

  copiarClaveTemporal(clave: string): void {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(clave).then(() => {
        this.toast.success('Contraseña temporal copiada al portapapeles.');
      });
    }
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
    this.pendingVariantProduct.set(null);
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
    this.pendingVariantProduct.set(null);
  }

  seleccionarProductoParaNuevo(prod: Product): void {
    this.orderError.set(null);
    if (prod.variants && prod.variants.length > 0) {
      this.pendingVariantProduct.set(prod);
      return;
    }
    this.pendingVariantProduct.set(null);
    this.agregarAlCarrito(prod, null);
  }

  elegirVarianteParaNuevo(variant: ProductVariant): void {
    const prod = this.pendingVariantProduct();
    if (!prod || variant.piezas_disponibles <= 0) return;
    this.agregarAlCarrito(prod, variant);
  }

  private agregarAlCarrito(prod: Product, variant: ProductVariant | null): void {
    this.orderError.set(null);
    const cartKey = `${prod.id}-${variant ? variant.id : 'none'}`;
    const maxStock = variant ? variant.piezas_disponibles : prod.piezas_disponibles;
    const label = variant ? `${prod.nombre} (${variant.nombre_variante})` : prod.nombre;

    const actual = this.carrito();
    const existente = actual.find((i) => i.cartKey === cartKey);
    if (existente) {
      if (existente.cantidad >= maxStock) {
        this.orderError.set(
          `Stock máximo alcanzado para "${label}" (${maxStock} disponibles).`
        );
        return;
      }
      this.carrito.set(
        actual.map((i) =>
          i.cartKey === cartKey ? { ...i, cantidad: i.cantidad + 1 } : i
        )
      );
    } else {
      if (maxStock <= 0) {
        this.orderError.set(`"${label}" no tiene existencias disponibles.`);
        return;
      }
      this.carrito.set([
        ...actual,
        {
          cartKey,
          product: prod,
          variant,
          maxStock,
          cantidad: 1,
          precio_unitario: prod.precio_publico,
        },
      ]);
    }
  }

  actualizarCantidad(cartKey: string, nuevaCant: number): void {
    const cant = Math.floor(Number(nuevaCant) || 0);
    if (cant <= 0) {
      this.quitarDelCarrito(cartKey);
      return;
    }
    this.carrito.update((items) =>
      items.map((item) => {
        if (item.cartKey !== cartKey) return item;
        const limitada = Math.min(cant, item.maxStock);
        if (cant > item.maxStock) {
          const label = item.variant
            ? `${item.product.nombre} (${item.variant.nombre_variante})`
            : item.product.nombre;
          this.orderError.set(`Solo hay ${item.maxStock} piezas disponibles de "${label}".`);
        }
        return { ...item, cantidad: limitada };
      })
    );
  }

  actualizarPrecioUnitario(cartKey: string, nuevoPrecio: number): void {
    const precio = Math.max(0, Number(nuevoPrecio) || 0);
    this.carrito.update((items) =>
      items.map((item) =>
        item.cartKey === cartKey ? { ...item, precio_unitario: precio } : item
      )
    );
  }

  quitarDelCarrito(cartKey: string): void {
    this.carrito.update((items) => items.filter((i) => i.cartKey !== cartKey));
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
        variant_id: c.variant ? c.variant.id : null,
        cantidad: c.cantidad,
        precio_unitario: c.precio_unitario,
      })),
    };

    this.submittingOrder.set(true);
    this.api.createApartado(payload).subscribe({
      next: (created) => {
        this.submittingOrder.set(false);
        this.showNewOrderModal.set(false);
        this.pendingVariantProduct.set(null);
        this.expandedClientaId.set(created.customer_id);
        this.expandedOrderId.set(created.id);
        this.toast.success(
          created.estado === 'Liquidado'
            ? `Venta de contado #${created.id} registrada para ${nombre} por $${created.total_orden.toFixed(2)}.`
            : `Apartado #${created.id} creado para ${nombre}. Saldo pendiente: $${created.saldo_pendiente.toFixed(2)}.`
        );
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
          this.toast.success(
            res.estado === 'Liquidado'
              ? `¡Pedido #${orden.id} de ${orden.customer?.nombre} liquidado por completo!`
              : `Abono de $${monto.toFixed(2)} registrado. Nuevo saldo: $${res.nuevo_saldo.toFixed(2)}.`
          );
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
        this.toast.success(
          `Pedido #${orden.id} cancelado. Las piezas apartadas regresaron a stock disponible.`
        );
        this.cargarDatos();
      },
      error: (err) => {
        this.cancelling.set(false);
        this.cancelTarget.set(null);
        this.toast.error(err?.error?.detail || 'No se pudo cancelar el apartado.');
      },
    });
  }

  // ---- Modal Agregar Productos a Apartado Existente ----
  abrirModalAgregarProductos(orden: Order, event?: Event): void {
    event?.stopPropagation();
    this.addItemsTarget.set(orden);
    this.addItemsSearch.set('');
    this.addItemsCart.set([]);
    this.pendingExtraVariantProduct.set(null);
    this.addItemsError.set(null);
  }

  cerrarModalAgregarProductos(): void {
    this.addItemsTarget.set(null);
    this.pendingExtraVariantProduct.set(null);
  }

  seleccionarProductoParaExtra(prod: Product): void {
    this.addItemsError.set(null);
    if (prod.variants && prod.variants.length > 0) {
      this.pendingExtraVariantProduct.set(prod);
      return;
    }
    this.pendingExtraVariantProduct.set(null);
    this.agregarProductoExtra(prod, null);
  }

  elegirVarianteParaExtra(variant: ProductVariant): void {
    const prod = this.pendingExtraVariantProduct();
    if (!prod || variant.piezas_disponibles <= 0) return;
    this.agregarProductoExtra(prod, variant);
  }

  private agregarProductoExtra(prod: Product, variant: ProductVariant | null): void {
    this.addItemsError.set(null);
    const cartKey = `${prod.id}-${variant ? variant.id : 'none'}`;
    const maxStock = variant ? variant.piezas_disponibles : prod.piezas_disponibles;
    const label = variant ? `${prod.nombre} (${variant.nombre_variante})` : prod.nombre;

    const actual = this.addItemsCart();
    const existente = actual.find((i) => i.cartKey === cartKey);
    if (existente) {
      if (existente.cantidad >= maxStock) {
        this.addItemsError.set(
          `Stock máximo alcanzado para "${label}" (${maxStock} disponibles).`
        );
        return;
      }
      this.addItemsCart.set(
        actual.map((i) =>
          i.cartKey === cartKey ? { ...i, cantidad: i.cantidad + 1 } : i
        )
      );
    } else {
      if (maxStock <= 0) {
        this.addItemsError.set(`"${label}" no tiene existencias disponibles.`);
        return;
      }
      this.addItemsCart.set([
        ...actual,
        {
          cartKey,
          product: prod,
          variant,
          maxStock,
          cantidad: 1,
          precio_unitario: prod.precio_publico,
        },
      ]);
    }
  }

  actualizarCantidadExtra(cartKey: string, nuevaCant: number): void {
    const cant = Math.floor(Number(nuevaCant) || 0);
    if (cant <= 0) {
      this.quitarProductoExtra(cartKey);
      return;
    }
    this.addItemsCart.update((items) =>
      items.map((item) => {
        if (item.cartKey !== cartKey) return item;
        const limitada = Math.min(cant, item.maxStock);
        if (cant > item.maxStock) {
          const label = item.variant
            ? `${item.product.nombre} (${item.variant.nombre_variante})`
            : item.product.nombre;
          this.addItemsError.set(`Solo hay ${item.maxStock} piezas disponibles de "${label}".`);
        }
        return { ...item, cantidad: limitada };
      })
    );
  }

  actualizarPrecioExtra(cartKey: string, nuevoPrecio: number): void {
    const precio = Math.max(0, Number(nuevoPrecio) || 0);
    this.addItemsCart.update((items) =>
      items.map((item) =>
        item.cartKey === cartKey ? { ...item, precio_unitario: precio } : item
      )
    );
  }

  quitarProductoExtra(cartKey: string): void {
    this.addItemsCart.update((items) => items.filter((i) => i.cartKey !== cartKey));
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
          variant_id: c.variant ? c.variant.id : null,
          cantidad: c.cantidad,
          precio_unitario: c.precio_unitario,
        }))
      )
      .subscribe({
        next: (res) => {
          this.submittingAddItems.set(false);
          this.addItemsTarget.set(null);
          this.pendingExtraVariantProduct.set(null);
          this.toast.success(
            `Se agregaron $${res.monto_agregado.toFixed(2)} al pedido #${orden.id} de ${orden.customer?.nombre}. Nuevo saldo pendiente: $${res.nuevo_saldo.toFixed(2)}.`
          );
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
