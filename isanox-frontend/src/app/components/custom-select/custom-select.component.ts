import {
  Component,
  ElementRef,
  HostListener,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';

export interface CustomSelectOption {
  value: string;
  label: string;
}

@Component({
  selector: 'app-custom-select',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './custom-select.component.html',
  styleUrl: './custom-select.component.css',
})
export class CustomSelectComponent {
  private readonly host = inject(ElementRef<HTMLElement>);

  readonly options = input<CustomSelectOption[]>([]);
  readonly value = input<string>('');
  readonly placeholder = input<string>('Selecciona una opción...');
  readonly emptyText = input<string>('Sin opciones disponibles');
  readonly disabled = input<boolean>(false);
  readonly theme = input<'light' | 'dark'>('light');
  readonly ariaLabel = input<string>('Lista desplegable');

  readonly valueChange = output<string>();

  readonly open = signal(false);

  readonly selectedLabel = computed(() => {
    const val = this.value();
    const match = this.options().find((o) => o.value === val);
    return match ? match.label : '';
  });

  toggle(): void {
    if (this.disabled()) return;
    this.open.update((v) => !v);
  }

  selectOption(opt: CustomSelectOption): void {
    this.valueChange.emit(opt.value);
    this.open.set(false);
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    if (!this.open()) return;
    if (!this.host.nativeElement.contains(event.target as Node)) {
      this.open.set(false);
    }
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.open()) {
      this.open.set(false);
    }
  }
}
