import {
  hasFieldErrors,
  validateMinLength,
  validateRequiredText,
} from '../validation/fieldValidation';
import type { FieldErrors } from '../validation/fieldValidation';

export const SIGNUP_MIN_PASSWORD_LENGTH = 8;

export type SignupFieldKey = 'fullName' | 'password' | 'confirmPassword';

export type SignupFieldErrors = FieldErrors<SignupFieldKey>;

export interface SignupValidationValues {
  fullName: string;
  password: string;
  confirmPassword: string;
}

export function validateFullName(value: string): string | null {
  return validateRequiredText(value, 'Ingresá tu nombre completo.');
}

export function validatePassword(value: string): string | null {
  return validateMinLength(
    value,
    SIGNUP_MIN_PASSWORD_LENGTH,
    `La contraseña debe tener al menos ${SIGNUP_MIN_PASSWORD_LENGTH} caracteres.`
  );
}

export function validateConfirmPassword(
  password: string,
  confirmPassword: string
): string | null {
  const requiredError = validateRequiredText(confirmPassword, 'Confirmá tu contraseña.');
  if (requiredError) return requiredError;
  if (confirmPassword !== password) {
    return 'Las contraseñas no coinciden';
  }
  return null;
}

export function validateSignupFields(values: SignupValidationValues): SignupFieldErrors {
  return {
    fullName: validateFullName(values.fullName),
    password: validatePassword(values.password),
    confirmPassword: validateConfirmPassword(values.password, values.confirmPassword),
  };
}

export function hasSignupFieldErrors(errors: SignupFieldErrors): boolean {
  return hasFieldErrors(errors);
}

export const LOGIN_IDENTIFIER_REQUIRED_MESSAGE = 'Ingresá tu correo o usuario.';
export const LOGIN_PASSWORD_REQUIRED_MESSAGE = 'Ingresá tu contraseña.';

export type LoginFieldKey = 'identifier' | 'password';

export type LoginFieldErrors = FieldErrors<LoginFieldKey>;

export interface LoginValidationValues {
  identifier: string;
  password: string;
}

export function validateLoginIdentifier(value: string): string | null {
  return validateRequiredText(value, LOGIN_IDENTIFIER_REQUIRED_MESSAGE);
}

export function validateLoginPassword(value: string): string | null {
  return validateRequiredText(value, LOGIN_PASSWORD_REQUIRED_MESSAGE);
}

export function validateLoginFields(values: LoginValidationValues): LoginFieldErrors {
  return {
    identifier: validateLoginIdentifier(values.identifier),
    password: validateLoginPassword(values.password),
  };
}

export function hasLoginFieldErrors(errors: LoginFieldErrors): boolean {
  return hasFieldErrors(errors);
}

export const CURRENT_PASSWORD_REQUIRED_MESSAGE = 'Ingresá tu contraseña actual.';

export type PasswordChangeFieldKey = 'currentPassword' | 'newPassword' | 'confirmPassword';

export type PasswordChangeFieldErrors = FieldErrors<PasswordChangeFieldKey>;

export interface PasswordChangeValidationValues {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}

export function validateCurrentPassword(value: string): string | null {
  return validateRequiredText(value, CURRENT_PASSWORD_REQUIRED_MESSAGE);
}

export function validateNewPassword(value: string): string | null {
  return validatePassword(value);
}

export function validatePasswordChangeConfirm(
  newPassword: string,
  confirmPassword: string
): string | null {
  return validateConfirmPassword(newPassword, confirmPassword);
}

export function validatePasswordChangeFields(
  values: PasswordChangeValidationValues
): PasswordChangeFieldErrors {
  return {
    currentPassword: validateCurrentPassword(values.currentPassword),
    newPassword: validateNewPassword(values.newPassword),
    confirmPassword: validatePasswordChangeConfirm(values.newPassword, values.confirmPassword),
  };
}

export function hasPasswordChangeFieldErrors(errors: PasswordChangeFieldErrors): boolean {
  return hasFieldErrors(errors);
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(value: string): boolean {
  return EMAIL_PATTERN.test(value.trim());
}

export const FORGOT_PASSWORD_EMAIL_REQUIRED_MESSAGE = 'Ingresá el correo de tu cuenta.';
export const FORGOT_PASSWORD_EMAIL_INVALID_MESSAGE = 'Ingresá un correo electrónico válido.';

export type ForgotPasswordFieldKey = 'email';

export type ForgotPasswordFieldErrors = FieldErrors<ForgotPasswordFieldKey>;

export function validateForgotPasswordEmail(value: string): string | null {
  const required = validateRequiredText(value, FORGOT_PASSWORD_EMAIL_REQUIRED_MESSAGE);
  if (required) return required;
  if (!isValidEmail(value)) return FORGOT_PASSWORD_EMAIL_INVALID_MESSAGE;
  return null;
}

export function validateForgotPasswordFields(values: {
  email: string;
}): ForgotPasswordFieldErrors {
  return {
    email: validateForgotPasswordEmail(values.email),
  };
}

export function hasForgotPasswordFieldErrors(errors: ForgotPasswordFieldErrors): boolean {
  return hasFieldErrors(errors);
}

export type PasswordResetFieldKey = 'password' | 'confirmPassword';

export type PasswordResetFieldErrors = FieldErrors<PasswordResetFieldKey>;

export interface PasswordResetValidationValues {
  password: string;
  confirmPassword: string;
}

export function validatePasswordResetFields(
  values: PasswordResetValidationValues
): PasswordResetFieldErrors {
  return {
    password: validatePassword(values.password),
    confirmPassword: validateConfirmPassword(values.password, values.confirmPassword),
  };
}

export function hasPasswordResetFieldErrors(errors: PasswordResetFieldErrors): boolean {
  return hasFieldErrors(errors);
}

export interface PasswordStrength {
  bars: 1 | 2 | 3;
  level: 'weak' | 'medium' | 'strong';
  label: 'Débil' | 'Media' | 'Fuerte';
  isWeak: boolean;
  hint: string | null;
}

/**
 * Evalúa la fortaleza de forma simple y determinista para dar feedback inmediato.
 * Una contraseña es "débil" (fácil de adivinar) si no alcanza el mínimo o si,
 * aun teniendo 8+ caracteres, usa muy poca variedad de tipos de carácter.
 */
export function evaluatePasswordStrength(password: string): PasswordStrength | null {
  if (!password) return null;

  const hasLower = /[a-z]/.test(password);
  const hasUpper = /[A-Z]/.test(password);
  const hasDigit = /\d/.test(password);
  const hasSymbol = /[^A-Za-z0-9]/.test(password);
  const variety = [hasLower, hasUpper, hasDigit, hasSymbol].filter(Boolean).length;

  let level: PasswordStrength['level'] = 'weak';
  if (password.length >= SIGNUP_MIN_PASSWORD_LENGTH) {
    if (password.length >= 12 && variety >= 3) {
      level = 'strong';
    } else if (
      (password.length >= 10 && variety >= 3) ||
      (password.length >= 12 && variety >= 2)
    ) {
      level = 'medium';
    }
  }

  if (level === 'strong') {
    return { bars: 3, level, label: 'Fuerte', isWeak: false, hint: null };
  }
  if (level === 'medium') {
    return { bars: 2, level, label: 'Media', isWeak: false, hint: null };
  }
  return {
    bars: 1,
    level,
    label: 'Débil',
    isWeak: true,
    hint: 'Contraseña fácil de adivinar. Probá una más larga y combiná mayúsculas, números y símbolos.',
  };
}
