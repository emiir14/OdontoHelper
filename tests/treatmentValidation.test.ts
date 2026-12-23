import { describe, expect, it } from 'vitest';
import { FDI_TOOTH_ERROR_MESSAGE } from '../src/core/clinical/fdi';
import {
  hasNewTreatmentFieldErrors,
  hasTreatmentCatalogFieldErrors,
  TREATMENT_CATALOG_NAME_REQUIRED_MESSAGE,
  TREATMENT_CATALOG_PRICE_ERROR_MESSAGE,
  TREATMENT_DATE_REQUIRED_MESSAGE,
  TREATMENT_PROCEDURE_REQUIRED_MESSAGE,
  TREATMENT_UNIT_PRICE_ERROR_MESSAGE,
  validateNewTreatmentFields,
  validateTreatmentCatalogFields,
  validateTreatmentCatalogName,
  validateTreatmentCatalogPrice,
  validateTreatmentProcedure,
  validateTreatmentTooth,
  validateTreatmentUnitPrice,
} from '../src/core/clinic/treatmentValidation';

describe('Validación de campos de "Nuevo tratamiento"', () => {
  it('reutiliza la validación de texto obligatorio del alta para el tratamiento', () => {
    expect(validateTreatmentProcedure('')).toBe(TREATMENT_PROCEDURE_REQUIRED_MESSAGE);
    expect(validateTreatmentProcedure('   ')).toBe(TREATMENT_PROCEDURE_REQUIRED_MESSAGE);
    expect(validateTreatmentProcedure('Mantenimiento periodontal')).toBeNull();

    expect(validateTreatmentCatalogName('')).toBe(TREATMENT_CATALOG_NAME_REQUIRED_MESSAGE);
    expect(validateTreatmentCatalogName('   ')).toBe(TREATMENT_CATALOG_NAME_REQUIRED_MESSAGE);
    expect(validateTreatmentCatalogName('Resina compuesta')).toBeNull();
  });

  it('valida fecha, pieza FDI y precio mayor a 0 en el alta clínica', () => {
    expect(
      validateNewTreatmentFields({
        date: '',
        toothFdi: '',
        procedure: '',
        unitPrice: '',
      })
    ).toEqual({
      date: TREATMENT_DATE_REQUIRED_MESSAGE,
      toothFdi: null,
      procedure: TREATMENT_PROCEDURE_REQUIRED_MESSAGE,
      unitPrice: TREATMENT_UNIT_PRICE_ERROR_MESSAGE,
    });

    expect(validateTreatmentUnitPrice('')).toBe(TREATMENT_UNIT_PRICE_ERROR_MESSAGE);
    expect(validateTreatmentUnitPrice('0')).toBe(TREATMENT_UNIT_PRICE_ERROR_MESSAGE);
    expect(validateTreatmentUnitPrice('-10')).toBe(TREATMENT_UNIT_PRICE_ERROR_MESSAGE);
    expect(validateTreatmentUnitPrice('abc')).toBe(TREATMENT_UNIT_PRICE_ERROR_MESSAGE);
    expect(validateTreatmentUnitPrice('0.01')).toBeNull();
    expect(validateTreatmentUnitPrice('3000')).toBeNull();

    expect(validateTreatmentTooth('')).toBeNull();
    expect(validateTreatmentTooth('   ')).toBeNull();
    expect(validateTreatmentTooth('1.6')).toBeNull();
    expect(validateTreatmentTooth('16')).toBeNull();
    expect(validateTreatmentTooth('9.9')).toBe(FDI_TOOTH_ERROR_MESSAGE);

    const valid = validateNewTreatmentFields({
      date: '2026-12-23',
      toothFdi: '16',
      procedure: 'Resina compuesta',
      unitPrice: '3500',
    });
    expect(hasNewTreatmentFieldErrors(valid)).toBe(false);
    expect(valid).toEqual({
      date: null,
      toothFdi: null,
      procedure: null,
      unitPrice: null,
    });

    expect(
      hasNewTreatmentFieldErrors(
        validateNewTreatmentFields({
          date: '',
          toothFdi: '99',
          procedure: '',
          unitPrice: '0',
        })
      )
    ).toBe(true);
  });

  it('valida nombre y precio del arancel permitiendo precio 0', () => {
    expect(validateTreatmentCatalogPrice('')).toBe(TREATMENT_CATALOG_PRICE_ERROR_MESSAGE);
    expect(validateTreatmentCatalogPrice('-1')).toBe(TREATMENT_CATALOG_PRICE_ERROR_MESSAGE);
    expect(validateTreatmentCatalogPrice('abc')).toBe(TREATMENT_CATALOG_PRICE_ERROR_MESSAGE);
    expect(validateTreatmentCatalogPrice('0')).toBeNull();
    expect(validateTreatmentCatalogPrice('2500')).toBeNull();

    const errors = validateTreatmentCatalogFields({ name: '  ', defaultPrice: '-5' });
    expect(errors).toEqual({
      name: TREATMENT_CATALOG_NAME_REQUIRED_MESSAGE,
      defaultPrice: TREATMENT_CATALOG_PRICE_ERROR_MESSAGE,
    });
    expect(hasTreatmentCatalogFieldErrors(errors)).toBe(true);

    const valid = validateTreatmentCatalogFields({
      name: 'Consulta',
      defaultPrice: '1800',
    });
    expect(hasTreatmentCatalogFieldErrors(valid)).toBe(false);
  });
});
