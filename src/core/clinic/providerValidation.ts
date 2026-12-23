import { hasFieldErrors, validateRequiredText } from '../validation/fieldValidation';
import type { FieldErrors } from '../validation/fieldValidation';

export type ProviderFieldKey = 'name';

export type ProviderFieldErrors = FieldErrors<ProviderFieldKey>;

export interface ProviderValidationValues {
  name: string;
}

export const PROVIDER_NAME_REQUIRED_MESSAGE =
  'El nombre o razón social del proveedor es obligatorio.';

export function validateProviderName(value: string): string | null {
  return validateRequiredText(value, PROVIDER_NAME_REQUIRED_MESSAGE);
}

export function validateProviderFields(values: ProviderValidationValues): ProviderFieldErrors {
  return {
    name: validateProviderName(values.name),
  };
}

export function hasProviderFieldErrors(errors: ProviderFieldErrors): boolean {
  return hasFieldErrors(errors);
}
