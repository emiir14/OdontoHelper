import { beforeEach, describe, expect, it, vi } from 'vitest';

function makeStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    clear: () => map.clear(),
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    get length() {
      return map.size;
    },
  } as Storage;
}

async function loadStore() {
  const { useAppStore } = await import('../src/store/useAppStore');
  const config = await import('../src/core/transcription/groq/groqConfig');
  // Por defecto simulamos un despliegue con el proxy de Groq configurado.
  config.setGroqServerAvailable(true);
  return { store: useAppStore, config };
}

describe('cloud consent gate', () => {
  beforeEach(() => {
    vi.resetModules();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: makeStorage(),
    });
  });

  it('deja la grabación pendiente en vez de iniciarla sin consentimiento', async () => {
    const { store, config } = await loadStore();
    config.writeGroqConfig({ enabled: true, consentAccepted: false });

    await store.getState().startRecording('Paciente X', true, { patientId: 'p1' });

    expect(store.getState().isRecording).toBe(false);
    expect(store.getState().pendingCloudConsent).toMatchObject({
      kind: 'start-recording',
      reference: 'Paciente X',
      consentGiven: true,
      options: { patientId: 'p1' },
    });
  });

  it('si el profesional cancela o no acepta, no inicia grabación local ni desactiva la nube', async () => {
    const { store, config } = await loadStore();
    config.writeGroqConfig({ enabled: true, consentAccepted: false });

    await store.getState().startRecording('');
    await store.getState().resolveCloudConsent(false);

    expect(store.getState().pendingCloudConsent).toBeNull();
    expect(store.getState().isRecording).toBe(false);
    const saved = config.readGroqConfig({ force: true });
    expect(saved.consentAccepted).toBe(false);
    expect(saved.enabled).toBe(true);

    // Como no aceptó, la próxima grabación vuelve a pedir consentimiento.
    await store.getState().startRecording('');
    expect(store.getState().pendingCloudConsent).toMatchObject({ kind: 'start-recording' });
  });

  it('si el profesional acepta, persiste el consentimiento y retoma la grabación', async () => {
    const { store, config } = await loadStore();
    config.writeGroqConfig({ enabled: true, consentAccepted: false });

    await store.getState().startRecording('');
    await store.getState().resolveCloudConsent(true);

    expect(store.getState().pendingCloudConsent).toBeNull();
    expect(config.readGroqConfig({ force: true }).consentAccepted).toBe(true);
  });

  it('también pide consentimiento antes de importar un audio', async () => {
    const { store, config } = await loadStore();
    config.writeGroqConfig({ enabled: true, consentAccepted: false });
    const file = new File(['audio'], 'consulta.wav', { type: 'audio/wav' });

    await store.getState().importAudioFile(file);

    expect(store.getState().pendingCloudConsent).toMatchObject({
      kind: 'import-audio',
      file,
      reference: '',
    });
  });

  it('no pide consentimiento cuando la nube está desactivada', async () => {
    const { store, config } = await loadStore();
    config.writeGroqConfig({ enabled: false, consentAccepted: false });

    await store.getState().startRecording('');

    expect(store.getState().pendingCloudConsent).toBeNull();
  });

  it('no interrumpe si el servidor no tiene la nube configurada', async () => {
    const { store, config } = await loadStore();
    config.writeGroqConfig({ enabled: true, consentAccepted: false });
    config.setGroqServerAvailable(false);

    await store.getState().startRecording('');

    expect(store.getState().pendingCloudConsent).toBeNull();
  });
});