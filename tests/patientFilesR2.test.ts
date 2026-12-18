import { beforeEach, describe, expect, it } from 'vitest';
import { createNodeSqliteD1 } from '../worker/nodeSqliteD1';
import { handleWorkerRequest } from '../worker/router';
import type { D1Database, R2Bucket, WorkerEnv } from '../worker/types';

interface StoredObject {
  bytes: Uint8Array;
  contentType?: string;
}

class MemoryR2Bucket implements R2Bucket {
  readonly objects = new Map<string, StoredObject>();

  async get(key: string) {
    const object = this.objects.get(key);
    if (!object) return null;
    return {
      httpMetadata: { contentType: object.contentType },
      async arrayBuffer() {
        return object.bytes.buffer.slice(
          object.bytes.byteOffset,
          object.bytes.byteOffset + object.bytes.byteLength
        ) as ArrayBuffer;
      },
    };
  }

  async put(
    key: string,
    value: ArrayBuffer | Uint8Array | string,
    options?: { httpMetadata?: { contentType?: string } }
  ) {
    let bytes: Uint8Array;
    if (typeof value === 'string') {
      bytes = new TextEncoder().encode(value);
    } else if (value instanceof Uint8Array) {
      bytes = value.slice();
    } else {
      bytes = new Uint8Array(value.slice(0));
    }
    this.objects.set(key, { bytes, contentType: options?.httpMetadata?.contentType });
  }

  async delete(key: string) {
    this.objects.delete(key);
  }
}

function buildEnv(db: D1Database, bucket: MemoryR2Bucket): WorkerEnv {
  return {
    DB: db,
    FILES_BUCKET: bucket,
    GROQ_API_KEY: '',
    ALLOW_PUBLIC_SIGNUP: '1',
  };
}

