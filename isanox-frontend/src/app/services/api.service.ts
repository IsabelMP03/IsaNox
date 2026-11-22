import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import {
  AlcanciaSurtido,
  CustomerWithOrders,
  Expense,
  ExpenseCreate,
  InventoryResponse,
  Order,
  OrderCreate,
  OrderItemInput,
  OrderStatus,
  PaymentCreate,
  Product,
  ProductCreate,
  ProductUpdate,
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

  // 1. Inventario
  getProductos(): Observable<InventoryResponse> {
    return this.http.get<InventoryResponse>(`${this.baseUrl}/productos`);
  }

  createProducto(data: ProductCreate): Observable<Product> {
    return this.http.post<Product>(`${this.baseUrl}/productos`, data);
  }

  updateProducto(productId: number, data: ProductUpdate): Observable<Product> {
    return this.http.patch<Product>(`${this.baseUrl}/productos/${productId}`, data);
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
  getGastos(): Observable<Expense[]> {
    return this.http.get<Expense[]>(`${this.baseUrl}/gastos`);
  }

  createGasto(data: ExpenseCreate): Observable<Expense> {
    return this.http.post<Expense>(`${this.baseUrl}/gastos`, data);
  }

  // 4. Corte Semanal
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
