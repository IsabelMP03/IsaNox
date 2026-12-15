export interface QuickColorSwatch {
  nombre: string;
  hex: string;
}

export const PALETA_COLORES_RAPIDA: QuickColorSwatch[] = [
  { nombre: 'Rosa Pastel', hex: '#F7B2C4' },
  { nombre: 'Rosa Fuerte', hex: '#FF2E93' },
  { nombre: 'Morado', hex: '#A865E8' },
  { nombre: 'Azul', hex: '#2998FF' },
  { nombre: 'Verde Menta', hex: '#9BE8C5' },
  { nombre: 'Rojo', hex: '#E63946' },
  { nombre: 'Nude', hex: '#D8A48F' },
  { nombre: 'Café', hex: '#6F4E37' },
  { nombre: 'Negro', hex: '#1A1A1A' },
  { nombre: 'Blanco', hex: '#FFFFFF' },
  { nombre: 'Dorado', hex: '#D4AF37' },
  { nombre: 'Plateado', hex: '#C0C0C0' },
];

const DICCIONARIO_COLORES: [string, string][] = [
  // Compuestos primero (mayor especificidad)
  ['rosa pastel', '#F7B2C4'],
  ['rosa claro', '#F9C6D3'],
  ['rosa bebe', '#F7B2C4'],
  ['rosa palo', '#D896A6'],
  ['rosa viejo', '#C98A9B'],
  ['rosa fuerte', '#FF2E93'],
  ['rosa neon', '#FF1493'],
  ['oro rosa', '#E0A899'],
  ['rose gold', '#E0A899'],
  ['verde menta', '#9BE8C5'],
  ['verde agua', '#7FDBCA'],
  ['verde pastel', '#B7E4C7'],
  ['verde olivo', '#6B8E23'],
  ['verde oscuro', '#1B6B46'],
  ['azul cielo', '#87CEFA'],
  ['azul celeste', '#89CFF0'],
  ['azul pastel', '#A7C7E7'],
  ['azul marino', '#1D3557'],
  ['azul rey', '#1D4ED8'],
  ['rojo vino', '#7A1C2E'],
  ['vino tinto', '#722F37'],
  ['cafe claro', '#A67B5B'],
  ['cafe oscuro', '#4B2E1E'],
  ['morado pastel', '#C8A2E8'],
  ['amarillo pastel', '#FFF1A8'],

  // Colores base
  ['fucsia', '#FF1E8E'],
  ['fiusha', '#FF1E8E'],
  ['magenta', '#E11D74'],
  ['rosa', '#FF2E93'],
  ['pink', '#F472B6'],
  ['lila', '#C084FC'],
  ['lavanda', '#B79CED'],
  ['morado', '#A865E8'],
  ['morada', '#A865E8'],
  ['violeta', '#8B5CF6'],
  ['purpura', '#7E22CE'],
  ['turquesa', '#2DD4BF'],
  ['aqua', '#5EEAD4'],
  ['celeste', '#7DD3FC'],
  ['azul', '#2998FF'],
  ['menta', '#9BE8C5'],
  ['esmeralda', '#10B981'],
  ['verde', '#34D399'],
  ['cereza', '#DC2626'],
  ['guinda', '#7F1D1D'],
  ['vino', '#7A1C2E'],
  ['burgundy', '#800020'],
  ['rojo', '#E63946'],
  ['roja', '#E63946'],
  ['coral', '#FF7F6B'],
  ['salmon', '#FA8072'],
  ['durazno', '#FFCBA4'],
  ['melocoton', '#FFCBA4'],
  ['peach', '#FFCBA4'],
  ['naranja', '#FB923C'],
  ['mandarina', '#F97316'],
  ['amarillo', '#FACC15'],
  ['amarilla', '#FACC15'],
  ['mostaza', '#D97706'],
  ['nude', '#D8A48F'],
  ['beige', '#E6CCB2'],
  ['crema', '#F5E6CA'],
  ['hueso', '#EFE8DC'],
  ['arena', '#DEC3A3'],
  ['terracota', '#C86D51'],
  ['caramelo', '#B87333'],
  ['chocolate', '#5C3A21'],
  ['marron', '#6F4E37'],
  ['cafe', '#6F4E37'],
  ['negro', '#1A1A1A'],
  ['negra', '#1A1A1A'],
  ['black', '#1A1A1A'],
  ['blanco', '#FFFFFF'],
  ['blanca', '#FFFFFF'],
  ['perla', '#F8F4F0'],
  ['marfil', '#FAF5E8'],
  ['gris', '#9CA3AF'],
  ['humo', '#6B7280'],
  ['dorado', '#D4AF37'],
  ['dorada', '#D4AF37'],
  ['oro', '#D4AF37'],
  ['gold', '#D4AF37'],
  ['plateado', '#C0C0C0'],
  ['plateada', '#C0C0C0'],
  ['plata', '#C0C0C0'],
  ['silver', '#C0C0C0'],
  ['bronce', '#B08D57'],
  ['cobre', '#B87333'],
];

const HEX_REGEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

function normalizarNombreColor(texto: string): string {
  return texto
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Devuelve un hex de color válido usando `colorHex` si existe, o infiriéndolo
 * desde el nombre de la variante (ej. "Rosa Pastel", "Morado", "Azul").
 * Devuelve `null` si la variante es un código/modelo numérico sin color (ej. "01", "Tono 02").
 */
export function resolverColorVariante(
  nombreVariante: string,
  colorHex?: string | null
): string | null {
  const limpioHex = (colorHex || '').trim();
  if (HEX_REGEX.test(limpioHex)) {
    return limpioHex;
  }

  const norm = normalizarNombreColor(nombreVariante);
  if (!norm) return null;

  for (const [clave, hex] of DICCIONARIO_COLORES) {
    if (norm.includes(clave)) {
      return hex;
    }
  }
  return null;
}

/**
 * Determina si un color hex es muy claro (para ajustar contraste de borde/icono).
 */
export function esColorClaro(hex?: string | null): boolean {
  if (!hex || !HEX_REGEX.test(hex)) return false;
  let c = hex.slice(1);
  if (c.length === 3) {
    c = c[0] + c[0] + c[1] + c[1] + c[2] + c[2];
  }
  const r = parseInt(c.slice(0, 2), 16);
  const g = parseInt(c.slice(2, 4), 16);
  const b = parseInt(c.slice(4, 6), 16);
  const luminancia = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminancia > 0.78;
}

