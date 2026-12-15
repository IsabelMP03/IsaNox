export type OrderStatus =
  | 'Pendiente'
  | 'Liquidado'
  | 'Cancelado'
  | 'PENDIENTE_APROBACION'
  | 'APROBADO'
  | 'ENTREGADO'
  | 'CANCELADO';

export type ExpenseCategory =
  | 'Materiales de entrega'
  | 'Publicidad y herramientas digitales'
  | 'Gasto operativo diario'
  | 'Compra de mercancía';

export const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'Materiales de entrega',
  'Publicidad y herramientas digitales',
  'Gasto operativo diario',
  'Compra de mercancía',
];

export interface AuthUser {
  id: number;
  nombre: string;
  username: string | null;
  telefono: string | null;
  rol: 'admin' | 'cliente' | string;
  role: 'admin' | 'cliente' | string;
  customer_id: number | null;
  activo: boolean;
}

export interface LoginResponse {
  access_token: string;
  token_type: string;
  user: AuthUser;
}

export interface CatalogoVariante {
  id: number;
  nombre_variante: string;
  color_hex: string | null;
  imagen_url: string | null;
  stock: number;
}

export interface CatalogoProducto {
  id: number;
  nombre: string;
  descripcion: string | null;
  categoria: string | null;
  subcategoria: string | null;
  precio_venta: number;
  imagen_url: string | null;
  stock_total: number;
  variantes: CatalogoVariante[];
}

export interface CarritoItem {
  cartKey: string;
  product_id: number;
  nombre: string;
  imagen_url: string | null;
  precio_venta: number;
  variant_id: number | null;
  nombre_variante: string | null;
  color_hex: string | null;
  cantidad: number;
  stock_maximo: number;
}

export interface ApartadoClienteCreate {
  items: { product_id: number; variant_id: number | null; cantidad: number }[];
  fecha_entrega?: string | null;
  lugar_entrega?: string | null;
  entrega_por_confirmar: boolean;
  observaciones?: string | null;
}

export interface ApartadoEntregaUpdate {
  fecha_entrega?: string | null;
  lugar_entrega?: string | null;
  entrega_por_confirmar: boolean;
}

export interface ApartadoPendienteAdminUpdate {
  items: { product_id: number; variant_id: number | null; cantidad: number }[];
  fecha_entrega?: string | null;
  lugar_entrega?: string | null;
  entrega_por_confirmar?: boolean;
  observaciones?: string | null;
}

export interface SolicitudPendienteItem {
  id: number;
  product_id: number;
  producto_nombre: string;
  imagen_url: string | null;
  variant_id: number | null;
  nombre_variante: string | null;
  color_hex: string | null;
  cantidad: number;
  precio_unitario: number;
  subtotal: number;
  stock_actual: number;
  stock_suficiente: boolean;
}

export interface SolicitudPendienteAdmin {
  id: number;
  fecha_creacion: string;
  estado: string;
  origen: string;
  total_orden: number;
  fecha_entrega: string | null;
  lugar_entrega: string | null;
  entrega_por_confirmar: boolean;
  observaciones: string | null;
  todo_con_stock: boolean;
  cliente: {
    id: number;
    nombre: string;
    telefono: string | null;
  } | null;
  items: SolicitudPendienteItem[];
}

export interface AprobarApartadoResponse {
  mensaje: string;
  order_id: number;
  estado: string;
  cliente_nombre: string;
  cliente_telefono: string | null;
  whatsapp_url: string | null;
  whatsapp_texto: string;
}

export interface ResetPasswordResponse {
  mensaje: string;
  user_id: number;
  cliente_nombre: string;
  cliente_telefono: string | null;
  password_temporal: string;
  whatsapp_url: string | null;
  whatsapp_texto: string;
}

export interface ProductVariant {
  id: number;
  product_id: number;
  nombre_variante: string;
  color_hex?: string | null;
  imagen_url: string | null;
  piezas_disponibles: number;
  piezas_apartadas: number;
  piezas_vendidas: number;
}

export interface VariantCreate {
  nombre_variante: string;
  piezas_disponibles: number;
  color_hex?: string | null;
  imagen_url?: string | null;
}

export interface VariantUpdate {
  nombre_variante?: string;
  piezas_disponibles?: number;
  color_hex?: string | null;
  imagen_url?: string | null;
}

export interface Product {
  id: number;
  nombre: string;
  descripcion?: string | null;
  categoria?: string | null;
  subcategoria?: string | null;
  precio_publico: number;
  presentacion: string | null;
  presentacion_compra?: string | null;
  piezas_por_paquete: number;
  precio_paquete: number;
  costo_por_pieza: number;
  imagen_url: string | null;
  piezas_disponibles: number;
  piezas_apartadas: number;
  piezas_vendidas: number;
  variants?: ProductVariant[];
}

export interface InventorySummary {
  total_productos: number;
  piezas_disponibles: number;
  piezas_apartadas: number;
  piezas_vendidas: number;
  costo_existencias: number;
  valor_potencial_venta: number;
  ganancia_potencial: number;
}

export interface InventoryResponse {
  resumen: InventorySummary;
  productos: Product[];
}

