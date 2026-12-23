import { hasFieldErrors, validateRequiredText } from '../validation/fieldValidation';
import type { FieldErrors } from '../validation/fieldValidation';

export type AppointmentFieldKey = 'patientName' | 'procedure' | 'date' | 'startTime';

export type AppointmentFieldErrors = FieldErrors<AppointmentFieldKey>;

export interface AppointmentValidationValues {
  patientName: string;
  procedure: string;
  date: string;
  startTime: string;
}

export const APPOINTMENT_PATIENT_REQUIRED_MESSAGE =
  'Indicá el nombre del paciente para agendar el turno.';
export const APPOINTMENT_PROCEDURE_REQUIRED_MESSAGE = 'Indicá el motivo del turno.';
export const APPOINTMENT_DATE_REQUIRED_MESSAGE = 'Indicá la fecha del turno.';
export const APPOINTMENT_TIME_REQUIRED_MESSAGE = 'Indicá la hora de inicio del turno.';

export function validateAppointmentPatientName(value: string): string | null {
  return validateRequiredText(value, APPOINTMENT_PATIENT_REQUIRED_MESSAGE);
}

export function validateAppointmentProcedure(value: string): string | null {
  return validateRequiredText(value, APPOINTMENT_PROCEDURE_REQUIRED_MESSAGE);
}

export function validateAppointmentDate(value: string): string | null {
  return validateRequiredText(value, APPOINTMENT_DATE_REQUIRED_MESSAGE);
}

export function validateAppointmentStartTime(value: string): string | null {
  return validateRequiredText(value, APPOINTMENT_TIME_REQUIRED_MESSAGE);
}

export function validateAppointmentFields(
  values: AppointmentValidationValues
): AppointmentFieldErrors {
  return {
    patientName: validateAppointmentPatientName(values.patientName),
    procedure: validateAppointmentProcedure(values.procedure),
    date: validateAppointmentDate(values.date),
    startTime: validateAppointmentStartTime(values.startTime),
  };
}

export function hasAppointmentFieldErrors(errors: AppointmentFieldErrors): boolean {
  return hasFieldErrors(errors);
}
