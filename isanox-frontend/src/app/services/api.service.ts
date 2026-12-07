import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import {
  AlcanciaSurtido,
  CustomerWithOrders,
  Expense,
  ExpenseCreate,
  ExpensesResponse,
  ExpenseSummary,
  ExpenseUpdate,
  InventoryResponse,
  Order,
  OrderCreate,
  OrderItemInput,
  OrderStatus,
  PaymentCreate,
  Product,
  ProductCreate,
  ProductUpdate,
  ProductVariant,
  VariantCreate,
  VariantUpdate,
  WeeklyCut,
  WeeklyCutCalculation,
  WeeklyCutCreate,
} from '../models/isanox.models';

@Injectable({
  providedIn: 'root',
})
export class ApiService {
  private readonly http = inject(HttpClient);
  readonly baseUrl = environment.apiUrl;

  getImageUrl(imagenUrl?: string | null): string | null {
    if (!imagenUrl) return null;
    if (imagenUrl.startsWith('http://') || imagenUrl.startsWith('https://')) {
      return imagenUrl;
    }
    return `${this.baseUrl}${imagenUrl.startsWith('/') ? '' : '/'}${imagenUrl}`;
  }

  // 1. Inventario, Fotos y Variantes
  getProductos(): Observable<InventoryResponse> {
    return this.http.get<InventoryResponse>(`${this.baseUrl}/productos`);
  }

  createProducto(data: ProductCreate): Observable<Product> {
    return this.http.post<Product>(`${this.baseUrl}/productos`, data);
  }

  updateProducto(productId: number, data: ProductUpdate): Observable<Product> {
    return this.http.patch<Product>(`${this.baseUrl}/productos/${productId}`, data);
  }

  uploadProductoImagen(
    productId: number,
    file: File
  ): Observable<{ mensaje: string; imagen_url: string; full_url: string; producto: Product }> {
    const formData = new FormData();
    formData.append('file', file);
    return this.http.post<{
      mensaje: string;
      imagen_url: string;
      full_url: string;
      producto: Product;
    }>(`${this.baseUrl}/productos/${productId}/imagen`, formData);
  }

  createVariante(productId: number, data: VariantCreate): Observable<ProductVariant> {
    return this.http.post<ProductVariant>(
      `${this.baseUrl}/productos/${productId}/variantes`,
      data
    );
  }

  updateVariante(variantId: number, data: VariantUpdate): Observable<ProductVariant> {
    return this.http.patch<ProductVariant>(`${this.baseUrl}/variantes/${variantId}`, data);
  }

  deleteVariante(variantId: number): Observable<{ mensaje: string; variant_id: number }> {
    return this.http.delete<{ mensaje: string; variant_id: number }>(
      `${this.baseUrl}/variantes/${variantId}`
    );
  }

  // 2. Apartados y Ventas
  getClientasPedidos(soloPendientes: boolean = false): Observable<CustomerWithOrders[]> {
    let params = new HttpParams();
    if (soloPendientes) {
      params = params.set('solo_pendientes', 'true');
    }
    return this.http.get<CustomerWithOrders[]>(`${this.baseUrl}/clientas-pedidos`, { params });
  }

  getApartados(estado?: OrderStatus): Observable<Order[]> {
    let params = new HttpParams();
    if (estado) {
      params = params.set('estado', estado);
    }
    return this.http.get<Order[]>(`${this.baseUrl}/apartados`, { params });
  }

  createApartado(data: OrderCreate): Observable<Order> {
    return this.http.post<Order>(`${this.baseUrl}/apartados`, data);
  }

  registrarAbono(
    orderId: number,
    data: PaymentCreate
  ): Observable<{ mensaje: string; nuevo_saldo: number; estado: OrderStatus }> {
    return this.http.post<{ mensaje: string; nuevo_saldo: number; estado: OrderStatus }>(
      `${this.baseUrl}/apartados/${orderId}/abonos`,
      data
    );
  }

  cancelarApartado(
    orderId: number
  ): Observable<{ mensaje: string; order_id: number; estado: OrderStatus }> {
    return this.http.post<{ mensaje: string; order_id: number; estado: OrderStatus }>(
      `${this.baseUrl}/apartados/${orderId}/cancelar`,
      {}
    );
  }

  agregarProductosApartado(
    orderId: number,
    items: OrderItemInput[]
  ): Observable<{
    mensaje: string;
    order_id: number;
    monto_agregado: number;
    nuevo_total: number;
    nuevo_saldo: number;
  }> {
    return this.http.post<{
      mensaje: string;
      order_id: number;
      monto_agregado: number;
      nuevo_total: number;
      nuevo_saldo: number;
    }>(`${this.baseUrl}/apartados/${orderId}/items`, { items });
  }

  // 3. Gastos y Materia Prima
  getGastos(): Observable<ExpensesResponse> {
    return this.http.get<ExpensesResponse>(`${this.baseUrl}/gastos`);
  }

  getGastosResumen(): Observable<ExpenseSummary> {
    return this.http.get<ExpenseSummary>(`${this.baseUrl}/gastos/resumen`);
  }

  createGasto(data: ExpenseCreate): Observable<Expense> {
    return this.http.post<Expense>(`${this.baseUrl}/gastos`, data);
  }

  updateGasto(expenseId: number, data: ExpenseUpdate): Observable<Expense> {
    return this.http.patch<Expense>(`${this.baseUrl}/gastos/${expenseId}`, data);
  }

  deleteGasto(expenseId: number): Observable<{ mensaje: string; id: number }> {
    return this.http.delete<{ mensaje: string; id: number }>(
      `${this.baseUrl}/gastos/${expenseId}`
    );
  }

  // 4. Corte Semanal y Alcancía
  calcularCorteSemanal(
    inicioSemana: string,
    finSemana: string,
    etapa: number = 1,
    efectivoInicial: number = 0
  ): Observable<WeeklyCutCalculation> {
    const params = new HttpParams()
      .set('inicio_semana', inicioSemana)
      .set('fin_semana', finSemana)
      .set('etapa', etapa)
      .set('efectivo_inicial', efectivoInicial);
    return this.http.get<WeeklyCutCalculation>(`${this.baseUrl}/corte-semanal/calcular`, {
      params,
    });
  }

  getCortesSemanales(): Observable<WeeklyCut[]> {
    return this.http.get<WeeklyCut[]>(`${this.baseUrl}/cortes-semanales`);
  }

  guardarCorteSemanal(data: WeeklyCutCreate): Observable<WeeklyCut> {
    return this.http.post<WeeklyCut>(`${this.baseUrl}/cortes-semanales`, data);
  }

  getAlcanciaSurtido(): Observable<AlcanciaSurtido> {
    return this.http.get<AlcanciaSurtido>(`${this.baseUrl}/alcancia-surtido`);
  }
}
