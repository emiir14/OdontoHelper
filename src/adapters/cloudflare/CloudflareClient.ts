import type {
  ActivityLogEntry,
  Appointment,
  AppSettings,
  ClinicProfessional,
  ClinicalEvolutionEntry,
  FinancialTransaction,
  FoundingPromoStatus,
  GlossaryEntry,
  LabOrder,
  OdontogramRecord,
  Patient,
  PatientFileAttachment,
  PatientShareLink,
  PeriodontogramRecord,
  Profile,
  Provider,
  RecordingQuotaStatus,
  ReferralCommission,
  Session,
  SubscriptionTransferRequest,
  TranscriptSegment,
  TreatmentCatalogItem,
  TreatmentPlan,
  Workspace,
  WorkspaceSubscription,
} from '../../core/types';

const AUTH_TOKEN_KEY = 'oh_auth_token_v1';

export class CloudflareApiError extends Error {
  public readonly status: number;
  public readonly code?: string;
  public readonly retryAfterSeconds?: number;

  constructor(message: string, status = 500, code?: string, retryAfterSeconds?: number) {
    super(message);
    this.name = 'CloudflareApiError';
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function getCloudflareAuthToken(): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const token = localStorage.getItem(AUTH_TOKEN_KEY)?.trim();
    return token || null;
  } catch {
    return null;
  }
}

export function setCloudflareAuthToken(token: string | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (token && token.trim()) {
      localStorage.setItem(AUTH_TOKEN_KEY, token.trim());
    } else {
      localStorage.removeItem(AUTH_TOKEN_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getCloudflareAuthToken();
  const headers = new Headers(options.headers || {});
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }
  if (
    options.body &&
    typeof options.body === 'string' &&
    !headers.has('Content-Type')
  ) {
    headers.set('Content-Type', 'application/json');
  }
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const response = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });

  const payload = (await response.json().catch(() => null)) as
    | ({ ok?: boolean; error?: string; code?: string } & T)
    | null;

  if (!response.ok) {
    if (response.status === 401 && path !== '/api/auth/login') {
      throw new CloudflareApiError(
        payload?.error || 'AUTH_REQUIRED',
        401,
        payload?.code
      );
    }
    throw new CloudflareApiError(
      payload?.error || `Error de servidor (${response.status}).`,
      response.status,
      payload?.code
    );
  }

  return (payload || {}) as T;
}

export interface PatientFileUploadProgress {
  loaded: number;
  total: number;
  percent: number;
}

export interface ApiUploadOptions {
  onProgress?: (progress: PatientFileUploadProgress) => void;
  signal?: AbortSignal;
}

/**
 * Subida multipart con progreso real y cancelación mediante XMLHttpRequest.
 * Si el entorno no expone XMLHttpRequest (tests), cae a fetch.
 */
export async function apiUploadFormData<T>(
  path: string,
  formData: FormData,
  options: ApiUploadOptions = {}
): Promise<T> {
  const token = getCloudflareAuthToken();
  if (options.signal?.aborted) {
    throw new CloudflareApiError('Subida cancelada.', 499, 'UPLOAD_ABORTED');
  }
  if (typeof XMLHttpRequest === 'undefined') {
    const headers = new Headers({ Accept: 'application/json' });
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const response = await fetch(path, {
      method: 'POST',
      body: formData,
      headers,
      credentials: 'include',
      signal: options.signal,
    });
    const payload = (await response.json().catch(() => null)) as
      | ({ ok?: boolean; error?: string; code?: string } & T)
      | null;
    if (!response.ok) {
      throw new CloudflareApiError(
        payload?.error || `Error de servidor (${response.status}).`,
        response.status,
        payload?.code
      );
    }
    return (payload || {}) as T;
  }

  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', path, true);
    xhr.withCredentials = true;
    xhr.setRequestHeader('Accept', 'application/json');
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);

    const onAbort = () => {
      xhr.abort();
    };
    if (options.signal) {
      if (options.signal.aborted) {
        reject(new CloudflareApiError('Subida cancelada.', 499, 'UPLOAD_ABORTED'));
        return;
      }
      options.signal.addEventListener('abort', onAbort, { once: true });
    }
    const cleanup = () => {
      if (options.signal) options.signal.removeEventListener('abort', onAbort);
    };

    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable || event.total <= 0) return;
      options.onProgress?.({
        loaded: event.loaded,
        total: event.total,
        percent: Math.max(0, Math.min(100, Math.round((event.loaded / event.total) * 100))),
      });
    };
    xhr.onload = () => {
      cleanup();
      let payload: ({ ok?: boolean; error?: string; code?: string } & T) | null = null;
      try {
        payload = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        payload = null;
      }
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(
          new CloudflareApiError(
            payload?.error || `Error de servidor (${xhr.status}).`,
            xhr.status,
            payload?.code
          )
        );
        return;
      }
      resolve((payload || {}) as T);
    };
    xhr.onerror = () => {
      cleanup();
      reject(
        new CloudflareApiError(
          'No se pudo completar la subida. Revisá tu conexión e intentá de nuevo.',
          0
        )
      );
    };
    xhr.onabort = () => {
      cleanup();
      reject(new CloudflareApiError('Subida cancelada.', 499, 'UPLOAD_ABORTED'));
    };
    xhr.send(formData);
  });
}

