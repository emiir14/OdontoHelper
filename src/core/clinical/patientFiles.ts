/**
 * Reglas compartidas (cliente + Worker) para los archivos clínicos de pacientes.
 * Se mantiene sin dependencias de DOM para poder importarse desde el Worker.
 */

export const MAX_PATIENT_FILE_BYTES = 15 * 1024 * 1024; // 15 MB por archivo
export const MAX_PATIENT_FILE_THUMB_BYTES = 512 * 1024; // 512 KB para miniaturas

export const ALLOWED_PATIENT_FILE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/tiff',
  'application/pdf',
  'application/dicom',
  'application/zip',
] as const;

export type AllowedPatientFileMimeType =
  (typeof ALLOWED_PATIENT_FILE_MIME_TYPES)[number];

function startsWithBytes(bytes: Uint8Array, signature: number[], offset = 0): boolean {
  if (bytes.length < offset + signature.length) return false;
  for (let i = 0; i < signature.length; i++) {
    if (bytes[offset + i] !== signature[i]) return false;
  }
  return true;
}

function hasAsciiAt(bytes: Uint8Array, text: string, offset: number): boolean {
  if (bytes.length < offset + text.length) return false;
  for (let i = 0; i < text.length; i++) {
    if (bytes[offset + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

function findAsciiWithin(bytes: Uint8Array, text: string, maxOffset: number): boolean {
  const limit = Math.min(maxOffset, bytes.length - text.length);
  for (let offset = 0; offset <= limit; offset++) {
    if (hasAsciiAt(bytes, text, offset)) return true;
  }
  return false;
}

const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'heif', 'mif1', 'msf1']);

/**
 * Detecta fotos HEIC/HEIF (iPhone en modo Alta eficiencia). No están en la
 * allowlist binaria; el cliente intenta convertirlas a WebP/JPEG si el
 * navegador puede decodificarlas y, si no, muestra un mensaje claro.
 */
export function isHeicBytes(bytes: Uint8Array): boolean {
  if (!bytes || bytes.length < 12) return false;
  if (!hasAsciiAt(bytes, 'ftyp', 4)) return false;
  const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]).toLowerCase();
  return HEIC_BRANDS.has(brand);
}

/**
 * Detecta el tipo real del archivo a partir de su firma binaria (magic bytes).
 * Devuelve `null` si el contenido no pertenece a la allowlist.
 */
export function detectAllowedPatientFileMime(
  bytes: Uint8Array
): AllowedPatientFileMimeType | null {
  if (!bytes || bytes.length < 4) return null;

  // JPEG: FF D8 FF
  if (startsWithBytes(bytes, [0xff, 0xd8, 0xff])) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return 'image/png';
  }
  // WebP: RIFF....WEBP
  if (hasAsciiAt(bytes, 'RIFF', 0) && hasAsciiAt(bytes, 'WEBP', 8)) {
    return 'image/webp';
  }
  // TIFF: II*\0 (little endian) o MM\0* (big endian). Se guarda intacto.
  if (
    startsWithBytes(bytes, [0x49, 0x49, 0x2a, 0x00]) ||
    startsWithBytes(bytes, [0x4d, 0x4d, 0x00, 0x2a])
  ) {
    return 'image/tiff';
  }
  // PDF: %PDF- (algunos escáneres agregan bytes previos; se acepta hasta 1 KB).
  if (findAsciiWithin(bytes, '%PDF-', 1024)) {
    return 'application/pdf';
  }
  // ZIP (por ejemplo una serie de tomografía/CBCT empaquetada, sin descomprimir).
  if (
    startsWithBytes(bytes, [0x50, 0x4b, 0x03, 0x04]) ||
    startsWithBytes(bytes, [0x50, 0x4b, 0x05, 0x06]) ||
    startsWithBytes(bytes, [0x50, 0x4b, 0x07, 0x08])
  ) {
    return 'application/zip';
  }
  // DICOM (Parte 10): preámbulo de 128 bytes + "DICM" en el offset 128.
  if (bytes.length >= 132 && hasAsciiAt(bytes, 'DICM', 128)) {
    return 'application/dicom';
  }
  return null;
}

export function isPreviewablePatientFileMime(mimeType: string): boolean {
  if (mimeType === 'application/pdf') return true;
  return mimeType.startsWith('image/') && mimeType !== 'image/tiff';
}

export function normalizePatientFileName(name: string): string {
  const trimmed = (name || '').trim();
  const base = trimmed.replace(/[\\/]/g, '_').replace(/[\u0000-\u001f]/g, '');
  return base.slice(0, 200) || 'archivo';
}

export function isPhotoCategory(category: string): boolean {
  return category === 'foto_clinica';
}

/** Categorías que admiten optimización de imagen con pérdida controlada en el cliente. */
export function shouldOptimizePatientImage(category: string, mimeType: string): boolean {
  return (
    isPhotoCategory(category) &&
    mimeType.startsWith('image/') &&
    mimeType !== 'image/tiff'
  );
}

export const PATIENT_FILE_FORMAT_ERROR_MESSAGE =
  'Formato no permitido. Solo se aceptan imágenes JPG, PNG, WebP o TIFF, documentos PDF, estudios DICOM (también en ZIP) y archivos ZIP.';

export const HEIC_FORMAT_ERROR_MESSAGE =
  'Las fotos HEIC/HEIF de iPhone no se pueden procesar en este navegador. En el iPhone cambiá Ajustes › Cámara › Formatos a "Más compatible" o convertí la foto a JPG antes de subirla.';
