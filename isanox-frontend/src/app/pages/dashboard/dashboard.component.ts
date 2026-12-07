import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../services/api.service';
import {
  AlcanciaSurtido,
  WeeklyCut,
  WeeklyCutCalculation,
} from '../../models/isanox.models';

interface DistributionSlice {
  label: string;
  shortLabel: string;
  percent: number;
  amount: number;
  color: string;
  description: string;
  dashArray: string;
  dashOffset: number;
}

interface BarWeekItem {
  key: string;
  label: string;
  rango: string;
  isCurrent: boolean;
  ventas: number;
  ganancia: number;
  invertir: number;
  costo: number;
  gastos: number;
  xCenter: number;
  ventasH: number;
  gananciaH: number;
  invertirH: number;
}

const MESES_CORTOS = [
  'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
  'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic',
];

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.css',
})
export class DashboardComponent implements OnInit {
  private readonly api = inject(ApiService);

  readonly inicioSemana = signal(this.getStartOfCurrentWeek());
  readonly finSemana = signal(this.getEndOfCurrentWeek());
  readonly etapa = signal<1 | 2>(1);
  readonly efectivoInicial = signal<number>(0);

  readonly calculo = signal<WeeklyCutCalculation | null>(null);
  readonly historial = signal<WeeklyCut[]>([]);
  readonly alcancia = signal<AlcanciaSurtido | null>(null);

  readonly loadingCalc = signal(false);
  readonly loadingHistorial = signal(false);
  readonly loadingAlcancia = signal(false);
  readonly savingCut = signal(false);

  // Interacción visual con gráficas y tabla compacta
  readonly hoveredSliceIndex = signal<number | null>(null);
  readonly hoveredWeekKey = signal<string | null>(null);
  readonly expandedCutId = signal<number | null>(null);

  // Modal rápido: Registrar Compra de Mercancía
  readonly showCompraModal = signal(false);
  readonly compraConcepto = signal('');
  readonly compraCantidad = signal('1 surtido');
  readonly compraCosto = signal<number | null>(null);
  readonly compraFecha = signal(this.formatDate(new Date()));
  readonly savingCompra = signal(false);
  readonly compraError = signal<string | null>(null);

  readonly compraSplit = computed(() => {
    const costo = Math.max(0, Number(this.compraCosto()) || 0);
    const disponible = Math.max(0, this.alcancia()?.saldo_disponible_para_surtir ?? 0);
    const desdeAlcancia = Number(Math.min(costo, disponible).toFixed(2));
    const aportacionPersonal = Number(Math.max(0, costo - disponible).toFixed(2));
    return {
      costo,
      disponible,
      desdeAlcancia,
      aportacionPersonal,
      excede: aportacionPersonal > 0,
    };
  });

  readonly feedback = signal<{ type: 'success' | 'error'; text: string } | null>(null);

  // ==========================================================
  // GRÁFICA 1: DONA DE DISTRIBUCIÓN DE GANANCIA DISPONIBLE
  // ==========================================================
  readonly donutRadius = 74;
  readonly donutCircumference = 2 * Math.PI * 74;

