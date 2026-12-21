import { applyGlossary, DEFAULT_DENTAL_GLOSSARY } from '../../../config/glossary';
import { isConsecutiveDuplicate, isHallucination } from '../../../config/hallucinations';
import type {
  IAudioStore,
  IGlossaryRepository,
  ISessionRepository,
  ISettingsRepository,
  ITranscriptRepository,
} from '../interfaces';
import type { TranscriptSegment, TranscriptionMode } from '../types';
import { wakeLockManager } from '../utils/wakeLockManager';
import {
  getGroqReadinessIssue,
  hasGroqServerStatus,
  isGroqReady,
  isGroqServerAvailable,
  readGroqConfig,
  refreshGroqServerStatus,
  type GroqModelId,
} from './groq/groqConfig';
import { GroqApiError } from './groq/groqClient';
import {
  CloudAudioTooShortError,
  CloudTranscriptionCancelledError,
  transcribeInCloud,
} from './groq/groqTranscriber';
import { buildSegmentPrompt } from './prompts';

export interface PipelineProgress {
  sessionId: string;
  percent: number;
  currentSegment: number;
  totalSegments: number;
  estimatedRemainingSec: number;
  statusText: string;
  lastTranscribedText?: string;
  currentSegmentTime?: string;
  activeBackend?: 'groq';
}

export interface PipelineRunInfo {
  engine: 'groq';
  usedSeconds: number;
  cloudModel?: GroqModelId;
}

export interface PipelineOptions {
  onCloudUnavailable?: (reason: string) => void;
  onCloudTooShort?: (message: string) => void;
}

/**
 * Combina el glosario base con el del consultorio.
 * Las entradas del consultorio pisan a las base cuando corrigen el mismo término.
 */
function mergeGlossaryEntries(
  ...lists: Array<Array<{ incorrect: string; correct: string }>>
): Array<{ incorrect: string; correct: string }> {
  const merged = new Map<string, { incorrect: string; correct: string }>();
  for (const list of lists) {
    for (const entry of list) {
      const key = entry?.incorrect?.trim().toLowerCase();
      if (!key) continue;
      merged.set(key, entry);
    }
  }
  return [...merged.values()];
}

export class TranscriptionPipeline {
  private isCancelled = false;
  private abortController: AbortController | null = null;
  private lastRunInfo: PipelineRunInfo | null = null;
  private readonly onCloudUnavailable?: (reason: string) => void;
  private readonly onCloudTooShort?: (message: string) => void;

  constructor(
    private sessionRepo: ISessionRepository,
    private transcriptRepo: ITranscriptRepository,
    private audioStore: IAudioStore,
    private glossaryRepo: IGlossaryRepository,
    private settingsRepo: ISettingsRepository,
    options: PipelineOptions = {}
  ) {
    this.onCloudUnavailable = options.onCloudUnavailable;
    this.onCloudTooShort = options.onCloudTooShort;
  }

  public cancel(): void {
    this.isCancelled = true;
    try {
      this.abortController?.abort();
    } catch {
      // Request may already be settled
    }
  }

  public getLastRunInfo(): PipelineRunInfo | null {
    return this.lastRunInfo;
  }

  public async run(
    sessionId: string,
    workspaceId: string,
    onProgress?: (progress: PipelineProgress) => void,
    onSegmentTranscribed?: (segment: TranscriptSegment) => void
  ): Promise<TranscriptSegment[]> {
    // No se resetea isCancelled: si el usuario canceló mientras se esperaba el
    // wake lock (o antes de invocar run), la cancelación debe respetarse.
    this.lastRunInfo = null;
    await wakeLockManager.acquire(`pipeline_${sessionId}`);

    try {
      if (this.isCancelled) {
        await this.sessionRepo.update(sessionId, { status: 'recorded' }).catch(() => {});
        throw new CloudTranscriptionCancelledError();
      }

      const session = await this.sessionRepo.getById(sessionId);
      if (!session) {
        throw new Error(`Sesión ${sessionId} no encontrada`);
      }

      await this.sessionRepo.update(sessionId, { status: 'transcribing', error: undefined });

      onProgress?.({
        sessionId,
        percent: 5,
        currentSegment: 0,
        totalSegments: 1,
        estimatedRemainingSec: 0,
        statusText: 'Preparando audio...',
        activeBackend: 'groq',
      });

      const fullAudio = await this.audioStore.getCombinedPcmFloat32(sessionId);
      if (fullAudio.length === 0) {
        throw new Error('No se encontraron datos de audio para esta sesión.');
      }

      await this.settingsRepo.get(workspaceId);
      const transcriptionMode: TranscriptionMode = 'dental';

      const groqConfig = readGroqConfig({ force: true });
      if (groqConfig.enabled && (!hasGroqServerStatus() || !isGroqServerAvailable())) {
        await refreshGroqServerStatus();
      }

      const currentGroqConfig = readGroqConfig({ force: true });
      const online = typeof navigator === 'undefined' || navigator.onLine !== false;
      const canUseCloud = isGroqReady(currentGroqConfig) && online;

      if (!canUseCloud) {
        const issue = !online
          ? 'No hay conexión a internet para transcribir.'
          : getGroqReadinessIssue(currentGroqConfig) ||
            'El servicio de transcripción no está listo.';
        this.onCloudUnavailable?.(issue);
        await this.sessionRepo.update(sessionId, { status: 'error', error: issue });
        throw new Error(issue);
      }

      return await this.runGroq(
        sessionId,
        workspaceId,
        fullAudio,
        transcriptionMode,
        currentGroqConfig.model,
        onProgress,
        onSegmentTranscribed
      );
    } catch (err) {
      if (err instanceof CloudTranscriptionCancelledError || this.isCancelled) {
        await this.sessionRepo.update(sessionId, { status: 'recorded' }).catch(() => {});
      }
      throw err;
    } finally {
      await wakeLockManager.release(`pipeline_${sessionId}`);
    }
  }

