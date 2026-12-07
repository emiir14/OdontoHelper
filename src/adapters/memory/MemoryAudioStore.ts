import type { IAudioStore } from '../../core/interfaces';
import { encodeWav16BitMono, GROQ_SAMPLE_RATE } from '../../core/transcription/groq/groqAudio';
import type { AudioChunk } from '../../core/types';

/**
 * Ephemeral in-memory PCM audio store for recording sessions and Groq transcription.
 * Replaces IndexedDB/Dexie so no local clinical/audio database persists in browser storage.
 */
export class MemoryAudioStore implements IAudioStore {
  private readonly chunksBySession = new Map<string, AudioChunk[]>();

  public async addChunk(chunk: AudioChunk): Promise<void> {
    const existing = this.chunksBySession.get(chunk.sessionId) || [];
    existing.push(chunk);
    existing.sort((a, b) => a.chunkIndex - b.chunkIndex);
    this.chunksBySession.set(chunk.sessionId, existing);
  }

  public async getChunks(sessionId: string): Promise<AudioChunk[]> {
    return [...(this.chunksBySession.get(sessionId) || [])];
  }

  public async hasAudio(sessionId: string): Promise<boolean> {
    const list = this.chunksBySession.get(sessionId);
    return Boolean(list && list.length > 0);
  }

  public async getAudioAvailabilityMap(sessionIds: string[]): Promise<Record<string, boolean>> {
    const map: Record<string, boolean> = {};
    for (const id of sessionIds) {
      map[id] = this.chunksBySession.has(id) && (this.chunksBySession.get(id)?.length || 0) > 0;
    }
    return map;
  }

  public async getCombinedPcmFloat32(sessionId: string): Promise<Float32Array> {
    const chunks = await this.getChunks(sessionId);
    if (chunks.length === 0) return new Float32Array(0);

    const totalSamples = chunks.reduce((sum, c) => sum + c.samples, 0);
    const combined = new Float32Array(totalSamples);
    let offset = 0;

    for (const chunk of chunks) {
      const int16 = new Int16Array(chunk.pcmData);
      for (let i = 0; i < int16.length; i++) {
        combined[offset + i] = int16[i] / 32768;
      }
      offset += int16.length;
    }

    return combined;
  }

  public async createWavBlob(sessionId: string): Promise<{ blob: Blob; durationSec: number }> {
    const floatSamples = await this.getCombinedPcmFloat32(sessionId);
    const blob = encodeWav16BitMono(floatSamples, GROQ_SAMPLE_RATE);
    return {
      blob,
      durationSec: floatSamples.length / GROQ_SAMPLE_RATE,
    };
  }

  public async deleteAudio(sessionId: string): Promise<void> {
    this.chunksBySession.delete(sessionId);
  }

  public async deleteAllTranscribedAudio(transcribedSessionIds: string[]): Promise<void> {
    for (const id of transcribedSessionIds) {
      this.chunksBySession.delete(id);
    }
  }

  public async clearAll(): Promise<void> {
    this.chunksBySession.clear();
  }

  public async getStorageEstimate(): Promise<{ usedBytes: number; quotaBytes: number }> {
    let usedBytes = 0;
    for (const chunks of this.chunksBySession.values()) {
      for (const c of chunks) {
        usedBytes += c.pcmData.byteLength;
      }
    }
    return {
      usedBytes,
      quotaBytes: 256 * 1024 * 1024,
    };
  }
}
