import { describe, expect, it } from 'vitest';
import {
  detectAllowedPatientFileMime,
  HEIC_FORMAT_ERROR_MESSAGE,
  isHeicBytes,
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

    const tiffLe = new Uint8Array(16);
    tiffLe.set([0x49, 0x49, 0x2a, 0x00]);
    expect(detectAllowedPatientFileMime(tiffLe)).toBe('image/tiff');
    const tiffBe = new Uint8Array(16);
    tiffBe.set([0x4d, 0x4d, 0x00, 0x2a]);
    expect(detectAllowedPatientFileMime(tiffBe)).toBe('image/tiff');

    expect(detectAllowedPatientFileMime(bytes(0x50, 0x4b, 0x03, 0x04))).toBe('application/zip');
    expect(detectAllowedPatientFileMime(bytes(0x50, 0x4b, 0x05, 0x06))).toBe('application/zip');
    expect(detectAllowedPatientFileMime(bytes(0x50, 0x4b, 0x07, 0x08))).toBe('application/zip');

    // PDF con bytes previos del escáner (hasta 1024 bytes de prefijo).
    const prefixedPdf = new Uint8Array(600);
    prefixedPdf.set(ascii('%PDF-1.4'), 300);
    expect(detectAllowedPatientFileMime(prefixedPdf)).toBe('application/pdf');
    const tooLatePdf = new Uint8Array(1300);
    tooLatePdf.set(ascii('%PDF-1.4'), 1100);
    expect(detectAllowedPatientFileMime(tooLatePdf)).toBeNull();
  });

  it('detecta HEIC/HEIF para dar un mensaje específico', () => {
    const heic = new Uint8Array(32);
    heic.set(ascii('ftypheic'), 4);
    expect(isHeicBytes(heic)).toBe(true);
    expect(detectAllowedPatientFileMime(heic)).toBeNull();
    expect(HEIC_FORMAT_ERROR_MESSAGE).toContain('HEIC');
    const heif = new Uint8Array(32);
    heif.set(ascii('ftypmif1'), 4);
    expect(isHeicBytes(heif)).toBe(true);
    const notHeic = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    expect(isHeicBytes(notHeic)).toBe(false);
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
    // TIFF se conserva intacto aunque se suba como foto clínica.
    expect(shouldOptimizePatientImage('foto_clinica', 'image/tiff')).toBe(false);
  });

  it('identifica qué MIME se puede previsualizar en el navegador', () => {
    expect(isPreviewablePatientFileMime('image/webp')).toBe(true);
    expect(isPreviewablePatientFileMime('application/pdf')).toBe(true);
    expect(isPreviewablePatientFileMime('image/tiff')).toBe(false);
    expect(isPreviewablePatientFileMime('application/zip')).toBe(false);
    expect(isPreviewablePatientFileMime('application/dicom')).toBe(false);
  });
});
