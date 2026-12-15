export const FDI_TOOTH_ERROR_MESSAGE =
  'Pieza FDI inválida. Usá el formato 1.6 a 4.8 (permanentes) o 5.1 a 8.5 (primarios), por ejemplo 1.6 o 16.';

/**
 * Normaliza una pieza FDI escrita con o sin punto (p. ej. "1.6", "16", "1,6")
 * al formato canónico "X.Y". Devuelve null si el valor está vacío o es inválido.
 */
export function normalizeFdiTooth(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const match = /^([1-8])[.,]?([0-9])$/.exec(trimmed);
  if (!match) return null;
  const quadrant = Number(match[1]);
  const tooth = Number(match[2]);

  if (quadrant >= 1 && quadrant <= 4) {
    if (tooth < 1 || tooth > 8) return null;
  } else if (quadrant >= 5 && quadrant <= 8) {
    if (tooth < 1 || tooth > 5) return null;
  } else {
    return null;
  }

  return `${quadrant}.${tooth}`;
}

export function isValidFdiTooth(raw?: string | null): boolean {
  return normalizeFdiTooth(raw) !== null;
}