/** Descarga autenticada de un archivo clínico (para respaldo o descarga directa). */
export async function fetchCloudflarePatientFileBytes(url: string): Promise<Uint8Array> {
  if (url.startsWith('data:')) {
    const match = /^data:([^;]+);base64,(.+)$/i.exec(url);
    if (!match) throw new CloudflareApiError('Data URL inválida.', 400);
    const binary = atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }
  const headers = new Headers();
  const token = getCloudflareAuthToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch(url, { method: 'GET', headers, credentials: 'include' });
  if (!response.ok) {
    let message = `No se pudo descargar el archivo (${response.status}).`;
    try {
      const payload = (await response.json()) as { error?: string };
      if (payload?.error) message = payload.error;
    } catch {
      // ignore non-json error
    }
    throw new CloudflareApiError(message, response.status);
  }
  return new Uint8Array(await response.arrayBuffer());
}

export interface AuthSessionBundle {
  token?: string;
  user: {
    id: string;
    email: string;
    username: string | null;
    fullName: string;
  };
  workspace: Workspace;
  profile: Profile;
}

export interface BootstrapResponse extends AuthSessionBundle {
  settings: AppSettings;
  glossary: GlossaryEntry[];
  patients: Patient[];
  providers: Provider[];
  appointments: Appointment[];
  sessions: Session[];
  /** Se carga bajo demanda por sesión (`/api/sessions/:id/transcripts`). */
  transcriptSegments?: TranscriptSegment[];
  activityLog: ActivityLogEntry[];
  professionals: ClinicProfessional[];
  clinicalEvolutions: ClinicalEvolutionEntry[];
  odontograms: OdontogramRecord[];
  periodontograms: PeriodontogramRecord[];
  treatmentPlans: TreatmentPlan[];
  financialTransactions: FinancialTransaction[];
  labOrders: LabOrder[];
  /** Ya no se incluye en el bootstrap: se carga por paciente (`/api/patient-files?patientId=...`). */
  patientFiles?: PatientFileAttachment[];
  patientShares: PatientShareLink[];
  subscription: WorkspaceSubscription | null;
  transferRequests: SubscriptionTransferRequest[];
  treatmentCatalog: TreatmentCatalogItem[];
  referralCommissions: ReferralCommission[];
  recordingQuota: RecordingQuotaStatus | null;
}

export async function loginWithCloudflare(input: {
  identifier: string;
  password: string;
}): Promise<AuthSessionBundle> {
  const res = await apiRequest<AuthSessionBundle>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  if (res.token) setCloudflareAuthToken(res.token);
  return res;
}

export interface InvitationInfo {
  email: string;
  fullName: string | null;
  intendedPlan: string | null;
  intendedCycle: string | null;
  expiresAt: number;
}

export async function fetchInvitationInfo(token: string): Promise<InvitationInfo> {
  const res = await apiRequest<{ ok: boolean; invitation: InvitationInfo }>(
    `/api/auth/invitation?token=${encodeURIComponent(token)}`,
    { method: 'GET' }
  );
  return res.invitation;
}

export async function registerWithCloudflare(input: {
  fullName: string;
  clinicName: string;
  email: string;
  password: string;
  inviteToken?: string;
  intendedPlan?: string;
  intendedCycle?: string;
}): Promise<AuthSessionBundle> {
  const res = await apiRequest<AuthSessionBundle>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  if (res.token) setCloudflareAuthToken(res.token);
  return res;
}

export async function loginDemoWithCloudflare(): Promise<AuthSessionBundle> {
  const res = await apiRequest<AuthSessionBundle>('/api/auth/demo', {
    method: 'POST',
  });
  if (res.token) setCloudflareAuthToken(res.token);
  return res;
}

export async function logoutFromCloudflare(): Promise<void> {
  try {
    await apiRequest('/api/auth/logout', { method: 'POST' });
  } catch {
    // clear local token regardless of network outcome
  } finally {
    setCloudflareAuthToken(null);
  }
}

