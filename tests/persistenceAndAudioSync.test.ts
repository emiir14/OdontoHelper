import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as CloudflareClient from '../src/adapters/cloudflare/CloudflareClient';
import { CloudflarePatientFileStore } from '../src/adapters/cloudflare/CloudflareRepositories';
import { MemoryAudioStore } from '../src/adapters/memory/MemoryAudioStore';
import {
  sharedAudioStore,
  sharedPatientFileStore,
} from '../src/adapters/repositoryRegistry';
import {
  FORBIDDEN_PII_QUERY_KEYS,
  buildAppUrl,
  parseAppLocation,
  sanitizeSortParam,
  stripSensitiveQueryParams,
} from '../src/core/routing/appRoutes';
import { buildRecordingAudioFileName } from '../src/core/export/formatter';
import { AudioChunk, PatientFileAttachment } from '../src/core/types';
import {
  clearLocalDraft,
  hasLocalDraft,
  loadLocalDraft,
  saveLocalDraft,
} from '../src/core/utils/localDrafts';
import { useAppStore } from '../src/store/useAppStore';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    key: (idx: number) => Array.from(map.keys())[idx] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
  };
}

describe('Patient Files Cloudflare Sync vs In-Memory Session Audio Architecture', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('keeps sharedAudioStore strictly in memory while routing sharedPatientFileStore through Cloudflare REST', () => {
    expect(sharedAudioStore).toBeInstanceOf(MemoryAudioStore);
    expect(sharedPatientFileStore).toBeInstanceOf(CloudflarePatientFileStore);
    expect(typeof sharedPatientFileStore.getAll).toBe('function');
    expect(typeof sharedPatientFileStore.add).toBe('function');
    expect(typeof sharedPatientFileStore.delete).toBe('function');
  });

  it('syncs patient radiographs and files to Cloudflare D1 endpoints and retrieves per-patient attachments', async () => {
    const mockFile: PatientFileAttachment = {
      id: 'pf_1',
      workspaceId: 'ws_1',
      patientId: 'pat_1',
      name: 'rx_periapical.png',
      category: 'radiografia',
      mimeType: 'image/png',
      sizeBytes: 2048,
      dataUrl: 'data:image/png;base64,AAA=',
      notes: 'Pieza 3.6',
      capturedAt: '2026-11-19',
      createdAt: 1700000000000,
    };

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, files: [mockFile] }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, file: mockFile }), { status: 201 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, files: [mockFile] }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), { status: 200 })
      );

    const store = new CloudflarePatientFileStore();
    const files = await store.getAll('ws_1');
    expect(files).toEqual([mockFile]);
    expect(fetchSpy).toHaveBeenNthCalledWith(
      1,
      '/api/patient-files',
      expect.objectContaining({ method: 'GET' })
    );

    const newFile: PatientFileAttachment = {
      ...mockFile,
      id: 'pf_2',
      name: 'panoramica.jpg',
      mimeType: 'image/jpeg',
    };
    await store.add(newFile);
    expect(fetchSpy).toHaveBeenNthCalledWith(
      2,
      '/api/patient-files',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify(newFile),
      })
    );

    const byPatient = await store.getByPatientId('ws_1', 'pat_1');
    expect(byPatient).toHaveLength(1);
    expect(fetchSpy).toHaveBeenNthCalledWith(
      3,
      '/api/patient-files?patientId=pat_1',
      expect.objectContaining({ method: 'GET' })
    );

    await store.delete('pf_2');
    expect(fetchSpy).toHaveBeenNthCalledWith(
      4,
      '/api/patient-files/pf_2',
      expect.objectContaining({ method: 'DELETE' })
    );
  });

  it('sube adjuntos por multipart/form-data (sin base64), consulta cuota y descarga bytes', async () => {
    const file: PatientFileAttachment = {
      id: 'pf_multi',
      workspaceId: 'ws_1',
      patientId: 'pat_1',
      name: 'sonrisa.webp',
      category: 'foto_clinica',
      mimeType: 'image/webp',
      sizeBytes: 4,
      dataUrl: '/api/patient-files/pf_multi/content',
      capturedAt: '2026-12-17',
      createdAt: 1700000000000,
    };
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, file }), { status: 201 })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            usage: {
              usedBytes: 4096,
              quotaBytes: 1024 * 1024 * 1024,
              remainingBytes: 1024 * 1024 * 1024 - 4096,
              fileCount: 2,
              percent: 0,
              warning: false,
              full: false,
            },
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 }));

    const store = new CloudflarePatientFileStore();
    const fileBlob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/webp' });
    const thumbBlob = new Blob([new Uint8Array([5, 6])], { type: 'image/webp' });
    const saved = await store.add(file, { fileBlob, thumbBlob });
    expect(saved).toEqual(file);
    expect(fetchSpy).toHaveBeenNthCalledWith(
      1,
      '/api/patient-files',
      expect.objectContaining({ method: 'POST' })
    );
    const init = fetchSpy.mock.calls[0][1] as RequestInit;
    expect(init.body).toBeInstanceOf(FormData);
    const form = init.body as FormData;
    expect(form.get('id')).toBe('pf_multi');
    expect(form.get('patientId')).toBe('pat_1');
    expect(form.get('name')).toBe('sonrisa.webp');
    expect(form.get('category')).toBe('foto_clinica');
    expect(form.get('file')).toBeInstanceOf(Blob);
    expect(form.get('thumb')).toBeInstanceOf(Blob);

    const usage = await store.getUsage('ws_1');
    expect(usage.usedBytes).toBe(4096);
    expect(usage.fileCount).toBe(2);
    expect(fetchSpy).toHaveBeenNthCalledWith(
      2,
      '/api/patient-files/usage',
      expect.objectContaining({ method: 'GET' })
    );

    const bytes = await CloudflareClient.fetchCloudflarePatientFileBytes(
      '/api/patient-files/pf_multi/content'
    );
    expect(Array.from(bytes)).toEqual([1, 2, 3, 4]);
    expect(fetchSpy).toHaveBeenNthCalledWith(
      3,
      '/api/patient-files/pf_multi/content',
      expect.objectContaining({ method: 'GET' })
    );

    const inline = await CloudflareClient.fetchCloudflarePatientFileBytes(
      'data:image/png;base64,AQID'
    );
    expect(Array.from(inline)).toEqual([1, 2, 3]);

    const controller = new AbortController();
    controller.abort();
    await expect(
      store.add(file, { fileBlob, signal: controller.signal })
    ).rejects.toMatchObject({ code: 'UPLOAD_ABORTED' });
  });

  it('surfaces Cloudflare API errors without falling back to local browser storage', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: false, error: 'AUTH_REQUIRED' }), { status: 401 })
    );

    const store = new CloudflarePatientFileStore();
    await expect(store.getAll('ws_1')).rejects.toThrow('AUTH_REQUIRED');

    useAppStore.setState({
      workspace: {
        id: 'ws_1',
        name: 'Clínica Demo',
        slug: 'clinica-demo',
        createdAt: 1700000000000,
        updatedAt: 1700000000000,
      },
      patientFiles: [],
      patientFilesCloudError: null,
      toastMessage: null,
    });

    const added = await useAppStore.getState().addPatientFile({
      patientId: 'pat_1',
      name: 'panoramica.png',
      category: 'radiografia',
      mimeType: 'image/png',
      sizeBytes: 256,
      dataUrl: 'data:image/png;base64,EEE=',
    });
    expect(added).toBeNull();
    expect(useAppStore.getState().patientFiles).toEqual([]);
    expect(useAppStore.getState().patientFilesCloudError).toContain('AUTH_REQUIRED');
    expect(useAppStore.getState().toastMessage?.type).toBe('warning');
  });

  it('loads EMR state via single Cloudflare bootstrap call, fetches patientFiles lazily per patient, and updates patient mutations incrementally', async () => {
    const mod = await import('../src/store/useAppStore');
    const storeState = mod.useAppStore.getState();

    const bootstrapSpy = vi
      .spyOn(CloudflareClient, 'fetchCloudflareBootstrap')
      .mockResolvedValue({
        user: {
          id: 'u_1',
          email: 'dr@clinica.uy',
          username: null,
          fullName: 'Dr. Marcos',
        },
        workspace: {
          id: 'ws_lazy',
          name: 'Personal',
          slug: 'personal',
          createdAt: 1,
          updatedAt: 1,
        },
        profile: {
          id: 'prof_1',
          workspaceId: 'ws_lazy',
          fullName: 'Dr. Marcos',
          role: 'owner',
          createdAt: 1,
          updatedAt: 1,
        },
        settings: mod.useAppStore.getState().settings!,
        glossary: [],
        patients: [],
        providers: [],
        appointments: [],
        sessions: [],
        transcriptSegments: [],
        activityLog: [],
        professionals: [
          {
            id: 'cprof_1',
            workspaceId: 'ws_lazy',
            fullName: 'Dr. Marcos',
            role: 'owner',
            agendaColor: '#0d9488',
            canViewFinance: true,
            active: true,
            createdAt: 1,
            updatedAt: 1,
          },
        ],
        clinicalEvolutions: [],
        odontograms: [],
        periodontograms: [],
        treatmentPlans: [],
        financialTransactions: [],
        labOrders: [],
        patientFiles: [],
        patientShares: [],
        subscription: null,
        transferRequests: [],
        treatmentCatalog: [],
        referralCommissions: [],
        recordingQuota: null,
      });

    const fileGetAllSpy = vi.spyOn(mod.patientFileStore, 'getAll').mockResolvedValue([]);
    const fileGetByPatSpy = vi.spyOn(mod.patientFileStore, 'getByPatientId').mockResolvedValue([
      {
        id: 'pf_lazy_1',
        workspaceId: 'ws_lazy',
        patientId: 'pat_lazy',
        name: 'rx.png',
        category: 'radiografia',
        mimeType: 'image/png',
        sizeBytes: 100,
        dataUrl: 'data:image/png;base64,AAA=',
        capturedAt: '2026-11-20',
        createdAt: 1700000000000,
      },
    ]);
    vi.spyOn(mod.patientRepo, 'create').mockResolvedValue(undefined);
    vi.spyOn(mod.activityRepo, 'add').mockResolvedValue(undefined);

    mod.useAppStore.setState({
      workspace: {
        id: 'ws_lazy',
        name: 'Personal',
        slug: 'personal',
        createdAt: 1,
        updatedAt: 1,
      },
      selectedPatientId: null,
      patientFiles: [],
      patients: [],
    });

    await storeState.loadEmrData();
    expect(bootstrapSpy).toHaveBeenCalledTimes(1);
    expect(fileGetAllSpy).not.toHaveBeenCalled();

    mod.useAppStore.getState().selectPatient('pat_lazy');
    await vi.waitFor(() => {
      expect(fileGetByPatSpy).toHaveBeenCalledWith('ws_lazy', 'pat_lazy');
      expect(mod.useAppStore.getState().patientFiles).toHaveLength(1);
    });

    mod.useAppStore.getState().selectPatient(null);
    expect(mod.useAppStore.getState().patientFiles).toEqual([]);

    const loadEmrSpy = vi.spyOn(mod.useAppStore.getState(), 'loadEmrData');
    const created = await mod.useAppStore.getState().createPatient({
      fullName: 'Valentina Gómez',
      dni: '40123456',
    });
    expect(created).not.toBeNull();
    expect(loadEmrSpy).not.toHaveBeenCalled();
    expect(mod.useAppStore.getState().patients.some((p) => p.fullName === 'Valentina Gómez')).toBe(
      true
    );
    expect(mod.useAppStore.getState().patientIndexes.patientsById.has(created!.id)).toBe(true);
  });
});

