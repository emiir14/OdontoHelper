import { applyGlossary } from '../../../config/glossary';
import { isConsecutiveDuplicate, isHallucination } from '../../../config/hallucinations';
import {
  IAudioStore,
  IGlossaryRepository,
  ISessionRepository,
  ISettingsRepository,
  ITranscriptRepository,
  ITranscriptionEngine,
} from '../interfaces';
import { formatTimeDisplay } from '../export/formatter';
import { ModelTier, TranscriptSegment, TranscriptionMode } from '../types';
import { getSharedWhisperEngine } from './engine';
import { buildSegmentPrompt } from './prompts';
import { ClinicalAudioSegmenter } from './vad';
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

export interface PipelineProgress {
  sessionId: string;
  percent: number;
  currentSegment: number;
  totalSegments: number;
  estimatedRemainingSec: number;
  statusText: string;
  isDownloadingModel?: boolean;
  modelDownloadProgress?: number;
  lastTranscribedText?: string;
  currentSegmentTime?: string;
  activeBackend?: 'webgpu' | 'wasm' | 'groq';
  activeTier?: ModelTier;
}

export interface PipelineRunInfo {
  engine: 'local' | 'groq';
  /** Segundos de audio enviados a la nube (0 en local). */
  usedSeconds: number;
  cloudModel?: GroqModelId;
}

export interface PipelineOptions {
  onCorruptionFallback?: (reason: string) => void;
  onCloudFallback?: (reason: string) => void;
  onCloudUnavailable?: (reason: string) => void;
  /** El audio no llega al mínimo para la nube: se avisa sin usar el motor local. */
  onCloudTooShort?: (message: string) => void;
}