export async function changeCloudflarePassword(input: {
  currentPassword: string;
  newPassword: string;
}): Promise<void> {
  await apiRequest('/api/auth/change-password', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export interface PasswordResetInfo {
  email: string;
  fullName: string | null;
  expiresAt: number;
}

export async function requestPasswordReset(email: string): Promise<string> {
  const res = await apiRequest<{ ok: boolean; message?: string }>('/api/auth/forgot-password', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
  return (
    res.message ||
    'Si existe una cuenta con ese correo, te enviamos un link para restablecer tu contraseña.'
  );
}

export async function fetchPasswordResetInfo(token: string): Promise<PasswordResetInfo> {
  const res = await apiRequest<{ ok: boolean; reset: PasswordResetInfo }>(
    `/api/auth/password-reset?token=${encodeURIComponent(token)}`,
    { method: 'GET' }
  );
  return res.reset;
}

export async function resetPasswordWithCloudflare(input: {
  token: string;
  password: string;
}): Promise<string> {
  const res = await apiRequest<{ ok: boolean; message?: string }>('/api/auth/password-reset', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return res.message || 'Tu contraseña se actualizó. Ya podés iniciar sesión con la nueva.';
}

export async function fetchCloudflareBootstrap(): Promise<BootstrapResponse> {
  return apiRequest<BootstrapResponse>('/api/bootstrap', { method: 'GET' });
}

export interface WorkspaceTranscriptsFetchResult {
  notModified: boolean;
  segments: TranscriptSegment[];
  etag: string | null;
}

/**
 * Descarga masiva de transcripciones con revalidación condicional.
 * Si el ETag coincide, el servidor responde 304 y no vuelve a leer el texto
 * de todos los segmentos.
 */
export async function fetchAllWorkspaceTranscripts(
  etag?: string | null
): Promise<WorkspaceTranscriptsFetchResult> {
  const headers = new Headers({ Accept: 'application/json' });
  const token = getCloudflareAuthToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (etag) headers.set('If-None-Match', etag);

  const response = await fetch('/api/transcripts', {
    method: 'GET',
    headers,
    credentials: 'include',
  });

  if (response.status === 304) {
    return {
      notModified: true,
      segments: [],
      etag: response.headers.get('ETag') || etag || null,
    };
  }

  const payload = (await response.json().catch(() => null)) as
    | {
        ok?: boolean;
        error?: string;
        code?: string;
        retryAfterSeconds?: number;
        segments?: TranscriptSegment[];
      }
    | null;

  if (!response.ok) {
    const retryAfterHeader = Number(response.headers.get('Retry-After'));
    const retryAfterSeconds =
      Number.isFinite(retryAfterHeader) && retryAfterHeader > 0
        ? retryAfterHeader
        : payload?.retryAfterSeconds;
    throw new CloudflareApiError(
      payload?.error || `Error de servidor (${response.status}).`,
      response.status,
      payload?.code,
      retryAfterSeconds
    );
  }

  return {
    notModified: false,
    segments: payload?.segments || [],
    etag: response.headers.get('ETag'),
  };
}

export async function fetchFoundingPromoStatus(): Promise<FoundingPromoStatus> {
  return apiRequest<FoundingPromoStatus>('/api/promo-status', { method: 'GET' });
}

export async function fetchRecordingQuota(): Promise<RecordingQuotaStatus> {
  const res = await apiRequest<{ recordingQuota: RecordingQuotaStatus }>('/api/recording-quota', {
    method: 'GET',
  });
  return res.recordingQuota;
}

export async function consumeRecordingQuotaApi(seconds: number): Promise<{
  ok: boolean;
  acceptedSeconds: number;
  recordingQuota: RecordingQuotaStatus;
  limitExceeded?: boolean;
}> {
  const token = getCloudflareAuthToken();
  const headers = new Headers({
    Accept: 'application/json',
    'Content-Type': 'application/json',
  });
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch('/api/recording-quota/consume', {
    method: 'POST',
    headers,
    credentials: 'include',
    body: JSON.stringify({ seconds: Math.max(0, Math.round(seconds)) }),
  });
  const payload = (await response.json().catch(() => null)) as {
    ok?: boolean;
    code?: string;
    acceptedSeconds?: number;
    recordingQuota?: RecordingQuotaStatus;
    error?: string;
  } | null;

  if (response.status === 429 && payload?.recordingQuota) {
    return {
      ok: false,
      acceptedSeconds: 0,
      recordingQuota: payload.recordingQuota,
      limitExceeded: true,
    };
  }
  if (!response.ok) {
    throw new CloudflareApiError(
      payload?.error || `Error de servidor (${response.status}).`,
      response.status
    );
  }
  return {
    ok: true,
    acceptedSeconds: Number(payload?.acceptedSeconds || 0),
    recordingQuota: payload?.recordingQuota as RecordingQuotaStatus,
  };
}
