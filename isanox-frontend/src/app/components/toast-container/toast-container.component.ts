import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ToastService } from '../../services/toast.service';

@Component({
  selector: 'app-toast-container',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="toast-stack" role="region" aria-label="Notificaciones" aria-live="polite">
      @for (toast of toastService.toasts(); track toast.id) {
        <div
          class="toast-item"
          [class.toast-success]="toast.type === 'success'"
          [class.toast-error]="toast.type === 'error'"
          [class.toast-info]="toast.type === 'info'"
          role="status"
        >
          <span class="toast-icon" aria-hidden="true">
            @if (toast.type === 'success') {
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="20 6 9 17 4 12"></polyline>
              </svg>
            } @else if (toast.type === 'error') {
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="10"></circle>
                <line x1="12" y1="8" x2="12" y2="12"></line>
                <line x1="12" y1="16" x2="12.01" y2="16"></line>
              </svg>
            } @else {
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="10"></circle>
                <line x1="12" y1="16" x2="12" y2="12"></line>
                <line x1="12" y1="8" x2="12.01" y2="8"></line>
              </svg>
            }
          </span>
          <span class="toast-text">{{ toast.text }}</span>
          <button
            type="button"
            class="toast-close"
            (click)="toastService.dismiss(toast.id)"
            aria-label="Cerrar notificación"
          >
            ×
          </button>
        </div>
      }
    </div>
  `,
  styles: [
    `
      .toast-stack {
        position: fixed;
        bottom: 20px;
        right: 20px;
        z-index: 9999;
        display: flex;
        flex-direction: column;
        gap: 10px;
        max-width: 400px;
        pointer-events: none;
      }

      .toast-item {
        pointer-events: auto;
        display: flex;
        align-items: center;
        gap: 11px;
        padding: 13px 15px;
        border-radius: 14px;
        background: var(--color-deep-plum);
        color: var(--color-moonlight-silver);
        border: 1px solid var(--color-cosmic-violet);
        border-left: 4px solid var(--color-soft-lavender);
        box-shadow: 0 14px 32px rgba(42, 32, 54, 0.34);
        font-size: 0.86rem;
        line-height: 1.4;
        animation: toastSlideUp 0.24s cubic-bezier(0.22, 1, 0.36, 1);
      }

      .toast-item.toast-success {
        background: #FFFFFF;
        color: var(--color-deep-plum);
        border-color: var(--color-stardust);
        border-left-color: #059669;
      }

      .toast-item.toast-success .toast-icon {
        color: #059669;
      }

      .toast-item.toast-error {
        background: #FFFFFF;
        color: var(--color-danger-text);
        border-color: var(--color-danger-border);
        border-left-color: #DC2626;
      }

      .toast-item.toast-error .toast-icon {
        color: #DC2626;
      }

      .toast-item.toast-info {
        background: var(--color-deep-plum);
        color: #FFFFFF;
        border-color: var(--color-cosmic-violet);
        border-left-color: var(--color-moon-lavender);
      }

      .toast-item.toast-info .toast-icon {
        color: var(--color-moon-lavender);
      }

      .toast-icon {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
      }

      .toast-text {
        flex: 1;
        font-weight: 500;
      }

      .toast-close {
        background: transparent;
        border: none;
        color: inherit;
        opacity: 0.65;
        font-size: 1.25rem;
        line-height: 1;
        width: 28px;
        height: 28px;
        border-radius: 8px;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        transition: opacity 0.15s ease, background-color 0.15s ease;
      }

      .toast-close:hover {
        opacity: 1;
        background: rgba(165, 146, 188, 0.2);
      }

      @keyframes toastSlideUp {
        from {
          opacity: 0;
          transform: translateY(16px) scale(0.97);
        }
        to {
          opacity: 1;
          transform: translateY(0) scale(1);
        }
      }

      @media (max-width: 768px) {
        .toast-stack {
          left: 16px;
          right: 16px;
          bottom: 16px;
          max-width: none;
        }
      }
    `,
  ],
})
export class ToastContainerComponent {
  readonly toastService = inject(ToastService);
}