  readonly distribucionSlices = computed<DistributionSlice[]>(() => {
    const calc = this.calculo();
    if (!calc) return [];
    const isEtapa1 = calc.etapa_aplicada === 1;
    const fondoKey = isEtapa1
      ? 'Recuperación de inversión (30%)'
      : 'Ahorro del negocio (20%)';
    const fondoAmount = calc.distribucion[fondoKey] ?? 0;

    const raw = [
      {
        label: 'Mi Retiro',
        shortLabel: 'Retiro',
        percent: isEtapa1 ? 35 : 40,
        amount: calc.distribucion.mi_retiro,
        color: '#2A2036',
        description: isEtapa1 ? 'Retiro personal (Etapa 1)' : 'Retiro personal (Etapa 2)',
      },
      {
        label: 'Reinversión',
        shortLabel: 'Reinversión',
        percent: isEtapa1 ? 30 : 35,
        amount: calc.distribucion.reinversion,
        color: '#68557E',
        description: 'Se suma al costo vendido para surtir',
      },
      {
        label: isEtapa1 ? 'Recuperación de Inversión' : 'Ahorro del Negocio',
        shortLabel: isEtapa1 ? 'Recuperación' : 'Ahorro',
        percent: isEtapa1 ? 30 : 20,
        amount: fondoAmount,
        color: '#A592BC',
        description: isEtapa1 ? 'Abono a inversión inicial' : 'Fondo de reserva',
      },
      {
        label: 'Mi Hermana',
        shortLabel: 'Hermana',
        percent: 5,
        amount: calc.distribucion.mi_hermana,
        color: '#C0AFD5',
        description: 'Participación fija de apoyo',
      },
    ];

    const C = this.donutCircumference;
    const gap = 3;
    let offset = 0;

    return raw.map((item) => {
      const arcLen = (item.percent / 100) * C;
      const visibleLen = Math.max(0, arcLen - gap);
      const slice: DistributionSlice = {
        ...item,
        dashArray: `${visibleLen.toFixed(2)} ${(C - visibleLen).toFixed(2)}`,
        dashOffset: -offset,
      };
      offset += arcLen;
      return slice;
    });
  });

  readonly activeSlice = computed<DistributionSlice | null>(() => {
    const idx = this.hoveredSliceIndex();
    const slices = this.distribucionSlices();
    if (idx === null || idx < 0 || idx >= slices.length) return null;
    return slices[idx];
  });

  // ==========================================================
  // GRÁFICA 2: BARRAS COMPARATIVAS POR SEMANA (SVG)
  // ==========================================================
  readonly chartWidth = 540;
  readonly chartHeight = 215;
  readonly plotTop = 18;
  readonly plotBottom = 178;
  readonly plotLeft = 52;
  readonly plotRight = 526;

  readonly weeklyChartData = computed(() => {
    const hist = [...this.historial()]
      .sort((a, b) => a.inicio_semana.localeCompare(b.inicio_semana))
      .slice(-5);

    const rows: Array<{
      key: string;
      label: string;
      rango: string;
      isCurrent: boolean;
      ventas: number;
      ganancia: number;
      invertir: number;
      costo: number;
      gastos: number;
    }> = hist.map((c) => ({
      key: `cut-${c.id}`,
      label: this.formatShortDayMonth(c.inicio_semana),
      rango: `${this.formatShortDayMonth(c.inicio_semana)} – ${this.formatShortDayMonth(c.fin_semana)}`,
      isCurrent: false,
      ventas: c.ventas_cobradas,
      ganancia: c.ganancia_disponible,
      invertir: c.volver_a_invertir_con,
      costo: c.costo_productos_vendidos,
      gastos: c.gastos_negocio,
    }));

    // Añadir semana en curso si no coincide con el último corte guardado
    const calc = this.calculo();
    if (calc) {
      const yaGuardada = hist.some(
        (c) => c.inicio_semana === this.inicioSemana() && c.fin_semana === this.finSemana()
      );
      if (!yaGuardada) {
        rows.push({
          key: 'current',
          label: 'En curso',
          rango: `${this.formatShortDayMonth(this.inicioSemana())} – ${this.formatShortDayMonth(this.finSemana())}`,
          isCurrent: true,
          ventas: calc.ventas_cobradas,
          ganancia: calc.ganancia_disponible,
          invertir: calc.volver_a_invertir_con,
          costo: calc.costo_productos_vendidos,
          gastos: calc.gastos_del_negocio,
        });
      }
    }

    const rawMax = Math.max(
      100,
      ...rows.flatMap((r) => [r.ventas, r.ganancia, r.invertir])
    );
    const step = rawMax <= 300 ? 100 : rawMax <= 1000 ? 200 : 500;
    const maxVal = Math.ceil(rawMax / step) * step;

    const plotH = this.plotBottom - this.plotTop;
    const plotW = this.plotRight - this.plotLeft;
    const count = Math.max(1, rows.length);
    const slotW = plotW / count;

    const bars: BarWeekItem[] = rows.map((r, i) => ({
      ...r,
      xCenter: this.plotLeft + slotW * (i + 0.5),
      ventasH: Math.max(r.ventas > 0 ? 3 : 0, (r.ventas / maxVal) * plotH),
      gananciaH: Math.max(r.ganancia > 0 ? 3 : 0, (r.ganancia / maxVal) * plotH),
      invertirH: Math.max(r.invertir > 0 ? 3 : 0, (r.invertir / maxVal) * plotH),
    }));

    const gridLines = [0, 0.33, 0.66, 1].map((ratio) => {
      const value = Math.round(maxVal * ratio);
      const y = this.plotBottom - plotH * ratio;
      return { value, y };
    });

    return { bars, gridLines, maxVal };
  });

