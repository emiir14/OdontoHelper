import { validateOptionalFdiTooth } from '../clinical/fdiValidation';
import { hasFieldErrors, validateRequiredText } from '../validation/fieldValidation';
import type { FieldErrors } from '../validation/fieldValidation';

export type EvolutionFieldKey = 'date' | 'toothFdi' | 'procedure' | 'description';

export type EvolutionFieldErrors = FieldErrors<EvolutionFieldKey>;

export interface EvolutionValidationValues {
  date: string;
  toothFdi: string;
  procedure: string;
  description: string;
}

export const EVOLUTION_DATE_REQUIRED_MESSAGE = 'Ingresá la fecha de la evolución.';
export const EVOLUTION_PROCEDURE_REQUIRED_MESSAGE = 'Completá la prestación de la evolución.';
export const EVOLUTION_DESCRIPTION_REQUIRED_MESSAGE =
  'Completá el detalle de la evolución clínica.';

export function validateEvolutionDate(value: string): string | null {
  return validateRequiredText(value, EVOLUTION_DATE_REQUIRED_MESSAGE);
}

export function validateEvolutionTooth(value: string): string | null {
  return validateOptionalFdiTooth(value);
}

export function validateEvolutionProcedure(value: string): string | null {
  return validateRequiredText(value, EVOLUTION_PROCEDURE_REQUIRED_MESSAGE);
}

export function validateEvolutionDescription(value: string): string | null {
  return validateRequiredText(value, EVOLUTION_DESCRIPTION_REQUIRED_MESSAGE);
}

export function validateEvolutionFields(
  values: EvolutionValidationValues
): EvolutionFieldErrors {
  return {
    date: validateEvolutionDate(values.date),
    toothFdi: validateEvolutionTooth(values.toothFdi),
    procedure: validateEvolutionProcedure(values.procedure),
    description: validateEvolutionDescription(values.description),
  };
}

export function hasEvolutionFieldErrors(errors: EvolutionFieldErrors): boolean {
  return hasFieldErrors(errors);
}
