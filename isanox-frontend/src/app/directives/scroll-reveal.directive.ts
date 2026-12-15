import {
  Directive,
  ElementRef,
  OnDestroy,
  OnInit,
  inject,
  input,
} from '@angular/core';

@Directive({
  selector: '[appScrollReveal]',
  standalone: true,
})
export class ScrollRevealDirective implements OnInit, OnDestroy {
  private readonly el = inject(ElementRef<HTMLElement>);

  /** Retraso escalonado en milisegundos (ej. por columna) */
  readonly revealDelay = input<number>(0);

  private observer: IntersectionObserver | null = null;
  private clearDelayTimer: ReturnType<typeof setTimeout> | null = null;

  ngOnInit(): void {
    const node = this.el.nativeElement;
    const delay = Math.max(0, Number(this.revealDelay()) || 0);
    node.style.setProperty('--sr-delay', `${delay}ms`);
    node.classList.add('sr-hidden');

    if (typeof IntersectionObserver === 'undefined') {
      this.revealNow(node);
      return;
    }

    this.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            this.revealNow(node);
            this.observer?.disconnect();
            this.observer = null;
            break;
          }
        }
      },
      {
        threshold: 0.12,
        rootMargin: '0px 0px -16px 0px',
      }
    );

    this.observer.observe(node);
  }

  private revealNow(node: HTMLElement): void {
    node.classList.remove('sr-hidden');
    node.classList.add('sr-visible');

    // Limpia el retraso después de entrar para que los hovers posteriores sean instantáneos
    const wait = (Number(this.revealDelay()) || 0) + 600;
    this.clearDelayTimer = setTimeout(() => {
      node.style.setProperty('--sr-delay', '0ms');
      this.clearDelayTimer = null;
    }, wait);
  }

  ngOnDestroy(): void {
    this.observer?.disconnect();
    this.observer = null;
    if (this.clearDelayTimer !== null) {
      clearTimeout(this.clearDelayTimer);
      this.clearDelayTimer = null;
    }
  }
}
