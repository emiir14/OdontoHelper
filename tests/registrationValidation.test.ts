import { describe, expect, it } from 'vitest';
import {
  evaluatePasswordStrength,
  hasSignupFieldErrors,
  SIGNUP_MIN_PASSWORD_LENGTH,
  validateConfirmPassword,
  validateFullName,
  validatePassword,
  validateSignupFields,
} from '../src/core/auth/registrationValidation';

describe('Validación del alta por invitación', () => {
  it('exige nombre completo con texto real', () => {
    expect(validateFullName('')).toBe('Ingresá tu nombre completo.');
    expect(validateFullName('   ')).toBe('Ingresá tu nombre completo.');
    expect(validateFullName('Dra. Valentina Silva')).toBeNull();
  });

  it('exige contraseña de al menos 8 caracteres', () => {
    expect(SIGNUP_MIN_PASSWORD_LENGTH).toBe(8);
    expect(validatePassword('')).toBe('La contraseña debe tener al menos 8 caracteres.');
    expect(validatePassword('1234567')).toBe(
      'La contraseña debe tener al menos 8 caracteres.'
    );
    expect(validatePassword('12345678')).toBeNull();
  });

  it('exige que la confirmación coincida con la contraseña', () => {
    expect(validateConfirmPassword('Password1', '')).toBe('Confirmá tu contraseña.');
    expect(validateConfirmPassword('Password1', 'Password2')).toBe(
      'Las contraseñas no coinciden'
    );
    expect(validateConfirmPassword('Password1', 'Password1')).toBeNull();
  });

  it('detecta errores en todos los campos del alta', () => {
    const errors = validateSignupFields({
      fullName: '',
      password: 'corta',
      confirmPassword: 'otra',
    });
    expect(errors.fullName).toBeTruthy();
    expect(errors.password).toBeTruthy();
    expect(errors.confirmPassword).toBe('Las contraseñas no coinciden');
    expect(hasSignupFieldErrors(errors)).toBe(true);

    expect(
      hasSignupFieldErrors(
        validateSignupFields({
          fullName: 'Dra. Valentina Silva',
          password: 'Password123!',
          confirmPassword: 'Password123!',
        })
      )
    ).toBe(false);
  });

  it('muestra indicador y aviso cuando la contraseña es fácil de adivinar', () => {
    expect(evaluatePasswordStrength('')).toBeNull();

    const corta = evaluatePasswordStrength('corta');
    expect(corta?.level).toBe('weak');
    expect(corta?.isWeak).toBe(true);
    expect(corta?.hint).toBeTruthy();

    const comun = evaluatePasswordStrength('password');
    expect(comun?.level).toBe('weak');
    expect(comun?.isWeak).toBe(true);
  });

  it('distingue contraseñas medias y fuertes', () => {
    const media = evaluatePasswordStrength('Password12');
    expect(media?.level).toBe('medium');
    expect(media?.bars).toBe(2);
    expect(media?.isWeak).toBe(false);

    const fuerte = evaluatePasswordStrength('Password123!');
    expect(fuerte?.level).toBe('strong');
    expect(fuerte?.bars).toBe(3);
    expect(fuerte?.hint).toBeNull();
  });
});