export interface ProductCreate {
  nombre: string;
  descripcion?: string | null;
  categoria?: string | null;
  subcategoria?: string | null;
  precio_publico: number;
  presentacion?: string;
  presentacion_compra?: string | null;
  piezas_por_paquete: number;
  precio_paquete: number;
  piezas_disponibles: number;
  piezas_vendidas?: number;
  variantes?: VariantCreate[];
}

export interface ProductUpdate {
  nombre?: string;
  descripcion?: string | null;
  categoria?: string | null;
  subcategoria?: string | null;
  precio_publico?: number;
  presentacion?: string;
  presentacion_compra?: string | null;
  piezas_por_paquete?: number;
  precio_paquete?: number;
  piezas_disponibles?: number;
}

export interface Customer {
  id: number;
  nombre: string;
  telefono: string | null;
  notas: string | null;
}

export interface CustomerWithOrders {
  id: number;
  nombre: string;
  telefono: string | null;
  saldo_pendiente_total: number;
  total_historico_comprado: number;
  pedidos_pendientes_count: number;
  pedidos_liquidados_count: number;
  pedidos_cancelados_count: number;
  pedidos: Order[];
}

export interface OrderItem {
  id: number;
  order_id: number;
  product_id: number;
  variant_id: number | null;
  cantidad: number;
  precio_unitario: number;
  costo_pieza: number;
  subtotal: number;
  costo_subtotal: number;
  ganancia_bruta: number;
  product?: Product;
  variant?: ProductVariant | null;
}

export interface Payment {
  id: number;
  order_id: number;
  fecha: string;
  monto: number;
  notas: string | null;
}

export interface Order {
  id: number;
  customer_id: number;
  fecha_creacion: string;
  fecha_limite: string | null;
  estado: OrderStatus;
  total_orden: number;
  costo_total: number;
  total_pagado: number;
  saldo_pendiente: number;
  observaciones: string | null;
  fecha_entrega?: string | null;
  lugar_entrega?: string | null;
  entrega_por_confirmar?: boolean;
  origen?: string;
  customer?: Customer;
  items: OrderItem[];
  payments: Payment[];
}

export interface OrderItemInput {
  product_id: number;
  variant_id?: number | null;
  cantidad: number;
  precio_unitario?: number;
}

export interface OrderCreate {
  cliente_nombre: string;
  telefono?: string | null;
  fecha_creacion?: string | null;
  fecha_limite?: string | null;
  anticipo: number;
  observaciones?: string | null;
  items: OrderItemInput[];
}

export interface PaymentCreate {
  monto: number;
  fecha?: string | null;
  notas?: string | null;
}

export interface Expense {
  id: number;
  fecha: string;
  concepto: string;
  cantidad_comprada: string | null;
  costo_total: number;
  monto_ventas: number;
  monto_aportacion_personal: number;
  categoria: ExpenseCategory;
  es_recuperable: boolean;
}

export interface ExpenseSummary {
  total_aportacion_personal: number;
  total_recuperado_cortes: number;
  falta_por_recuperar: number;
  porcentaje_recuperado: number;
  total_inversion_mercancia: number;
  mercancia_desde_ventas: number;
  mercancia_aportacion_personal: number;
  total_gastos_operativos: number;
  total_general: number;
  cantidad_movimientos: number;
}

export interface ExpensesResponse {
  resumen: ExpenseSummary;
  gastos: Expense[];
}

export interface ExpenseCreate {
  concepto: string;
  cantidad_comprada?: string;
  costo_total?: number;
  monto_ventas?: number;
  monto_aportacion_personal?: number;
  categoria: ExpenseCategory;
  es_recuperable: boolean;
  fecha?: string | null;
}

export interface ExpenseUpdate {
  concepto?: string;
  cantidad_comprada?: string;
  costo_total?: number;
  monto_ventas?: number;
  monto_aportacion_personal?: number;
  categoria?: ExpenseCategory;
  es_recuperable?: boolean;
  fecha?: string | null;
}

export interface WeeklyCutCalculation {
  rango: string;
  etapa_aplicada: number;
  efectivo_inicial_caja: number;
  ventas_cobradas: number;
  costo_productos_vendidos: number;
  gastos_del_negocio: number;
  ganancia_disponible: number;
  distribucion: {
    mi_retiro: number;
    mi_hermana: number;
    reinversion: number;
    [fondoKey: string]: number;
  };
  volver_a_invertir_con: number;
}

export interface WeeklyCut {
  id: number;
  inicio_semana: string;
  fin_semana: string;
  etapa: number;
  efectivo_inicial: number;
  ventas_cobradas: number;
  costo_productos_vendidos: number;
  gastos_negocio: number;
  ganancia_disponible: number;
  monto_mi_retiro: number;
  monto_hermana: number;
  monto_reinversion: number;
  monto_recuperacion_o_ahorro: number;
  volver_a_invertir_con: number;
}

export interface WeeklyCutCreate {
  inicio_semana: string;
  fin_semana: string;
  etapa: number;
  efectivo_inicial: number;
}

export interface AlcanciaSurtido {
  fecha_inicio_alcancia?: string;
  total_acumulado_historico: number;
  total_gastado_mercancia: number;
  saldo_disponible_para_surtir: number;
  cortes_contabilizados?: number;
  compras_contabilizadas?: number;
}
