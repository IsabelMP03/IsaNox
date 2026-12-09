import { Injectable, signal } from '@angular/core';

export type ToastType = 'success' | 'error' | 'info';

export interface ToastMessage {
  id: number;
  type: ToastType;
  text: string;
}

@Injectable({
  providedIn: 'root',
})
export class ToastService {
  readonly toasts = signal<ToastMessage[]>([]);

  private nextId = 1;
  private readonly timers = new Map<number, ReturnType<typeof setTimeout>>();

  show(type: ToastType, text: string, durationMs: number = 3500): void {
    const id = this.nextId++;
    this.toasts.update((list) => [...list, { id, type, text }]);

    const timer = setTimeout(() => {
      this.dismiss(id);
    }, durationMs);
    this.timers.set(id, timer);
  }

  success(text: string, durationMs: number = 3500): void {
    this.show('success', text, durationMs);
  }

  error(text: string, durationMs: number = 3500): void {
    this.show('error', text, durationMs);
  }

  info(text: string, durationMs: number = 3500): void {
    this.show('info', text, durationMs);
  }

  dismiss(id: number): void {
    const timer = this.timers.get(id);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(id);
    }
    this.toasts.update((list) => list.filter((t) => t.id !== id));
  }
}
