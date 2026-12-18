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
  'application/pdf',
  'application/dicom',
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
  // PDF: %PDF-
  if (hasAsciiAt(bytes, '%PDF-', 0)) {
    return 'application/pdf';
  }
  // DICOM (Parte 10): preámbulo de 128 bytes + "DICM" en el offset 128.
  if (bytes.length >= 132 && hasAsciiAt(bytes, 'DICM', 128)) {
    return 'application/dicom';
  }
  return null;
}

export function isPreviewablePatientFileMime(mimeType: string): boolean {
  return mimeType.startsWith('image/') || mimeType === 'application/pdf';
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
  return isPhotoCategory(category) && mimeType.startsWith('image/');
}
