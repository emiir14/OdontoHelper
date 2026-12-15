import { beforeEach, describe, expect, it } from 'vitest';
import { createNodeSqliteD1 } from '../worker/nodeSqliteD1';
import { handleWorkerRequest } from '../worker/router';
import type { D1Database, WorkerEnv } from '../worker/types';

function buildEnv(db: D1Database): WorkerEnv {
  return {
    DB: db,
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

async function registerWorkspace(
  env: WorkerEnv,
  email: string
): Promise<{ token: string; workspaceId: string }> {
  const res = await callApi(env, '/api/auth/register', {
    method: 'POST',
    body: {
      fullName: `Dr. ${email}`,
      clinicName: `Clínica ${email}`,
      email,
      password: 'password123',
    },
  });
  expect(res.status).toBe(201);
  const data = (await res.json()) as { token: string; workspace: { id: string } };
  return { token: data.token, workspaceId: data.workspace.id };
}

async function createSessionWithTranscript(
  env: WorkerEnv,
  token: string
): Promise<{ sessionId: string; segmentId: string }> {
  const sessionRes = await callApi(env, '/api/sessions', {
    method: 'POST',
    token,
    body: { id: 'ses_backup_test', title: 'Consulta de prueba' },
  });
  expect(sessionRes.status).toBe(201);

  const segmentRes = await callApi(env, '/api/sessions/ses_backup_test/transcripts', {
    method: 'POST',
    token,
    body: {
      segments: [
        {
          id: 'seg_backup_test',
          start: 0,
          end: 5,
          text: 'Paciente refiere dolor en pieza 4.6.',
          createdAt: 1000,
          updatedAt: 1000,
        },
      ],
    },
  });
  expect(segmentRes.status).toBe(200);
  return { sessionId: 'ses_backup_test', segmentId: 'seg_backup_test' };
}

describe('Backup export protection (rate limit + ETag)', () => {
  let db: D1Database;
  let env: WorkerEnv;

  beforeEach(() => {
    db = createNodeSqliteD1(':memory:');
    env = buildEnv(db);
  });

  it('revalidates transcripts with ETag and limits full exports per workspace', async () => {
    const owner = await registerWorkspace(env, 'backup-owner@odontohelper.test');
    const { sessionId, segmentId } = await createSessionWithTranscript(env, owner.token);

    const first = await callApi(env, '/api/transcripts', { token: owner.token });
    expect(first.status).toBe(200);
    const firstEtag = first.headers.get('ETag');
    expect(firstEtag).toBeTruthy();
    expect(first.headers.get('X-RateLimit-Limit')).toBe('3');
    expect(first.headers.get('X-RateLimit-Remaining')).toBe('2');
    const firstData = (await first.json()) as { segments: Array<{ id: string; text: string }> };
    expect(firstData.segments.map((s) => s.id)).toEqual([segmentId]);

    // Conditional request: no payload and no expensive transcript read.
    const notModified = await callApi(env, '/api/transcripts', {
      token: owner.token,
      headers: { 'If-None-Match': firstEtag! },
    });
    expect(notModified.status).toBe(304);
    expect(notModified.headers.get('ETag')).toBe(firstEtag);
    expect(await notModified.text()).toBe('');

    // Editing a segment changes the cheap version token.
    const patch = await callApi(env, '/api/transcripts/seg_backup_test', {
      method: 'PATCH',
      token: owner.token,
      body: { text: 'Paciente refiere dolor intenso en pieza 4.6.' },
    });
    expect(patch.status).toBe(200);

    const afterEdit = await callApi(env, '/api/transcripts', {
      token: owner.token,
      headers: { 'If-None-Match': firstEtag! },
    });
    expect(afterEdit.status).toBe(200);
    const secondEtag = afterEdit.headers.get('ETag');
    expect(secondEtag).toBeTruthy();
    expect(secondEtag).not.toBe(firstEtag);
    expect(afterEdit.headers.get('X-RateLimit-Remaining')).toBe('1');

    const afterEditData = (await afterEdit.json()) as {
      segments: Array<{ id: string; text: string }>;
    };
    expect(afterEditData.segments[0].text).toContain('intenso');

    // Reusing the new ETag is still free of full reads.
    const notModifiedAgain = await callApi(env, '/api/transcripts', {
      token: owner.token,
      headers: { 'If-None-Match': secondEtag! },
    });
    expect(notModifiedAgain.status).toBe(304);

    // One more full export reaches the limit (3 in the window).
    const secondFull = await callApi(env, '/api/transcripts', { token: owner.token });
    expect(secondFull.status).toBe(200);
    expect(secondFull.headers.get('X-RateLimit-Remaining')).toBe('0');

    const blocked = await callApi(env, '/api/transcripts', { token: owner.token });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('Retry-After')).toBeTruthy();
    expect(blocked.headers.get('X-RateLimit-Remaining')).toBe('0');
    const blockedData = (await blocked.json()) as {
      ok: boolean;
      code: string;
      retryAfterSeconds: number;
    };
    expect(blockedData.ok).toBe(false);
    expect(blockedData.code).toBe('BACKUP_RATE_LIMITED');
    expect(blockedData.retryAfterSeconds).toBeGreaterThan(0);

    // Conditional checks have their own, much higher limit, so the client can
    // keep reusing an existing ZIP even after the full-export limit was hit.
    const stillNotModified = await callApi(env, '/api/transcripts', {
      token: owner.token,
      headers: { 'If-None-Match': secondEtag! },
    });
    expect(stillNotModified.status).toBe(304);

    // An expired window resets the counter instead of blocking forever.
    await db
      .prepare(
        `UPDATE export_rate_limits
         SET window_start = ?, request_count = 99
         WHERE workspace_id = ? AND action = 'transcripts_full'`
      )
      .bind(Date.now() - 11 * 60 * 1000, owner.workspaceId)
      .run();
    const afterWindow = await callApi(env, '/api/transcripts', { token: owner.token });
    expect(afterWindow.status).toBe(200);
    expect(afterWindow.headers.get('X-RateLimit-Remaining')).toBe('2');

    // The limit is per workspace: another clinic is unaffected.
    const other = await registerWorkspace(env, 'backup-other@odontohelper.test');
    const otherFirst = await callApi(env, '/api/transcripts', { token: other.token });
    expect(otherFirst.status).toBe(200);
    expect(otherFirst.headers.get('X-RateLimit-Limit')).toBe('3');
    expect(otherFirst.headers.get('X-RateLimit-Remaining')).toBe('2');

    expect(sessionId).toBeTruthy();
  });

  it('limits repeated ETag checks without touching the full-export budget', async () => {
    const owner = await registerWorkspace(env, 'backup-checks@odontohelper.test');
    await createSessionWithTranscript(env, owner.token);

    const first = await callApi(env, '/api/transcripts', { token: owner.token });
    expect(first.status).toBe(200);
    const etag = first.headers.get('ETag')!;

    for (let i = 0; i < 30; i += 1) {
      const check = await callApi(env, '/api/transcripts', {
        token: owner.token,
        headers: { 'If-None-Match': etag },
      });
      expect(check.status).toBe(304);
    }

    const blockedCheck = await callApi(env, '/api/transcripts', {
      token: owner.token,
      headers: { 'If-None-Match': etag },
    });
    expect(blockedCheck.status).toBe(429);
    const blockedData = (await blockedCheck.json()) as { code: string };
    expect(blockedData.code).toBe('BACKUP_CHECK_RATE_LIMITED');

    // The full-export budget is independent: a genuine change still exports.
    const full = await callApi(env, '/api/transcripts', { token: owner.token });
    expect(full.status).toBe(200);
    expect(full.headers.get('X-RateLimit-Remaining')).toBe('1');
  });

  it('changes the ETag when a session is soft-deleted', async () => {
    const owner = await registerWorkspace(env, 'backup-etag@odontohelper.test');
    const { sessionId } = await createSessionWithTranscript(env, owner.token);

    const first = await callApi(env, '/api/transcripts', { token: owner.token });
    expect(first.status).toBe(200);
    const etag = first.headers.get('ETag');
    expect(etag).toMatch(/^W\/"ts-1-\d+"$/);

    const second = await callApi(env, '/api/transcripts', {
      token: owner.token,
      headers: { 'If-None-Match': etag! },
    });
    expect(second.status).toBe(304);

    const deleteSession = await callApi(env, `/api/sessions/${sessionId}`, {
      method: 'DELETE',
      token: owner.token,
    });
    expect(deleteSession.status).toBe(200);

    const afterDelete = await callApi(env, '/api/transcripts', {
      token: owner.token,
      headers: { 'If-None-Match': etag! },
    });
    expect(afterDelete.status).toBe(200);
    expect(afterDelete.headers.get('ETag')).not.toBe(etag);
    const data = (await afterDelete.json()) as { segments: unknown[] };
    expect(data.segments).toHaveLength(0);
  });
});
