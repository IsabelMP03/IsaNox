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

interface CalendarDay {
  iso: string;
  day: number;
  inMonth: boolean;
  isToday: boolean;
  isPast: boolean;
  isSelected: boolean;
}

const MESES_LARGO = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

const MESES_CORTO = [
  'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
  'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic',
];

@Component({
  selector: 'app-custom-date-picker',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './custom-date-picker.component.html',
  styleUrl: './custom-date-picker.component.css',
})
export class CustomDatePickerComponent {
  private readonly host = inject(ElementRef<HTMLElement>);

  readonly value = input<string>('');
  readonly placeholder = input<string>('Seleccionar fecha');
  readonly disabled = input<boolean>(false);
  readonly disablePast = input<boolean>(true);
  readonly openUp = input<boolean>(false);
  readonly alignRight = input<boolean>(false);
  readonly theme = input<'dark' | 'light'>('dark');

  readonly valueChange = output<string>();

  readonly weekDays = ['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá', 'Do'];
  readonly open = signal(false);

  private readonly todayDate = this.stripTime(new Date());
  readonly viewYear = signal(this.todayDate.getFullYear());
  readonly viewMonth = signal(this.todayDate.getMonth());

  readonly formattedValue = computed(() => {
    const val = (this.value() || '').trim();
    if (!val) return '';
    const parsed = this.parseIso(val);
    if (!parsed) return val;
    const d = String(parsed.getDate()).padStart(2, '0');
    const m = MESES_CORTO[parsed.getMonth()] || '';
    return `${d} ${m} ${parsed.getFullYear()}`;
  });

  readonly monthLabel = computed(
    () => `${MESES_LARGO[this.viewMonth()]} ${this.viewYear()}`
  );

  readonly daysGrid = computed<CalendarDay[]>(() => {
    const year = this.viewYear();
    const month = this.viewMonth();
    const selectedIso = (this.value() || '').trim();
    const todayIso = this.toIso(this.todayDate);

    const firstOfMonth = new Date(year, month, 1);
    // Lunes = 0 ... Domingo = 6
    const startOffset = (firstOfMonth.getDay() + 6) % 7;
    const gridStart = new Date(year, month, 1 - startOffset);

    const cells: CalendarDay[] = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(
        gridStart.getFullYear(),
        gridStart.getMonth(),
        gridStart.getDate() + i
      );
      const iso = this.toIso(d);
      cells.push({
        iso,
        day: d.getDate(),
        inMonth: d.getMonth() === month,
        isToday: iso === todayIso,
        isPast: d.getTime() < this.todayDate.getTime(),
        isSelected: iso === selectedIso,
      });
    }
    return cells;
  });

  toggle(): void {
    if (this.disabled()) return;
    const next = !this.open();
    if (next) {
      const parsed = this.parseIso(this.value());
      const base = parsed || this.todayDate;
      this.viewYear.set(base.getFullYear());
      this.viewMonth.set(base.getMonth());
    }
    this.open.set(next);
  }

  prevMonth(): void {
    if (this.viewMonth() === 0) {
      this.viewMonth.set(11);
      this.viewYear.update((y) => y - 1);
    } else {
      this.viewMonth.update((m) => m - 1);
    }
  }

  nextMonth(): void {
    if (this.viewMonth() === 11) {
      this.viewMonth.set(0);
      this.viewYear.update((y) => y + 1);
    } else {
      this.viewMonth.update((m) => m + 1);
    }
  }

  selectDay(cell: CalendarDay): void {
    if (this.disablePast() && cell.isPast) return;
    this.valueChange.emit(cell.iso);
    this.open.set(false);
  }

  seleccionarHoy(): void {
    const todayIso = this.toIso(this.todayDate);
    this.viewYear.set(this.todayDate.getFullYear());
    this.viewMonth.set(this.todayDate.getMonth());
    this.valueChange.emit(todayIso);
    this.open.set(false);
  }

  limpiarFecha(): void {
    this.valueChange.emit('');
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

  private stripTime(d: Date): Date {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }

  private toIso(d: Date): string {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  private parseIso(iso?: string | null): Date | null {
    if (!iso) return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
    if (!m) return null;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }
}
