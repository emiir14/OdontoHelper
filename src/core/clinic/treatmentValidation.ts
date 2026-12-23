import { FDI_TOOTH_ERROR_MESSAGE, normalizeFdiTooth } from '../clinical/fdi';
import {
  hasFieldErrors,
  validateMoneyAmount,
  validateRequiredText,
} from '../validation/fieldValidation';
import type { FieldErrors } from '../validation/fieldValidation';

export type NewTreatmentFieldKey = 'date' | 'toothFdi' | 'procedure' | 'unitPrice';

export type NewTreatmentFieldErrors = FieldErrors<NewTreatmentFieldKey>;

export interface NewTreatmentValidationValues {
  date: string;
  toothFdi: string;
  procedure: string;
  unitPrice: string;
}

export const TREATMENT_DATE_REQUIRED_MESSAGE = 'Ingresá la fecha del tratamiento.';
export const TREATMENT_PROCEDURE_REQUIRED_MESSAGE = 'Seleccioná o ingresá un tratamiento.';
export const TREATMENT_UNIT_PRICE_ERROR_MESSAGE = 'Ingresá un precio válido mayor a 0.';

export function validateTreatmentDate(value: string): string | null {
  return validateRequiredText(value, TREATMENT_DATE_REQUIRED_MESSAGE);
}

export function validateTreatmentTooth(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  return normalizeFdiTooth(trimmed) ? null : FDI_TOOTH_ERROR_MESSAGE;
}

export function validateTreatmentProcedure(value: string): string | null {
  return validateRequiredText(value, TREATMENT_PROCEDURE_REQUIRED_MESSAGE);
}

export function validateTreatmentUnitPrice(value: string): string | null {
  return validateMoneyAmount(value, {
    message: TREATMENT_UNIT_PRICE_ERROR_MESSAGE,
  });
}

export function validateNewTreatmentFields(
  values: NewTreatmentValidationValues
): NewTreatmentFieldErrors {
  return {
    date: validateTreatmentDate(values.date),
    toothFdi: validateTreatmentTooth(values.toothFdi),
    procedure: validateTreatmentProcedure(values.procedure),
    unitPrice: validateTreatmentUnitPrice(values.unitPrice),
  };
}

export function hasNewTreatmentFieldErrors(errors: NewTreatmentFieldErrors): boolean {
  return hasFieldErrors(errors);
}

export type TreatmentCatalogFieldKey = 'name' | 'defaultPrice';

export type TreatmentCatalogFieldErrors = FieldErrors<TreatmentCatalogFieldKey>;

export interface TreatmentCatalogValidationValues {
  name: string;
  defaultPrice: string;
}

export const TREATMENT_CATALOG_NAME_REQUIRED_MESSAGE = 'Ingresá el nombre del tratamiento.';
export const TREATMENT_CATALOG_PRICE_ERROR_MESSAGE = 'Ingresá un precio válido.';

export function validateTreatmentCatalogName(value: string): string | null {
  return validateRequiredText(value, TREATMENT_CATALOG_NAME_REQUIRED_MESSAGE);
}

export function validateTreatmentCatalogPrice(value: string): string | null {
  return validateMoneyAmount(value, {
    allowZero: true,
    message: TREATMENT_CATALOG_PRICE_ERROR_MESSAGE,
  });
}

export function validateTreatmentCatalogFields(
  values: TreatmentCatalogValidationValues
): TreatmentCatalogFieldErrors {
  return {
    name: validateTreatmentCatalogName(values.name),
    defaultPrice: validateTreatmentCatalogPrice(values.defaultPrice),
  };
}

export function hasTreatmentCatalogFieldErrors(errors: TreatmentCatalogFieldErrors): boolean {
  return hasFieldErrors(errors);
}