  private async runGroq(
    sessionId: string,
    workspaceId: string,
    fullAudio: Float32Array,
    transcriptionMode: TranscriptionMode,
    model: GroqModelId,
    onProgress?: (progress: PipelineProgress) => void,
    onSegmentTranscribed?: (segment: TranscriptSegment) => void
  ): Promise<TranscriptSegment[]> {
    const abortController = new AbortController();
    this.abortController = abortController;

    try {
      if (this.isCancelled) {
        throw new CloudTranscriptionCancelledError();
      }

      onProgress?.({
        sessionId,
        percent: 10,
        currentSegment: 0,
        totalSegments: 1,
        estimatedRemainingSec: 0,
        statusText: 'Enviando audio...',
        activeBackend: 'groq',
      });

      const glossaryEntries = mergeGlossaryEntries(
        DEFAULT_DENTAL_GLOSSARY,
        await this.glossaryRepo.getAll(workspaceId)
      );
      const prompt = buildSegmentPrompt(transcriptionMode);

      if (this.isCancelled) {
        throw new CloudTranscriptionCancelledError();
      }

      const cloud = await transcribeInCloud({
        samples: fullAudio,
        model,
        prompt,
        signal: abortController.signal,
        shouldCancel: () => this.isCancelled,
        onProgress: (progress) => {
          onProgress?.({
            sessionId,
            percent: Math.min(96, progress.percent),
            currentSegment: progress.chunkIndex + 1,
            totalSegments: progress.totalChunks,
            estimatedRemainingSec: 0,
            statusText: progress.statusText,
            lastTranscribedText: progress.lastTranscribedText,
            activeBackend: 'groq',
          });
        },
      });

      if (this.isCancelled) {
        throw new CloudTranscriptionCancelledError();
      }

      const now = Date.now();
      const created: TranscriptSegment[] = [];
      let previousText = '';

      for (let i = 0; i < cloud.segments.length; i++) {
        const rawText = cloud.segments[i].text.trim();
        if (!rawText) continue;
        if (isHallucination(rawText) || isConsecutiveDuplicate(rawText, previousText)) continue;

        const processedText = applyGlossary(rawText, glossaryEntries);

        const segment: TranscriptSegment = {
          id: `seg_${sessionId}_${now}_${i}`,
          sessionId,
          start: cloud.segments[i].start,
          end: cloud.segments[i].end,
          text: processedText,
          originalText: rawText,
          edited: false,
          createdAt: now,
          updatedAt: now,
        };

        created.push(segment);
        previousText = processedText;
      }

      if (this.isCancelled) {
        throw new CloudTranscriptionCancelledError();
      }

      // saveSegments hace un reemplazo atómico (PUT replace): recién cuando la
      // nueva transcripción queda persistida se notifica a la UI y se reemplaza
      // la anterior. Si el guardado falla, la transcripción previa se conserva.
      if (created.length > 0) {
        await this.transcriptRepo.saveSegments(created);
        for (const segment of created) {
          onSegmentTranscribed?.(segment);
        }
      } else {
        const existing = await this.transcriptRepo.getBySessionId(sessionId);
        if (existing.length === 0) {
          throw new Error('No se detectó voz inteligible en el audio.');
        }
      }
      await this.sessionRepo.update(sessionId, { status: 'completed' });

      this.lastRunInfo = {
        engine: 'groq',
        usedSeconds: cloud.usedSeconds,
        cloudModel: model,
      };

      onProgress?.({
        sessionId,
        percent: 100,
        currentSegment: cloud.segments.length,
        totalSegments: cloud.segments.length,
        estimatedRemainingSec: 0,
        statusText: '¡Transcripción completada!',
        lastTranscribedText: previousText || undefined,
        activeBackend: 'groq',
      });

      return created.sort((a, b) => a.start - b.start);
    } catch (err) {
      if (err instanceof CloudTranscriptionCancelledError || this.isCancelled) {
        await this.sessionRepo.update(sessionId, { status: 'recorded' }).catch(() => {});
        throw new Error('Transcripción cancelada por el usuario');
      }
      if (err instanceof CloudAudioTooShortError) {
        this.onCloudTooShort?.(err.message);
        await this.sessionRepo.update(sessionId, { status: 'recorded', error: err.message });
        throw err;
      }
      if (err instanceof GroqApiError && err.kind === 'cancelled') {
        await this.sessionRepo.update(sessionId, { status: 'recorded' });
        throw new Error('Transcripción cancelada por el usuario');
      }
      const reason = err instanceof Error ? err.message : 'No se pudo transcribir el audio.';
      await this.sessionRepo.update(sessionId, { status: 'error', error: reason });
      throw err;
    } finally {
      if (this.abortController === abortController) {
        this.abortController = null;
      }
    }
  }

  public async dispose(): Promise<void> {
    this.cancel();
  }
}
