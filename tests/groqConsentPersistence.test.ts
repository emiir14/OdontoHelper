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

async function loadConfigModule() {
  return import('../src/core/transcription/groq/groqConfig');
}

describe('groq consent persistence', () => {
  beforeEach(() => {
    vi.resetModules();
    // Simula el localStorage del navegador para poder probar la persistencia.
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: makeStorage(),
    });
  });

  it('guarda el consentimiento y lo recupera tras recargar los módulos', async () => {
    let mod = await loadConfigModule();

    const written = mod.writeGroqConfig({ enabled: true, consentAccepted: true });
    expect(written.consentAccepted).toBe(true);
    expect(mod.readGroqConfig().consentAccepted).toBe(true);

    // Simula un refresh / nueva carga de la app: los módulos se vuelven a evaluar
    // y la caché en memoria desaparece. El consentimiento debe venir de localStorage.
    vi.resetModules();
    mod = await loadConfigModule();

    const reloaded = mod.readGroqConfig();
    expect(reloaded.enabled).toBe(true);
    expect(reloaded.consentAccepted).toBe(true);
    expect(reloaded.model).toBe('whisper-large-v3-turbo');
  });

  it('no inventa consentimiento cuando nunca se aceptó', async () => {
    const mod = await loadConfigModule();

    mod.writeGroqConfig({ enabled: true, consentAccepted: false });

    vi.resetModules();
    const reloadedMod = await loadConfigModule();

    expect(reloadedMod.readGroqConfig().consentAccepted).toBe(false);
  });

  it('con force relee localStorage aunque la caché en memoria esté vieja', async () => {
    const mod = await loadConfigModule();

    mod.writeGroqConfig({ enabled: true, consentAccepted: false });
    expect(mod.readGroqConfig().consentAccepted).toBe(false);

    // Otra instancia del módulo (o el arreglo de una versión anterior) escribe
    // directamente en localStorage: la caché local queda desactualizada.
    localStorage.setItem(
      'odontohelper:groq:config:v1',
      JSON.stringify({
        enabled: true,
        consentAccepted: true,
        model: 'whisper-large-v3-turbo',
        autoFallbackToLocal: true,
      })
    );

    expect(mod.readGroqConfig().consentAccepted).toBe(false);
    expect(mod.readGroqConfig({ force: true }).consentAccepted).toBe(true);
  });
});