describe('Ephemeral In-Memory Audio Policy', () => {
  it('exposes no cloud audio upload action on app store and cleans chunks completely on deleteAudio', async () => {
    expect('syncSessionAudioToCloud' in useAppStore.getState()).toBe(false);

    const store = new MemoryAudioStore();
    const pcm = new Int16Array([100, -100, 200, -200]);
    await store.addChunk({
      id: 'chk_ephemeral_1',
      sessionId: 'sess_ephemeral',
      chunkIndex: 0,
      startTime: 0,
      endTime: 1,
      pcmData: pcm.buffer.slice(0),
      samples: pcm.length,
      sampleRate: 16000,
      createdAt: Date.now(),
    });
    expect(await store.hasAudio('sess_ephemeral')).toBe(true);
    await store.deleteAudio('sess_ephemeral');
    expect(await store.hasAudio('sess_ephemeral')).toBe(false);
  });
});

describe('Local Audio WAV Export', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('builds deterministic WAV filenames from consultation references', () => {
    const ts = new Date(2026, 10, 19, 14, 5, 0).getTime();
    expect(buildRecordingAudioFileName('Lucía Fernández', ts)).toBe(
      'audio_lucia_fernandez_2026-11-19_1405.wav'
    );
    expect(buildRecordingAudioFileName('', ts)).toBe('consulta_2026-11-19_1405.wav');
  });

  it('reports in-memory audio availability map, deletes entries cleanly, and builds a valid RIFF/WAVE PCM blob for direct export', async () => {
    const pcmSamples = new Int16Array([0, 16384, -16384, 32767]);
    const chunk: AudioChunk = {
      id: 'chk_1',
      sessionId: 'sess_local',
      chunkIndex: 0,
      sampleRate: 16000,
      samples: pcmSamples.length,
      startTime: 0,
      endTime: pcmSamples.length / 16000,
      pcmData: pcmSamples.buffer.slice(0),
      createdAt: 1700000000000,
    };

    const store = new MemoryAudioStore();
    await store.addChunk(chunk);

    expect(await store.hasAudio('sess_local')).toBe(true);
    expect(await store.hasAudio('sess_other_device')).toBe(false);

    const availability = await store.getAudioAvailabilityMap([
      'sess_local',
      'sess_other_device',
    ]);
    expect(availability).toEqual({
      sess_local: true,
      sess_other_device: false,
    });

    const { blob, durationSec } = await store.createWavBlob('sess_local');
    expect(blob.type).toBe('audio/wav');
    expect(blob.size).toBe(44 + pcmSamples.byteLength);
    expect(durationSec).toBeCloseTo(4 / 16000);

    const buf = await blob.arrayBuffer();
    const view = new DataView(buf);
    const headerTag =
      String.fromCharCode(view.getUint8(0)) +
      String.fromCharCode(view.getUint8(1)) +
      String.fromCharCode(view.getUint8(2)) +
      String.fromCharCode(view.getUint8(3));
    const waveTag =
      String.fromCharCode(view.getUint8(8)) +
      String.fromCharCode(view.getUint8(9)) +
      String.fromCharCode(view.getUint8(10)) +
      String.fromCharCode(view.getUint8(11));

    expect(headerTag).toBe('RIFF');
    expect(waveTag).toBe('WAVE');
    expect(view.getUint32(4, true)).toBe(36 + pcmSamples.byteLength);
    expect(view.getUint16(20, true)).toBe(1); // PCM format
    expect(view.getUint16(22, true)).toBe(1); // Mono
    expect(view.getUint32(24, true)).toBe(16000); // Sample rate
    expect(view.getUint32(40, true)).toBe(pcmSamples.byteLength);

    await store.deleteAudio('sess_local');
    expect(await store.hasAudio('sess_local')).toBe(false);
  });
});

