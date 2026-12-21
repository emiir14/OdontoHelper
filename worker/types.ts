export interface D1Meta {
  changes?: number;
  duration?: number;
  last_row_id?: number;
  rows_read?: number;
  rows_written?: number;
}

export interface D1Result<T = Record<string, unknown>> {
  results: T[];
  success: boolean;
  meta: D1Meta;
}

export interface D1ExecResult {
  count: number;
  duration: number;
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run<T = Record<string, unknown>>(): Promise<D1Result<T>>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = Record<string, unknown>>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
  exec(query: string): Promise<D1ExecResult>;
}

export interface R2Range {
  offset?: number;
  length?: number;
  suffix?: number;
}

export interface R2ObjectBody {
  arrayBuffer(): Promise<ArrayBuffer>;
  body?: ReadableStream;
  size?: number;
  etag?: string;
  httpMetadata?: {
    contentType?: string;
  };
}

export interface R2ListedObject {
  key: string;
  size?: number;
  uploaded?: Date;
}

export interface R2ListResult {
  objects: R2ListedObject[];
  truncated?: boolean;
  cursor?: string;
}

export interface R2Bucket {
  get(key: string, options?: { range?: R2Range }): Promise<R2ObjectBody | null>;
  put(
    key: string,
    value: ArrayBuffer | Uint8Array | string,
    options?: { httpMetadata?: { contentType?: string } }
  ): Promise<unknown>;
  delete(key: string): Promise<void>;
  list?(options?: { prefix?: string; cursor?: string; limit?: number }): Promise<R2ListResult>;
}

export interface AssetsFetcher {
  fetch(request: Request): Promise<Response>;
}

export interface EmailBindingMessage {
  to: string;
  from: string;
  subject: string;
  text?: string;
  html?: string;
}

export interface SendEmailBinding {
  send(message: EmailBindingMessage): Promise<unknown>;
}

export interface WorkerEnv {
  DB: D1Database;
  ASSETS?: AssetsFetcher;
  FILES_BUCKET?: R2Bucket;
  GROQ_API_KEY?: string;
  /** Obsoleto: /api/groq-transcribe exige sesión autenticada siempre. */
  GROQ_PROXY_REQUIRE_AUTH?: string;
  /** Poner en "0" para deshabilitar el ingreso demo en producción. */
  ALLOW_DEMO_LOGIN?: string;
  /**
   * Solo para tests o entornos internos. En producción el alta es por invitación
   * y este flag debe quedar ausente.
   */
  ALLOW_PUBLIC_SIGNUP?: string;
  /** Secreto para crear invitaciones vía `POST /api/admin/invitations`. */
  ADMIN_API_TOKEN?: string;
  /** Binding de Cloudflare Email Workers para mails transaccionales. */
  EMAIL?: SendEmailBinding;
  EMAIL_FROM?: string;
  AUTH_SECRET?: string;
  SITE_URL?: string;
  /** OAuth de Google Calendar (sincronización directa opcional). */
  GOOGLE_OAUTH_CLIENT_ID?: string;
  GOOGLE_OAUTH_CLIENT_SECRET?: string;
  /** Clave para cifrar los refresh tokens de Google guardados en D1. */
  GOOGLE_TOKEN_KEY?: string;
  /** Kill switch de subidas de archivos clA-nicos: "1" rechaza nuevas subidas. */
  FILES_UPLOADS_DISABLED?: string;
  /** Cuota total por workspace en bytes (por defecto 1 GiB). */
  PATIENT_FILES_QUOTA_BYTES?: string;
  /** MA-ximo de subidas por workspace cada 10 minutos (por defecto 60). */
  PATIENT_FILES_UPLOAD_LIMIT_PER_10MIN?: string;
}

export interface AuthenticatedContext {
  userId: string;
  email: string;
  username: string | null;
  fullName: string;
  workspaceId: string;
  workspaceName: string;
  role: string;
  authMethod: 'bearer' | 'cookie';
  token: string;
}
