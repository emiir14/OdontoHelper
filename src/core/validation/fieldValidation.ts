export type FieldErrors<K extends string> = Partial<Record<K, string | null>>;

export function validateRequiredText(value: string, emptyMessage: string): string | null {
  return value.trim().length === 0 ? emptyMessage : null;
}

export function validateMinLength(
  value: string,
  minLength: number,
  message: string
): string | null {
  return value.length < minLength ? message : null;
}

export function validateMoneyAmount(
  value: string | number,
  options: { allowZero?: boolean; message: string }
): string | null {
  const raw = typeof value === 'string' ? value.trim() : String(value);
  if (raw === '') return options.message;
  const numeric = Number(raw);
  if (!Number.isFinite(numeric)) return options.message;
  if (options.allowZero ? numeric < 0 : numeric <= 0) return options.message;
  return null;
}

export function hasFieldErrors<K extends string>(errors: FieldErrors<K>): boolean {
  return Object.values(errors).some(Boolean);
}
