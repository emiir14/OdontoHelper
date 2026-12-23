import { describe, expect, it } from 'vitest';
import { FDI_TOOTH_ERROR_MESSAGE } from '../src/core/clinical/fdi';
import {
  APPOINTMENT_DATE_REQUIRED_MESSAGE,
  APPOINTMENT_PATIENT_REQUIRED_MESSAGE,
  APPOINTMENT_PROCEDURE_REQUIRED_MESSAGE,
  APPOINTMENT_TIME_REQUIRED_MESSAGE,
  hasAppointmentFieldErrors,
  validateAppointmentFields,
} from '../src/core/clinic/appointmentValidation';
import {
  EVOLUTION_DATE_REQUIRED_MESSAGE,
  EVOLUTION_DESCRIPTION_REQUIRED_MESSAGE,
  EVOLUTION_PROCEDURE_REQUIRED_MESSAGE,
  hasEvolutionFieldErrors,
  validateEvolutionFields,
} from '../src/core/clinic/evolutionValidation';
import {
  TRANSACTION_AMOUNT_ERROR_MESSAGE,
  TRANSACTION_CONCEPT_REQUIRED_MESSAGE,
  TRANSACTION_DATE_REQUIRED_MESSAGE,
  TRANSACTION_PATIENT_REQUIRED_MESSAGE,
  TRANSFER_PAYER_REQUIRED_MESSAGE,
  TRANSFER_REFERENCE_REQUIRED_MESSAGE,
  hasTransactionFieldErrors,
  hasTransferFieldErrors,
  validateTransactionFields,
  validateTransferFields,
} from '../src/core/clinic/financeValidation';
import {
  LAB_ORDER_COST_ERROR_MESSAGE,
  LAB_ORDER_PATIENT_REQUIRED_MESSAGE,
  LAB_ORDER_WORK_TYPE_REQUIRED_MESSAGE,
  hasLabOrderFieldErrors,
  validateLabOrderFields,
} from '../src/core/clinic/labOrderValidation';
import {
  hasPatientFieldErrors,
  PATIENT_FULL_NAME_REQUIRED_MESSAGE,
  validatePatientFields,
} from '../src/core/clinic/patientValidation';
import {
  hasPractitionerFieldErrors,
  PRACTITIONER_FULL_NAME_REQUIRED_MESSAGE,
  validatePractitionerFields,
} from '../src/core/clinic/profileValidation';
import {
  hasProviderFieldErrors,
  PROVIDER_NAME_REQUIRED_MESSAGE,
  validateProviderFields,
} from '../src/core/clinic/providerValidation';
import {
  hasTreatmentPlanFieldErrors,
  TREATMENT_PLAN_ITEMS_REQUIRED_MESSAGE,
  TREATMENT_PLAN_PATIENT_REQUIRED_MESSAGE,
  validateTreatmentPlanFields,
} from '../src/core/clinic/treatmentValidation';

