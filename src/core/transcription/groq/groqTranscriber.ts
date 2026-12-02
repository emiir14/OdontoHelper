/**
 * Orquestador de transcripción en la nube.
 *
 * Toma el audio completo de la consulta, lo recorta, lo parte en bloques y lo
 * envía a Groq. A diferencia del motor local (que transcribe fragmentos de VAD
 * de 24 s), acá Whisper recibe hasta 10 minutos seguidos de contexto, lo que
 * mejora la puntuación y la coherencia del texto clínico.
 */

import { GroqModelId } from './groqConfig';
import {
  durationSeconds,
  encodeWav16BitMono,
  GROQ_MIN_AUDIO_SECONDS,
  GROQ_MIN_BILLED_SECONDS,
  GROQ_PROXY_MAX_CHUNK_SECONDS,
  GROQ_PROXY_MAX_UPLOAD_BYTES,
  GROQ_SAMPLE_RATE,
  peakAmplitude,
  splitAudioForUpload,
  trimSilence,
} from './groqAudio';
import {
  GroqApiError,
  toSingleSegment,
  transcribeGroqAudio,
} from './groqClient';
import {
  applyGroqUsageCorrection,
  recordGroqUsage,
  syncGroqHourlyQuota,
  updateGroqQuotaLimits,
} from './groqQuota';

export interface CloudSegment {
  start: number;
  end: number;
  text: string;
}

export interface CloudProgress {
  percent: number;
  chunkIndex: number;
  totalChunks: number;
  statusText: string;
  lastTranscribedText?: string;
}

export interface CloudTranscriptionParams {
  samples: Float32Array;
  model: GroqModelId;
  prompt?: string;
  signal?: AbortSignal;
  shouldCancel?: () => boolean;
  onProgress?: (progress: CloudProgress) => void;
}

export interface CloudTranscriptionResult {
  segments: CloudSegment[];
  /** Segundos de audio facturados (incluye el mínimo de 10 s por request). */
  usedSeconds: number;
  originalDurationSec: number;
  sentDurationSec: number;
  trimmedStartSec: number;
  language?: string;
}

export class CloudTranscriptionCancelledError extends Error {
  constructor() {
    super('Transcripción cancelada por el usuario');
    this.name = 'CloudTranscriptionCancelledError';
  }
}

/**
 * El audio no llega al mínimo para transcribir en la nube. No es un fallo del
 * servicio: se avisa al usuario y no se gasta cupo ni se carga el motor local.
 */
export class CloudAudioTooShortError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CloudAudioTooShortError';
  }
}

/**
 * Segundos que factura el servicio por un bloque. Groq aplica un mínimo de 10 s
 * por request, así que un dictado de 4 s descuenta 10 s del cupo.
 */
export function billableAudioSeconds(sentSeconds: number): number {
  if (!Number.isFinite(sentSeconds) || sentSeconds <= 0) return 0;
  return Math.max(GROQ_MIN_BILLED_SECONDS, sentSeconds);
}

/**
 * Devuelve el mensaje de aviso si el audio no sirve para la nube, o null si
 * cumple el mínimo. Se usa antes de gastar una request.
 *
 * `peakAmplitude` permite distinguir un audio realmente mudo de una grabación
 * con poco volumen: en este último caso se envía igual para no bloquear al
 * profesional por un umbral conservador.
 */
