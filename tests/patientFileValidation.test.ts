import { describe, expect, it } from 'vitest';
import {
  detectAllowedPatientFileMime,
  isPreviewablePatientFileMime,
  MAX_PATIENT_FILE_BYTES,
  normalizePatientFileName,
  shouldOptimizePatientImage,
} from '../src/core/clinical/patientFiles';

function bytes(...values: number[]): Uint8Array {
  return new Uint8Array(values);
}

function ascii(text: string): number[] {
  return Array.from(text, (ch) => ch.charCodeAt(0));
}

describe('patient file validation (shared client/server)', () => {
  it('fija el límite de 15 MB por archivo', () => {
    expect(MAX_PATIENT_FILE_BYTES).toBe(15 * 1024 * 1024);
  });

  it('detecta imágenes y documentos por firma binaria', () => {
    expect(detectAllowedPatientFileMime(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe(
      'image/png'
    );
    expect(detectAllowedPatientFileMime(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg');
    expect(
      detectAllowedPatientFileMime(bytes(...ascii('RIFF'), 1, 2, 3, 4, ...ascii('WEBP')))
    ).toBe('image/webp');
    expect(detectAllowedPatientFileMime(bytes(...ascii('%PDF-1.7')))).toBe('application/pdf');

    const dicom = new Uint8Array(140);
    dicom.set(ascii('DICM'), 128);
    expect(detectAllowedPatientFileMime(dicom)).toBe('application/dicom');
  });

  it('rechaza contenido fuera de la allowlist', () => {
    expect(detectAllowedPatientFileMime(bytes(...ascii('<html>')))).toBeNull();
    expect(detectAllowedPatientFileMime(bytes(0x4d, 0x5a, 0x90, 0x00))).toBeNull();
    expect(detectAllowedPatientFileMime(new Uint8Array(0))).toBeNull();
  });

  it('normaliza nombres de archivo sin rutas ni caracteres de control', () => {
    expect(normalizePatientFileName('  ../ radiografia.PNG  ')).toBe('.._ radiografia.PNG');
    expect(normalizePatientFileName('a\u0000b\u001fc')).toBe('abc');
    expect(normalizePatientFileName('   ')).toBe('archivo');
    expect(normalizePatientFileName('x'.repeat(260)).length).toBe(200);
  });

  it('solo optimiza fotos clínicas y no recomprime radiografías ni PDFs', () => {
    expect(shouldOptimizePatientImage('foto_clinica', 'image/jpeg')).toBe(true);
    expect(shouldOptimizePatientImage('foto_clinica', 'image/png')).toBe(true);
    expect(shouldOptimizePatientImage('radiografia', 'image/png')).toBe(false);
    expect(shouldOptimizePatientImage('foto_clinica', 'application/pdf')).toBe(false);
    expect(shouldOptimizePatientImage('documento', 'image/jpeg')).toBe(false);
  });

  it('identifica qué MIME se puede previsualizar en el navegador', () => {
    expect(isPreviewablePatientFileMime('image/webp')).toBe(true);
    expect(isPreviewablePatientFileMime('application/pdf')).toBe(true);
    expect(isPreviewablePatientFileMime('application/dicom')).toBe(false);
  });
});
