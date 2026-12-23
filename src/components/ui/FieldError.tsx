import React from 'react';

interface FieldErrorProps {
  id?: string;
  error?: string | null;
  className?: string;
}

const DEFAULT_CLASS = 'mt-1 text-[11px] text-rose-600 dark:text-rose-400';

/** Mensaje de error en línea estándar para campos de formulario. */
export const FieldError: React.FC<FieldErrorProps> = ({ id, error, className }) => {
  if (!error) return null;
  return (
    <p id={id} role="alert" className={className ?? DEFAULT_CLASS}>
      {error}
    </p>
  );
};
