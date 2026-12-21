import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setCloudflareAuthToken } from '../src/adapters/cloudflare/CloudflareClient';
import {
  CloudflareGlossaryRepository,
  CloudflareSessionRepository,
  CloudflareSettingsRepository,
  CloudflareTranscriptRepository,
} from '../src/adapters/cloudflare/CloudflareRepositories';
import { MemoryAudioStore } from '../src/adapters/memory/MemoryAudioStore';
import { getShareCommissionSummary, getSharesAggregateCommissionSummary } from '../src/core/clinic/clinicHelpers';
import { canMutateClinicalRecord } from '../src/core/clinic/referralExport';
import {
  buildPatientFieldsFromClinicalNote,
  findPatientForClinicalNote,
} from '../src/core/clinical/clinicalRecord';
import {
  extractAppointmentFromTranscript,
  extractPatientFromTranscript,
  extractProviderFromTranscript,
} from '../src/core/clinical/entityExtractor';
import {
  refreshGroqServerStatus,
  setGroqServerAvailable,
  writeGroqConfig,
} from '../src/core/transcription/groq/groqConfig';
import { GROQ_SAMPLE_RATE } from '../src/core/transcription/groq/groqAudio';
import { CloudAudioTooShortError } from '../src/core/transcription/groq/groqTranscriber';
import { TranscriptionPipeline } from '../src/core/transcription/pipeline';
import { ClinicalEvolutionEntry, ClinicalNote, Patient, Session } from '../src/core/types';
import { createNodeSqliteD1 } from '../worker/nodeSqliteD1';
import { handleWorkerRequest } from '../worker/router';
import type { D1Database, WorkerEnv } from '../worker/types';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

function createSpokenPcmChunk(
  sessionId: string,
  chunkIndex: number,
  durationSec: number,
  amplitude = 0.28
): {
  id: string;
  sessionId: string;
  chunkIndex: number;
  startTime: number;
  endTime: number;
  pcmData: ArrayBuffer;
  samples: number;
  sampleRate: number;
  createdAt: number;
} {
  const samples = Math.floor(GROQ_SAMPLE_RATE * durationSec);
  const int16 = new Int16Array(samples);
  for (let i = 0; i < samples; i++) {
    const wave = Math.sin((2 * Math.PI * 240 * i) / GROQ_SAMPLE_RATE);
    int16[i] = Math.round(wave * amplitude * 32767);
  }
  return {
    id: `chunk_${sessionId}_${chunkIndex}`,
    sessionId,
    chunkIndex,
    startTime: chunkIndex * durationSec,
    endTime: (chunkIndex + 1) * durationSec,
    pcmData: int16.buffer,
    samples,
    sampleRate: GROQ_SAMPLE_RATE,
    createdAt: Date.now(),
  };
}

async function callApi(
  env: WorkerEnv,
  urlPath: string,
  options: { method?: string; token?: string; body?: unknown } = {}
): Promise<Response> {
  const headers = new Headers();
  if (options.token) {
    headers.set('Authorization', `Bearer ${options.token}`);
  }
  let body: string | undefined;
  if (options.body !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(options.body);
  }
  const req = new Request(`https://app.odontohelper.local${urlPath}`, {
    method: options.method || 'GET',
    headers,
    body,
  });
  const res = await handleWorkerRequest(req, env);
  if (!res) throw new Error(`Unhandled route: ${urlPath}`);
  return res;
}