export class TranscriptionPipeline {
  private engine: ITranscriptionEngine;
  private isCancelled = false;
  private abortController: AbortController | null = null;
  private lastRunInfo: PipelineRunInfo | null = null;
  private readonly onCloudFallback?: (reason: string) => void;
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
    this.engine = getSharedWhisperEngine({
      onCorruptionFallback: options.onCorruptionFallback,
    });
    this.onCloudFallback = options.onCloudFallback;
    this.onCloudUnavailable = options.onCloudUnavailable;
    this.onCloudTooShort = options.onCloudTooShort;
  }

  public cancel() {
    this.isCancelled = true;
    try {
      this.abortController?.abort();
    } catch {
      // El abort ya no tiene efecto si la petición terminó.
    }
  }

  public getLastRunInfo(): PipelineRunInfo | null {
    return this.lastRunInfo;
  }

  public async run(
    sessionId: string,
    workspaceId: string,
    onProgress?: (progress: PipelineProgress) => void,
    onSegmentTranscribed?: (segment: TranscriptSegment) => void,
    runOptions: { forceRetranscribe?: boolean; modeOverride?: TranscriptionMode } = {}
  ): Promise<TranscriptSegment[]> {
    this.isCancelled = false;
    this.lastRunInfo = null;
    await wakeLockManager.acquire(`pipeline_${sessionId}`);
    try {
      const session = await this.sessionRepo.getById(sessionId);
      if (!session) {
        throw new Error(`Sesión ${sessionId} no encontrada`);
      }

      // 1. Mark session as transcribing
      await this.sessionRepo.update(sessionId, { status: 'transcribing', error: undefined });

      // 2. Load audio PCM Float32 from local IndexedDB
      onProgress?.({
        sessionId,
        percent: 5,
        currentSegment: 0,
        totalSegments: 1,
        estimatedRemainingSec: 0,
        statusText: 'Cargando audio local...',
      });

      const fullAudio = await this.audioStore.getCombinedPcmFloat32(sessionId);
      if (fullAudio.length === 0) {
        throw new Error('No se encontraron datos de audio para esta sesión');
      }

      const settings = await this.settingsRepo.get(workspaceId);
      const transcriptionMode: TranscriptionMode =
        runOptions.modeOverride || settings.transcriptionMode || 'dental';

      // 3. Camino en la nube (Groq). Si falla y hay fallback habilitado,
      //    continuamos con el motor local sin interrumpir al profesional.
      // Leemos siempre desde localStorage (no desde la caché en memoria): así el
      // consentimiento recién aceptado en el modal se ve aunque el módulo haya
      // quedado cacheado por una versión anterior de la app.
      const groqConfig = readGroqConfig({ force: true });
      // Si la nube está activada, revalidar el proxy cuando el estado es
      // desconocido o figura caído (un timeout de arranque en frío no debe
      // dejar la nube apagada durante toda la sesión).
      if (groqConfig.enabled && (!hasGroqServerStatus() || !isGroqServerAvailable())) {
        await refreshGroqServerStatus();
      }
      // Re-leer por si el usuario aceptó el consentimiento justo antes de grabar.
      const currentGroqConfig = readGroqConfig({ force: true });
      const online = typeof navigator === 'undefined' || navigator.onLine !== false;
      const canUseCloud = isGroqReady(currentGroqConfig) && online;

      if (currentGroqConfig.enabled && !canUseCloud) {
        const issue = !online
          ? 'No hay conexión a internet.'
          : getGroqReadinessIssue(currentGroqConfig) || 'La nube no está disponible.';
        console.info('[TranscriptionPipeline] Se usará el motor local.', {
          reason: issue,
          enabled: currentGroqConfig.enabled,
          consent: currentGroqConfig.consentAccepted,
          server: isGroqServerAvailable(),
          online,
        });
        this.onCloudUnavailable?.(issue);
      }

      if (canUseCloud) {
        try {
          return await this.runCloud(
            sessionId,
            workspaceId,
            fullAudio,
            transcriptionMode,
            currentGroqConfig.model,
            runOptions,
            onProgress,
            onSegmentTranscribed
          );
        } catch (err) {
          if (err instanceof CloudTranscriptionCancelledError || this.isCancelled) {
            await this.sessionRepo.update(sessionId, { status: 'recorded' });
            throw new Error('Transcripción cancelada por el usuario');
          }

          // Audio demasiado corto: no se gasta cupo ni se carga el modelo local.
          // El usuario recibe el aviso con el mínimo de segundos.
          if (err instanceof CloudAudioTooShortError) {
            console.info('[TranscriptionPipeline] Audio insuficiente para la nube.', {
              reason: err.message,
            });
            this.onCloudTooShort?.(err.message);
            throw err;
          }

          const reason = err instanceof Error ? err.message : 'No se pudo usar la nube.';
          if (!groqConfig.autoFallbackToLocal) {
            console.error('[TranscriptionPipeline] Groq falló y el fallback local está desactivado:', err);
            await this.sessionRepo.update(sessionId, { status: 'error', error: reason });
            throw err;
          }

          console.error(
            '[TranscriptionPipeline] Groq falló; se cambiará al motor local.',
            err instanceof GroqApiError
              ? { kind: err.kind, status: err.status, reason }
              : { reason },
            err
          );
          this.onCloudFallback?.(reason);
          onProgress?.({
            sessionId,
            percent: 10,
            currentSegment: 0,
            totalSegments: 1,
            estimatedRemainingSec: 0,
            statusText: `La nube no respondió. Se usará el motor local para continuar...`,
          });
        }
      }

      // 4. Segment audio using VAD + windowed audio leveling
      onProgress?.({
        sessionId,
        percent: 10,
        currentSegment: 0,
        totalSegments: 1,
        estimatedRemainingSec: 0,
        statusText: 'Detectando actividad de voz y nivelando audio...',
      });

      const segmenter = new ClinicalAudioSegmenter();
      const speechSegments = segmenter.segmentAudio(fullAudio);

      if (speechSegments.length === 0) {
        await this.sessionRepo.update(sessionId, { status: 'completed' });
        this.lastRunInfo = { engine: 'local', usedSeconds: 0 };
        return [];
      }

      // 5. Load Whisper model (when forcing retranscribe, always use the latest chosen settings.modelTier)
      const tier: ModelTier = runOptions.forceRetranscribe
        ? settings.modelTier || 'balanced'
        : session.modelTierUsed || settings.modelTier || 'balanced';

      onProgress?.({
        sessionId,
        percent: 15,
        currentSegment: 0,
        totalSegments: speechSegments.length,
        estimatedRemainingSec: 0,
        statusText: 'Preparando modelo de transcripción local...',
        isDownloadingModel: true,
        modelDownloadProgress: 0,
      });

      let maxModelPct = 0;
      await this.engine.load(tier, (p) => {
        if (p.status === 'progress' && typeof p.progress === 'number') {
          maxModelPct = Math.max(maxModelPct, Math.min(100, Math.round(p.progress)));
          onProgress?.({
            sessionId,
            percent: 15 + Math.round((maxModelPct / 100) * 15),
            currentSegment: 0,
            totalSegments: speechSegments.length,
            estimatedRemainingSec: 0,
            statusText: `Descargando componentes del modelo (${maxModelPct}%)...`,
            isDownloadingModel: true,
            modelDownloadProgress: maxModelPct,
          });
        }
      });

      if (this.isCancelled) {
        await this.sessionRepo.update(sessionId, { status: 'recorded' });
        throw new Error('Transcripción cancelada por el usuario');
      }

      // If forcing a fresh re-transcription, clear previous segments safely now that audio & model are ready
      if (runOptions.forceRetranscribe) {
        await this.transcriptRepo.deleteBySessionId(sessionId);
      }

      // 6. Load Glossary only when operating in clinical dental mode
      const glossaryEntries =
        transcriptionMode === 'dental' ? await this.glossaryRepo.getAll(workspaceId) : [];

      // 7. Check existing segments to support resumption & progressive pre-transcription.
      let existingSegments = await this.transcriptRepo.getBySessionId(sessionId);

      const getOverlappingExisting = (seg: { startSec: number; endSec: number }) => {
        return existingSegments.filter((ex) => {
          const overlapStart = Math.max(seg.startSec, ex.start);
          const overlapEnd = Math.min(seg.endSec, ex.end);
          const overlap = overlapEnd - overlapStart;
          const segDuration = seg.endSec - seg.startSec;
          return overlap > 0.5 || (segDuration > 0 && overlap / segDuration > 0.5);
        });
      };

      const isSegmentAlreadyCovered = (seg: { startSec: number; endSec: number }) => {
        const overlapping = getOverlappingExisting(seg);
        if (overlapping.length === 0) return false;
        const crossesChunkBoundary =
          Math.floor(seg.startSec / 30) !== Math.floor(Math.max(0, seg.endSec - 0.05) / 30);
        if (crossesChunkBoundary && overlapping.every((ex) => ex.id.includes('_bg_'))) {
          return false;
        }
        return true;
      };

      const remainingSegments = speechSegments.filter((seg) => !isSegmentAlreadyCovered(seg));
      let allSegments: TranscriptSegment[] = [...existingSegments];

      if (remainingSegments.length === 0 && existingSegments.length > 0) {
        await this.sessionRepo.update(sessionId, {
          status: 'completed',
          modelTierUsed: this.engine.getActiveTier(),
        });
        this.lastRunInfo = { engine: 'local', usedSeconds: 0 };
        onProgress?.({
          sessionId,
          percent: 100,
          currentSegment: speechSegments.length,
          totalSegments: speechSegments.length,
          estimatedRemainingSec: 0,
          statusText: 'Transcripción completada al instante (procesada en tiempo real)',
          activeBackend: this.engine.getActiveBackend(),
          activeTier: this.engine.getActiveTier(),
        });
        return allSegments.sort((a, b) => a.start - b.start);
      }

      const startTimeMs = Date.now();
      let transcribedCount = 0;
      const totalSegments = speechSegments.length;
      const alreadyCoveredCount = totalSegments - remainingSegments.length;
      const remainingToTranscribe = remainingSegments.length;

      let previousText =
        existingSegments.length > 0 ? existingSegments[existingSegments.length - 1].text : '';

      // 8. Transcribe remaining segments with rolling context prompt
      for (let i = 0; i < speechSegments.length; i++) {
        if (this.isCancelled) {
          await this.sessionRepo.update(sessionId, { status: 'recorded' });
          throw new Error('Transcripción cancelada por el usuario');
        }

        const speechSeg = speechSegments[i];

        if (isSegmentAlreadyCovered(speechSeg)) {
          const overlapping = getOverlappingExisting(speechSeg);
          if (overlapping.length > 0) {
            previousText = overlapping[overlapping.length - 1].text;
          }
          continue;
        }

        const segTimeRange = `${formatTimeDisplay(speechSeg.startSec)} - ${formatTimeDisplay(speechSeg.endSec)}`;

        const elapsedSec = (Date.now() - startTimeMs) / 1000;
        let estimatedRemainingSec = 0;
        if (transcribedCount > 0) {
          const secPerSegment = elapsedSec / transcribedCount;
          estimatedRemainingSec = Math.round((remainingToTranscribe - transcribedCount) * secPerSegment);
        } else {
          estimatedRemainingSec = remainingToTranscribe * 2;
        }

        const overallCompleted = alreadyCoveredCount + transcribedCount;
        const progressPct = 30 + Math.round((overallCompleted / Math.max(1, totalSegments)) * 68);

        onProgress?.({
          sessionId,
          percent: Math.min(99, progressPct),
          currentSegment: overallCompleted + 1,
          totalSegments,
          estimatedRemainingSec,
          statusText: `Transcribiendo fragmento ${overallCompleted + 1} de ${totalSegments}...`,
          isDownloadingModel: false,
          currentSegmentTime: segTimeRange,
          lastTranscribedText: previousText || undefined,
          activeBackend: this.engine.getActiveBackend(),
          activeTier: this.engine.getActiveTier(),
        });

        const initialPrompt = buildSegmentPrompt(transcriptionMode, previousText);

        const res = await this.engine.transcribe(speechSeg.samples, {
          language: 'es',
          initialPrompt,
          segmentIndex: i,
          startSec: speechSeg.startSec,
          endSec: speechSeg.endSec,
        });

        if (this.isCancelled) {
          await this.sessionRepo.update(sessionId, { status: 'recorded' });
          throw new Error('Transcripción cancelada por el usuario');
        }

        const rawText = res.text?.trim() || '';

        const bgOverlaps = getOverlappingExisting(speechSeg).filter((ex) => ex.id.includes('_bg_'));
        if (bgOverlaps.length > 0) {
          for (const oldBg of bgOverlaps) {
            await this.transcriptRepo.deleteSegment(oldBg.id);
          }
          const removedIds = new Set(bgOverlaps.map((b) => b.id));
          existingSegments = existingSegments.filter((ex) => !removedIds.has(ex.id));
          allSegments = allSegments.filter((ex) => !removedIds.has(ex.id));
        }

        if (rawText && !isHallucination(rawText) && !isConsecutiveDuplicate(rawText, previousText)) {
          const processedText =
            transcriptionMode === 'dental' ? applyGlossary(rawText, glossaryEntries) : rawText;

          const segment: TranscriptSegment = {
            id: `seg_${sessionId}_${Date.now()}_${i}`,
            sessionId,
            start: speechSeg.startSec,
            end: speechSeg.endSec,
            text: processedText,
            originalText: rawText,
            edited: false,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };

          await this.transcriptRepo.addSegment(segment);
          allSegments.push(segment);
          previousText = processedText;

          onSegmentTranscribed?.(segment);

          onProgress?.({
            sessionId,
            percent: Math.min(99, progressPct),
            currentSegment: overallCompleted + 1,
            totalSegments,
            estimatedRemainingSec,
            statusText: `Transcribiendo (${overallCompleted + 1}/${totalSegments})...`,
            isDownloadingModel: false,
            currentSegmentTime: segTimeRange,
            lastTranscribedText: processedText,
            activeBackend: this.engine.getActiveBackend(),
            activeTier: this.engine.getActiveTier(),
          });
        }

        transcribedCount++;
      }

      await this.sessionRepo.update(sessionId, {
        status: 'completed',
        modelTierUsed: this.engine.getActiveTier(),
      });

      this.lastRunInfo = { engine: 'local', usedSeconds: 0 };
      console.info('[TranscriptionPipeline] Transcripción completada con el motor local.', {
        tier: this.engine.getActiveTier(),
        segments: allSegments.length,
      });
      onProgress?.({
        sessionId,
        percent: 100,
        currentSegment: totalSegments,
        totalSegments,
        estimatedRemainingSec: 0,
        statusText: '¡Transcripción completada con éxito!',
        lastTranscribedText: previousText || undefined,
        activeBackend: this.engine.getActiveBackend(),
        activeTier: this.engine.getActiveTier(),
      });

      return allSegments.sort((a, b) => a.start - b.start);
    } finally {
      await wakeLockManager.release(`pipeline_${sessionId}`);
    }
  }

  /**
   * Transcribe la consulta completa con Groq y persiste los segmentos.
   * Lanza un error si Groq no responde; el llamador decide el fallback local.
   */
  private async runCloud(
    sessionId: string,
    workspaceId: string,
    fullAudio: Float32Array,
    transcriptionMode: TranscriptionMode,
    model: GroqModelId,
    runOptions: { forceRetranscribe?: boolean; modeOverride?: TranscriptionMode },
    onProgress?: (progress: PipelineProgress) => void,
    onSegmentTranscribed?: (segment: TranscriptSegment) => void
  ): Promise<TranscriptSegment[]> {
    const abortController = new AbortController();
    this.abortController = abortController;
    console.info('[TranscriptionPipeline] Iniciando transcripción con Groq.', { model });

    try {
      onProgress?.({
        sessionId,
        percent: 8,
        currentSegment: 0,
        totalSegments: 1,
        estimatedRemainingSec: 0,
        statusText: 'Preparando audio para procesar en la nube...',
        activeBackend: 'groq',
      });

      const glossaryEntries =
        transcriptionMode === 'dental' ? await this.glossaryRepo.getAll(workspaceId) : [];
      const prompt = buildSegmentPrompt(transcriptionMode);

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

      // La nube cubre el audio completo: reemplazamos los fragmentos previos.
      await this.transcriptRepo.deleteBySessionId(sessionId);

      const now = Date.now();
      const created: TranscriptSegment[] = [];
      let previousText = '';

      for (let i = 0; i < cloud.segments.length; i++) {
        const rawText = cloud.segments[i].text.trim();
        if (!rawText) continue;
        if (isHallucination(rawText) || isConsecutiveDuplicate(rawText, previousText)) continue;

        const processedText =
          transcriptionMode === 'dental' ? applyGlossary(rawText, glossaryEntries) : rawText;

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

        await this.transcriptRepo.addSegment(segment);
        created.push(segment);
        previousText = processedText;
        onSegmentTranscribed?.(segment);
      }

      await this.sessionRepo.update(sessionId, { status: 'completed' });

      this.lastRunInfo = {
        engine: 'groq',
        usedSeconds: cloud.usedSeconds,
        cloudModel: model,
      };
      console.info('[TranscriptionPipeline] Transcripción completada con Groq.', {
        model,
        usedSeconds: cloud.usedSeconds,
        originalDurationSec: cloud.originalDurationSec,
        sentDurationSec: cloud.sentDurationSec,
      });

      onProgress?.({
        sessionId,
        percent: 100,
        currentSegment: cloud.segments.length,
        totalSegments: cloud.segments.length,
        estimatedRemainingSec: 0,
        statusText: '¡Transcripción completada en la nube!',
        lastTranscribedText: previousText || undefined,
        activeBackend: 'groq',
      });

      return created.sort((a, b) => a.start - b.start);
    } catch (err) {
      if (err instanceof GroqApiError && err.kind === 'cancelled') {
        throw new CloudTranscriptionCancelledError();
      }
      throw err;
    } finally {
      if (this.abortController === abortController) {
        this.abortController = null;
      }
    }
  }

  public async dispose(): Promise<void> {
    this.cancel();
    await this.engine.dispose();
  }
}