  readonly activeWeekBar = computed<BarWeekItem | null>(() => {
    const key = this.hoveredWeekKey();
    const bars = this.weeklyChartData().bars;
    if (bars.length === 0) return null;
    if (!key) return bars[bars.length - 1];
    return bars.find((b) => b.key === key) || bars[bars.length - 1];
  });

  ngOnInit(): void {
    this.calcular();
    this.cargarHistorial();
    this.cargarAlcancia();
  }

  toggleCutDetail(cutId: number): void {
    this.expandedCutId.update((curr) => (curr === cutId ? null : cutId));
  }

  cargarAlcancia(): void {
    this.loadingAlcancia.set(true);
    this.api.getAlcanciaSurtido().subscribe({
      next: (data) => {
        this.alcancia.set(data);
        this.loadingAlcancia.set(false);
      },
      error: () => {
        this.loadingAlcancia.set(false);
      },
    });
  }

  abrirModalCompra(): void {
    this.compraConcepto.set('');
    this.compraCantidad.set('1 surtido');
    this.compraCosto.set(null);
    this.compraFecha.set(this.formatDate(new Date()));
    this.compraError.set(null);
    this.showCompraModal.set(true);
  }

  cerrarModalCompra(): void {
    this.showCompraModal.set(false);
  }

  registrarCompraMercancia(): void {
    this.compraError.set(null);
    const concepto = this.compraConcepto().trim();
    const costo = Number(this.compraCosto());

    if (!concepto) {
      this.compraError.set('Ingresa el concepto o proveedor de la compra de mercancía.');
      return;
    }
    if (!costo || costo <= 0) {
      this.compraError.set('El monto gastado debe ser mayor a $0.');
      return;
    }

    const split = this.compraSplit();
    this.savingCompra.set(true);
    this.api
      .createGasto({
        concepto,
        cantidad_comprada: this.compraCantidad().trim() || '1 surtido',
        costo_total: split.costo,
        monto_ventas: split.desdeAlcancia,
        monto_aportacion_personal: split.aportacionPersonal,
        categoria: 'Compra de mercancía',
        es_recuperable: split.aportacionPersonal > 0,
        fecha: this.compraFecha() || this.formatDate(new Date()),
      })
      .subscribe({
        next: (gasto) => {
          this.savingCompra.set(false);
          this.showCompraModal.set(false);
          const detalleMsg =
            split.aportacionPersonal > 0
              ? `Se descontaron $${split.desdeAlcancia.toFixed(2)} de la alcancía y $${split.aportacionPersonal.toFixed(2)} se registraron como Aportación Personal (Recuperable) en Gastos.`
              : `Se descontaron $${gasto.costo_total.toFixed(2)} de tu alcancía de surtido.`;
          this.feedback.set({
            type: 'success',
            text: `Compra "${gasto.concepto}" registrada. ${detalleMsg}`,
          });
          this.cargarAlcancia();
        },
        error: (err) => {
          this.savingCompra.set(false);
          this.compraError.set(
            err?.error?.detail || 'No se pudo registrar la compra de mercancía.'
          );
        },
      });
  }