describe('Validadores de campos de formularios clínicos', () => {
  it('valida los campos del turno en Agenda y en la confirmación de consulta', () => {
    const vacio = validateAppointmentFields({
      patientName: '',
      procedure: '   ',
      date: '',
      startTime: '',
    });
    expect(vacio).toEqual({
      patientName: APPOINTMENT_PATIENT_REQUIRED_MESSAGE,
      procedure: APPOINTMENT_PROCEDURE_REQUIRED_MESSAGE,
      date: APPOINTMENT_DATE_REQUIRED_MESSAGE,
      startTime: APPOINTMENT_TIME_REQUIRED_MESSAGE,
    });
    expect(hasAppointmentFieldErrors(vacio)).toBe(true);

    const valido = validateAppointmentFields({
      patientName: 'Sofía Martínez',
      procedure: 'Control endodoncia 3.6',
      date: '2026-12-24',
      startTime: '09:30',
    });
    expect(hasAppointmentFieldErrors(valido)).toBe(false);
    expect(valido).toEqual({
      patientName: null,
      procedure: null,
      date: null,
      startTime: null,
    });
  });

  it('valida movimientos de caja y pagos por transferencia', () => {
    const cargoInvalido = validateTransactionFields({
      type: 'charge',
      patientId: '',
      amount: '0',
      concept: '',
      date: '',
    });
    expect(cargoInvalido).toEqual({
      patientId: TRANSACTION_PATIENT_REQUIRED_MESSAGE,
      amount: TRANSACTION_AMOUNT_ERROR_MESSAGE,
      concept: TRANSACTION_CONCEPT_REQUIRED_MESSAGE,
      date: TRANSACTION_DATE_REQUIRED_MESSAGE,
    });
    expect(hasTransactionFieldErrors(cargoInvalido)).toBe(true);

    const pagoSinPaciente = validateTransactionFields({
      type: 'payment',
      patientId: '',
      amount: '1500.50',
      concept: 'Pago en efectivo',
      date: '2026-12-23',
    });
    expect(pagoSinPaciente.patientId).toBeNull();
    expect(hasTransactionFieldErrors(pagoSinPaciente)).toBe(false);

    expect(
      validateTransactionFields({
        type: 'charge',
        patientId: 'pat_1',
        amount: 'abc',
        concept: 'Resina',
        date: '2026-12-23',
      }).amount
    ).toBe(TRANSACTION_AMOUNT_ERROR_MESSAGE);
    expect(
      validateTransactionFields({
        type: 'charge',
        patientId: 'pat_1',
        amount: '1200',
        concept: 'Resina',
        date: '2026-12-23',
      }).amount
    ).toBeNull();

    const transferencia = validateTransferFields({
      payerName: '   ',
      transferReference: '',
    });
    expect(transferencia).toEqual({
      payerName: TRANSFER_PAYER_REQUIRED_MESSAGE,
      transferReference: TRANSFER_REFERENCE_REQUIRED_MESSAGE,
    });
    expect(hasTransferFieldErrors(transferencia)).toBe(true);
    expect(
      hasTransferFieldErrors(
        validateTransferFields({ payerName: 'Ana Pérez', transferReference: 'TRF-123' })
      )
    ).toBe(false);
  });

  it('valida órdenes de laboratorio con costo opcional y pieza FDI opcional', () => {
    const vacio = validateLabOrderFields({
      patientName: '',
      workType: '',
      cost: '',
      toothFdi: '',
    });
    expect(vacio).toEqual({
      patientName: LAB_ORDER_PATIENT_REQUIRED_MESSAGE,
      workType: LAB_ORDER_WORK_TYPE_REQUIRED_MESSAGE,
      cost: null,
      toothFdi: null,
    });
    expect(hasLabOrderFieldErrors(vacio)).toBe(true);

    expect(
      validateLabOrderFields({
        patientName: 'Lucas Pereira',
        workType: 'Corona zirconio',
        cost: '-1',
        toothFdi: '99',
      })
    ).toEqual({
      patientName: null,
      workType: null,
      cost: LAB_ORDER_COST_ERROR_MESSAGE,
      toothFdi: FDI_TOOTH_ERROR_MESSAGE,
    });

    const valido = validateLabOrderFields({
      patientName: 'Lucas Pereira',
      workType: 'Corona zirconio',
      cost: '0',
      toothFdi: '16',
    });
    expect(hasLabOrderFieldErrors(valido)).toBe(false);
    expect(valido.cost).toBeNull();
    expect(valido.toothFdi).toBeNull();
  });

  it('valida la evolución clínica y normaliza la pieza FDI como opcional', () => {
    const vacio = validateEvolutionFields({
      date: '',
      toothFdi: '',
      procedure: '',
      description: '',
    });
    expect(vacio).toEqual({
      date: EVOLUTION_DATE_REQUIRED_MESSAGE,
      toothFdi: null,
      procedure: EVOLUTION_PROCEDURE_REQUIRED_MESSAGE,
      description: EVOLUTION_DESCRIPTION_REQUIRED_MESSAGE,
    });
    expect(hasEvolutionFieldErrors(vacio)).toBe(true);

    expect(
      validateEvolutionFields({
        date: '2026-12-23',
        toothFdi: '9.9',
        procedure: 'Control',
        description: 'Sin cambios',
      }).toothFdi
    ).toBe(FDI_TOOTH_ERROR_MESSAGE);

    const valido = validateEvolutionFields({
      date: '2026-12-23',
      toothFdi: '1.6',
      procedure: 'Control',
      description: 'Evolución favorable',
    });
    expect(hasEvolutionFieldErrors(valido)).toBe(false);
  });

  it('valida ficha de paciente, perfil profesional y proveedor', () => {
    const paciente = validatePatientFields({ fullName: '  ' });
    expect(paciente.fullName).toBe(PATIENT_FULL_NAME_REQUIRED_MESSAGE);
    expect(hasPatientFieldErrors(paciente)).toBe(true);
    expect(hasPatientFieldErrors(validatePatientFields({ fullName: 'Ana Gómez' }))).toBe(false);

    const profesional = validatePractitionerFields({ fullName: '' });
    expect(profesional.fullName).toBe(PRACTITIONER_FULL_NAME_REQUIRED_MESSAGE);
    expect(hasPractitionerFieldErrors(profesional)).toBe(true);
    expect(
      hasPractitionerFieldErrors(validatePractitionerFields({ fullName: 'Dra. Sofía Martínez' }))
    ).toBe(false);

    const proveedor = validateProviderFields({ name: '   ' });
    expect(proveedor.name).toBe(PROVIDER_NAME_REQUIRED_MESSAGE);
    expect(hasProviderFieldErrors(proveedor)).toBe(true);
    expect(
      hasProviderFieldErrors(validateProviderFields({ name: 'Laboratorio Dental Sur' }))
    ).toBe(false);
  });

  it('valida paciente e ítems del presupuesto', () => {
    const vacio = validateTreatmentPlanFields({ patientId: '', items: [{ procedure: '' }] });
    expect(vacio).toEqual({
      patientId: TREATMENT_PLAN_PATIENT_REQUIRED_MESSAGE,
      items: TREATMENT_PLAN_ITEMS_REQUIRED_MESSAGE,
    });
    expect(hasTreatmentPlanFieldErrors(vacio)).toBe(true);

    const valido = validateTreatmentPlanFields({
      patientId: 'pat_1',
      items: [{ procedure: '' }, { procedure: 'Limpieza' }],
    });
    expect(hasTreatmentPlanFieldErrors(valido)).toBe(false);
    expect(valido).toEqual({ patientId: null, items: null });
  });
});
