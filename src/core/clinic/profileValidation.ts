import { hasFieldErrors, validateRequiredText } from '../validation/fieldValidation';
import type { FieldErrors } from '../validation/fieldValidation';

export type PractitionerFieldKey = 'fullName';

export type PractitionerFieldErrors = FieldErrors<PractitionerFieldKey>;

export const PRACTITIONER_FULL_NAME_REQUIRED_MESSAGE =
  'Ingresá tu nombre y apellido profesional.';

export function validatePractitionerFullName(value: string): string | null {
  return validateRequiredText(value, PRACTITIONER_FULL_NAME_REQUIRED_MESSAGE);
}

export function validatePractitionerFields(values: {
  fullName: string;
}): PractitionerFieldErrors {
  return {
    fullName: validatePractitionerFullName(values.fullName),
  };
}

export function hasPractitionerFieldErrors(errors: PractitionerFieldErrors): boolean {
  return hasFieldErrors(errors);
}
