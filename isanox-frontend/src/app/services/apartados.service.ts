import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, tap } from 'rxjs';
import { environment } from '../../environments/environment';
import {
  ApartadoClienteCreate,
  ApartadoEntregaUpdate,
  ApartadoPendienteAdminUpdate,
  AprobarApartadoResponse,
  AuthUser,
  Order,
  ResetPasswordResponse,
  SolicitudPendienteAdmin,
} from '../models/isanox.models';

@Injectable({
  providedIn: 'root',
})
export class ApartadosService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = environment.apiUrl;

  /** Contador reactivo global para badges en Sidebar y Panel Admin */
  readonly pendientesCount = signal<number>(0);

  // ---- Endpoints Clienta ----
  crearApartadoCliente(payload: ApartadoClienteCreate): Observable<Order> {
    return this.http.post<Order>(`${this.baseUrl}/api/cliente/apartados`, payload);
  }

  getMisApartados(): Observable<Order[]> {
    return this.http.get<Order[]>(`${this.baseUrl}/api/cliente/apartados`);
  }

  actualizarEntrega(orderId: number, payload: ApartadoEntregaUpdate): Observable<Order> {
    return this.http.patch<Order>(
      `${this.baseUrl}/api/cliente/apartados/${orderId}/entrega`,
      payload
    );
  }

  cancelarSolicitudCliente(
    orderId: number
  ): Observable<{ mensaje: string; order_id: number; estado: string }> {
    return this.http.patch<{ mensaje: string; order_id: number; estado: string }>(
      `${this.baseUrl}/api/cliente/apartados/${orderId}/cancelar`,
      {}
    );
  }

  // ---- Endpoints Admin (Aprobación + Edición + Gestión de Cuentas Web) ----
  getPendientesAdmin(): Observable<SolicitudPendienteAdmin[]> {
    return this.http
      .get<SolicitudPendienteAdmin[]>(`${this.baseUrl}/api/admin/apartados/pendientes`)
      .pipe(tap((lista) => this.pendientesCount.set(lista.length)));
  }

  refreshPendientesCount(): void {
    this.getPendientesAdmin().subscribe({ error: () => {} });
  }

  editarApartadoPendienteAdmin(
    orderId: number,
    payload: ApartadoPendienteAdminUpdate
  ): Observable<SolicitudPendienteAdmin> {
    return this.http.patch<SolicitudPendienteAdmin>(
      `${this.baseUrl}/api/admin/apartados/${orderId}`,
      payload
    );
  }

  aprobarApartadoAdmin(orderId: number): Observable<AprobarApartadoResponse> {
    return this.http.post<AprobarApartadoResponse>(
      `${this.baseUrl}/api/admin/apartados/${orderId}/aprobar`,
      {}
    );
  }

  rechazarApartadoAdmin(
    orderId: number,
    motivo?: string
  ): Observable<{ mensaje: string; order_id: number; estado: string }> {
    return this.http.post<{ mensaje: string; order_id: number; estado: string }>(
      `${this.baseUrl}/api/admin/apartados/${orderId}/rechazar`,
      motivo ? { motivo } : {}
    );
  }

  marcarEntregadoAdmin(
    orderId: number
  ): Observable<{ mensaje: string; order_id: number; estado: string }> {
    return this.http.post<{ mensaje: string; order_id: number; estado: string }>(
      `${this.baseUrl}/api/admin/apartados/${orderId}/entregar`,
      {}
    );
  }

  getCuentasClientesAdmin(): Observable<AuthUser[]> {
    return this.http.get<AuthUser[]>(`${this.baseUrl}/api/admin/clientes`);
  }

  resetPasswordClienteAdmin(userId: number): Observable<ResetPasswordResponse> {
    return this.http.post<ResetPasswordResponse>(
      `${this.baseUrl}/api/admin/clientes/${userId}/reset-password`,
      {}
    );
  }
}
