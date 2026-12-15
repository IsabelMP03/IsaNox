import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { BehaviorSubject, Observable, tap } from 'rxjs';
import { environment } from '../../environments/environment';
import { AuthUser, LoginResponse } from '../models/isanox.models';

const TOKEN_STORAGE_KEY = 'isanox_access_token';
const USER_STORAGE_KEY = 'isanox_auth_user';

@Injectable({
  providedIn: 'root',
})
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly baseUrl = environment.apiUrl;

  private readonly tokenSignal = signal<string | null>(this.readStoredToken());
  readonly currentUser = signal<AuthUser | null>(this.readStoredUser());
  private readonly currentUserSubject = new BehaviorSubject<AuthUser | null>(
    this.currentUser()
  );
  readonly currentUser$ = this.currentUserSubject.asObservable();

  readonly isAuthenticated = computed(() => !!this.tokenSignal());
  readonly isAdmin = computed(() => {
    const u = this.currentUser();
    return !!this.tokenSignal() && (u?.role === 'admin' || u?.rol === 'admin');
  });
  readonly isCliente = computed(() => {
    const u = this.currentUser();
    return !!this.tokenSignal() && (u?.role === 'cliente' || u?.rol === 'cliente');
  });

  // Control global del modal rápido de Auth Cliente desde cualquier vista de tienda
  readonly authModalOpen = signal(false);
  readonly authModalTab = signal<'login' | 'register'>('login');
  private pendingSuccessCallback: (() => void) | null = null;

  openAuthModal(tab: 'login' | 'register' = 'login', onSuccess?: () => void): void {
    this.authModalTab.set(tab);
    this.pendingSuccessCallback = onSuccess ?? null;
    this.authModalOpen.set(true);
  }

  closeAuthModal(clearCallback: boolean = true): void {
    this.authModalOpen.set(false);
    if (clearCallback) {
      this.pendingSuccessCallback = null;
    }
  }

  runPendingAuthCallback(): void {
    const cb = this.pendingSuccessCallback;
    this.pendingSuccessCallback = null;
    this.authModalOpen.set(false);
    if (cb) {
      cb();
    }
  }

  getToken(): string | null {
    return this.tokenSignal();
  }

  /** Login de Administrador (username + password) */
  login(username: string, password: string): Observable<LoginResponse> {
    return this.http
      .post<LoginResponse>(`${this.baseUrl}/auth/login`, { username, password })
      .pipe(tap((res) => this.persistSession(res)));
  }

  /** Login de Clienta (teléfono de 10 dígitos + password) */
  loginCliente(telefono: string, password: string): Observable<LoginResponse> {
    return this.http
      .post<LoginResponse>(`${this.baseUrl}/api/auth/cliente/login`, {
        telefono: telefono.trim(),
        password,
      })
      .pipe(tap((res) => this.persistSession(res)));
  }

  /** Registro de Clienta nueva (o unificada por teléfono) */
  registerCliente(
    nombre: string,
    telefono: string,
    password: string
  ): Observable<LoginResponse> {
    return this.http
      .post<LoginResponse>(`${this.baseUrl}/api/auth/cliente/register`, {
        nombre: nombre.trim(),
        telefono: telefono.trim(),
        password,
      })
      .pipe(tap((res) => this.persistSession(res)));
  }

  /** Login inteligente: 10 dígitos -> clienta; letras -> admin */
  loginInteligente(identificador: string, password: string): Observable<LoginResponse> {
    const clean = identificador.trim();
    if (/^\d{10}$/.test(clean)) {
      return this.loginCliente(clean, password);
    }
    return this.login(clean, password);
  }

  cambiarPasswordCliente(nueva_password: string): Observable<{ mensaje: string }> {
    return this.http.patch<{ mensaje: string }>(
      `${this.baseUrl}/api/cliente/cambiar-password`,
      { nueva_password }
    );
  }

  refreshMe(): Observable<AuthUser> {
    return this.http.get<AuthUser>(`${this.baseUrl}/auth/me`).pipe(
      tap((user) => {
        const normalized = this.normalizeUser(user);
        localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(normalized));
        this.currentUser.set(normalized);
        this.currentUserSubject.next(normalized);
      })
    );
  }

  logout(redirectTarget: '/login' | '/tienda' | null = '/tienda'): void {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    localStorage.removeItem(USER_STORAGE_KEY);
    this.tokenSignal.set(null);
    this.currentUser.set(null);
    this.currentUserSubject.next(null);
    if (redirectTarget) {
      this.router.navigate([redirectTarget]);
    }
  }

  private persistSession(res: LoginResponse): void {
    const normalized = this.normalizeUser(res.user);
    localStorage.setItem(TOKEN_STORAGE_KEY, res.access_token);
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(normalized));
    this.tokenSignal.set(res.access_token);
    this.currentUser.set(normalized);
    this.currentUserSubject.next(normalized);
  }

  private normalizeUser(user: AuthUser): AuthUser {
    const role = user.role || user.rol || 'cliente';
    return {
      ...user,
      rol: role,
      role,
    };
  }

  private readStoredToken(): string | null {
    try {
      return localStorage.getItem(TOKEN_STORAGE_KEY);
    } catch {
      return null;
    }
  }

  private readStoredUser(): AuthUser | null {
    try {
      const raw = localStorage.getItem(USER_STORAGE_KEY);
      return raw ? this.normalizeUser(JSON.parse(raw) as AuthUser) : null;
    } catch {
      return null;
    }
  }
}
