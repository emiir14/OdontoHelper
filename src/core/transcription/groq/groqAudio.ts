/**
 * Utilidades de audio para enviar a Groq.
 *
 * Whisper trabaja a 16 kHz mono. La app ya guarda PCM Float32 a esa frecuencia,
 * así que solo hace falta recortar silencios de los extremos (Groq factura el
 * archivo completo, incluido el silencio), empaquetar en WAV PCM 16 bits y
 * partir en bloques que entren en el límite de subida.
 */

export const GROQ_SAMPLE_RATE = 16000;
/** 10 minutos de WAV 16 kHz mono ≈ 19,2 MB, por debajo del límite de 25 MB. */
export const GROQ_MAX_CHUNK_SECONDS = 600;
/** Groq limita el prompt de Whisper a 896 bytes UTF-8 (no caracteres). */
export const GROQ_PROMPT_MAX_BYTES = 896;
/** Alias histórico; el límite real se mide en bytes UTF-8. */
export const GROQ_PROMPT_MAX_CHARS = GROQ_PROMPT_MAX_BYTES;

/**
 * Recorta el prompt al límite de Groq (bytes UTF-8) conservando el final
 * (contexto rodante) y sin partir caracteres multibyte.
 */
export function clampGroqPrompt(
  prompt: string,
  maxBytes: number = GROQ_PROMPT_MAX_BYTES
): string {
  const trimmed = prompt.trim();
  if (maxBytes <= 0) return '';
  const encoded = new TextEncoder().encode(trimmed);
  if (encoded.length <= maxBytes) return trimmed;
  let start = encoded.length - maxBytes;
  // Avanzar hasta el siguiente carácter UTF-8 completo (no iniciar en 10xxxxxx).
  while (start < encoded.length && (encoded[start] & 0xc0) === 0x80) {
    start++;
  }
  return new TextDecoder().decode(encoded.subarray(start)).trimStart();
}

/**
 * Límites del proxy `/api/groq-transcribe` en Cloudflare Workers:
 * 2 minutos de WAV 16 kHz mono ≈ 3,8 MB, rápidos y confiables en Workers free tier.
 */
export const GROQ_PROXY_MAX_CHUNK_SECONDS = 120;
export const GROQ_PROXY_MAX_UPLOAD_BYTES = 4.5 * 1024 * 1024;

/**
 * Segundos mínimos de voz para enviar un dictado a la nube.
 * Por debajo de este piso la calidad cae, la facturación es la misma (mínimo de
 * 10 s por request) y suelen aparecer alucinaciones, así que se avisa al usuario.
 */
export const GROQ_MIN_AUDIO_SECONDS = 5;

/** Groq factura un mínimo de 10 s por request aunque el audio sea más corto. */
export const GROQ_MIN_BILLED_SECONDS = 10;

/** Los clips cortos usan un recorte más conservador para no comerse el arranque. */
const SHORT_CLIP_SECONDS = 30;

export interface TrimResult {
  samples: Float32Array;
  /** Desplazamiento del audio recortado respecto del original (segundos). */
  startSec: number;
  endSec: number;
  wasTrimmed: boolean;
  /** false cuando no se detectó voz por encima del ruido de fondo. */
  speechDetected: boolean;
}

export interface AudioChunkSlice {
  /** Desplazamiento de este bloque dentro del audio recibido (segundos). */
  offsetSec: number;
  samples: Float32Array;
}