  aplicarRangoRapido(tipo: 'actual' | 'pasada' | 'mes'): void {
    const hoy = new Date();
    if (tipo === 'actual') {
      this.inicioSemana.set(this.getStartOfCurrentWeek());
      this.finSemana.set(this.getEndOfCurrentWeek());
    } else if (tipo === 'pasada') {
      const inicioActual = new Date(this.getStartOfCurrentWeek() + 'T00:00:00');
      inicioActual.setDate(inicioActual.getDate() - 7);
      const finPasada = new Date(inicioActual);
      finPasada.setDate(finPasada.getDate() + 6);
      this.inicioSemana.set(this.formatDate(inicioActual));
      this.finSemana.set(this.formatDate(finPasada));
    } else {
      const primero = new Date(hoy.getFullYear(), hoy.getMonth(), 1);
      const ultimo = new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0);
      this.inicioSemana.set(this.formatDate(primero));
      this.finSemana.set(this.formatDate(ultimo));
    }
    this.calcular();
  }

  seleccionarEtapa(nuevaEtapa: 1 | 2): void {
    this.etapa.set(nuevaEtapa);
    this.calcular();
  }

  calcular(): void {
    if (!this.inicioSemana() || !this.finSemana()) return;
    if (this.inicioSemana() > this.finSemana()) {
      this.feedback.set({
        type: 'error',
        text: 'La fecha de inicio no puede ser mayor que la fecha de fin.',
      });
      return;
    }

    this.loadingCalc.set(true);
    this.feedback.set(null);
    this.api
      .calcularCorteSemanal(
        this.inicioSemana(),
        this.finSemana(),
        this.etapa(),
        Number(this.efectivoInicial()) || 0
      )
      .subscribe({
        next: (res) => {
          this.calculo.set(res);
          this.loadingCalc.set(false);
        },
        error: (err) => {
          this.loadingCalc.set(false);
          this.feedback.set({
            type: 'error',
            text:
              err?.error?.detail ||
              `No se pudo conectar con el servidor IsaNox (${this.api.baseUrl}).`,
          });
        },
      });
  }

  cargarHistorial(): void {
    this.loadingHistorial.set(true);
    this.api.getCortesSemanales().subscribe({
      next: (cortes) => {
        this.historial.set(cortes);
        this.loadingHistorial.set(false);
      },
      error: () => {
        this.loadingHistorial.set(false);
      },
    });
  }

  guardarCorte(): void {
    if (this.savingCut()) return;
    this.savingCut.set(true);
    this.feedback.set(null);

    this.api
      .guardarCorteSemanal({
        inicio_semana: this.inicioSemana(),
        fin_semana: this.finSemana(),
        etapa: this.etapa(),
        efectivo_inicial: Number(this.efectivoInicial()) || 0,
      })
      .subscribe({
        next: () => {
          this.savingCut.set(false);
          this.feedback.set({
            type: 'success',
            text: `Corte semanal (${this.inicioSemana()} al ${this.finSemana()}) guardado y sumado a tu alcancía.`,
          });
          this.cargarHistorial();
          this.cargarAlcancia();
        },
        error: (err) => {
          this.savingCut.set(false);
          this.feedback.set({
            type: 'error',
            text: err?.error?.detail || 'No se pudo guardar el corte semanal.',
          });
        },
      });
  }

  formatShortDayMonth(fechaIso: string): string {
    if (!fechaIso) return '';
    const parts = fechaIso.split('-');
    if (parts.length !== 3) return fechaIso;
    const mes = MESES_CORTOS[Number(parts[1]) - 1] || parts[1];
    return `${parts[2]} ${mes}`;
  }

  private getStartOfCurrentWeek(): string {
    const now = new Date();
    const day = now.getDay();
    const diff = day === 0 ? -6 : 1 - day;
    const monday = new Date(now);
    monday.setDate(now.getDate() + diff);
    return this.formatDate(monday);
  }

  private getEndOfCurrentWeek(): string {
    const start = new Date(this.getStartOfCurrentWeek() + 'T00:00:00');
    start.setDate(start.getDate() + 6);
    return this.formatDate(start);
  }

  private formatDate(d: Date): string {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
}