describe('Local Draft Auto-Save & Unsaved Changes Navigation Guard', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
    useAppStore.setState({
      dirtyDraftKeys: {},
      confirmDialog: null,
      toastMessage: null,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('auto-saves, recovers, and clears local drafts safely across refreshes', () => {
    const key = 'patient_form:new';
    expect(hasLocalDraft(key)).toBe(false);

    const ts = saveLocalDraft(key, { fullName: 'Sofía Méndez', allergies: 'Penicilina' });
    expect(typeof ts).toBe('number');
    expect(hasLocalDraft(key)).toBe(true);

    const loaded = loadLocalDraft<{ fullName: string; allergies: string }>(key);
    expect(loaded?.data).toEqual({ fullName: 'Sofía Méndez', allergies: 'Penicilina' });

    clearLocalDraft(key);
    expect(loadLocalDraft(key)).toBeNull();
    expect(hasLocalDraft(key)).toBe(false);

    // Resilience on corrupted JSON
    localStorage.setItem('odontohelper_draft_v1:broken', '{not-json');
    expect(loadLocalDraft('broken')).toBeNull();
  });

  it('tracks dirty drafts and intercepts navigation via guardNavigation confirmation modal', () => {
    const cleanAction = vi.fn();
    useAppStore.getState().guardNavigation(cleanAction);
    expect(cleanAction).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().confirmDialog).toBeNull();

    // Mark two sections as dirty
    useAppStore.getState().setDraftDirty('patient_form:new', 'Nuevo paciente');
    useAppStore.getState().setDraftDirty('detail:note:s1', 'Nota clínica');
    expect(useAppStore.getState().hasUnsavedChanges()).toBe(true);

    const blockedAction = vi.fn();
    useAppStore.getState().guardNavigation(blockedAction);
    expect(blockedAction).not.toHaveBeenCalled();

    const dialog = useAppStore.getState().confirmDialog;
    expect(dialog).not.toBeNull();
    expect(dialog?.title).toBe('Tenés cambios sin guardar');
    expect(dialog?.description).toContain('Nuevo paciente');
    expect(dialog?.description).toContain('Nota clínica');

    // User confirms leaving -> clears dirty keys and executes action
    dialog?.onConfirm();
    expect(blockedAction).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().hasUnsavedChanges()).toBe(false);
  });
});

