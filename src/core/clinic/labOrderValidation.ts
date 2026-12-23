import { validateOptionalFdiTooth } from '../clinical/fdiValidation';
import {
  hasFieldErrors,
  validateMoneyAmount,
  validateRequiredText,
} from '../validation/fieldValidation';
import type { FieldErrors } from '../validation/fieldValidation';

export type LabOrderFieldKey = 'patientName' | 'workType' | 'cost' | 'toothFdi';

export type LabOrderFieldErrors = FieldErrors<LabOrderFieldKey>;

export interface LabOrderValidationValues {
  patientName: string;
  workType: string;
  cost: string;
  toothFdi: string;
}

export const LAB_ORDER_PATIENT_REQUIRED_MESSAGE = 'Ingresá o seleccioná el paciente.';
export const LAB_ORDER_WORK_TYPE_REQUIRED_MESSAGE = 'Ingresá el tipo de trabajo protésico.';
export const LAB_ORDER_COST_ERROR_MESSAGE = 'Ingresá un costo válido mayor o igual a 0.';

export function validateLabOrderPatientName(value: string): string | null {
  return validateRequiredText(value, LAB_ORDER_PATIENT_REQUIRED_MESSAGE);
}

export function validateLabOrderWorkType(value: string): string | null {
  return validateRequiredText(value, LAB_ORDER_WORK_TYPE_REQUIRED_MESSAGE);
}

export function validateLabOrderCost(value: string): string | null {
  if (value.trim() === '') return null;
  return validateMoneyAmount(value, {
    allowZero: true,
    message: LAB_ORDER_COST_ERROR_MESSAGE,
  });
}

export function validateLabOrderTooth(value: string): string | null {
  return validateOptionalFdiTooth(value);
}

export function validateLabOrderFields(values: LabOrderValidationValues): LabOrderFieldErrors {
  return {
    patientName: validateLabOrderPatientName(values.patientName),
    workType: validateLabOrderWorkType(values.workType),
    cost: validateLabOrderCost(values.cost),
    toothFdi: validateLabOrderTooth(values.toothFdi),
  };
}

export function hasLabOrderFieldErrors(errors: LabOrderFieldErrors): boolean {
  return hasFieldErrors(errors);
}