function writeAscii(view: DataView, offset: number, text: string) {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

/**
 * Empaqueta PCM Float32 mono en un WAV PCM 16 bits (el formato que acepta Groq).
 */
export function encodeWav16BitMono(
  samples: Float32Array,
  sampleRate: number = GROQ_SAMPLE_RATE
): Blob {
  const bytesPerSample = 2;
  const dataSize = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // tamaño del bloque fmt
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true); // byte rate
  view.setUint16(32, bytesPerSample, true); // block align
  view.setUint16(34, 16, true); // bits por muestra
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

/**
 * Recorta silencio al inicio y al final usando RMS por ventanas de 20 ms.
 * No toca el audio del medio: solo evita pagar cupo por la sala en silencio.
 *
 * En clips cortos (dictados) el umbral se adapta al ruido de fondo y el margen
 * es más generoso, para no cortar el arranque o el final de una frase.
 */
export function trimSilence(
  samples: Float32Array,
  options: {
    sampleRate?: number;
    frameMs?: number;
    rmsThreshold?: number;
    padSec?: number;
  } = {}
): TrimResult {
  const sampleRate = options.sampleRate ?? GROQ_SAMPLE_RATE;
  const frameMs = options.frameMs ?? 20;

  const totalDuration = samples.length / sampleRate;
  const isShortClip = totalDuration <= SHORT_CLIP_SECONDS;
  const padSec = options.padSec ?? (isShortClip ? 0.5 : 0.2);
  const frameSize = Math.max(1, Math.floor((sampleRate * frameMs) / 1000));
  const frameCount = Math.floor(samples.length / frameSize);

  if (frameCount === 0) {
    return {
      samples,
      startSec: 0,
      endSec: totalDuration,
      wasTrimmed: false,
      speechDetected: false,
    };
  }

  const frameRms: number[] = new Array(frameCount);
  for (let frame = 0; frame < frameCount; frame++) {
    const start = frame * frameSize;
    let sumSquares = 0;
    for (let i = 0; i < frameSize; i++) {
      const value = samples[start + i];
      sumSquares += value * value;
    }
    frameRms[frame] = Math.sqrt(sumSquares / frameSize);
  }

  // Piso de ruido: percentil 10 de las ventanas. El umbral sube con el ruido de
  // fondo para no confundir ventilador/ambiente con voz en grabaciones cortas.
  const sortedRms = [...frameRms].sort((a, b) => a - b);
  const noiseFloor = sortedRms[Math.floor(sortedRms.length * 0.1)] ?? 0;
  const baseThreshold = isShortClip ? 0.004 : 0.006;
  const rmsThreshold =
    options.rmsThreshold ?? Math.max(baseThreshold, noiseFloor * (isShortClip ? 2.5 : 3));

  let firstVoice = -1;
  let lastVoice = -1;

  for (let frame = 0; frame < frameCount; frame++) {
    if (frameRms[frame] >= rmsThreshold) {
      if (firstVoice === -1) firstVoice = frame;
      lastVoice = frame;
    }
  }

  if (firstVoice === -1) {
    // Sin voz detectable: devolvemos el audio tal cual para que el llamador decida.
    return {
      samples,
      startSec: 0,
      endSec: totalDuration,
      wasTrimmed: false,
      speechDetected: false,
    };
  }

  const padFrames = Math.ceil(padSec / (frameMs / 1000));
  const startFrame = Math.max(0, firstVoice - padFrames);
  const endFrame = Math.min(frameCount, lastVoice + padFrames + 1);

  const startSample = startFrame * frameSize;
  const endSample = Math.min(samples.length, endFrame * frameSize);

  if (startSample === 0 && endSample === samples.length) {
    return {
      samples,
      startSec: 0,
      endSec: totalDuration,
      wasTrimmed: false,
      speechDetected: true,
    };
  }

  return {
    samples: samples.slice(startSample, endSample),
    startSec: startSample / sampleRate,
    endSec: endSample / sampleRate,
    wasTrimmed: true,
    speechDetected: true,
  };
}

/**
 * Divide el audio en bloques de duración máxima (por defecto 10 minutos).
 * El último bloque puede ser más corto.
 */
export function splitAudioForUpload(
  samples: Float32Array,
  sampleRate: number = GROQ_SAMPLE_RATE,
  maxSeconds: number = GROQ_MAX_CHUNK_SECONDS
): AudioChunkSlice[] {
  if (samples.length === 0) return [];

  const maxSamples = Math.max(1, Math.floor(maxSeconds * sampleRate));
  if (samples.length <= maxSamples) {
    return [{ offsetSec: 0, samples }];
  }

  const chunks: AudioChunkSlice[] = [];
  for (let start = 0; start < samples.length; start += maxSamples) {
    const end = Math.min(samples.length, start + maxSamples);
    chunks.push({
      offsetSec: start / sampleRate,
      // Vista sin copia: el WAV se construye igual en un buffer nuevo.
      samples: samples.subarray(start, end),
    });
  }
  return chunks;
}

export function durationSeconds(
  samples: Float32Array,
  sampleRate: number = GROQ_SAMPLE_RATE
): number {
  return samples.length / sampleRate;
}

/** Amplitud máxima (0..1). Distingue silencio absoluto de una grabación muy baja. */
export function peakAmplitude(samples: Float32Array): number {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const value = Math.abs(samples[i]);
    if (value > peak) peak = value;
  }
  return peak;
}

export interface WavAudioInfo {
  durationSeconds: number;
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  dataBytes: number;
}

/**
 * Lee la duración real de un WAV PCM desde su cabecera (RIFF/WAVE).
 * El Worker la usa para descontar la cuota de grabación según el audio que
 * realmente se envía a Groq, sin confiar en valores declarados por el cliente.
 * Devuelve null si el archivo no es un WAV PCM válido o está truncado.
 */
export function parseWavAudioInfo(input: ArrayBuffer | Uint8Array): WavAudioInfo | null {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 44) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunkId = (offset: number) =>
    String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);

  if (chunkId(0) !== 'RIFF' || chunkId(8) !== 'WAVE') return null;

  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let fmtFound = false;
  let dataBytes = 0;
  let offset = 12;

  while (offset + 8 <= bytes.length) {
    const id = chunkId(offset);
    const declaredSize = view.getUint32(offset + 4, true);
    const body = offset + 8;
    const available = Math.max(0, bytes.length - body);

    if (id === 'fmt ') {
      if (declaredSize < 16 || available < 16) return null;
      audioFormat = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      bitsPerSample = view.getUint16(body + 14, true);
      if (audioFormat !== 1) return null;
      if (!channels || !sampleRate || !bitsPerSample || bitsPerSample % 8 !== 0) return null;
      if (channels > 8 || sampleRate > 384000 || bitsPerSample > 32) return null;
      fmtFound = true;
    } else if (id === 'data') {
      if (!fmtFound) return null;
      // Algunos grabadores dejan el tamaño en 0xFFFFFFFF: usamos los bytes reales.
      dataBytes =
        declaredSize === 0xffffffff || declaredSize > available ? available : declaredSize;
      break;
    }

    const step = declaredSize + (declaredSize % 2);
    if (step <= 0 || declaredSize === 0xffffffff) break;
    offset = body + step;
  }

  if (!fmtFound || dataBytes <= 0) return null;
  const bytesPerSecond = sampleRate * channels * (bitsPerSample / 8);
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return null;
  const durationSeconds = dataBytes / bytesPerSecond;
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return null;

  return { durationSeconds, sampleRate, channels, bitsPerSample, dataBytes };
}
