import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_PATIENT_PHOTO_DIMENSION,
  MAX_PATIENT_THUMB_DIMENSION,
  PatientFileValidationError,
  preparePatientFileForUpload,
} from '../src/core/clinical/patientFileOptimization';
import {
  HEIC_FORMAT_ERROR_MESSAGE,
  PATIENT_FILE_FORMAT_ERROR_MESSAGE,
} from '../src/core/clinical/patientFiles';

function pngBytes(length = 128): Uint8Array {
  const bytes = new Uint8Array(length);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  return bytes;
}

function makeFile(name: string, bytes: Uint8Array, type = ''): File {
  return new File([bytes as BlobPart], name, { type });
}

describe('preparePatientFileForUpload (client preparation)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('rechaza archivos de más de 15 MB sin leerlos completos', async () => {
    const bytes = new Uint8Array(15 * 1024 * 1024 + 1);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    await expect(
      preparePatientFileForUpload(makeFile('grande.png', bytes, 'image/png'), 'radiografia')
    ).rejects.toThrow('15 MB');
  });

  it('rechaza fotos clínicas de más de 15 MB antes de intentar optimizarlas', async () => {
    const createImageBitmapSpy = vi.fn();
    vi.stubGlobal('createImageBitmap', createImageBitmapSpy);
    const bytes = new Uint8Array(15 * 1024 * 1024 + 1);
    bytes.set([0xff, 0xd8, 0xff, 0xe0], 0);
    await expect(
      preparePatientFileForUpload(
        makeFile('foto_gigante.jpg', bytes, 'image/jpeg'),
        'foto_clinica'
      )
    ).rejects.toThrow('15 MB');
    expect(createImageBitmapSpy).not.toHaveBeenCalled();
  });

  it('rechaza formatos desconocidos con el mensaje compartido', async () => {
    const bytes = new TextEncoder().encode('<html>no es un archivo clínico</html>');
    await expect(
      preparePatientFileForUpload(makeFile('falso.png', bytes, 'image/png'), 'radiografia')
    ).rejects.toThrow(PATIENT_FILE_FORMAT_ERROR_MESSAGE);
  });

  it('deja intactas radiografías, PDF, DICOM, TIFF y ZIP (sin recomprimir)', async () => {
    const png = makeFile('panoramica.png', pngBytes(256), 'image/png');
    const preparedPng = await preparePatientFileForUpload(png, 'radiografia');
    expect(preparedPng.optimized).toBe(false);
    expect(preparedPng.mimeType).toBe('image/png');
    expect(preparedPng.blob).toBe(png);
    expect(preparedPng.thumbBlob).toBeUndefined();
    expect(preparedPng.sizeBytes).toBe(256);

    const pdfBytes = new Uint8Array(300);
    pdfBytes.set(new TextEncoder().encode('%PDF-1.7'), 200);
    const pdf = makeFile('informe.bin', pdfBytes, 'application/octet-stream');
    const preparedPdf = await preparePatientFileForUpload(pdf, 'documento');
    expect(preparedPdf.optimized).toBe(false);
    expect(preparedPdf.mimeType).toBe('application/pdf');
    expect(preparedPdf.blob).toBe(pdf);

    const tiffBytes = new Uint8Array(64);
    tiffBytes.set([0x4d, 0x4d, 0x00, 0x2a], 0);
    const preparedTiff = await preparePatientFileForUpload(
      makeFile('rx.tiff', tiffBytes, 'image/tiff'),
      'foto_clinica'
    );
    expect(preparedTiff.optimized).toBe(false);
    expect(preparedTiff.mimeType).toBe('image/tiff');

    const zipBytes = new Uint8Array(64);
    zipBytes.set([0x50, 0x4b, 0x03, 0x04], 0);
    const preparedZip = await preparePatientFileForUpload(
      makeFile('cbct.zip', zipBytes, 'application/zip'),
      'documento'
    );
    expect(preparedZip.optimized).toBe(false);
    expect(preparedZip.mimeType).toBe('application/zip');
  });

  it('rechaza HEIC con mensaje claro cuando el navegador no puede decodificarlo', async () => {
    const heicBytes = new Uint8Array(64);
    heicBytes.set(new TextEncoder().encode('ftypheic'), 4);
    await expect(
      preparePatientFileForUpload(
        makeFile('IMG_0001.HEIC', heicBytes, 'image/heic'),
        'foto_clinica'
      )
    ).rejects.toThrow(HEIC_FORMAT_ERROR_MESSAGE);
  });

  it('optimiza fotos clínicas a WebP máx. 2560 px con miniatura de 480 px', async () => {
    const canvasSizes: Array<{ width: number; height: number }> = [];
    const close = vi.fn();
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({ width: 6000, height: 4000, close }))
    );
    vi.stubGlobal('document', {
      createElement: (tag: string) => {
        if (tag !== 'canvas') throw new Error('unexpected tag');
        const canvas = {
          width: 0,
          height: 0,
          getContext: () => ({
            imageSmoothingEnabled: false,
            imageSmoothingQuality: '',
            fillStyle: '',
            fillRect: vi.fn(),
            drawImage: vi.fn(),
          }),
          toBlob: (callback: (blob: Blob | null) => void, type: string) => {
            canvasSizes.push({ width: canvas.width, height: canvas.height });
            callback(new Blob([new Uint8Array([1, 2, 3, 4])], { type }));
          },
        };
        return canvas;
      },
    });

    const bigJpeg = new Uint8Array(10_000);
    bigJpeg.set([0xff, 0xd8, 0xff, 0xe0], 0);
    const prepared = await preparePatientFileForUpload(
      makeFile('Sonrisa.JPG', bigJpeg, 'image/jpeg'),
      'foto_clinica'
    );
    expect(prepared.optimized).toBe(true);
    expect(prepared.mimeType).toBe('image/webp');
    expect(prepared.name).toBe('Sonrisa.webp');
    expect(prepared.blob).toBeInstanceOf(Blob);
    expect(prepared.blob.size).toBe(4);
    expect(prepared.thumbBlob).toBeInstanceOf(Blob);
    expect(prepared.sizeBytes).toBe(4);
    expect(prepared.originalSizeBytes).toBe(10_000);
    expect(canvasSizes[0]).toEqual({
      width: MAX_PATIENT_PHOTO_DIMENSION,
      height: Math.round(4000 * (MAX_PATIENT_PHOTO_DIMENSION / 6000)),
    });
    expect(canvasSizes[1]).toEqual({
      width: MAX_PATIENT_THUMB_DIMENSION,
      height: Math.round(4000 * (MAX_PATIENT_THUMB_DIMENSION / 6000)),
    });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('convierte HEIC en cliente si el navegador logra decodificarlo', async () => {
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({ width: 1200, height: 900, close: vi.fn() }))
    );
    vi.stubGlobal('document', {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({
          imageSmoothingEnabled: false,
          imageSmoothingQuality: '',
          fillStyle: '',
          fillRect: vi.fn(),
          drawImage: vi.fn(),
        }),
        toBlob: (callback: (blob: Blob | null) => void, type: string) => {
          callback(new Blob([new Uint8Array([9, 8, 7])], { type }));
        },
      }),
    });
    const heicBytes = new Uint8Array(64);
    heicBytes.set(new TextEncoder().encode('ftypheic'), 4);
    const prepared = await preparePatientFileForUpload(
      makeFile('IMG_0002.HEIC', heicBytes, 'image/heic'),
      'foto_clinica'
    );
    expect(prepared.optimized).toBe(true);
    expect(prepared.mimeType).toBe('image/webp');
    expect(prepared.name).toBe('IMG_0002.webp');
    expect(prepared.thumbBlob).toBeInstanceOf(Blob);
  });

  it('PatientFileValidationError conserva su nombre y mensaje', () => {
    const err = new PatientFileValidationError('mensaje de prueba');
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('PatientFileValidationError');
    expect(err.message).toBe('mensaje de prueba');
  });
});
