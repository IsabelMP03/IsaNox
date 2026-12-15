import { Injectable, NgZone, OnDestroy, effect, inject } from '@angular/core';
import { AuthService } from './auth.service';
import { CarritoService } from './carrito.service';
import { ToastService } from './toast.service';

const INACTIVITY_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutos (600,000 ms)
const ACTIVITY_THROTTLE_MS = 1000;
const ACTIVITY_EVENTS: readonly (keyof WindowEventMap)[] = [
  'mousemove',
  'mousedown',
  'keydown',
  'touchstart',
  'scroll',
  'click',
];

@Injectable({
  providedIn: 'root',
})
export class InactivityService implements OnDestroy {
  private readonly auth = inject(AuthService);
  private readonly carrito = inject(CarritoService);
  private readonly toast = inject(ToastService);
  private readonly ngZone = inject(NgZone);

  private timeoutId: ReturnType<typeof setTimeout> | null = null;
  private listening = false;
  private initialized = false;
  private lastResetAt = 0;

  private readonly onActivity = (): void => {
    const now = Date.now();
    if (now - this.lastResetAt < ACTIVITY_THROTTLE_MS) {
      return;
    }
    this.lastResetAt = now;
    this.scheduleLogout();
  };

  /**
   * Inicializa el monitoreo reactivo de inactividad para cualquier usuario autenticado
   * (roles `admin` y `cliente`). Detiene automáticamente el temporizador al cerrar sesión.
   */
  init(): void {
    if (this.initialized) return;
    this.initialized = true;

    effect(() => {
      const user = this.auth.currentUser();
      const authenticated = this.auth.isAuthenticated();
      if (authenticated && user) {
        this.start();
      } else {
        this.stop();
      }
    });
  }

  start(): void {
    if (this.listening) {
      this.scheduleLogout();
      return;
    }

    this.listening = true;
    this.lastResetAt = Date.now();

    this.ngZone.runOutsideAngular(() => {
      for (const evt of ACTIVITY_EVENTS) {
        window.addEventListener(evt, this.onActivity, { passive: true });
      }
      this.scheduleLogout();
    });
  }

  stop(): void {
    if (this.timeoutId !== null) {
      clearTimeout(this.timeoutId);
      this.timeoutId = null;
    }

    if (this.listening) {
      this.listening = false;
      for (const evt of ACTIVITY_EVENTS) {
        window.removeEventListener(evt, this.onActivity);
      }
    }
  }

  private scheduleLogout(): void {
    if (this.timeoutId !== null) {
      clearTimeout(this.timeoutId);
    }

    this.timeoutId = setTimeout(() => {
      this.ngZone.run(() => {
        if (!this.auth.isAuthenticated()) {
          this.stop();
          return;
        }
        this.stop();
        this.carrito.cerrarDrawer();
        this.auth.logout('/login');
        this.toast.info('Tu sesión se cerró por inactividad (10 min).');
      });
    }, INACTIVITY_TIMEOUT_MS);
  }

  ngOnDestroy(): void {
    this.stop();
  }
}
