import type { TransactionType } from '../types';
import {
  hasFieldErrors,
  validateMoneyAmount,
  validateRequiredText,
} from '../validation/fieldValidation';
import type { FieldErrors } from '../validation/fieldValidation';

export type TransactionFieldKey = 'patientId' | 'amount' | 'concept' | 'date';

export type TransactionFieldErrors = FieldErrors<TransactionFieldKey>;

export interface TransactionValidationValues {
  type: TransactionType;
  patientId: string;
  amount: string;
  concept: string;
  date: string;
}

export const TRANSACTION_AMOUNT_ERROR_MESSAGE = 'Ingresá un monto válido mayor a 0.';
export const TRANSACTION_CONCEPT_REQUIRED_MESSAGE = 'Ingresá el concepto del movimiento.';
export const TRANSACTION_DATE_REQUIRED_MESSAGE = 'Ingresá la fecha del movimiento.';
export const TRANSACTION_PATIENT_REQUIRED_MESSAGE = 'Seleccioná el paciente para el cargo.';

export function validateTransactionAmount(value: string): string | null {
  return validateMoneyAmount(value, { message: TRANSACTION_AMOUNT_ERROR_MESSAGE });
}

export function validateTransactionConcept(value: string): string | null {
  return validateRequiredText(value, TRANSACTION_CONCEPT_REQUIRED_MESSAGE);
}

export function validateTransactionDate(value: string): string | null {
  return validateRequiredText(value, TRANSACTION_DATE_REQUIRED_MESSAGE);
}

export function validateTransactionFields(
  values: TransactionValidationValues
): TransactionFieldErrors {
  return {
    patientId:
      values.type === 'charge' && values.patientId.trim().length === 0
        ? TRANSACTION_PATIENT_REQUIRED_MESSAGE
        : null,
    amount: validateTransactionAmount(values.amount),
    concept: validateTransactionConcept(values.concept),
    date: validateTransactionDate(values.date),
  };
}

export function hasTransactionFieldErrors(errors: TransactionFieldErrors): boolean {
  return hasFieldErrors(errors);
}

export type TransferFieldKey = 'payerName' | 'transferReference';

export type TransferFieldErrors = FieldErrors<TransferFieldKey>;

export interface TransferValidationValues {
  payerName: string;
  transferReference: string;
}

export const TRANSFER_PAYER_REQUIRED_MESSAGE = 'Ingresá el nombre del titular que transfiere.';
export const TRANSFER_REFERENCE_REQUIRED_MESSAGE =
  'Ingresá el número o referencia del comprobante.';

export function validateTransferPayerName(value: string): string | null {
  return validateRequiredText(value, TRANSFER_PAYER_REQUIRED_MESSAGE);
}

export function validateTransferReference(value: string): string | null {
  return validateRequiredText(value, TRANSFER_REFERENCE_REQUIRED_MESSAGE);
}

export function validateTransferFields(values: TransferValidationValues): TransferFieldErrors {
  return {
    payerName: validateTransferPayerName(values.payerName),
    transferReference: validateTransferReference(values.transferReference),
  };
}

export function hasTransferFieldErrors(errors: TransferFieldErrors): boolean {
  return hasFieldErrors(errors);
}