async function callApi(
  env: WorkerEnv,
  urlPath: string,
  options: { method?: string; token?: string; body?: unknown } = {}
): Promise<Response> {
  const headers = new Headers();
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`);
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
  return handleWorkerRequest(req, env);
}

async function loginDemo(env: WorkerEnv): Promise<{ token: string; workspaceId: string }> {
  const res = await callApi(env, '/api/auth/demo', { method: 'POST' });
  expect(res.status).toBe(200);
  const data = (await res.json()) as { token?: string; workspace?: { id?: string } };
  if (!data.token || !data.workspace?.id) throw new Error('Demo login failed');
  return { token: data.token, workspaceId: data.workspace.id };
}

describe('Patient files stored in R2 (FILES_BUCKET)', () => {
  let db: D1Database;
  let bucket: MemoryR2Bucket;
  let env: WorkerEnv;
  let session: { token: string; workspaceId: string };

  beforeEach(async () => {
    db = createNodeSqliteD1(':memory:');
    bucket = new MemoryR2Bucket();
    env = buildEnv(db, bucket);
    session = await loginDemo(env);
  });

  it('sube archivos mayores al límite de D1 a R2, sirve el contenido y los borra de ambos lados', async () => {
    const raw = new Uint8Array(2_500_000);
    for (let i = 0; i < raw.length; i++) raw[i] = i % 251;
    // Firma PNG para pasar la validación por magic bytes del servidor.
    raw.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    const dataUrl = `data:image/png;base64,${Buffer.from(raw).toString('base64')}`;
    const fileId = 'pfile_r2_big_test';

    const created = await callApi(env, '/api/patient-files', {
      method: 'POST',
      token: session.token,
      body: {
        id: fileId,
        patientId: 'pat_seed_01',
        name: 'panoramica.png',
        mimeType: 'image/png',
        sizeBytes: raw.length,
        category: 'radiografia',
        capturedAt: '2026-12-17',
        dataUrl,
      },
    });
    expect(created.status).toBe(201);
    const createdPayload = (await created.json()) as {
      file: { dataUrl?: string; sizeBytes?: number };
    };
    expect(createdPayload.file.dataUrl).toBe(`/api/patient-files/${fileId}/content`);
    expect(createdPayload.file.sizeBytes).toBe(raw.length);

    const row = await db
      .prepare(`SELECT data_url, r2_key, mime_type FROM patient_files WHERE id = ? LIMIT 1`)
      .bind(fileId)
      .first<{ data_url: string | null; r2_key: string | null; mime_type: string }>();
    expect(row?.data_url).toBeNull();
    expect(row?.r2_key).toBe(`${session.workspaceId}/pat_seed_01/${fileId}`);
    expect(row?.mime_type).toBe('image/png');

    expect(bucket.objects.size).toBe(1);
    const stored = bucket.objects.get(row!.r2_key!);
    expect(stored?.contentType).toBe('image/png');
    expect(stored?.bytes.length).toBe(raw.length);
    expect(Buffer.from(stored!.bytes).equals(Buffer.from(raw))).toBe(true);

    const content = await callApi(env, `/api/patient-files/${fileId}/content`, {
      token: session.token,
    });
    expect(content.status).toBe(200);
    expect(content.headers.get('Content-Type')).toBe('image/png');
    const downloaded = new Uint8Array(await content.arrayBuffer());
    expect(downloaded.length).toBe(raw.length);
    expect(Buffer.from(downloaded).equals(Buffer.from(raw))).toBe(true);

    const listed = await callApi(env, '/api/patient-files?patientId=pat_seed_01', {
      token: session.token,
    });
    expect(listed.status).toBe(200);
    const listedPayload = (await listed.json()) as {
      files: Array<{ id: string; dataUrl: string }>;
    };
    const listedFile = listedPayload.files.find((file) => file.id === fileId);
    expect(listedFile?.dataUrl).toBe(`/api/patient-files/${fileId}/content`);
    expect(listedFile?.dataUrl.startsWith('data:')).toBe(false);

    const deleted = await callApi(env, `/api/patient-files/${fileId}`, {
      method: 'DELETE',
      token: session.token,
    });
    expect(deleted.status).toBe(200);
    expect(bucket.objects.size).toBe(0);
    const afterDelete = await db
      .prepare(`SELECT id FROM patient_files WHERE id = ? LIMIT 1`)
      .bind(fileId)
      .first();
    expect(afterDelete).toBeNull();
  });

  it('rechaza data URLs inválidas con R2 sin escribir en D1 ni en el bucket', async () => {
    const res = await callApi(env, '/api/patient-files', {
      method: 'POST',
      token: session.token,
      body: {
        id: 'pfile_r2_invalid_test',
        patientId: 'pat_seed_01',
        name: 'roto.png',
        mimeType: 'image/png',
        dataUrl: 'no-es-un-data-url',
      },
    });
    expect(res.status).toBe(400);
    expect(bucket.objects.size).toBe(0);
    const row = await db
      .prepare(`SELECT id FROM patient_files WHERE id = ? LIMIT 1`)
      .bind('pfile_r2_invalid_test')
      .first();
    expect(row).toBeNull();
  });

  it('rechaza archivos por encima de 15 MB con R2', async () => {
    const res = await callApi(env, '/api/patient-files', {
      method: 'POST',
      token: session.token,
      body: {
        id: 'pfile_r2_too_big_test',
        patientId: 'pat_seed_01',
        name: 'gigante.jpg',
        mimeType: 'image/jpeg',
        dataUrl: `data:image/jpeg;base64,${'A'.repeat(21 * 1024 * 1024)}`,
      },
    });
    expect(res.status).toBe(413);
    expect(bucket.objects.size).toBe(0);
  });

  function pngBytes(length = 256, seed = 1): Uint8Array {
    const bytes = new Uint8Array(length);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * seed) % 251;
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    return bytes;
  }

  function toDataUrl(mime: string, bytes: Uint8Array): string {
    return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
  }

  async function upload(
    targetEnv: WorkerEnv,
    body: Record<string, unknown>
  ): Promise<Response> {
    return callApi(targetEnv, '/api/patient-files', {
      method: 'POST',
      token: session.token,
      body: {
        patientId: 'pat_seed_01',
        category: 'radiografia',
        capturedAt: '2026-12-17',
        ...body,
      },
    });
  }

  it('guarda miniatura separada para fotos clínicas y la borra junto al archivo', async () => {
    const mainBytes = pngBytes(1024, 3);
    const thumbBytes = new Uint8Array(
      Buffer.concat([
        Buffer.from('RIFF'),
        Buffer.alloc(4),
        Buffer.from('WEBP'),
        Buffer.alloc(64, 7),
      ])
    );
    const fileId = 'pfile_r2_thumb_test';
    const created = await upload(env, {
      id: fileId,
      name: 'sonrisa.png',
      category: 'foto_clinica',
      dataUrl: toDataUrl('image/png', mainBytes),
      thumbDataUrl: toDataUrl('image/webp', thumbBytes),
    });
    expect(created.status).toBe(201);
    const payload = (await created.json()) as {
      file: { thumbUrl?: string; dataUrl?: string };
    };
    expect(payload.file.thumbUrl).toBe(`/api/patient-files/${fileId}/thumb`);
    expect(bucket.objects.size).toBe(2);
    const thumbKey = `${session.workspaceId}/pat_seed_01/${fileId}.thumb`;
    expect(bucket.objects.get(thumbKey)?.contentType).toBe('image/webp');
    expect(bucket.objects.get(thumbKey)?.bytes.length).toBe(thumbBytes.length);

    const thumbRes = await callApi(env, `/api/patient-files/${fileId}/thumb`, {
      token: session.token,
    });
    expect(thumbRes.status).toBe(200);
    expect(thumbRes.headers.get('Content-Type')).toBe('image/webp');
    expect(new Uint8Array(await thumbRes.arrayBuffer()).length).toBe(thumbBytes.length);

    const deleted = await callApi(env, `/api/patient-files/${fileId}`, {
      method: 'DELETE',
      token: session.token,
    });
    expect(deleted.status).toBe(200);
    expect(bucket.objects.size).toBe(0);
  });

  it('deduplica archivos idénticos del mismo paciente sin subir otro objeto a R2', async () => {
    const bytes = pngBytes(2048, 5);
    const dataUrl = toDataUrl('image/png', bytes);
    const first = await upload(env, {
      id: 'pfile_dedup_1',
      name: 'rx.png',
      dataUrl,
    });
    expect(first.status).toBe(201);
    const second = await upload(env, {
      id: 'pfile_dedup_2',
      name: 'rx-copia.png',
      dataUrl,
    });
    expect(second.status).toBe(200);
    const payload = (await second.json()) as {
      duplicate?: boolean;
      file: { id: string };
    };
    expect(payload.duplicate).toBe(true);
    expect(payload.file.id).toBe('pfile_dedup_1');
    expect(bucket.objects.size).toBe(1);
  });

  it('rechaza formatos fuera de la allowlist aunque el data URL declare image/png', async () => {
    const res = await upload(env, {
      id: 'pfile_bad_format',
      name: 'falso.png',
      dataUrl: toDataUrl('image/png', new TextEncoder().encode('no soy una imagen')),
    });
    expect(res.status).toBe(415);
    expect(bucket.objects.size).toBe(0);
  });

  it('aplica cuota por workspace sin dejar objetos huérfanos en R2', async () => {
    const limitedEnv: WorkerEnv = { ...env, PATIENT_FILES_QUOTA_BYTES: '1024' };
    const res = await upload(limitedEnv, {
      id: 'pfile_quota_test',
      name: 'grande.png',
      dataUrl: toDataUrl('image/png', pngBytes(4096, 9)),
    });
    expect(res.status).toBe(413);
    const payload = (await res.json()) as { error?: string };
    expect(payload.error).toContain('cuota');
    expect(bucket.objects.size).toBe(0);
  });

  it('respeta el kill switch y el límite de frecuencia de subidas', async () => {
    const disabledEnv: WorkerEnv = { ...env, FILES_UPLOADS_DISABLED: '1' };
    const disabled = await upload(disabledEnv, {
      id: 'pfile_kill_switch',
      name: 'rx.png',
      dataUrl: toDataUrl('image/png', pngBytes(512, 11)),
    });
    expect(disabled.status).toBe(503);

    const limitedEnv: WorkerEnv = { ...env, PATIENT_FILES_UPLOAD_LIMIT_PER_10MIN: '1' };
    const first = await upload(limitedEnv, {
      id: 'pfile_rate_1',
      name: 'rx1.png',
      dataUrl: toDataUrl('image/png', pngBytes(512, 12)),
    });
    expect(first.status).toBe(201);
    const second = await upload(limitedEnv, {
      id: 'pfile_rate_2',
      name: 'rx2.png',
      dataUrl: toDataUrl('image/png', pngBytes(512, 13)),
    });
    expect(second.status).toBe(429);
    expect(second.headers.get('Retry-After')).toBe('600');
  });
});
