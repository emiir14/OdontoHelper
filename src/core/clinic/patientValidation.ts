import { hasFieldErrors, validateRequiredText } from '../validation/fieldValidation';
import type { FieldErrors } from '../validation/fieldValidation';

export type PatientFieldKey = 'fullName';

export type PatientFieldErrors = FieldErrors<PatientFieldKey>;

export interface PatientValidationValues {
  fullName: string;
}

export const PATIENT_FULL_NAME_REQUIRED_MESSAGE = 'El nombre completo del paciente es obligatorio.';

export function validatePatientFullName(value: string): string | null {
  return validateRequiredText(value, PATIENT_FULL_NAME_REQUIRED_MESSAGE);
}

export function validatePatientFields(values: PatientValidationValues): PatientFieldErrors {
  return {
    fullName: validatePatientFullName(values.fullName),
  };
}

export function hasPatientFieldErrors(errors: PatientFieldErrors): boolean {
  return hasFieldErrors(errors);
}
