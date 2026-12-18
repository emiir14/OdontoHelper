import type { PatientFileCategory } from '../types';
import {
  detectAllowedPatientFileMime,
  HEIC_FORMAT_ERROR_MESSAGE,
  isHeicBytes,
  MAX_PATIENT_FILE_BYTES,
  normalizePatientFileName,
  PATIENT_FILE_FORMAT_ERROR_MESSAGE,
  shouldOptimizePatientImage,
} from './patientFiles';

export const MAX_PATIENT_PHOTO_DIMENSION = 2560;
export const MAX_PATIENT_THUMB_DIMENSION = 480;
const PHOTO_QUALITY = 0.85;
const THUMB_QUALITY = 0.72;

export interface PreparedPatientFile {
  name: string;
  mimeType: string;
  sizeBytes: number;
  /** Binario listo para enviar por multipart/form-data (sin base64). */
  blob: Blob;
  thumbBlob?: Blob;
  optimized: boolean;
  originalSizeBytes: number;
}

export class PatientFileValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PatientFileValidationError';
  }
}

async function readHeaderBytes(file: Blob): Promise<Uint8Array> {
  const slice = file.slice(0, 1024);
  const buffer = await slice.arrayBuffer();
  return new Uint8Array(buffer);
}

async function loadImageSource(
  file: Blob
): Promise<{ source: CanvasImageSource; width: number; height: number; revoke?: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        revoke: () => bitmap.close(),
      };
    } catch {
      // Fallback a HTMLImageElement (navegadores sin createImageBitmap).
    }
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('image decode failed'));
      image.src = objectUrl;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      revoke: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });
}

async function encodeCanvas(
  canvas: HTMLCanvasElement,
  quality: number
): Promise<{ blob: Blob; mimeType: 'image/webp' | 'image/jpeg'; ext: 'webp' | 'jpg' }> {
  const webp = await canvasToBlob(canvas, 'image/webp', quality);
  if (webp && webp.type === 'image/webp' && webp.size > 0) {
    return { blob: webp, mimeType: 'image/webp', ext: 'webp' };
  }
  const jpeg = await canvasToBlob(canvas, 'image/jpeg', Math.min(0.92, quality + 0.02));
  if (jpeg && jpeg.size > 0) {
    return { blob: jpeg, mimeType: 'image/jpeg', ext: 'jpg' };
  }
  throw new PatientFileValidationError('No se pudo optimizar la imagen en este dispositivo.');
}

function renderScaled(
  source: CanvasImageSource,
  width: number,
  height: number,
  maxDimension: number
): HTMLCanvasElement {
  const scale = Math.min(1, maxDimension / Math.max(width, height));
  const targetWidth = Math.max(1, Math.round(width * scale));
  const targetHeight = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new PatientFileValidationError('No se pudo procesar la imagen en este dispositivo.');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  // Fondo blanco para PNG con transparencia al pasar a JPEG.
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetWidth, targetHeight);
  ctx.drawImage(source, 0, 0, targetWidth, targetHeight);
  return canvas;
}

function withExtension(name: string, ext: string): string {
  const base = normalizePatientFileName(name).replace(/\.[^./\\]+$/, '');
  return `${base || 'foto'}.${ext}`;
}

/**
 * Optimiza fotos clínicas en el navegador: redimensiona a 2560 px, recodifica
 * a WebP/JPEG de alta calidad (sin EXIF/GPS) y genera una miniatura liviana.
 * También intenta convertir HEIC/HEIF si el navegador puede decodificarlo.
 * El resto de los archivos (radiografías, PDF, DICOM, TIFF, ZIP) se suben intactos.
 */
export async function preparePatientFileForUpload(
  file: File,
  category: PatientFileCategory
): Promise<PreparedPatientFile> {
  const header = await readHeaderBytes(file);
  const detectedMime = detectAllowedPatientFileMime(header);
  const heic = isHeicBytes(header);
  const photoOptimizable =
    category === 'foto_clinica' &&
    ((detectedMime?.startsWith('image/') &&
      detectedMime !== 'image/tiff' &&
      shouldOptimizePatientImage(category, detectedMime)) ||
      heic);

  if (photoOptimizable) {
    let decoded: Awaited<ReturnType<typeof loadImageSource>> | null = null;
    try {
      decoded = await loadImageSource(file);
      const mainCanvas = renderScaled(
        decoded.source,
        decoded.width,
        decoded.height,
        MAX_PATIENT_PHOTO_DIMENSION
      );
      const main = await encodeCanvas(mainCanvas, PHOTO_QUALITY);
      if (main.blob.size > MAX_PATIENT_FILE_BYTES) {
        throw new PatientFileValidationError(
          'La foto optimizada sigue superando el límite de 15 MB por archivo.'
        );
      }
      const thumbCanvas = renderScaled(
        decoded.source,
        decoded.width,
        decoded.height,
        MAX_PATIENT_THUMB_DIMENSION
      );
      const thumb = await encodeCanvas(thumbCanvas, THUMB_QUALITY);
      return {
        name: withExtension(file.name, main.ext),
        mimeType: main.mimeType,
        sizeBytes: main.blob.size,
        blob: main.blob,
        thumbBlob: thumb.blob,
        optimized: true,
        originalSizeBytes: file.size,
      };
    } catch (err) {
      if (err instanceof PatientFileValidationError) throw err;
      if (heic) {
        throw new PatientFileValidationError(HEIC_FORMAT_ERROR_MESSAGE);
      }
      // Si el navegador no pudo decodificar la imagen (por ejemplo una foto
      // dañada o un formato no soportado), se intenta subir intacta y el
      // servidor validará firma binaria y tamaño.
      if (detectedMime) {
        // Continúa al flujo intacto.
      } else {
        throw new PatientFileValidationError(PATIENT_FILE_FORMAT_ERROR_MESSAGE);
      }
    } finally {
      decoded?.revoke?.();
    }
  }

  if (heic) {
    throw new PatientFileValidationError(HEIC_FORMAT_ERROR_MESSAGE);
  }
  if (file.size > MAX_PATIENT_FILE_BYTES) {
    throw new PatientFileValidationError('El archivo supera el límite de 15 MB por archivo.');
  }
  if (!detectedMime) {
    throw new PatientFileValidationError(PATIENT_FILE_FORMAT_ERROR_MESSAGE);
  }
  return {
    name: normalizePatientFileName(file.name),
    mimeType: detectedMime,
    sizeBytes: file.size,
    blob: file,
    optimized: false,
    originalSizeBytes: file.size,
  };
}
