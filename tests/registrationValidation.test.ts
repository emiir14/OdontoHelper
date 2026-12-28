import { describe, expect, it } from 'vitest';
import {
  evaluatePasswordStrength,
  FORGOT_PASSWORD_EMAIL_INVALID_MESSAGE,
  FORGOT_PASSWORD_EMAIL_REQUIRED_MESSAGE,
  hasForgotPasswordFieldErrors,
  hasLoginFieldErrors,
  hasPasswordChangeFieldErrors,
  hasPasswordResetFieldErrors,
  hasSignupFieldErrors,
  LOGIN_IDENTIFIER_REQUIRED_MESSAGE,
  LOGIN_PASSWORD_REQUIRED_MESSAGE,
  SIGNUP_MIN_PASSWORD_LENGTH,
  validateConfirmPassword,
  validateForgotPasswordFields,
  validateFullName,
  validateLoginFields,
  validatePassword,
  validatePasswordChangeFields,
  validatePasswordResetFields,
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

  it('exige correo o usuario y contraseña en el login', () => {
    const vacio = validateLoginFields({ identifier: '', password: '' });
    expect(vacio).toEqual({
      identifier: LOGIN_IDENTIFIER_REQUIRED_MESSAGE,
      password: LOGIN_PASSWORD_REQUIRED_MESSAGE,
    });
    expect(hasLoginFieldErrors(vacio)).toBe(true);

    const soloEspacios = validateLoginFields({ identifier: '   ', password: '   ' });
    expect(soloEspacios.identifier).toBe(LOGIN_IDENTIFIER_REQUIRED_MESSAGE);
    expect(soloEspacios.password).toBe(LOGIN_PASSWORD_REQUIRED_MESSAGE);

    const valido = validateLoginFields({
      identifier: 'emirderespaldo@gmail.com',
      password: 'Password123!',
    });
    expect(hasLoginFieldErrors(valido)).toBe(false);
    expect(valido).toEqual({ identifier: null, password: null });
  });

  it('valida el cambio de contraseña con el mismo patrón del alta', () => {
    const errores = validatePasswordChangeFields({
      currentPassword: '',
      newPassword: 'corta',
      confirmPassword: 'otra',
    });
    expect(errores.currentPassword).toBe('Ingresá tu contraseña actual.');
    expect(errores.newPassword).toBe('La contraseña debe tener al menos 8 caracteres.');
    expect(errores.confirmPassword).toBe('Las contraseñas no coinciden');
    expect(hasPasswordChangeFieldErrors(errores)).toBe(true);

    const valido = validatePasswordChangeFields({
      currentPassword: 'Actual123!',
      newPassword: 'Password123!',
      confirmPassword: 'Password123!',
    });
    expect(hasPasswordChangeFieldErrors(valido)).toBe(false);
    expect(valido).toEqual({
      currentPassword: null,
      newPassword: null,
      confirmPassword: null,
    });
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

  it('valida el correo en la solicitud de recuperación de contraseña', () => {
    expect(validateForgotPasswordFields({ email: '' }).email).toBe(
      FORGOT_PASSWORD_EMAIL_REQUIRED_MESSAGE
    );
    expect(validateForgotPasswordFields({ email: '   ' }).email).toBe(
      FORGOT_PASSWORD_EMAIL_REQUIRED_MESSAGE
    );
    expect(validateForgotPasswordFields({ email: 'sin-arroba' }).email).toBe(
      FORGOT_PASSWORD_EMAIL_INVALID_MESSAGE
    );
    expect(validateForgotPasswordFields({ email: 'dra@clinica.uy' })).toEqual({ email: null });
    expect(hasForgotPasswordFieldErrors({ email: null })).toBe(false);
    expect(hasForgotPasswordFieldErrors({ email: FORGOT_PASSWORD_EMAIL_INVALID_MESSAGE })).toBe(
      true
    );
  });

  it('valida la nueva contraseña del link de recuperación con el patrón del alta', () => {
    const errores = validatePasswordResetFields({
      password: '1234567',
      confirmPassword: 'otra',
    });
    expect(errores.password).toBe('La contraseña debe tener al menos 8 caracteres.');
    expect(errores.confirmPassword).toBe('Las contraseñas no coinciden');
    expect(hasPasswordResetFieldErrors(errores)).toBe(true);

    const valido = validatePasswordResetFields({
      password: 'NuevaClave123!',
      confirmPassword: 'NuevaClave123!',
    });
    expect(valido).toEqual({ password: null, confirmPassword: null });
    expect(hasPasswordResetFieldErrors(valido)).toBe(false);
  });
});
