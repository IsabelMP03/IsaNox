import { SolicitudPendienteAdmin } from '../models/isanox.models';

const MESES_ES = [
  'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
  'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic',
];

/**
 * Normaliza un número telefónico mexicano a formato WhatsApp (521 + 10 dígitos).
 */
export function normalizarTelefonoWhatsApp(telefono?: string | null): string | null {
  if (!telefono) return null;
  const digitos = telefono.replace(/\D/g, '');
  if (digitos.length === 10) {
    return `521${digitos}`;
  }
  if (digitos.length === 12 && digitos.startsWith('52')) {
    return `521${digitos.slice(2)}`;
  }
  if (digitos.length === 13 && digitos.startsWith('521')) {
    return digitos;
  }
  return digitos.length >= 10 ? digitos : null;
}

/**
 * Formatea una fecha ISO (YYYY-MM-DD) a formato amigable (ej. "15 Dic 2026").
 */
export function formatearFechaEntrega(fechaIso?: string | null): string {
  if (!fechaIso) return '';
  const partes = fechaIso.split('-');
  if (partes.length !== 3) return fechaIso;
  const mesIdx = Number(partes[1]) - 1;
  const mes = MESES_ES[mesIdx] || partes[1];
  return `${partes[2]} ${mes} ${partes[0]}`;
}

/**
 * Construye el mensaje formateado con secuencias Unicode explícitas de emojis,
 * lista de productos con tono/color, total y datos de entrega.
 */
export function construirMensajeAprobacionWhatsApp(solicitud: SolicitudPendienteAdmin): string {
  const nombreCliente = solicitud.cliente?.nombre?.trim() || 'Clienta';

  const lineasProductos = solicitud.items.map((item) => {
    const varianteTxt = item.nombre_variante ? ` (Tono/Color: ${item.nombre_variante})` : '';
    const subtotalTxt = item.subtotal.toFixed(2);
    return `\u2022 ${item.cantidad}x ${item.producto_nombre}${varianteTxt} - $${subtotalTxt}`;
  });

  let lineaEntrega =
    '\u{1F4CD} *Entrega:* Por confirmar (av\u00edsanos qu\u00e9 d\u00eda y punto de entrega te queda mejor).';
  if (!solicitud.entrega_por_confirmar && (solicitud.fecha_entrega || solicitud.lugar_entrega)) {
    const detalles: string[] = [];
    if (solicitud.fecha_entrega) {
      detalles.push(`\u{1F4C5} Fecha: ${formatearFechaEntrega(solicitud.fecha_entrega)}`);
    }
    if (solicitud.lugar_entrega) {
      detalles.push(`\u{1F4CD} Lugar: ${solicitud.lugar_entrega}`);
    }
    lineaEntrega = detalles.join(' \u00b7 ');
  }

  return [
    `\u00a1Hola *${nombreCliente}*! \u{1F49C}\u2728`,
    '',
    `Tu apartado *#${solicitud.id}* en *ISANOX Beauty* ha sido *APROBADO* y tus productos ya est\u00e1n apartados para ti \u{1F6CD}\uFE0F`,
    '',
    ...lineasProductos,
    '',
    `\u{1F4B0} *Total:* $${solicitud.total_orden.toFixed(2)}`,
    lineaEntrega,
    '',
    '\u00a1Gracias por tu preferencia en *ISANOX Beauty*! \u{1F49C}',
  ].join('\n');
}

/**
 * Genera el enlace oficial de WhatsApp (api.whatsapp.com/send) usando encodeURIComponent
 * para preservar UTF-8 y emojis en WhatsApp Web y móvil.
 */
export function construirUrlWhatsApp(
  telefono: string | null | undefined,
  mensaje: string
): string {
  const telWa = normalizarTelefonoWhatsApp(telefono);
  const textoCodificado = encodeURIComponent(mensaje);
  return telWa
    ? `https://api.whatsapp.com/send?phone=${telWa}&text=${textoCodificado}`
    : `https://api.whatsapp.com/send?text=${textoCodificado}`;
}

/**
 * Helper directo: construye la URL lista para window.open(url, '_blank')
 * a partir de una SolicitudPendienteAdmin aprobada (fallback si backend no envió teléfono).
 */
export function construirUrlAprobacionWhatsApp(solicitud: SolicitudPendienteAdmin): string {
  const mensaje = construirMensajeAprobacionWhatsApp(solicitud);
  return construirUrlWhatsApp(solicitud.cliente?.telefono, mensaje);
}