export function describeCloudAudioShortage(
  sentSeconds: number,
  speechDetected: boolean,
  peakAmplitude = 1
): string | null {
  if (!speechDetected && peakAmplitude < 0.001) {
    return `No se detectó voz en el audio. Para transcribir en la nube grabá al menos ${GROQ_MIN_AUDIO_SECONDS} segundos hablando.`;
  }
  if (sentSeconds < GROQ_MIN_AUDIO_SECONDS) {
    const measured = sentSeconds.toFixed(1).replace('.', ',');
    return `El dictado tiene ${measured} s de voz y la nube necesita al menos ${GROQ_MIN_AUDIO_SECONDS} segundos. Grabá un poco más para transcribirlo.`;
  }
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Transcribe el audio completo con Groq.
 * Lanza GroqApiError si Groq rechaza la solicitud, para que el llamador decida
 * si cae al motor local.
 */
export async function transcribeInCloud(
  params: CloudTranscriptionParams
): Promise<CloudTranscriptionResult> {
  const {
    samples,
    model,
    prompt,
    signal,
    shouldCancel,
    onProgress,
  } = params;

  const originalDurationSec = durationSeconds(samples);
  if (samples.length === 0) {
    return {
      segments: [],
      usedSeconds: 0,
      originalDurationSec: 0,
      sentDurationSec: 0,
      trimmedStartSec: 0,
    };
  }

  const maxUploadBytes = GROQ_PROXY_MAX_UPLOAD_BYTES;

  const trimmed = trimSilence(samples);
  const sentDurationSec = durationSeconds(trimmed.samples);

  // No gastar una request (ni el mínimo facturado de 10 s) con audio inservible.
  const shortage = describeCloudAudioShortage(
    sentDurationSec,
    trimmed.speechDetected,
    peakAmplitude(samples)
  );
  if (shortage) {
    throw new CloudAudioTooShortError(shortage);
  }

  const chunks = splitAudioForUpload(
    trimmed.samples,
    GROQ_SAMPLE_RATE,
    GROQ_PROXY_MAX_CHUNK_SECONDS
  );

  const segments: CloudSegment[] = [];
  let usedSeconds = 0;
  let language: string | undefined;
  let rollingContext = '';

  for (let index = 0; index < chunks.length; index++) {
    if (shouldCancel?.() || signal?.aborted) {
      throw new CloudTranscriptionCancelledError();
    }

    const chunk = chunks[index];
    const chunkDurationSec = durationSeconds(chunk.samples);
    const billedSeconds = billableAudioSeconds(chunkDurationSec);
    const baseOffsetSec = trimmed.startSec + chunk.offsetSec;

    onProgress?.({
      percent: 12 + Math.round((index / Math.max(1, chunks.length)) * 80),
      chunkIndex: index,
      totalChunks: chunks.length,
      statusText:
        chunks.length === 1
          ? 'Transcribiendo en la nube...'
          : `Transcribiendo en la nube: bloque ${index + 1} de ${chunks.length}...`,
    });

    const blob = encodeWav16BitMono(chunk.samples);
    if (blob.size > maxUploadBytes) {
      throw new GroqApiError(
        'El bloque de audio supera el límite de subida del servicio en la nube.',
        'payload',
        413
      );
    }

    // Contexto rodante: el final del bloque anterior ayuda a mantener nombres,
    // piezas dentales y puntuación entre bloques de 10 minutos.
    const chunkPrompt = [prompt, rollingContext]
      .filter((part): part is string => Boolean(part && part.trim()))
      .join(' ')
      .slice(-900);

    let response;
    const requestStartedAt =
      typeof performance !== 'undefined' ? performance.now() : Date.now();
    try {
      response = await transcribeGroqAudio({
        model,
        blob,
        prompt: chunkPrompt || undefined,
        signal,
      });
    } catch (err) {
      // Un reintento único para fallos transitorios de red o 5xx.
      if (
        err instanceof GroqApiError &&
        (err.kind === 'network' || err.kind === 'server') &&
        !signal?.aborted
      ) {
        await sleep(1200);
        response = await transcribeGroqAudio({
          model,
          blob,
          prompt: chunkPrompt || undefined,
          signal,
        });
      } else {
        if (err instanceof GroqApiError && err.kind === 'rate_limit' && err.details) {
          if (err.details.scope === 'day' && typeof err.details.usedSeconds === 'number') {
            applyGroqUsageCorrection(err.details.usedSeconds, model);
          }
          if (typeof err.details.limitSeconds === 'number') {
            if (err.details.scope === 'hour') {
              // El 429 informa el total usado real en la ventana de una hora.
              if (typeof err.details.usedSeconds === 'number') {
                syncGroqHourlyQuota(
                  Math.max(0, err.details.limitSeconds - err.details.usedSeconds),
                  err.details.limitSeconds,
                  model
                );
              } else {
                updateGroqQuotaLimits({ hourlySeconds: err.details.limitSeconds }, model);
              }
            } else if (err.details.scope === 'day') {
              updateGroqQuotaLimits({ dailySeconds: err.details.limitSeconds }, model);
            }
          }
        }
        throw err;
      }
    }

    // Contabilidad del cupo: Groq descuenta el audio enviado, no el procesado.
    const requestMs =
      (typeof performance !== 'undefined' ? performance.now() : Date.now()) - requestStartedAt;
    const requestSec = Math.max(0.001, requestMs / 1000);
    console.info(
      `[Groq] Bloque ${index + 1}/${chunks.length}: ${chunkDurationSec.toFixed(1)} s de audio en ${requestSec.toFixed(2)} s (${(chunkDurationSec / requestSec).toFixed(0)}× tiempo real).`,
      { model, bytes: blob.size }
    );
    if (billedSeconds > chunkDurationSec + 0.05) {
      console.info(
        `[Groq] Se factura el mínimo de ${GROQ_MIN_BILLED_SECONDS} s por request (audio enviado: ${chunkDurationSec.toFixed(1)} s).`
      );
    }
    const usageNow = Date.now();
    usedSeconds += billedSeconds;
    recordGroqUsage(billedSeconds, model, usageNow);
    const { hourlySeconds, hourlyRemainingSeconds, requestsPerDay } = response.limits;
    // Los headers son autoritativos para la ventana móvil de una hora.
    if (hourlySeconds !== undefined && hourlyRemainingSeconds !== undefined) {
      syncGroqHourlyQuota(hourlyRemainingSeconds, hourlySeconds, model, usageNow);
    } else if (hourlySeconds !== undefined) {
      updateGroqQuotaLimits({ hourlySeconds }, model, usageNow);
    }
    if (requestsPerDay !== undefined) {
      updateGroqQuotaLimits({ requestsPerDay }, model, usageNow);
    }

    language = response.language || language;

    const chunkSegments =
      response.segments.length > 0
        ? response.segments
        : toSingleSegment(response.text, 0, chunkDurationSec);

    for (const segment of chunkSegments) {
      const start = baseOffsetSec + Math.max(0, segment.start);
      const rawEnd = baseOffsetSec + (segment.end > 0 ? segment.end : chunkDurationSec);
      const end = Math.max(start + 0.1, rawEnd);
      const text = segment.text.trim();
      if (!text) continue;
      segments.push({ start, end, text });
    }

    if (response.text.trim()) {
      rollingContext = response.text.trim().slice(-320);
    }

    onProgress?.({
      percent: 12 + Math.round(((index + 1) / Math.max(1, chunks.length)) * 80),
      chunkIndex: index,
      totalChunks: chunks.length,
      statusText:
        chunks.length === 1
          ? 'Transcripción en la nube completada'
          : `Bloque ${index + 1} de ${chunks.length} transcrito`,
      lastTranscribedText: segments[segments.length - 1]?.text,
    });
  }

  return {
    segments: segments.sort((a, b) => a.start - b.start),
    usedSeconds,
    originalDurationSec,
    sentDurationSec,
    trimmedStartSec: trimmed.startSec,
    language,
  };
}
