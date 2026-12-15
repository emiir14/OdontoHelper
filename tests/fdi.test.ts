import { describe, expect, it } from 'vitest';
import { isValidFdiTooth, normalizeFdiTooth } from '../src/core/clinical/fdi';
import { extractFdiTeeth } from '../src/core/clinical/clinicalTemplates';

describe('FDI tooth validation', () => {
  it('normalizes permanent and primary teeth with or without separator', () => {
    expect(normalizeFdiTooth('1.6')).toBe('1.6');
    expect(normalizeFdiTooth('16')).toBe('1.6');
    expect(normalizeFdiTooth(' 4,8 ')).toBe('4.8');
    expect(normalizeFdiTooth('51')).toBe('5.1');
    expect(normalizeFdiTooth('85')).toBe('8.5');
    expect(isValidFdiTooth('48')).toBe(true);
    expect(isValidFdiTooth('51')).toBe(true);
  });

  it('rejects invalid quadrants, teeth and malformed values', () => {
    const invalidValues: Array<string | null | undefined> = [
      '',
      '  ',
      null,
      undefined,
      '0.1',
      '9.1',
      '1.0',
      '1.9',
      '49',
      '19',
      '50',
      '56',
      '86',
      '1.66',
      'abc',
      'General',
      '1..6',
    ];
    for (const invalid of invalidValues) {
      expect(normalizeFdiTooth(invalid)).toBeNull();
    }
    expect(isValidFdiTooth('86')).toBe(false);
  });

  it('keeps clinical template extraction aligned with FDI validation', () => {
    expect(extractFdiTeeth('Pieza 36 y 4.8, control en 15 días')).toEqual(['3.6', '4.8']);
    expect(extractFdiTeeth('pieza 56')).toEqual([]);
  });
});