describe('URL Persistence for Pagination, Sorting, and Non-PII Filters', () => {
  it('round-trips pagina, porPagina, orden, tab, filters, and dates cleanly', () => {
    const url = buildAppUrl({
      authRequired: false,
      currentView: 'finance',
      moduleQuery: {
        tab: 'deudores',
        period: 'month',
        method: 'transferencia',
        prof: 'prof_2',
        from: '2026-11-01',
        to: '2026-11-30',
        page: 3,
        pageSize: 50,
        sort: 'balance:desc',
      },
    });

    expect(url).toBe(
      '/caja?pagina=3&porPagina=50&orden=balance%3Adesc&tab=deudores&periodo=month&medio=transferencia&prof=prof_2&desde=2026-11-01&hasta=2026-11-30'
    );

    const [path, search] = url.split('?');
    const parsed = parseAppLocation(path, `?${search}`);
    expect(parsed.currentView).toBe('finance');
    expect(parsed.hadForbiddenPii).toBe(false);
    expect(parsed.moduleQuery).toEqual({
      page: 3,
      pageSize: 50,
      sort: 'balance:desc',
      tab: 'deudores',
      period: 'month',
      method: 'transferencia',
      prof: 'prof_2',
      from: '2026-11-01',
      to: '2026-11-30',
    });

    // Birthday month & report params
    const bdayUrl = buildAppUrl({
      authRequired: false,
      currentView: 'birthdays',
      moduleQuery: { month: '10', page: 2 },
    });
    expect(bdayUrl).toBe('/ventana/cumpleanos?pagina=2&mes=10');
    expect(parseAppLocation('/ventana/cumpleanos', '?pagina=2&mes=10').moduleQuery).toEqual({
      page: 2,
      month: '10',
    });
  });

  it('omits defaults and strictly strips search/PII query parameters from URLs', () => {
    const defaultCleanUrl = buildAppUrl({
      authRequired: false,
      currentView: 'manage-patients',
      moduleQuery: {
        page: 1,
        status: 'all',
        entity: 'all',
        method: 'all',
        category: 'all',
        prof: 'all',
      },
    });
    expect(defaultCleanUrl).toBe('/herramientas/pacientes');

    expect(sanitizeSortParam('fullName:asc')).toBe('fullName:asc');
    expect(sanitizeSortParam('col_2:desc')).toBe('col_2:desc');
    expect(sanitizeSortParam('bad;drop table:asc')).toBeNull();

    const stripped = stripSensitiveQueryParams(
      '?q=Juan&query=Perez&search=caries&busqueda=40123&nombre=Ana&pagina=2&orden=fullName:asc'
    );
    expect(stripped.hadForbiddenPii).toBe(true);
    expect(stripped.safeParams.toString()).toBe('pagina=2&orden=fullName%3Aasc');

    for (const forbidden of ['q', 'query', 'search', 'busqueda', 'nombre', 'dni']) {
      expect(FORBIDDEN_PII_QUERY_KEYS.has(forbidden)).toBe(true);
    }
  });
});
