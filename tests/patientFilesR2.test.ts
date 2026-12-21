import { beforeEach, describe, expect, it } from 'vitest';
import { createNodeSqliteD1 } from '../worker/nodeSqliteD1';
import { handleWorkerRequest } from '../worker/router';
import type { D1Database, R2Bucket, WorkerEnv } from '../worker/types';

interface StoredObject {
  bytes: Uint8Array;
  contentType?: string;
  uploaded: Date;
}

class MemoryR2Bucket implements R2Bucket {
  readonly objects = new Map<string, StoredObject>();

  async get(
    key: string,
    options?: { range?: { offset?: number; length?: number; suffix?: number } }
  ) {
    const object = this.objects.get(key);
    if (!object) return null;
    let bytes = object.bytes;
    if (options?.range) {
      const { offset = 0, length, suffix } = options.range;
      const start = suffix !== undefined ? Math.max(0, bytes.length - suffix) : Math.max(0, offset);
      const end = length !== undefined ? Math.min(bytes.length, start + length) : bytes.length;
      bytes = bytes.slice(start, end);
    }
    const slice = bytes.slice();
    return {
      httpMetadata: { contentType: object.contentType },
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(slice);
          controller.close();
        },
      }),
      size: object.bytes.length,
      etag: `"${key}"`,
      async arrayBuffer() {
        return slice.buffer.slice(
          slice.byteOffset,
          slice.byteOffset + slice.byteLength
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
    this.objects.set(key, {
      bytes,
      contentType: options?.httpMetadata?.contentType,
      uploaded: new Date(),
    });
  }

  async delete(key: string) {
    this.objects.delete(key);
  }

  async list(options?: { prefix?: string; cursor?: string; limit?: number }) {
    const keys = Array.from(this.objects.keys())
      .filter((key) => !options?.prefix || key.startsWith(options.prefix))
      .sort();
    const start = options?.cursor ? Number(options.cursor) || 0 : 0;
    const limit = options?.limit ?? 1000;
    const pageKeys = keys.slice(start, start + limit);
    const truncated = start + limit < keys.length;
    return {
      objects: pageKeys.map((key) => {
        const obj = this.objects.get(key)!;
        return { key, size: obj.bytes.length, uploaded: obj.uploaded };
      }),
      truncated,
      cursor: truncated ? String(start + limit) : undefined,
    };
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
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {}
): Promise<Response> {
  const headers = new Headers(options.headers);
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`);
  let body: BodyInit | undefined;
  if (options.body instanceof FormData) {
    body = options.body;
  } else if (options.body !== undefined) {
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

  it('acepta subidas multipart/form-data con archivo y miniatura sin base64', async () => {
    const mainBytes = pngBytes(3000, 21);
    const thumbBytes = new Uint8Array(
      Buffer.concat([
        Buffer.from('RIFF'),
        Buffer.alloc(4),
        Buffer.from('WEBP'),
        Buffer.alloc(40, 9),
      ])
    );
    const form = new FormData();
    form.append('id', 'pfile_multipart_1');
    form.append('patientId', 'pat_seed_01');
    form.append('name', 'sonrisa-multipart.png');
    form.append('category', 'foto_clinica');
    form.append('capturedAt', '2026-12-17');
    form.append('notes', 'Subida multipart');
    form.append(
      'file',
      new Blob([mainBytes as unknown as BlobPart], { type: 'image/png' }),
      'sonrisa-multipart.png'
    );
    form.append('thumb', new Blob([thumbBytes], { type: 'image/webp' }), 'thumb.webp');
    const created = await callApi(env, '/api/patient-files', {
      method: 'POST',
      token: session.token,
      body: form,
    });
    expect(created.status).toBe(201);
    const payload = (await created.json()) as {
      file: { id: string; dataUrl: string; thumbUrl?: string; notes?: string; sizeBytes: number };
    };
    expect(payload.file.id).toBe('pfile_multipart_1');
    expect(payload.file.dataUrl).toBe('/api/patient-files/pfile_multipart_1/content');
    expect(payload.file.dataUrl.startsWith('data:')).toBe(false);
    expect(payload.file.thumbUrl).toBe('/api/patient-files/pfile_multipart_1/thumb');
    expect(payload.file.notes).toBe('Subida multipart');
    expect(payload.file.sizeBytes).toBe(mainBytes.length);
    expect(bucket.objects.size).toBe(2);
    const stored = bucket.objects.get(`${session.workspaceId}/pat_seed_01/pfile_multipart_1`);
    expect(Buffer.from(stored!.bytes).equals(Buffer.from(mainBytes))).toBe(true);
    expect(stored!.contentType).toBe('image/png');

    const row = await db
      .prepare(`SELECT data_url FROM patient_files WHERE id = ? LIMIT 1`)
      .bind('pfile_multipart_1')
      .first<{ data_url: string | null }>();
    expect(row?.data_url).toBeNull();

    // El servidor registra la actividad de subida (auditoría server-side).
    const log = await db
      .prepare(
        `SELECT action_type, entity_type FROM activity_logs WHERE entity_id = ? AND action_type = 'created' LIMIT 1`
      )
      .bind('pfile_multipart_1')
      .first<{ action_type: string; entity_type: string }>();
    expect(log?.entity_type).toBe('file');
  });

  it('rechaza multipart con contenido fuera de la allowlist', async () => {
    const form = new FormData();
    form.append('patientId', 'pat_seed_01');
    form.append('name', 'falso.png');
    form.append('category', 'radiografia');
    form.append('file', new Blob([new TextEncoder().encode('<html>no</html>')]), 'falso.png');
    const res = await callApi(env, '/api/patient-files', {
      method: 'POST',
      token: session.token,
      body: form,
    });
    expect(res.status).toBe(415);
    expect(bucket.objects.size).toBe(0);
  });

  it('soporta ETag/304, Range/206, HEAD y rangos inválidos (416)', async () => {
    const raw = pngBytes(4096, 31);
    const id = 'pfile_http_range';
    const created = await upload(env, {
      id,
      name: 'serie.png',
      dataUrl: toDataUrl('image/png', raw),
    });
    expect(created.status).toBe(201);

    const full = await callApi(env, `/api/patient-files/${id}/content`, {
      token: session.token,
    });
    expect(full.status).toBe(200);
    const etag = full.headers.get('ETag');
    expect(etag).toBeTruthy();
    expect(full.headers.get('Accept-Ranges')).toBe('bytes');
    expect(full.headers.get('Content-Length')).toBe(String(raw.length));
    expect(new Uint8Array(await full.arrayBuffer()).length).toBe(raw.length);

    const notModified = await callApi(env, `/api/patient-files/${id}/content`, {
      token: session.token,
      headers: { 'If-None-Match': etag! },
    });
    expect(notModified.status).toBe(304);
    expect(notModified.headers.get('ETag')).toBe(etag);

    const partial = await callApi(env, `/api/patient-files/${id}/content`, {
      token: session.token,
      headers: { Range: 'bytes=10-109' },
    });
    expect(partial.status).toBe(206);
    expect(partial.headers.get('Content-Range')).toBe(`bytes 10-109/${raw.length}`);
    expect(partial.headers.get('Content-Length')).toBe('100');
    const partialBytes = new Uint8Array(await partial.arrayBuffer());
    expect(partialBytes.length).toBe(100);
    expect(Buffer.from(partialBytes).equals(Buffer.from(raw.slice(10, 110)))).toBe(true);

    const suffix = await callApi(env, `/api/patient-files/${id}/content`, {
      token: session.token,
      headers: { Range: 'bytes=-50' },
    });
    expect(suffix.status).toBe(206);
    expect(suffix.headers.get('Content-Range')).toBe(
      `bytes ${raw.length - 50}-${raw.length - 1}/${raw.length}`
    );
    const suffixBytes = new Uint8Array(await suffix.arrayBuffer());
    expect(Buffer.from(suffixBytes).equals(Buffer.from(raw.slice(raw.length - 50)))).toBe(true);

    const invalid = await callApi(env, `/api/patient-files/${id}/content`, {
      token: session.token,
      headers: { Range: `bytes=${raw.length + 50}-` },
    });
    expect(invalid.status).toBe(416);
    expect(invalid.headers.get('Content-Range')).toBe(`bytes */${raw.length}`);

    const head = await callApi(env, `/api/patient-files/${id}/content`, {
      method: 'HEAD',
      token: session.token,
    });
    expect(head.status).toBe(200);
    expect(head.headers.get('Content-Length')).toBe(String(raw.length));
    expect((await head.arrayBuffer()).byteLength).toBe(0);

    // Si el ETag no coincide con If-Range, se devuelve el contenido completo.
    const mismatchedIfRange = await callApi(env, `/api/patient-files/${id}/content`, {
      token: session.token,
      headers: { Range: 'bytes=0-9', 'If-Range': '"otro-etag"' },
    });
    expect(mismatchedIfRange.status).toBe(200);
    expect((await mismatchedIfRange.arrayBuffer()).byteLength).toBe(raw.length);
  });

  it('expone el uso de cuota del consultorio y lo actualiza al subir/eliminar', async () => {
    const first = await upload(env, {
      id: 'pfile_usage_1',
      name: 'uno.png',
      dataUrl: toDataUrl('image/png', pngBytes(1024, 41)),
    });
    expect(first.status).toBe(201);
    const second = await upload(env, {
      id: 'pfile_usage_2',
      name: 'dos.png',
      dataUrl: toDataUrl('image/png', pngBytes(2048, 42)),
    });
    expect(second.status).toBe(201);

    const usageRes = await callApi(env, '/api/patient-files/usage', { token: session.token });
    expect(usageRes.status).toBe(200);
    const { usage } = (await usageRes.json()) as {
      usage: {
        usedBytes: number;
        quotaBytes: number;
        remainingBytes: number;
        fileCount: number;
        percent: number;
        warning: boolean;
        full: boolean;
      };
    };
    expect(usage.usedBytes).toBe(3072);
    expect(usage.fileCount).toBe(2);
    expect(usage.quotaBytes).toBe(1024 * 1024 * 1024);
    expect(usage.remainingBytes).toBe(usage.quotaBytes - 3072);
    expect(usage.warning).toBe(false);
    expect(usage.full).toBe(false);

    const warningEnv: WorkerEnv = { ...env, PATIENT_FILES_QUOTA_BYTES: '3840' };
    const warningRes = await callApi(warningEnv, '/api/patient-files/usage', {
      token: session.token,
    });
    const warningPayload = (await warningRes.json()) as {
      usage: { percent: number; warning: boolean; full: boolean };
    };
    expect(warningPayload.usage.percent).toBe(80);
    expect(warningPayload.usage.warning).toBe(true);
    expect(warningPayload.usage.full).toBe(false);

    const fullEnv: WorkerEnv = { ...env, PATIENT_FILES_QUOTA_BYTES: '3072' };
    const fullRes = await callApi(fullEnv, '/api/patient-files/usage', {
      token: session.token,
    });
    const fullPayload = (await fullRes.json()) as {
      usage: { percent: number; warning: boolean; full: boolean };
    };
    expect(fullPayload.usage.percent).toBe(100);
    expect(fullPayload.usage.full).toBe(true);

    await callApi(env, '/api/patient-files/pfile_usage_1', {
      method: 'DELETE',
      token: session.token,
    });
    const afterDelete = await callApi(env, '/api/patient-files/usage', {
      token: session.token,
    });
    const afterPayload = (await afterDelete.json()) as {
      usage: { usedBytes: number; fileCount: number };
    };
    expect(afterPayload.usage.usedBytes).toBe(2048);
    expect(afterPayload.usage.fileCount).toBe(1);
  });

  it('borra archivos y miniaturas de D1 y R2 al eliminar el paciente', async () => {
    const main = pngBytes(700, 51);
    const thumb = new Uint8Array(
      Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(20, 3)])
    );
    const form = new FormData();
    form.append('id', 'pfile_cascade_1');
    form.append('patientId', 'pat_seed_02');
    form.append('name', 'rx-cascada.png');
    form.append('category', 'foto_clinica');
    form.append(
      'file',
      new Blob([main as unknown as BlobPart], { type: 'image/png' }),
      'rx-cascada.png'
    );
    form.append('thumb', new Blob([thumb], { type: 'image/webp' }), 'thumb.webp');
    const created = await callApi(env, '/api/patient-files', {
      method: 'POST',
      token: session.token,
      body: form,
    });
    expect(created.status).toBe(201);
    expect(bucket.objects.size).toBe(2);

    const del = await callApi(env, '/api/patients/pat_seed_02', {
      method: 'DELETE',
      token: session.token,
    });
    expect(del.status).toBe(200);
    expect(bucket.objects.size).toBe(0);
    const remaining = await db
      .prepare(`SELECT COUNT(*) AS cnt FROM patient_files WHERE patient_id = ?`)
      .bind('pat_seed_02')
      .first<{ cnt: number }>();
    expect(remaining?.cnt).toBe(0);
  });

  it('rechaza reutilizar un id de archivo sin pisar el objeto previo en R2', async () => {
    const firstBytes = pngBytes(800, 11);
    const secondBytes = pngBytes(900, 17);
    const fileId = 'pfile_id_guard';
    const first = await upload(env, {
      id: fileId,
      name: 'primera.png',
      dataUrl: toDataUrl('image/png', firstBytes),
    });
    expect(first.status).toBe(201);
    const key = `${session.workspaceId}/pat_seed_01/${fileId}`;
    const originalSnapshot = bucket.objects.get(key)!.bytes.slice();

    const second = await upload(env, {
      id: fileId,
      name: 'segunda.png',
      dataUrl: toDataUrl('image/png', secondBytes),
    });
    expect(second.status).toBe(409);
    expect(bucket.objects.has(key)).toBe(true);
    expect(
      Buffer.from(bucket.objects.get(key)!.bytes).equals(Buffer.from(originalSnapshot))
    ).toBe(true);
    const row = await db
      .prepare(`SELECT name, size_bytes FROM patient_files WHERE id = ? LIMIT 1`)
      .bind(fileId)
      .first<{ name: string; size_bytes: number }>();
    expect(row?.name).toBe('primera.png');
    expect(row?.size_bytes).toBe(firstBytes.length);
  });

  it('purga archivos del paciente en todas las sedes y no permite borrar pacientes ajenos', async () => {
    const regRes = await callApi(env, '/api/auth/register', {
      method: 'POST',
      body: {
        fullName: 'Dra. Colega',
        clinicName: 'Clínica Colega',
        email: 'colega-borrado@odontohelper.test',
        password: 'password123',
      },
    });
    expect(regRes.status).toBe(201);
    const colleague = (await regRes.json()) as { token: string; workspace: { id: string } };

    const intruderRes = await callApi(env, '/api/auth/register', {
      method: 'POST',
      body: {
        fullName: 'Dr. Ajeno',
        clinicName: 'Clínica Ajena',
        email: 'ajeno-borrado@odontohelper.test',
        password: 'password123',
      },
    });
    expect(intruderRes.status).toBe(201);
    const intruder = (await intruderRes.json()) as { token: string };

    const ownerUpload = await upload(env, {
      id: 'pfile_owner_delete',
      name: 'titular.png',
      dataUrl: toDataUrl('image/png', pngBytes(500, 5)),
    });
    expect(ownerUpload.status).toBe(201);

    const shareRes = await callApi(env, '/api/shares', {
      method: 'POST',
      token: session.token,
      body: { patientId: 'pat_seed_01', referralNote: 'Interconsulta' },
    });
    expect(shareRes.status).toBe(201);
    const share = (await shareRes.json()) as { share: { inviteToken: string } };
    const acceptRes = await callApi(env, '/api/shares/accept', {
      method: 'POST',
      token: colleague.token,
      body: { token: share.share.inviteToken },
    });
    expect(acceptRes.status).toBe(200);

    const colleagueUpload = await callApi(env, '/api/patient-files', {
      method: 'POST',
      token: colleague.token,
      body: {
        id: 'pfile_colleague_delete',
        patientId: 'pat_seed_01',
        name: 'colega.png',
        mimeType: 'image/png',
        dataUrl: toDataUrl('image/png', pngBytes(600, 9)),
      },
    });
    expect(colleagueUpload.status).toBe(201);
    expect(bucket.objects.size).toBe(2);

    // Un consultorio sin acceso no puede purgar los archivos de un paciente ajeno.
    const foreignDelete = await callApi(env, '/api/patients/pat_seed_01', {
      method: 'DELETE',
      token: intruder.token,
    });
    expect(foreignDelete.status).toBe(404);
    const foreignBulkDelete = await callApi(env, '/api/patients/bulk-delete', {
      method: 'POST',
      token: intruder.token,
      body: { ids: ['pat_seed_01'] },
    });
    expect(foreignBulkDelete.status).toBe(200);
    expect(((await foreignBulkDelete.json()) as { deleted: number }).deleted).toBe(0);
    expect(bucket.objects.size).toBe(2);
    const stillThere = await db
      .prepare(`SELECT COUNT(*) AS cnt FROM patient_files WHERE patient_id = ?`)
      .bind('pat_seed_01')
      .first<{ cnt: number }>();
    expect(Number(stillThere?.cnt || 0)).toBe(2);

    const delPatient = await callApi(env, '/api/patients/pat_seed_01', {
      method: 'DELETE',
      token: session.token,
    });
    expect(delPatient.status).toBe(200);
    expect(bucket.objects.size).toBe(0);
    const remaining = await db
      .prepare(`SELECT COUNT(*) AS cnt FROM patient_files WHERE patient_id = ?`)
      .bind('pat_seed_01')
      .first<{ cnt: number }>();
    expect(Number(remaining?.cnt || 0)).toBe(0);

    const colleagueList = await callApi(env, '/api/patient-files?patientId=pat_seed_01', {
      token: colleague.token,
    });
    expect(colleagueList.status).toBe(403);
    const colleagueContent = await callApi(
      env,
      '/api/patient-files/pfile_owner_delete/content',
      { token: colleague.token }
    );
    expect(colleagueContent.status).toBe(404);
  });

  it('detecta TIFF, ZIP, PDF con prefijo y rechaza HEIC con mensaje claro', async () => {
    const tiff = new Uint8Array(64);
    tiff.set([0x49, 0x49, 0x2a, 0x00], 0);
    const tiffRes = await upload(env, {
      id: 'pfile_tiff',
      name: 'rx.tif',
      dataUrl: toDataUrl('image/tiff', tiff),
    });
    expect(tiffRes.status).toBe(201);
    const tiffPayload = (await tiffRes.json()) as { file: { mimeType: string } };
    expect(tiffPayload.file.mimeType).toBe('image/tiff');

    const zip = new Uint8Array(64);
    zip.set([0x50, 0x4b, 0x03, 0x04], 0);
    const zipRes = await upload(env, {
      id: 'pfile_zip',
      name: 'cbct.zip',
      dataUrl: toDataUrl('application/zip', zip),
    });
    expect(zipRes.status).toBe(201);

    const pdfWithPrefix = new Uint8Array(900);
    pdfWithPrefix.set(new TextEncoder().encode('%PDF-1.7'), 400);
    const pdfRes = await upload(env, {
      id: 'pfile_pdf_prefix',
      name: 'informe.pdf',
      dataUrl: toDataUrl('application/pdf', pdfWithPrefix),
    });
    expect(pdfRes.status).toBe(201);
    const pdfPayload = (await pdfRes.json()) as { file: { mimeType: string } };
    expect(pdfPayload.file.mimeType).toBe('application/pdf');

    const heic = new Uint8Array(64);
    heic.set(new TextEncoder().encode('ftypheic'), 4);
    const heicRes = await upload(env, {
      id: 'pfile_heic',
      name: 'foto.heic',
      dataUrl: toDataUrl('image/heic', heic),
    });
    expect(heicRes.status).toBe(415);
    const heicPayload = (await heicRes.json()) as { error?: string };
    expect(heicPayload.error).toContain('HEIC');
  });

  it('aísla archivos entre consultorios y permite leerlos a un colega con compartición aceptada', async () => {
    const bytes = pngBytes(1500, 61);
    const fileId = 'pfile_share_guard';
    const created = await upload(env, {
      id: fileId,
      name: 'privado.png',
      dataUrl: toDataUrl('image/png', bytes),
    });
    expect(created.status).toBe(201);

    const regRes = await callApi(env, '/api/auth/register', {
      method: 'POST',
      body: {
        fullName: 'Dr. Ajeno',
        clinicName: 'Consultorio Ajeno',
        email: 'ajeno@test.uy',
        password: 'password123',
      },
    });
    expect(regRes.status).toBe(201);
    const other = (await regRes.json()) as { token: string; workspace: { id: string } };

    // Sin compartición: ni listado ni contenido.
    const crossList = await callApi(env, '/api/patient-files?patientId=pat_seed_01', {
      token: other.token,
    });
    expect(crossList.status).toBe(403);
    const crossContent = await callApi(env, `/api/patient-files/${fileId}/content`, {
      token: other.token,
    });
    expect(crossContent.status).toBe(403);
    const crossDelete = await callApi(env, `/api/patient-files/${fileId}`, {
      method: 'DELETE',
      token: other.token,
    });
    expect(crossDelete.status).toBe(404);
    expect(bucket.objects.size).toBe(1);

    // Compartición aceptada: puede ver el contenido, pero no eliminarlo.
    const shareRes = await callApi(env, '/api/shares', {
      method: 'POST',
      token: session.token,
      body: {
        patientId: 'pat_seed_01',
        ownerName: 'Dra. Titular',
        referralNote: 'Interconsulta',
      },
    });
    expect(shareRes.status).toBe(201);
    const { share } = (await shareRes.json()) as { share: { inviteToken: string } };
    const acceptRes = await callApi(env, '/api/shares/accept', {
      method: 'POST',
      token: other.token,
      body: { token: share.inviteToken },
    });
    expect(acceptRes.status).toBe(200);

    const sharedList = await callApi(env, '/api/patient-files?patientId=pat_seed_01', {
      token: other.token,
    });
    expect(sharedList.status).toBe(200);
    const sharedContent = await callApi(env, `/api/patient-files/${fileId}/content`, {
      token: other.token,
    });
    expect(sharedContent.status).toBe(200);
    expect(new Uint8Array(await sharedContent.arrayBuffer()).length).toBe(bytes.length);

    // El destinatario no puede borrar archivos del consultorio titular.
    const stillForbidden = await callApi(env, `/api/patient-files/${fileId}`, {
      method: 'DELETE',
      token: other.token,
    });
    expect(stillForbidden.status).toBe(404);
    expect(bucket.objects.size).toBe(1);

    // Sin token: 401.
    const anonymous = await callApi(env, `/api/patient-files/${fileId}/content`);
    expect(anonymous.status).toBe(401);
  });

  it('reconcilia objetos huérfanos en R2 sin borrar los referenciados ni los recientes', async () => {
    const { reconcileOrphanedPatientFiles } = await import('../worker/router');
    const live = pngBytes(600, 71);
    const id = 'pfile_live_reconcile';
    const created = await upload(env, {
      id,
      name: 'vivo.png',
      dataUrl: toDataUrl('image/png', live),
    });
    expect(created.status).toBe(201);
    const liveKey = `${session.workspaceId}/pat_seed_01/${id}`;
    const oldDate = new Date(Date.now() - 2 * 60 * 60 * 1000);
    bucket.objects.get(liveKey)!.uploaded = oldDate;
    bucket.objects.set(`${session.workspaceId}/pat_seed_01/pfile_orphan_old`, {
      bytes: pngBytes(300, 72),
      contentType: 'image/png',
      uploaded: oldDate,
    });
    bucket.objects.set(`${session.workspaceId}/pat_seed_01/pfile_orphan_old.thumb`, {
      bytes: pngBytes(80, 73),
      contentType: 'image/webp',
      uploaded: oldDate,
    });
    bucket.objects.set(`${session.workspaceId}/pat_seed_01/pfile_orphan_recent`, {
      bytes: pngBytes(300, 74),
      contentType: 'image/png',
      uploaded: new Date(),
    });

    const deleted = await reconcileOrphanedPatientFiles(env);
    expect(deleted).toBe(2);
    expect(bucket.objects.has(liveKey)).toBe(true);
    expect(bucket.objects.has(`${session.workspaceId}/pat_seed_01/pfile_orphan_old`)).toBe(false);
    expect(bucket.objects.has(`${session.workspaceId}/pat_seed_01/pfile_orphan_old.thumb`)).toBe(false);
    expect(bucket.objects.has(`${session.workspaceId}/pat_seed_01/pfile_orphan_recent`)).toBe(true);
  });
});
