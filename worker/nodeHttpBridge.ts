import type http from 'node:http';
import { getSharedNodeSqliteD1 } from './nodeSqliteD1.ts';
import { handleWorkerRequest } from './router.ts';
import type { WorkerEnv } from './types.ts';

function readNodeRequestBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export async function forwardNodeRequestToWorker(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  envOverrides: Partial<WorkerEnv> = {}
): Promise<void> {
  const method = (req.method || 'GET').toUpperCase();
  const host = req.headers.host || '127.0.0.1:3000';
  const proto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
  const fullUrl = `${proto}://${host}${req.url || '/'}`;

  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item);
    } else {
      headers.set(key, value);
    }
  }

  let body: BodyInit | undefined;
  if (method !== 'GET' && method !== 'HEAD') {
    const buf = await readNodeRequestBody(req);
    if (buf.length > 0) {
      body = new Uint8Array(buf);
    }
  }

  const webRequest = new Request(fullUrl, { method, headers, body });
  const env: WorkerEnv = {
    DB: envOverrides.DB || getSharedNodeSqliteD1(),
    GROQ_API_KEY: envOverrides.GROQ_API_KEY ?? process.env.GROQ_API_KEY,
    GROQ_PROXY_REQUIRE_AUTH:
      envOverrides.GROQ_PROXY_REQUIRE_AUTH ?? process.env.GROQ_PROXY_REQUIRE_AUTH,
    ALLOW_DEMO_LOGIN: envOverrides.ALLOW_DEMO_LOGIN ?? process.env.ALLOW_DEMO_LOGIN,
    ALLOW_PUBLIC_SIGNUP:
      envOverrides.ALLOW_PUBLIC_SIGNUP ?? process.env.ALLOW_PUBLIC_SIGNUP,
    ADMIN_API_TOKEN: envOverrides.ADMIN_API_TOKEN ?? process.env.ADMIN_API_TOKEN,
    RESEND_API_KEY: envOverrides.RESEND_API_KEY ?? process.env.RESEND_API_KEY,
    EMAIL_FROM: envOverrides.EMAIL_FROM ?? process.env.EMAIL_FROM,
    AUTH_SECRET: envOverrides.AUTH_SECRET ?? process.env.AUTH_SECRET,
    SITE_URL: envOverrides.SITE_URL ?? process.env.SITE_URL,
    FILES_BUCKET: envOverrides.FILES_BUCKET,
    ASSETS: envOverrides.ASSETS,
  };

  const webResponse = await handleWorkerRequest(webRequest, env);
  res.statusCode = webResponse.status;

  const setCookies =
    typeof (webResponse.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie ===
    'function'
      ? (webResponse.headers as unknown as { getSetCookie: () => string[] }).getSetCookie()
      : [];

  webResponse.headers.forEach((value, key) => {
    if (key.toLowerCase() === 'set-cookie') return;
    res.setHeader(key, value);
  });
  if (setCookies.length > 0) {
    res.setHeader('Set-Cookie', setCookies);
  }

  if (method === 'HEAD' || !webResponse.body) {
    res.end();
    return;
  }

  const buffer = Buffer.from(await webResponse.arrayBuffer());
  res.end(buffer);
}
