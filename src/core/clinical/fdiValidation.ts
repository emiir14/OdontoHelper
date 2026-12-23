import { FDI_TOOTH_ERROR_MESSAGE, normalizeFdiTooth } from './fdi';

/** Valida una pieza FDI opcional: vacío es válido, texto inválido devuelve el error estándar. */
export function validateOptionalFdiTooth(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  return normalizeFdiTooth(trimmed) ? null : FDI_TOOTH_ERROR_MESSAGE;
}
