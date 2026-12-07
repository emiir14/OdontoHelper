export const TEST_AUTH_USERNAME = 'drtest';
export const TEST_AUTH_PASSWORD = 'test';

export function verifyTestCredentials(identifier: string, password: string): boolean {
  const normalized = identifier.trim().toLowerCase();
  const isValidUser =
    normalized === TEST_AUTH_USERNAME || normalized === `${TEST_AUTH_USERNAME}@odontohelper.local`;
  return isValidUser && password === TEST_AUTH_PASSWORD;
}