describe('End-to-End Flows: Clinical History Sharing & Voice Consultation', () => {
  let db: D1Database;
  let env: WorkerEnv;

  beforeEach(() => {
    db = createNodeSqliteD1(':memory:');
    env = {
      DB: db,
      GROQ_API_KEY: 'gsk_test_server_secret',
      ALLOW_PUBLIC_SIGNUP: '1',
    };
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: globalThis,
      configurable: true,
      writable: true,
    });
    setGroqServerAvailable(false);
    writeGroqConfig({ enabled: true, consentAccepted: false, model: 'whisper-large-v3-turbo' });
  });

  afterEach(() => {
    setCloudflareAuthToken(null);
    setGroqServerAvailable(false);
    vi.restoreAllMocks();
  });

  it('completes bidirectional patient history sharing, immutability, private finances, 10%/USD100 commissions, and revoke flow', async () => {
    // 1. Register Owner Clinic A (Slot 1) and Recipient Clinic B (Slot 2)
    const regARes = await callApi(env, '/api/auth/register', {
      method: 'POST',
      body: {
        fullName: 'Dr. Nicolás Pérez',
        clinicName: 'Clínica Pérez',
        email: 'nicolas@perez.uy',
        password: 'password123',
      },
    });
    expect(regARes.status).toBe(201);
    const authA = (await regARes.json()) as {
      token: string;
      user: { id: string };
      workspace: { id: string };
    };

    const regBRes = await callApi(env, '/api/auth/register', {
      method: 'POST',
      body: {
        fullName: 'Dra. Sofía Méndez',
        clinicName: 'Endodoncia Méndez',
        email: 'sofia@mendez.uy',
        password: 'password123',
      },
    });
    expect(regBRes.status).toBe(201);
    const authB = (await regBRes.json()) as {
      token: string;
      user: { id: string };
      workspace: { id: string };
    };

    // 2. Owner A creates patient, evolution, odontogram, file, AND private budget/tx
    const createPatRes = await callApi(env, '/api/patients', {
      method: 'POST',
      token: authA.token,
      body: {
        id: 'pat_shared_e2e',
        fullName: 'María Candelaria Rodríguez',
        dni: '4.123.456-7',
        phone: '099 555 444',
        allergies: 'Penicilina',
        chiefComplaint: 'Dolor agudo en molar inferior 4.6',
      },
    });
    expect(createPatRes.status).toBe(201);

    const evoARes = await callApi(env, '/api/evolutions', {
      method: 'POST',
      token: authA.token,
      body: {
        id: 'evo_owner_1',
        patientId: 'pat_shared_e2e',
        date: '2026-12-01',
        toothFdi: '46',
        procedure: 'Diagnóstico de urgencia',
        description: 'Derivada a endodoncia por pulpitis irreversible en pieza 4.6.',
      },
    });
    expect(evoARes.status).toBe(201);

    const odoARes = await callApi(env, '/api/odontograms', {
      method: 'POST',
      token: authA.token,
      body: {
        id: 'odo_owner_1',
        patientId: 'pat_shared_e2e',
        label: 'Odontograma inicial',
        dentition: 'adulto',
        teeth: { '46': { fdi: '46', status: 'caries', surfaces: { O: 'caries' } } },
      },
    });
    expect(odoARes.status).toBe(201);

    const samplePngDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNgYAAAAAMAASsJTYQAAAAASUVORK5CYII=';
    const fileARes = await callApi(env, '/api/patient-files', {
      method: 'POST',
      token: authA.token,
      body: {
        id: 'pfile_owner_1',
        patientId: 'pat_shared_e2e',
        name: 'rx_periapical_46.png',
        mimeType: 'image/png',
        sizeBytes: 68,
        category: 'radiografia',
        capturedAt: '2026-12-01',
        dataUrl: samplePngDataUrl,
      },
    });
    expect(fileARes.status).toBe(201);

    await callApi(env, '/api/treatment-plans', {
      method: 'POST',
      token: authA.token,
      body: {
        id: 'plan_private_a',
        patientId: 'pat_shared_e2e',
        patientName: 'María Candelaria Rodríguez',
        title: 'Presupuesto Privado A',
        currency: 'UYU',
        status: 'aprobado',
        items: [{ id: 'it1', procedure: 'Consulta', quantity: 1, unitPrice: 1800, completed: true }],
      },
    });

    // 3. Owner A creates share link & Recipient B previews before accepting
    const shareRes = await callApi(env, '/api/shares', {
      method: 'POST',
      token: authA.token,
      body: {
        patientId: 'pat_shared_e2e',
        ownerName: 'Dr. Nicolás Pérez',
        ownerSpecialty: 'Odontología General',
        referralNote: 'Solicito evaluación de endodoncia en 4.6.',
      },
    });
    expect(shareRes.status).toBe(201);
    const { share } = (await shareRes.json()) as {
      share: { id: string; inviteToken: string; commissionPct: number; commissionCapUsd: number };
    };
    expect(share.commissionPct).toBe(10);
    expect(share.commissionCapUsd).toBe(100);

    const previewRes = await callApi(env, `/api/shares/preview/${share.inviteToken}`, {
      token: authB.token,
    });
    expect(previewRes.status).toBe(200);
    const { preview } = (await previewRes.json()) as {
      preview: {
        status: string;
        isOwnShare: boolean;
        patientNameSnapshot: string;
        commissionPct: number;
        commissionCapUsd: number;
      };
    };
    expect(preview.status).toBe('pending');
    expect(preview.isOwnShare).toBe(false);
    expect(preview.patientNameSnapshot).toBe('María Candelaria Rodríguez');
    expect(preview.commissionPct).toBe(10);
    expect(preview.commissionCapUsd).toBe(100);

    // Owner cannot accept own share
    const selfAccept = await callApi(env, '/api/shares/accept', {
      method: 'POST',
      token: authA.token,
      body: { token: share.inviteToken },
    });
    expect(selfAccept.status).toBe(400);

    // 4. Recipient B accepts share & reloads bootstrap
    const acceptRes = await callApi(env, '/api/shares/accept', {
      method: 'POST',
      token: authB.token,
      body: {
        token: share.inviteToken,
        recipientName: 'Dra. Sofía Méndez',
        recipientSpecialty: 'Endodoncia',
      },
    });
    expect(acceptRes.status).toBe(200);

    const bootBRes = await callApi(env, '/api/bootstrap', { token: authB.token });
    const bootB = (await bootBRes.json()) as {
      patients: Patient[];
      clinicalEvolutions: ClinicalEvolutionEntry[];
      odontograms: Array<{ id: string }>;
      treatmentPlans: Array<{ id: string }>;
      financialTransactions: Array<{ id: string }>;
    };
    expect(bootB.patients.map((p) => p.id)).toContain('pat_shared_e2e');
    expect(bootB.clinicalEvolutions.map((e) => e.id)).toContain('evo_owner_1');
    expect(bootB.odontograms.map((o) => o.id)).toContain('odo_owner_1');
    const sharedFilesB = (await (
      await callApi(env, '/api/patient-files?patientId=pat_shared_e2e', { token: authB.token })
    ).json()) as { files: Array<{ id: string }> };
    expect(sharedFilesB.files.map((f) => f.id)).toContain('pfile_owner_1');
    // Private budgets & finances stay isolated
    expect(bootB.treatmentPlans).toHaveLength(0);
    expect(bootB.financialTransactions).toHaveLength(0);

    // 5. Recipient B adds NEW evolution, odontogram & clinical file on shared patient
    const evoBRes = await callApi(env, '/api/evolutions', {
      method: 'POST',
      token: authB.token,
      body: {
        id: 'evo_recipient_1',
        patientId: 'pat_shared_e2e',
        date: '2026-12-03',
        toothFdi: '46',
        procedure: 'Endodoncia mecanizada 4.6',
        description: 'Instrumentación rotatoria y obturación termoplástica completada.',
      },
    });
    expect(evoBRes.status).toBe(201);

    const odoBRes = await callApi(env, '/api/odontograms', {
      method: 'POST',
      token: authB.token,
      body: {
        id: 'odo_recipient_1',
        patientId: 'pat_shared_e2e',
        label: 'Control post-endodoncia',
        dentition: 'adulto',
        teeth: { '46': { fdi: '46', status: 'endodoncia' } },
      },
    });
    expect(odoBRes.status).toBe(201);

    const fileBRes = await callApi(env, '/api/patient-files', {
      method: 'POST',
      token: authB.token,
      body: {
        id: 'pfile_recipient_1',
        patientId: 'pat_shared_e2e',
        name: 'rx_final_46.png',
        mimeType: 'image/png',
        sizeBytes: 68,
        category: 'radiografia',
        capturedAt: '2026-12-03',
        dataUrl: samplePngDataUrl,
      },
    });
    expect(fileBRes.status).toBe(201);

    // CRITICAL REGRESSION CHECK: Owner A reloads /api/bootstrap and sees Recipient B's entries!
    const bootARes = await callApi(env, '/api/bootstrap', { token: authA.token });
    const bootA = (await bootARes.json()) as {
      clinicalEvolutions: ClinicalEvolutionEntry[];
      odontograms: Array<{ id: string }>;
    };
    expect(bootA.clinicalEvolutions.map((e) => e.id)).toEqual(
      expect.arrayContaining(['evo_owner_1', 'evo_recipient_1'])
    );
    expect(bootA.odontograms.map((o) => o.id)).toEqual(
      expect.arrayContaining(['odo_owner_1', 'odo_recipient_1'])
    );
    const sharedFilesA = (await (
      await callApi(env, '/api/patient-files?patientId=pat_shared_e2e', { token: authA.token })
    ).json()) as { files: Array<{ id: string }> };
    expect(sharedFilesA.files.map((f) => f.id)).toEqual(
      expect.arrayContaining(['pfile_owner_1', 'pfile_recipient_1'])
    );

    const ownerFetchesRecipientFile = await callApi(
      env,
      '/api/patient-files/pfile_recipient_1/content',
      { token: authA.token }
    );
    expect(ownerFetchesRecipientFile.status).toBe(200);

    // 6. Strict immutability: Owner A cannot delete/edit Recipient B's evolution & vice-versa
    const patchBbyA = await callApi(env, '/api/evolutions/evo_recipient_1', {
      method: 'PATCH',
      token: authA.token,
      body: { description: 'Intento de modificación cruzada' },
    });
    expect(patchBbyA.status).toBe(404);

    await callApi(env, '/api/evolutions/evo_recipient_1', {
      method: 'DELETE',
      token: authA.token,
    });
    await callApi(env, '/api/evolutions/evo_owner_1', {
      method: 'DELETE',
      token: authB.token,
    });
    const delFileBbyA = await callApi(env, '/api/patient-files/pfile_recipient_1', {
      method: 'DELETE',
      token: authA.token,
    });
    expect(delFileBbyA.status).toBe(404);

    // Confirm neither cross-tenant DELETE removed the colleague's clinical evolution
    const bootAAfterCrossDel = (await (
      await callApi(env, '/api/bootstrap', { token: authA.token })
    ).json()) as {
      clinicalEvolutions: ClinicalEvolutionEntry[];
    };
    expect(bootAAfterCrossDel.clinicalEvolutions.map((e) => e.id)).toEqual(
      expect.arrayContaining(['evo_owner_1', 'evo_recipient_1'])
    );
    const filesAAfterCrossDel = (await (
      await callApi(env, '/api/patient-files?patientId=pat_shared_e2e', { token: authA.token })
    ).json()) as { files: Array<{ id: string }> };
    expect(filesAAfterCrossDel.files.map((f) => f.id)).toContain('pfile_recipient_1');

    const evoByB = bootA.clinicalEvolutions.find((e) => e.id === 'evo_recipient_1')!;
    expect(canMutateClinicalRecord(evoByB, authA.workspace.id, authA.user.id)).toBe(false);
    expect(canMutateClinicalRecord(evoByB, authB.workspace.id, authB.user.id)).toBe(true);

    // 7. Recipient B charges future treatments -> 10% commission accrues capped at USD 100
    const tx1 = await callApi(env, '/api/transactions', {
      method: 'POST',
      token: authB.token,
      body: {
        type: 'charge',
        patientId: 'pat_shared_e2e',
        patientName: 'María Candelaria Rodríguez',
        concept: 'Endodoncia 4.6',
        amount: 600,
        currency: 'USD',
      },
    });
    expect(tx1.status).toBe(201);
    const tx1Data = (await tx1.json()) as {
      accruedCommission: { commissionUsd: number } | null;
      updatedShare: { commissionEarnedUsd: number } | null;
    };
    expect(tx1Data.accruedCommission?.commissionUsd).toBe(60);
    expect(tx1Data.updatedShare?.commissionEarnedUsd).toBe(60);

    const tx2 = await callApi(env, '/api/transactions', {
      method: 'POST',
      token: authB.token,
      body: {
        type: 'charge',
        patientId: 'pat_shared_e2e',
        patientName: 'María Candelaria Rodríguez',
        concept: 'Perno y corona 4.6',
        amount: 800,
        currency: 'USD',
      },
    });
    expect(tx2.status).toBe(201);
    const tx2Data = (await tx2.json()) as {
      accruedCommission: { commissionUsd: number } | null;
      updatedShare: { commissionEarnedUsd: number } | null;
    };
    // 10% of 800 = 80, capped at remaining 40 -> total USD 100
    expect(tx2Data.accruedCommission?.commissionUsd).toBe(40);
    expect(tx2Data.updatedShare?.commissionEarnedUsd).toBe(100);

    const summary = getShareCommissionSummary(tx2Data.updatedShare!);
    expect(summary).toEqual({
      pct: 10,
      capUsd: 100,
      earnedUsd: 100,
      remainingUsd: 0,
      progressPct: 100,
    });
    expect(getSharesAggregateCommissionSummary([tx2Data.updatedShare!]).earnedUsd).toBe(100);

    // Owner A sees commissions in bootstrap without seeing Recipient B's financialTransactions
    const bootAAfterComm = (await (
      await callApi(env, '/api/bootstrap', { token: authA.token })
    ).json()) as {
      referralCommissions: Array<{ commissionUsd: number }>;
      financialTransactions: Array<{ id: string }>;
    };
    expect(bootAAfterComm.referralCommissions).toHaveLength(2);
    expect(bootAAfterComm.financialTransactions).toHaveLength(0);

    // 8. Unlink/revoke cleanly removes Recipient B's access
    const revokeRes = await callApi(env, `/api/shares/${share.id}`, {
      method: 'DELETE',
      token: authB.token,
    });
    expect(revokeRes.status).toBe(200);

    const bootBAfterRevoke = (await (
      await callApi(env, '/api/bootstrap', { token: authB.token })
    ).json()) as {
      patients: Patient[];
      clinicalEvolutions: ClinicalEvolutionEntry[];
    };
    expect(bootBAfterRevoke.patients.map((p) => p.id)).not.toContain('pat_shared_e2e');
    expect(bootBAfterRevoke.clinicalEvolutions.map((e) => e.id)).not.toContain('evo_owner_1');

    // Owner A must keep their own patient's full clinical history (including colleague-authored
    // entries) after the share is revoked.
    const bootAAfterRevoke = (await (
      await callApi(env, '/api/bootstrap', { token: authA.token })
    ).json()) as {
      patients: Patient[];
      clinicalEvolutions: ClinicalEvolutionEntry[];
      odontograms: Array<{ id: string }>;
    };
    expect(bootAAfterRevoke.patients.map((p) => p.id)).toContain('pat_shared_e2e');
    expect(bootAAfterRevoke.clinicalEvolutions.map((e) => e.id)).toEqual(
      expect.arrayContaining(['evo_owner_1', 'evo_recipient_1'])
    );
    expect(bootAAfterRevoke.odontograms.map((o) => o.id)).toEqual(
      expect.arrayContaining(['odo_owner_1', 'odo_recipient_1'])
    );
  });

  it('runs end-to-end voice consultation, Groq proxy pipeline, entity extraction, short-audio protection, and Founding-5 1h/day quota enforcement', async () => {
    // 1. Register Founding User #1
    const regRes = await callApi(env, '/api/auth/register', {
      method: 'POST',
      body: {
        fullName: 'Dr. Marcos Silva',
        clinicName: 'Consultorio Silva',
        email: 'marcos@silva.uy',
        password: 'password123',
      },
    });
    expect(regRes.status).toBe(201);
    const auth = (await regRes.json()) as {
      token: string;
      workspace: { id: string };
    };
    setCloudflareAuthToken(auth.token);
    writeGroqConfig({ enabled: true, consentAccepted: true, model: 'whisper-large-v3-turbo' });

    // Route /api/* fetches to our Worker and Groq upstream fetches to mock transcription output
    let groqUpstreamCalls = 0;
    let sawServerBearerKey = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (url.startsWith('https://api.groq.com/')) {
        groqUpstreamCalls += 1;
        const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
        sawServerBearerKey = headers.get('authorization') === 'Bearer gsk_test_server_secret';
        if (url.endsWith('/models')) {
          return new Response(JSON.stringify({ data: [{ id: 'whisper-large-v3-turbo' }] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            text: 'Paciente Valentina Costa, tratamiento endodoncia unirradicular en pieza 3.6. Nos vemos el próximo martes a las 15:30 para control de endodoncia.',
            duration: 7.0,
            language: 'es',
            segments: [
              {
                start: 0,
                end: 4.5,
                text: 'Paciente Valentina Costa, tratamiento endodoncia unirradicular en pieza 3.6.',
              },
              {
                start: 4.5,
                end: 6.0,
                text: 'Subtítulos realizados por la comunidad de Amara.org',
              },
              {
                start: 6.0,
                end: 7.0,
                text: 'Nos vemos el próximo martes a las 15:30 para control de endodoncia.',
              },
            ],
          }),
          {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'x-ratelimit-limit-audio-seconds': '7200',
              'x-ratelimit-remaining-audio-seconds': '7190',
              'x-ratelimit-limit-requests': '2000',
              'x-ratelimit-remaining-requests': '1999',
            },
          }
        );
      }

      const targetPath = url.startsWith('http') ? new URL(url).pathname + new URL(url).search : url;
      const req = new Request(`https://app.odontohelper.local${targetPath}`, {
        method: init?.method || 'GET',
        headers: init?.headers,
        body: init?.body,
      });
      const res = await handleWorkerRequest(req, env);
      if (!res) throw new Error(`Unhandled mocked route: ${targetPath}`);
      return res;
    });

    // Verify /api/health marks Groq proxy as available
    const serverReady = await refreshGroqServerStatus();
    expect(serverReady).toBe(true);

    // 2. Voice Consultation Flow: create session + spoken PCM chunk in MemoryAudioStore + run TranscriptionPipeline
    const sessionRepo = new CloudflareSessionRepository();
    const transcriptRepo = new CloudflareTranscriptRepository();
    const glossaryRepo = new CloudflareGlossaryRepository();
    const settingsRepo = new CloudflareSettingsRepository();
    const audioStore = new MemoryAudioStore();

    const consultationSession: Session = {
      id: 'sess_voice_consultation_1',
      workspaceId: auth.workspace.id,
      title: 'Consulta 10:15 hs',
      reference: 'Valentina Costa',
      intakeTarget: 'consultation',
      status: 'recorded',
      durationSec: 7,
      consentGiven: true,
      audioDeleted: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await sessionRepo.create(consultationSession);
    await audioStore.addChunk(createSpokenPcmChunk(consultationSession.id, 0, 7));

    const pipeline = new TranscriptionPipeline(
      sessionRepo,
      transcriptRepo,
      audioStore,
      glossaryRepo,
      settingsRepo
    );
    const segments = await pipeline.run(consultationSession.id, auth.workspace.id);

    expect(groqUpstreamCalls).toBe(1); // 1x /audio/transcriptions (health check used /api/health directly)
    expect(sawServerBearerKey).toBe(true);
    // Hallucination ("Subtítulos realizados por la comunidad...") must be filtered out
    expect(segments.some((s) => /Amara\.org|Subtítulos/i.test(s.text))).toBe(false);
    expect(segments).toHaveLength(2);
    const combinedTranscript = segments.map((s) => s.text).join(' ');
    expect(combinedTranscript).toContain('Valentina Costa');

    // Appointment extraction from consultation transcript
    const apptSuggestion = extractAppointmentFromTranscript(
      combinedTranscript,
      new Date('2026-12-07T10:00:00')
    );
    expect(apptSuggestion).not.toBeNull();
    expect(apptSuggestion?.startTime).toBe('15:30');
    expect(apptSuggestion?.procedure.toLowerCase()).toContain('endodoncia');

    // Clinical Note -> Patient resolution/creation fields
    const clinicalNote: ClinicalNote = {
      templateId: 'endodoncia',
      detectedTeeth: ['3.6'],
      chiefComplaint: 'Dolor en pieza 3.6',
      findings: 'Caries penetrante',
      procedure: 'Endodoncia unirradicular',
      indications: 'Control próxima semana',
      nextVisit: 'Próximo martes 15:30',
      consultationDate: '2026-12-07',
      patient: { fullName: 'Valentina Costa' },
      updatedAt: Date.now(),
    };
    const patientFields = buildPatientFieldsFromClinicalNote(clinicalNote);
    expect(patientFields.fullName).toBe('Valentina Costa');
    expect(findPatientForClinicalNote(clinicalNote, consultationSession, [])).toBeUndefined();

    // 3. Voice Intake Extraction Flows (Patient & Provider voice dictation)
    const extractedPatient = extractPatientFromTranscript(
      'Nuevo paciente Lucía Fernández, DNI 35.420.118, edad 33 años, teléfono 11 5544 3322, mail lucia@gmail.com, obra social OSDE, alergia a la penicilina, motivo de consulta dolor en pieza 3.6.'
    );
    expect(extractedPatient.fullName).toContain('Lucía Fernández');
    expect(extractedPatient.allergies?.toLowerCase()).toContain('penicilina');
    expect(extractedPatient.email).toBe('lucia@gmail.com');

    const extractedProvider = extractProviderFromTranscript(
      'Nuevo proveedor Laboratorio Dental Sur, categoría laboratorio, contacto Martín Gómez, CUIT 30-71234567-9, teléfono 11 4890 1122, mail pedidos@dentalsur.com, condiciones de pago cuenta corriente a 30 días.'
    );
    expect(extractedProvider.name).toContain('Laboratorio Dental Sur');
    expect(extractedProvider.category).toBe('laboratorio');
    expect(extractedProvider.email).toBe('pedidos@dentalsur.com');

    // 4. Short Audio (< 5s) must reject BEFORE calling Groq or spending quota
    const shortSession: Session = {
      ...consultationSession,
      id: 'sess_short_1',
      durationSec: 2,
      status: 'recorded',
    };
    await sessionRepo.create(shortSession);
    await audioStore.addChunk(createSpokenPcmChunk(shortSession.id, 0, 2));
    const callsBeforeShort = groqUpstreamCalls;
    await expect(pipeline.run(shortSession.id, auth.workspace.id)).rejects.toBeInstanceOf(
      CloudAudioTooShortError
    );
    expect(groqUpstreamCalls).toBe(callsBeforeShort);

    // 5. Founding-5 1-hour/day quota hard block (after 3600s, Groq proxy returns 429)
    // The 7s consultation above was already billed server-side by the Groq proxy
    // when its WAV block was sent (10s minimum per request).
    const quotaAfterTranscriptionRes = await callApi(env, '/api/recording-quota', {
      token: auth.token,
    });
    expect(quotaAfterTranscriptionRes.status).toBe(200);
    const quotaAfterTranscription = (await quotaAfterTranscriptionRes.json()) as {
      recordingQuota: { usedSecondsToday: number };
    };
    expect(quotaAfterTranscription.recordingQuota.usedSecondsToday).toBe(10);

    const consumeRes = await callApi(env, '/api/recording-quota/consume', {
      method: 'POST',
      token: auth.token,
      body: { seconds: 3590 },
    });
    expect(consumeRes.status).toBe(200);
    const consumedData = (await consumeRes.json()) as {
      recordingQuota: { usedSecondsToday: number; remainingSecondsToday: number; blocked: boolean };
    };
    expect(consumedData.recordingQuota.usedSecondsToday).toBe(3600);
    expect(consumedData.recordingQuota.remainingSecondsToday).toBe(0);
    expect(consumedData.recordingQuota.blocked).toBe(true);

    // Attempting to transcribe another consultation fails at proxy with 429 before calling Groq
    const callsBeforeBlocked = groqUpstreamCalls;
    const blockedSession: Session = {
      ...consultationSession,
      id: 'sess_blocked_1',
      durationSec: 6,
      status: 'recorded',
    };
    await sessionRepo.create(blockedSession);
    await audioStore.addChunk(createSpokenPcmChunk(blockedSession.id, 0, 6));
    await expect(pipeline.run(blockedSession.id, auth.workspace.id)).rejects.toThrow(
      /tope diario|1 hora/i
    );
    expect(groqUpstreamCalls).toBe(callsBeforeBlocked);
  });
});
