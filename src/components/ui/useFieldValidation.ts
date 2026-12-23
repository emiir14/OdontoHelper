import { useId, useRef, useState } from 'react';
import type { FieldErrors } from '../../core/validation/fieldValidation';
import { fieldInvalidClass } from './uiClasses';

export interface FieldAriaProps {
  'aria-invalid': boolean;
  'aria-describedby': string | undefined;
}

function buildFieldMap<K extends string>(
  fields: readonly K[],
  value: boolean
): Record<K, boolean> {
  const map = {} as Record<K, boolean>;
  for (const field of fields) map[field] = value;
  return map;
}

/**
 * Estado estándar de validación en línea para formularios:
 * - muestra errores al salir del campo o al intentar enviar;
 * - enfoca el primer campo inválido al enviar;
 * - expone helpers de aria y clases para reutilizar en todos los formularios.
 */
export function useFieldValidation<K extends string>(
  fields: readonly K[],
  errors: FieldErrors<K>
) {
  const [visibleFields, setVisibleFields] = useState<Record<K, boolean>>(() =>
    buildFieldMap(fields, false)
  );
  const elementsRef = useRef<Partial<Record<K, HTMLElement | null>>>({});
  const errorIdPrefix = useId();

  const visibleErrors: FieldErrors<K> = {};
  for (const field of fields) {
    if (visibleFields[field] && errors[field]) {
      visibleErrors[field] = errors[field];
    }
  }

  const setFieldVisible = (field: K, visible: boolean) => {
    setVisibleFields((prev) =>
      prev[field] === visible ? prev : { ...prev, [field]: visible }
    );
  };

  const showField = (field: K) => setFieldVisible(field, true);

  const handleBlur = (field: K) => {
    setVisibleFields((prev) => {
      const next = prev[field] || Boolean(errors[field]);
      return prev[field] === next ? prev : { ...prev, [field]: next };
    });
  };

  const inputId = (field: K) => `${errorIdPrefix}-${field}-input`;
  const errorId = (field: K) => `${errorIdPrefix}-${field}-error`;

  const getError = (field: K): string | null => visibleErrors[field] ?? null;

  const ariaProps = (field: K): FieldAriaProps => {
    const message = visibleErrors[field];
    return {
      'aria-invalid': Boolean(message),
      'aria-describedby': message ? errorId(field) : undefined,
    };
  };

  const invalidClass = (field: K): string => (visibleErrors[field] ? fieldInvalidClass : '');

  const registerField = (field: K) => (node: HTMLElement | null) => {
    elementsRef.current[field] = node;
  };

  const focusField = (field: K) => {
    elementsRef.current[field]?.focus();
  };

  /** Valida todos los campos, marca los errores y enfoca el primero. Devuelve true si es válido. */
  const validate = (): boolean => {
    const firstInvalid = fields.find((field) => Boolean(errors[field]));
    setVisibleFields(() => {
      const next = {} as Record<K, boolean>;
      for (const field of fields) {
        next[field] = Boolean(errors[field]);
      }
      return next;
    });
    if (firstInvalid) {
      focusField(firstInvalid);
      return false;
    }
    return true;
  };

  const reset = () => {
    setVisibleFields(buildFieldMap(fields, false));
  };

  return {
    visibleErrors,
    inputId,
    errorId,
    getError,
    ariaProps,
    invalidClass,
    handleBlur,
    showField,
    focusField,
    registerField,
    validate,
    reset,
  };
}
