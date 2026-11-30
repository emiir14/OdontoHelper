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
/** Margen de seguridad bajo el límite de 25 MB del plan gratuito. */
export const GROQ_MAX_UPLOAD_BYTES = 24 * 1024 * 1024;

/**
 * Límites cuando se usa el proxy `/api/groq-transcribe`.
 * Vercel acepta como máximo 4,5 MB por request en el plan Hobby: 2 minutos de
 * WAV 16 kHz mono pesan ≈ 3,8 MB, así que dejamos margen para el multipart.
 */
export const GROQ_PROXY_MAX_CHUNK_SECONDS = 120;
export const GROQ_PROXY_MAX_UPLOAD_BYTES = 4.5 * 1024 * 1024;

export interface TrimResult {
  samples: Float32Array;
  /** Desplazamiento del audio recortado respecto del original (segundos). */
  startSec: number;
  endSec: number;
  wasTrimmed: boolean;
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
  const rmsThreshold = options.rmsThreshold ?? 0.006;
  const padSec = options.padSec ?? 0.2;

  const totalDuration = samples.length / sampleRate;
  const frameSize = Math.max(1, Math.floor((sampleRate * frameMs) / 1000));
  const frameCount = Math.floor(samples.length / frameSize);

  if (frameCount === 0) {
    return { samples, startSec: 0, endSec: totalDuration, wasTrimmed: false };
  }

  let firstVoice = -1;
  let lastVoice = -1;

  for (let frame = 0; frame < frameCount; frame++) {
    const start = frame * frameSize;
    let sumSquares = 0;
    for (let i = 0; i < frameSize; i++) {
      const value = samples[start + i];
      sumSquares += value * value;
    }
    const rms = Math.sqrt(sumSquares / frameSize);
    if (rms >= rmsThreshold) {
      if (firstVoice === -1) firstVoice = frame;
      lastVoice = frame;
    }
  }

  if (firstVoice === -1) {
    // Sin voz detectable: devolvemos el audio tal cual para que el modelo decida.
    return { samples, startSec: 0, endSec: totalDuration, wasTrimmed: false };
  }

  const padFrames = Math.ceil(padSec / (frameMs / 1000));
  const startFrame = Math.max(0, firstVoice - padFrames);
  const endFrame = Math.min(frameCount, lastVoice + padFrames + 1);

  const startSample = startFrame * frameSize;
  const endSample = Math.min(samples.length, endFrame * frameSize);

  if (startSample === 0 && endSample === samples.length) {
    return { samples, startSec: 0, endSec: totalDuration, wasTrimmed: false };
  }

  return {
    samples: samples.slice(startSample, endSample),
    startSec: startSample / sampleRate,
    endSec: endSample / sampleRate,
    wasTrimmed: true,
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
