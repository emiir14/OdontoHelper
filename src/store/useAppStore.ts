import { create } from 'zustand';
import {
  CloudflareApiError,
  consumeRecordingQuotaApi,
  fetchAllWorkspaceTranscripts,
  fetchCloudflareBootstrap,
  fetchCloudflarePatientFileBytes,
  fetchRecordingQuota,
  logoutFromCloudflare,
} from '../adapters/cloudflare/CloudflareClient';
import {
  sharedActivityRepo,
  sharedAppointmentRepo,
  sharedAudioStore,
  sharedEvolutionRepo,
  sharedFinancialTxRepo,
  sharedGlossaryRepo,
  sharedLabOrderRepo,
  sharedOdontogramRepo,
  sharedPatientFileStore,
  sharedPatientRepo,
  sharedPatientShareRepo,
  sharedProfessionalRepo,
  sharedProviderRepo,
  sharedSessionRepo,
  sharedSettingsRepo,
  sharedSubscriptionRepo,
  sharedTranscriptRepo,
  sharedTreatmentCatalogRepo,
  sharedTreatmentPlanRepo,
} from '../adapters/repositoryRegistry';
import { RecordingController, VuData } from '../core/audio/recordingController';
import {
  GoogleCalendarEventItem,
  connectGoogleCalendarPopup,
  deleteGoogleCalendarEvent,
  disconnectGoogleCalendarConnection,
  fetchGoogleCalendarStatus,
  getGoogleCalendarAccessToken,
  listGoogleCalendarEvents,
  upsertAppointmentToGoogleCalendar,
} from '../core/calendar/googleCalendarClient';
import { generateCalendarFeedToken } from '../core/clinic/calendarFeed';
import {
  ClinicPatientIndexes,
  DEFAULT_CURRENCY,
  buildClinicPatientIndexes,
  calculateTreatmentItemSubtotal,
  resolvePractitionerDisplay,
  toLocalIsoDate,
  downloadBlob,
} from '../core/clinic/clinicHelpers';
import {
  canMutateClinicalRecord,
  generateShareInviteToken,
} from '../core/clinic/referralExport';
import { ReportTypeId } from '../core/clinic/reportEngine';
import {
  calculatePlanPricing,
  evaluateSubscriptionStatus,
  getRecordingQuotaStatusCopy,
} from '../core/clinic/subscriptionPlans';
import {
  buildPatientFieldsFromClinicalNote,
  clinicalNotePatientName,
  findPatientForClinicalNote,
} from '../core/clinical/clinicalRecord';
import { CLINICAL_TEMPLATES } from '../core/clinical/clinicalTemplates';
import { FDI_TOOTH_ERROR_MESSAGE, normalizeFdiTooth } from '../core/clinical/fdi';
import {
  extractAppointmentFromTranscript,
  extractPatientFromTranscript,
  extractProviderFromTranscript,
} from '../core/clinical/entityExtractor';
import { exportGlossaryJson, importGlossaryJson } from '../core/export/backup';
import {
  buildClinicBackupZip,
  ClinicBackupAttachment,
  ClinicBackupInput,
  ClinicBackupSummary,
} from '../core/export/clinicBackup';
import {
  ModuleUrlQueryState,
  ParsedRouteState,
  PatientSubViewSlug,
  RoutableAppView,
  parseAppLocation,
  sanitizeInternalNextPath,
} from '../core/routing/appRoutes';
import { buildRecordingAudioFileName } from '../core/export/formatter';
import {
  hasGroqServerStatus,
  isGroqServerAvailable,
  readGroqConfig,
  refreshGroqServerStatus,
  writeGroqConfig,
} from '../core/transcription/groq/groqConfig';
import { PipelineProgress, TranscriptionPipeline } from '../core/transcription/pipeline';
import {
  ActivityActionType,
  ActivityEntityType,
  ActivityLogEntry,
  Appointment,
  AppointmentDraftInput,
  AppointmentStatus,
  AppSettings,
  ClinicalEvolutionDraftInput,
  ClinicalEvolutionEntry,
  ClinicalNote,
  ClinicProfessional,
  ClinicProfessionalDraftInput,
  FinancialTransaction,
  FinancialTransactionDraftInput,
  GlossaryEntry,
  LabOrder,
  LabOrderDraftInput,
  LabOrderStatus,
  OdontogramRecord,
  PaidSubscriptionPlanTier,
  Patient,
  PatientDraftInput,
  PatientFileAttachment,
  PatientFileCategory,
  PatientFileUsage,
  PatientShareLink,
  PatientSharePreview,
  PeriodontogramRecord,
  Profile,
  Provider,
  ProviderDraftInput,
  RecordingQuotaStatus,
  ReferralCommission,
  Session,
  SubscriptionBillingCycle,
  SubscriptionTransferRequest,
  TranscriptSegment,
  TreatmentCatalogDraftInput,
  TreatmentCatalogItem,
  TreatmentPlan,
  TreatmentPlanDraftInput,
  Workspace,
  WorkspaceSubscription,
} from '../core/types';
import { wakeLockManager } from '../core/utils/wakeLockManager';

// Global singletons for repositories (Cloudflare Workers + D1 multi-tenant backend; MemoryAudioStore for live 16kHz PCM capture)
export const sessionRepo = sharedSessionRepo;
export const transcriptRepo = sharedTranscriptRepo;
export const audioStore = sharedAudioStore;
export const patientFileStore = sharedPatientFileStore;
export const glossaryRepo = sharedGlossaryRepo;
export const settingsRepo = sharedSettingsRepo;
export const patientRepo = sharedPatientRepo;
export const providerRepo = sharedProviderRepo;
export const appointmentRepo = sharedAppointmentRepo;
export const activityRepo = sharedActivityRepo;
export const professionalRepo = sharedProfessionalRepo;
export const evolutionRepo = sharedEvolutionRepo;
export const odontogramRepo = sharedOdontogramRepo;
export const treatmentPlanRepo = sharedTreatmentPlanRepo;
export const treatmentCatalogRepo = sharedTreatmentCatalogRepo;
export const financialTxRepo = sharedFinancialTxRepo;
export const labOrderRepo = sharedLabOrderRepo;
const patientShareRepo = sharedPatientShareRepo;

function hasActiveRecordingCap(quota: RecordingQuotaStatus | null | undefined): boolean {
  return Boolean(
    (quota?.dailyLimitSec && quota.dailyLimitSec > 0) ||
      (quota?.monthlyLimitSec && quota.monthlyLimitSec > 0)
  );
}

export type AppView = RoutableAppView;

const EMPTY_PATIENT_INDEXES: ClinicPatientIndexes = {
  patientsById: new Map(),
  patientsByName: new Map(),
  transactionsByPatientId: new Map(),
  balancesByPatientId: new Map(),
  pendingLabsIndex: { byId: new Map(), byName: new Map() },
  plansByPatientId: new Map(),
  appointmentsByPatientId: new Map(),
  appointmentsByPatientName: new Map(),
};

function withPatientIndexes(
  s: AppState,
  patch: Partial<AppState>
): Partial<AppState> {
  return {
    ...patch,
    patientIndexes: buildClinicPatientIndexes({
      patients: patch.patients ?? s.patients,
      transactions: patch.financialTransactions ?? s.financialTransactions,
      labOrders: patch.labOrders ?? s.labOrders,
      treatmentPlans: patch.treatmentPlans ?? s.treatmentPlans,
      appointments: patch.appointments ?? s.appointments,
    }),
  };
}

interface BackupZipCache {
  workspaceId: string;
  fingerprint: string;
  filename: string;
  blob: Blob;
  summary: ClinicBackupSummary;
  transcriptSegments: TranscriptSegment[];
  transcriptEtag: string | null;
  generatedAt: number;
  bytes: number;
}

let backupZipCache: BackupZipCache | null = null;
const BACKUP_ZIP_CACHE_MAX_BYTES = 64 * 1024 * 1024;

function clearBackupZipCache(): void {
  backupZipCache = null;
}

async function computeBackupFingerprint(
  input: Omit<ClinicBackupInput, 'exportedAt'>
): Promise<string> {
  // El contenido binario de los adjuntos no participa del fingerprint: los
  // metadatos (id, nombre, tamaño, sha256) alcanzan para detectar cambios.
  const canonical = JSON.stringify(input, (key, value) => {
    if (key === 'patientFiles' && Array.isArray(value)) {
      return value.map((item: ClinicBackupAttachment) => ({
        id: item.id,
        patientId: item.patientId,
        name: item.name,
        category: item.category,
        mimeType: item.mimeType,
        sizeBytes: item.sizeBytes,
        capturedAt: item.capturedAt,
        sha256: item.sha256,
        contentUnavailable: item.contentUnavailable ?? false,
      }));
    }
    return value;
  });
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(canonical)
    );
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback para contextos sin Web Crypto (por ejemplo HTTP no seguro).
  let hash = 0x811c9dc5;
  for (let i = 0; i < canonical.length; i += 1) {
    hash ^= canonical.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `fnv-${(hash >>> 0).toString(16)}`;
}

let lastAccountedSec = 0;
let pendingQuotaSec = 0;
let quotaFlushInFlight: Promise<boolean> | null = null;
let quotaFlushRetryAfter = 0;
let quotaRetryTimer: ReturnType<typeof setTimeout> | null = null;
let quotaAutoStopInProgress = false;
let recordingStartInProgress = false;
let recordingStopInProgress = false;
let nextPatientInProgress = false;
let patientFilesLoadSeq = 0;
let sessionDetailLoadSeq = 0;

const SUBSCRIPTION_READ_ONLY_MESSAGE =
  'Tu suscripción venció: la cuenta quedó en modo solo lectura. Podés consultar y exportar tus datos, y renovar por transferencia desde Configuración.';

/** Mensaje a mostrar cuando no se puede grabar (cuota agotada o cuenta en solo lectura). */
function getRecordingBlockedMessage(
  subscription: AppState['workspaceSubscription'],
  quota: AppState['recordingQuota']
): string {
  if (evaluateSubscriptionStatus(subscription).readOnly) {
    return SUBSCRIPTION_READ_ONLY_MESSAGE;
  }
  return getRecordingQuotaStatusCopy(quota).detail;
}

/** Suma los segundos transcurridos de la sesión actual a la cola de consumo. */
function accountRecordingSeconds(sec: number): void {
  const rounded = Math.max(0, Math.round(sec));
  if (rounded > lastAccountedSec) {
    pendingQuotaSec += rounded - lastAccountedSec;
    lastAccountedSec = rounded;
  }
}

function resetQuotaSessionBaseline(initialSec = 0): void {
  lastAccountedSec = Math.max(0, Math.round(initialSec));
}

async function flushRecordingQuotaQueue(
  get: () => AppState,
  set: (partial: Partial<AppState> | ((state: AppState) => Partial<AppState>)) => void,
  force: boolean
): Promise<boolean> {
  if (quotaFlushInFlight) {
    await quotaFlushInFlight;
  }
  if (pendingQuotaSec <= 0) return true;
  // Un solo intento por llamada: si falla, los segundos quedan en cola y se
  // reintentan más tarde. Evita bucles infinitos que bloqueen la UI al parar.
  if (!force && Date.now() < quotaFlushRetryAfter) return false;
  if (quotaFlushInFlight) return false;

  const delta = pendingQuotaSec;
  const attempt = (async () => {
    try {
      const res = await consumeRecordingQuotaApi(delta);
      // Solo se descuenta lo confirmado por el servidor. Si falla la red,
      // los segundos pendientes se reintentan y no se pierde cupo.
      pendingQuotaSec = Math.max(0, pendingQuotaSec - delta);
      quotaFlushRetryAfter = 0;
      if (res?.recordingQuota) {
        set({ recordingQuota: res.recordingQuota });
      }
      return true;
    } catch {
      quotaFlushRetryAfter = Date.now() + 10_000;
      return false;
    } finally {
      quotaFlushInFlight = null;
    }
  })();
  quotaFlushInFlight = attempt;
  const ok = await attempt;
  return ok && pendingQuotaSec <= 0;
}

function scheduleQuotaRetry(
  get: () => AppState,
  set: (partial: Partial<AppState> | ((state: AppState) => Partial<AppState>)) => void
): void {
  if (quotaRetryTimer || pendingQuotaSec <= 0) return;
  quotaRetryTimer = setTimeout(() => {
    quotaRetryTimer = null;
    if (pendingQuotaSec <= 0) return;
    void flushRecordingQuotaQueue(get, set, true).then((ok) => {
      if (!ok && pendingQuotaSec > 0) scheduleQuotaRetry(get, set);
    });
  }, 10_000);
}

async function flushPendingRecordingQuota(
  currentSec: number,
  get: () => AppState,
  set: (partial: Partial<AppState> | ((state: AppState) => Partial<AppState>)) => void,
  options: { force?: boolean } = {}
): Promise<void> {
  const quota = get().recordingQuota;
  if (!hasActiveRecordingCap(quota)) {
    resetQuotaSessionBaseline(currentSec);
    return;
  }
  accountRecordingSeconds(currentSec);
  const ok = await flushRecordingQuotaQueue(get, set, options.force !== false);
  if (!ok && pendingQuotaSec > 0) scheduleQuotaRetry(get, set);
}

function attachRecordingCallbacks(
  controller: RecordingController,
  set: (partial: Partial<AppState> | ((state: AppState) => Partial<AppState>)) => void,
  get: () => AppState,
  initialReportedSec = 0
): void {
  resetQuotaSessionBaseline(initialReportedSec);
  quotaAutoStopInProgress = false;

  controller.setCallbacks({
    onTimeUpdate: (sec) => {
      set({ recordingDurationSec: sec });
      const quota = get().recordingQuota;
      if (!hasActiveRecordingCap(quota) || !quota) return;

      accountRecordingSeconds(sec);
      const unreported = pendingQuotaSec;
      const projectedDailyUsed = quota.usedSecondsToday + unreported;
      const baseMonthUsed = quota.usedSecondsThisMonth ?? quota.usedSecondsToday;
      const projectedMonthlyUsed = baseMonthUsed + unreported;

      const hitsDaily = Boolean(
        quota.dailyLimitSec && quota.dailyLimitSec > 0 && projectedDailyUsed >= quota.dailyLimitSec
      );
      const hitsMonthly = Boolean(
        quota.monthlyLimitSec &&
          quota.monthlyLimitSec > 0 &&
          projectedMonthlyUsed >= quota.monthlyLimitSec
      );

      if ((hitsDaily || hitsMonthly) && !quotaAutoStopInProgress) {
        quotaAutoStopInProgress = true;
        const blockedReason = hitsDaily ? 'daily' : 'monthly';
        const nextQuota: RecordingQuotaStatus = {
          ...quota,
          usedSecondsToday: quota.dailyLimitSec
            ? Math.min(quota.dailyLimitSec, projectedDailyUsed)
            : projectedDailyUsed,
          remainingSecondsToday: quota.dailyLimitSec
            ? Math.max(0, quota.dailyLimitSec - projectedDailyUsed)
            : null,
          usedSecondsThisMonth: quota.monthlyLimitSec
            ? Math.min(quota.monthlyLimitSec, projectedMonthlyUsed)
            : projectedMonthlyUsed,
          remainingSecondsThisMonth: quota.monthlyLimitSec
            ? Math.max(0, quota.monthlyLimitSec - projectedMonthlyUsed)
            : null,
          blockedReason,
          blocked: true,
        };
        set({ recordingQuota: nextQuota });
        get().showToast(getRecordingQuotaStatusCopy(nextQuota).detail, 'warning');
        void get().stopRecording();
        return;
      }

      if (unreported >= 10 && !quotaAutoStopInProgress) {
        void flushRecordingQuotaQueue(get, set, false).then((ok) => {
          if (!ok && pendingQuotaSec > 0) scheduleQuotaRetry(get, set);
          const latest = get().recordingQuota;
          if (latest?.blocked && !quotaAutoStopInProgress) {
            quotaAutoStopInProgress = true;
            get().showToast(getRecordingQuotaStatusCopy(latest).detail, 'warning');
            void get().stopRecording();
          }
        });
      }
    },
    onVuUpdate: (vu) => set({ vu }),
    onChunkSaved: (lastSavedAt) => set({ lastSavedAt }),
    onSilenceWarning: (silent) => set({ silenceWarning: silent }),
    onTrackEnded: (reason) => {
      set({ trackDisconnectedWarning: reason });
      get().showToast(reason, 'warning');
      // Sin micrófono no se debe seguir sumando tiempo ni cupo: se detiene y
      // guarda lo grabado hasta el corte.
      void get().stopRecording();
    },
    onWakeLockChange: (active) => set({ wakeLockActive: active }),
    onError: (err) => {
      get().showToast(err.message || 'Error en la grabación', 'warning');
    },
  });
}

function resolveDefaultActiveProfessionalId(
  professionals: ClinicProfessional[]
): string | null {
  return (
    professionals.find((p) => p.role === 'owner' && p.active)?.id ||
    professionals.find((p) => p.active)?.id ||
    professionals[0]?.id ||
    null
  );
}

/**
 * Solicita el aviso de privacidad de Groq antes de grabar/importar si la nube está activa
 * y el profesional aún no aceptó el consentimiento.
 */
function requiresCloudConsent(): boolean {
  const config = readGroqConfig({ force: true });
  if (!config.enabled || config.consentAccepted) return false;
  if (hasGroqServerStatus() && !isGroqServerAvailable()) return false;
  return true;
}

export interface VoiceIntakeDraft {
  target: 'patient' | 'provider';
  sessionId?: string;
  transcriptText: string;
  extractedPatient?: Partial<PatientDraftInput>;
  extractedProvider?: Partial<ProviderDraftInput>;
  createdAt: number;
}

export interface StartRecordingOptions {
  patientId?: string;
  intakeTarget?: 'consultation' | 'patient' | 'provider';
}

export type PendingCloudConsent =
  | {
      kind: 'start-recording';
      reference: string;
      consentGiven: boolean;
      options: StartRecordingOptions;
    }
  | {
      kind: 'append-recording';
      sessionId: string;
    };

export interface ConfirmDialogConfig {
  title: string;
  description: string;
  confirmText?: string;
  cancelText?: string;
  isDestructive?: boolean;
  onConfirm: () => void;
}

interface AppState {
  currentView: AppView;
  currentSessionId: string | null;
  workspace: Workspace | null;
  profile: Profile | null;
  sessions: Session[];
  activeSession: Session | null;
  activeTranscript: TranscriptSegment[];
  settings: AppSettings | null;
  glossary: GlossaryEntry[];

  // EMR & Clinic State
  patients: Patient[];
  providers: Provider[];
  appointments: Appointment[];
  activityLogs: ActivityLogEntry[];
  professionals: ClinicProfessional[];
  activeProfessionalId: string | null;
  clinicalEvolutions: ClinicalEvolutionEntry[];
  odontograms: OdontogramRecord[];
  periodontograms: PeriodontogramRecord[];
  treatmentPlans: TreatmentPlan[];
  treatmentCatalog: TreatmentCatalogItem[];
  financialTransactions: FinancialTransaction[];
  referralCommissions: ReferralCommission[];
  labOrders: LabOrder[];
  patientFiles: PatientFileAttachment[];
  patientFilesLoading: boolean;
  patientFilesCloudError: string | null;
  patientFilesUsage: PatientFileUsage | null;
  patientIndexes: ClinicPatientIndexes;
  selectedPatientId: string | null;
  selectedPatientSubView: PatientSubViewSlug;
  editingPatientId: string | null;
  editingProviderId: string | null;
  activeIntakeRecordingTarget: 'patient' | 'provider' | null;
  voiceIntakeDraft: VoiceIntakeDraft | null;

  // Recording State
  recordingController: RecordingController | null;
  isRecording: boolean;
  isPaused: boolean;
  appendingToSessionId: string | null;
  recordingDurationSec: number;
  dayPatientIndex: number;
  vu: VuData;
  lastSavedAt: number | null;
  silenceWarning: boolean;
  trackDisconnectedWarning: string | null;
  wakeLockActive: boolean;

  // Groq Cloud Transcription State
  transcriptionPipeline: TranscriptionPipeline | null;
  transcribingSessionId: string | null;
  transcriptionProgress: PipelineProgress | null;
  transcriptionFallbackNotice: string | null;
  autoResumeSuppressed: boolean;

  // Auth & Agenda Navigation State
  authRequired: boolean;
  authEmail: string | null;
  authUserId: string | null;
  postLoginRedirect: string | null;
  micPermissionStatus: 'unknown' | 'granted' | 'denied';
  selectedAgendaDate: string | null;
  activeReportType: ReportTypeId;

  // External Calendar Sync (Apple webcal:// feed + Google Calendar OAuth)
  googleCalendarAvailable: boolean;
  googleCalendarStatusLoaded: boolean;
  googleCalendarConnected: boolean;
  googleCalendarUserEmail: string | null;
  googleCalendarEvents: GoogleCalendarEventItem[];
  googleCalendarLoading: boolean;
  googleCalendarSyncing: boolean;

  // Subscription, Founding Promo Quota & Bank Transfers
  workspaceSubscription: WorkspaceSubscription | null;
  recordingQuota: RecordingQuotaStatus | null;
  transferRequests: SubscriptionTransferRequest[];
  isTransferModalOpen: boolean;
  transferModalTier: PaidSubscriptionPlanTier;
  transferModalCycle: SubscriptionBillingCycle;

  // Colleague Patient Sharing State
  patientShares: PatientShareLink[];
  shareInviteToken: string | null;
  shareInvitePreview: PatientSharePreview | null;
  shareInviteLoading: boolean;
  shareInviteError: string | null;

  // Recovery & Modals
  unclosedSession: Session | null;
  showOnboarding: boolean;
  toastMessage: { text: string; type: 'info' | 'success' | 'warning' } | null;
  pendingCloudConsent: PendingCloudConsent | null;
  pendingRecordConsent: {
    reference: string;
    options: StartRecordingOptions;
  } | null;

  // Memory Audio Availability
  storageUsage: { usedBytes: number; quotaBytes: number };
  localAudioAvailability: Record<string, boolean>;

  // Draft Dirty Tracking & Module URL Query State
  dirtyDraftKeys: Record<string, string>;
  moduleQuery: ModuleUrlQueryState;

  // Actions
  init: () => Promise<void>;
  signOutCloudflare: () => Promise<void>;
  requestMicrophonePermission: () => Promise<boolean>;
  setAgendaDate: (date: string | null) => void;
  setReportType: (reportType: ReportTypeId) => void;
  setPatientSubView: (subView: PatientSubViewSlug) => void;
  setPostLoginRedirect: (path: string | null) => void;
  setModuleQuery: (patch: Partial<ModuleUrlQueryState>) => void;
  setDraftDirty: (key: string, label: string | null) => void;
  clearAllDirtyDrafts: () => void;
  hasUnsavedChanges: () => boolean;
  guardNavigation: (action: () => void) => void;
  exportSessionAudioWav: (sessionId: string) => Promise<void>;
  applyParsedRoute: (parsed: ParsedRouteState) => void;
  setView: (view: AppView, sessionId?: string) => void;
  loadSessions: () => Promise<void>;
  loadEmrData: () => Promise<void>;
  loadPatientFiles: (patientId: string) => Promise<void>;
  loadPatientFilesUsage: () => Promise<void>;
  loadSessionDetail: (sessionId: string) => Promise<void>;
  startRecording: (
    reference?: string,
    consentGiven?: boolean,
    options?: StartRecordingOptions
  ) => Promise<void>;
  startRecordingNow: (
    reference?: string,
    consentGiven?: boolean,
    options?: StartRecordingOptions
  ) => Promise<void>;
  resolveCloudConsent: (accepted: boolean) => Promise<void>;
  cancelCloudConsent: () => void;
  resolveRecordConsent: (accepted: boolean) => Promise<void>;
  cancelRecordConsent: () => void;
  startIntakeRecording: (target: 'patient' | 'provider') => Promise<void>;
  applyTranscriptToIntake: (
    target: 'patient' | 'provider',
    transcriptText: string,
    sessionId?: string,
    options?: { discardCapture?: boolean }
  ) => void;
  clearVoiceIntakeDraft: () => void;
  appendRecordingToSession: (sessionId: string) => Promise<void>;
  appendRecordingToSessionNow: (sessionId: string) => Promise<void>;
  pauseRecording: () => void;
  resumeRecording: () => void;
  nextPatient: () => Promise<void>;
  pendingNextPatientModal: { sessionId: string; patientIndex: number; timeStr: string } | null;
  confirmNextPatientName: (customName?: string) => Promise<void>;
  stopRecording: () => Promise<void>;
  discardRecording: () => Promise<void>;
  recoverRecording: (session: Session) => Promise<void>;
  dismissRecovery: () => Promise<void>;
  dismissTranscriptionFallbackNotice: () => void;
  startTranscription: (sessionId: string) => Promise<void>;
  cancelTranscription: () => void;
  autoResumePendingTranscription: (preferredSessionId?: string) => Promise<void>;
  updateSessionMeta: (
    sessionId: string,
    patch: { title?: string; reference?: string; patientId?: string }
  ) => Promise<void>;
  saveClinicalNote: (sessionId: string, note: ClinicalNote) => Promise<void>;
  updateSegmentText: (segmentId: string, newText: string) => Promise<void>;
  updateSegmentSpeaker: (segmentId: string, speaker: string | undefined) => Promise<void>;
  deleteSession: (sessionId: string) => Promise<void>;
  deleteAudioForSession: (sessionId: string) => Promise<void>;
  clearTranscribedAudioAll: () => Promise<void>;
  clearAllLocalAudio: () => Promise<void>;
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  addGlossaryEntry: (incorrect: string, correct: string) => Promise<void>;
  removeGlossaryEntry: (id: string) => Promise<void>;
  exportGlossaryBackup: () => string;
  importGlossaryBackup: (jsonText: string) => Promise<void>;
  exportingFullBackup: boolean;
  exportFullClinicBackup: () => Promise<boolean>;
  showToast: (text: string, type?: 'info' | 'success' | 'warning') => void;
  closeOnboarding: () => void;

  // EMR Actions
  selectPatient: (patientId: string | null) => void;
  startEditPatient: (patientId: string) => void;
  createPatient: (input: PatientDraftInput) => Promise<Patient | null>;
  updatePatient: (id: string, patch: Partial<PatientDraftInput>) => Promise<void>;
  deletePatient: (id: string) => Promise<void>;
  deletePatientsBulk: (ids: string[]) => Promise<void>;
  startEditProvider: (providerId: string) => void;
  createProvider: (input: ProviderDraftInput) => Promise<Provider | null>;
  updateProvider: (id: string, patch: Partial<ProviderDraftInput>) => Promise<void>;
  deleteProvider: (id: string) => Promise<void>;
  deleteProvidersBulk: (ids: string[]) => Promise<void>;
  createAppointment: (input: AppointmentDraftInput) => Promise<Appointment | null>;
  updateAppointment: (id: string, patch: Partial<AppointmentDraftInput>) => Promise<void>;
  updateAppointmentStatus: (id: string, status: AppointmentStatus) => Promise<void>;
  deleteAppointment: (id: string) => Promise<void>;
  initGoogleCalendarListener: () => () => void;
  connectGoogleCalendar: () => Promise<boolean>;
  disconnectGoogleCalendar: () => Promise<void>;
  refreshGoogleCalendarEvents: (centerDate?: string) => Promise<void>;
  pushAppointmentToGoogleCalendar: (
    appointmentId: string,
    options?: { silent?: boolean }
  ) => Promise<boolean>;
  syncPendingAppointmentsToGoogleCalendar: (appointmentIds: string[]) => Promise<number>;
  removeAppointmentFromGoogleCalendar: (
    appointmentId: string,
    options?: { silent?: boolean }
  ) => Promise<boolean>;
  regenerateCalendarFeedToken: () => Promise<string | null>;
  captureAppointmentFromTranscript: (
    transcriptText: string,
    options?: {
      sessionId?: string;
      patientId?: string;
      patientName?: string;
      referenceDate?: Date;
      silentIfNone?: boolean;
    }
  ) => Promise<Appointment | null>;
  logActivity: (
    actionType: ActivityActionType,
    entityType: ActivityEntityType,
    summary: string,
    entityId?: string,
    details?: string
  ) => Promise<void>;
  clearActivityLogs: () => Promise<void>;

  // Personal Practitioner Actions
  setActiveProfessional: (id: string | null) => void;
  canAccessFinance: () => boolean;
  updatePersonalPractitioner: (patch: {
    fullName: string;
    specialty?: string;
    licenseNumber?: string;
  }) => Promise<void>;
  createProfessional: (input: ClinicProfessionalDraftInput) => Promise<ClinicProfessional | null>;
  updateProfessional: (id: string, patch: Partial<ClinicProfessionalDraftInput>) => Promise<void>;
  deleteProfessional: (id: string) => Promise<void>;

  saveOdontogramSnapshot: (
    record: Omit<OdontogramRecord, 'id' | 'workspaceId' | 'createdAt' | 'updatedAt' | 'deletedAt'>
  ) => Promise<OdontogramRecord | null>;
  deleteOdontogramSnapshot: (id: string) => Promise<void>;

  createEvolutionEntry: (input: ClinicalEvolutionDraftInput) => Promise<ClinicalEvolutionEntry | null>;
  deleteEvolutionEntry: (id: string) => Promise<void>;
  recordTreatment: (input: {
    transaction: FinancialTransactionDraftInput;
    evolution?: ClinicalEvolutionDraftInput | null;
  }) => Promise<{
    transaction: FinancialTransaction | null;
    evolution: ClinicalEvolutionEntry | null;
  }>;

  addPatientFile: (input: {
    patientId: string;
    name: string;
    category: PatientFileCategory;
    mimeType: string;
    sizeBytes: number;
    dataUrl?: string;
    thumbDataUrl?: string;
    blob?: Blob;
    thumbBlob?: Blob;
    onProgress?: (progress: { loaded: number; total: number; percent: number }) => void;
    signal?: AbortSignal;
    notes?: string;
    capturedAt?: string;
  }) => Promise<PatientFileAttachment | null>;
  deletePatientFile: (id: string) => Promise<void>;

  createTreatmentPlan: (input: TreatmentPlanDraftInput) => Promise<TreatmentPlan | null>;
  updateTreatmentPlan: (id: string, patch: Partial<TreatmentPlanDraftInput>) => Promise<void>;
  deleteTreatmentPlan: (id: string) => Promise<void>;
  toggleTreatmentItemCompleted: (planId: string, itemId: string) => Promise<void>;

  createTreatmentCatalogItem: (
    input: TreatmentCatalogDraftInput
  ) => Promise<TreatmentCatalogItem | null>;
  updateTreatmentCatalogItem: (
    id: string,
    patch: Partial<TreatmentCatalogDraftInput>
  ) => Promise<void>;
  deleteTreatmentCatalogItem: (id: string) => Promise<void>;

  syncRecordingQuota: () => Promise<RecordingQuotaStatus | null>;
  isRecordingQuotaBlocked: () => boolean;

  createFinancialTransaction: (
    input: FinancialTransactionDraftInput
  ) => Promise<FinancialTransaction | null>;
  deleteFinancialTransaction: (id: string) => Promise<void>;

  createLabOrder: (input: LabOrderDraftInput) => Promise<LabOrder | null>;
  updateLabOrder: (id: string, patch: Partial<LabOrderDraftInput>) => Promise<void>;
  updateLabOrderStatus: (id: string, status: LabOrderStatus) => Promise<void>;
  deleteLabOrder: (id: string) => Promise<void>;

  // Colleague Sharing Actions
  createPatientShareInvite: (
    patientId: string,
    referralNote?: string
  ) => Promise<PatientShareLink | null>;
  unlinkPatientShare: (shareId: string) => Promise<void>;
  loadShareInvitePreview: (token: string) => Promise<void>;
  acceptShareInvite: (token: string) => Promise<void>;
  dismissShareInvite: () => void;

  // Subscription & Bank Transfer Actions
  openTransferModal: (tier?: PaidSubscriptionPlanTier, cycle?: SubscriptionBillingCycle) => void;
  closeTransferModal: () => void;
  submitBankTransferRequest: (input: {
    requestedTier: PaidSubscriptionPlanTier;
    billingCycle: SubscriptionBillingCycle;
    payerName: string;
    bankName: string;
    transferReference: string;
    notes?: string;
  }) => Promise<SubscriptionTransferRequest | null>;

  // Global Confirm Dialog
  confirmDialog: ConfirmDialogConfig | null;
  openConfirm: (config: ConfirmDialogConfig) => void;
  closeConfirm: () => void;
}

export const useAppStore = create<AppState>((set, get) => {
  const ensureGoogleCalendarStatus = async (): Promise<boolean> => {
    if (get().googleCalendarStatusLoaded) return get().googleCalendarConnected;
    try {
      const status = await fetchGoogleCalendarStatus();
      set({
        googleCalendarAvailable: status.available,
        googleCalendarConnected: status.connected,
        googleCalendarUserEmail: status.connected ? status.email : null,
        googleCalendarStatusLoaded: true,
        ...(status.connected ? {} : { googleCalendarEvents: [] }),
      });
      return status.connected;
    } catch {
      set({ googleCalendarStatusLoaded: true });
      return get().googleCalendarConnected;
    }
  };

  const autoSyncAppointmentToGoogle = async (appointmentId: string): Promise<boolean> => {
    const connected = await ensureGoogleCalendarStatus();
    if (!connected) return false;
    const appt = get().appointments.find((a) => a.id === appointmentId && !a.deletedAt);
    if (!appt) return false;
    return get().pushAppointmentToGoogleCalendar(appointmentId, { silent: true });
  };

  return {

  currentView: 'patients-search',
  currentSessionId: null,
  workspace: null,
  profile: null,
  sessions: [],
  activeSession: null,
  activeTranscript: [],
  settings: null,
  glossary: [],

  patients: [],
  providers: [],
  appointments: [],
  activityLogs: [],
  professionals: [],
  activeProfessionalId: null,
  clinicalEvolutions: [],
  odontograms: [],
  periodontograms: [],
  treatmentPlans: [],
  treatmentCatalog: [],
  financialTransactions: [],
  referralCommissions: [],
  labOrders: [],
  patientFiles: [],
  patientFilesLoading: false,
  patientFilesCloudError: null,
  patientFilesUsage: null,
  patientIndexes: EMPTY_PATIENT_INDEXES,
  selectedPatientId: null,
  selectedPatientSubView: 'overview',
  editingPatientId: null,
  editingProviderId: null,
  activeIntakeRecordingTarget: null,
  voiceIntakeDraft: null,

  recordingController: null,
  isRecording: false,
  isPaused: false,
  appendingToSessionId: null,
  dayPatientIndex: 1,
  recordingDurationSec: 0,
  vu: { rms: 0, peak: 0 },
  lastSavedAt: null,
  silenceWarning: false,
  trackDisconnectedWarning: null,
  wakeLockActive: false,

  transcriptionPipeline: null,
  transcribingSessionId: null,
  transcriptionProgress: null,
  transcriptionFallbackNotice: null,
  autoResumeSuppressed: false,

  authRequired: false,
  authEmail: null,
  authUserId: null,
  postLoginRedirect: null,
  micPermissionStatus: 'unknown',
  selectedAgendaDate: null,
  activeReportType: 'caja',

  googleCalendarAvailable: false,
  googleCalendarStatusLoaded: false,
  googleCalendarConnected: false,
  googleCalendarUserEmail: null,
  googleCalendarEvents: [],
  googleCalendarLoading: false,
  googleCalendarSyncing: false,

  workspaceSubscription: null,
  recordingQuota: null,
  transferRequests: [],
  isTransferModalOpen: false,
  transferModalTier: 'base',
  transferModalCycle: 'annual',

  patientShares: [],
  shareInviteToken: null,
  shareInvitePreview: null,
  shareInviteLoading: false,
  shareInviteError: null,

  unclosedSession: null,
  showOnboarding: false,
  exportingFullBackup: false,
  toastMessage: null,
  pendingCloudConsent: null,
  pendingRecordConsent: null,
  storageUsage: { usedBytes: 0, quotaBytes: 0 },
  localAudioAvailability: {},
  dirtyDraftKeys: {},
  moduleQuery: {},
  confirmDialog: null,
  pendingNextPatientModal: null,

  init: async () => {
    try {
      applyThemeClass('light');
      void refreshGroqServerStatus();

      if (typeof window !== 'undefined') {
        const parsed = parseAppLocation(window.location.pathname, window.location.search);
        if (parsed.isLoginRoute) {
          if (parsed.nextPath) {
            set({ postLoginRedirect: parsed.nextPath });
          }
        } else {
          get().applyParsedRoute(parsed);
        }
      }

      const boot = await fetchCloudflareBootstrap();
      const ws = boot.workspace;
      const prof = boot.profile;
      const sets = boot.settings;
      const gloss = boot.glossary || [];

      applyThemeClass(sets?.theme || 'light');

      const allUserSessions = boot.sessions || [];
      const interruptedSession = allUserSessions.find((s) => s.status === 'transcribing');
      if (interruptedSession) {
        await sessionRepo.update(interruptedSession.id, { status: 'recorded' }).catch(() => {});
        interruptedSession.status = 'recorded';
      }
      const unclosed = allUserSessions.find((s) => s.status === 'recording' && !s.deletedAt) || null;

      const [storageEst, availability] = await Promise.all([
        audioStore.getStorageEstimate(),
        audioStore.getAudioAvailabilityMap(allUserSessions.map((s) => s.id)),
      ]);

      const seenOnboarding =
        typeof localStorage !== 'undefined' ? localStorage.getItem('escriba_onboarding_done') : '1';
      const showOnboarding = !seenOnboarding;

      const patients = boot.patients || [];
      const providers = boot.providers || [];
      const appointments = boot.appointments || [];
      const activityLogs = boot.activityLog || [];
      const professionals = boot.professionals || [];
      const clinicalEvolutions = boot.clinicalEvolutions || [];
      const odontograms = boot.odontograms || [];
      const periodontograms = boot.periodontograms || [];
      const treatmentPlans = boot.treatmentPlans || [];
      const treatmentCatalog = boot.treatmentCatalog || [];
      const financialTransactions = boot.financialTransactions || [];
      const referralCommissions = boot.referralCommissions || [];
      const labOrders = boot.labOrders || [];
      const patientShares = boot.patientShares || [];

      const patientIndexes = buildClinicPatientIndexes({
        patients,
        transactions: financialTransactions,
        labOrders,
        treatmentPlans,
        appointments,
      });

      const resolvedActiveId = resolveDefaultActiveProfessionalId(professionals);
      const selectedPatId = get().selectedPatientId;
      if (get().workspace?.id !== ws.id) {
        clearBackupZipCache();
      }

      set({
        authRequired: false,
        authEmail: boot.user.email || boot.user.username || null,
        authUserId: boot.user.id,
        workspace: ws,
        profile: prof,
        settings: sets,
        glossary: gloss,
        sessions: allUserSessions,
        patients,
        providers,
        appointments,
        activityLogs,
        professionals,
        activeProfessionalId: resolvedActiveId,
        clinicalEvolutions,
        odontograms,
        periodontograms,
        treatmentPlans,
        treatmentCatalog,
        financialTransactions,
        referralCommissions,
        labOrders,
        patientShares,
        patientIndexes,
        workspaceSubscription: boot.subscription,
        recordingQuota: boot.recordingQuota ?? null,
        patientFilesUsage: get().workspace?.id === ws.id ? get().patientFilesUsage : null,
        transferRequests: boot.transferRequests || [],
        unclosedSession: unclosed,
        showOnboarding,
        storageUsage: storageEst,
        localAudioAvailability: availability,
        ...(selectedPatId
          ? {}
          : { patientFiles: [], patientFilesCloudError: null, patientFilesLoading: false }),
      });
      void get().loadPatientFilesUsage();

      if (selectedPatId) {
        await get().loadPatientFiles(selectedPatId);
      }

      const pendingRedirect = get().postLoginRedirect;
      if (pendingRedirect) {
        const qIdx = pendingRedirect.indexOf('?');
        const pPath = qIdx >= 0 ? pendingRedirect.slice(0, qIdx) : pendingRedirect;
        const pSearch = qIdx >= 0 ? pendingRedirect.slice(qIdx) : '';
        get().applyParsedRoute(parseAppLocation(pPath, pSearch));
        set({ postLoginRedirect: null });
      } else if (get().shareInviteToken) {
        void get().loadShareInvitePreview(get().shareInviteToken!);
      } else if (get().currentView === 'detail' && get().currentSessionId) {
        await get().loadSessionDetail(get().currentSessionId!);
      }

      wakeLockManager.subscribe((active) => {
        set({ wakeLockActive: active });
      });

      void get().autoResumePendingTranscription();
    } catch (err: unknown) {
      const isAuthError =
        (err instanceof CloudflareApiError && err.status === 401) ||
        (err instanceof Error && err.message === 'AUTH_REQUIRED');
      if (isAuthError) {
        const currentPath =
          typeof window !== 'undefined'
            ? sanitizeInternalNextPath(`${window.location.pathname}${window.location.search}`)
            : null;
        set((s) => ({
          authRequired: true,
          authEmail: null,
          authUserId: null,
          postLoginRedirect: s.postLoginRedirect || currentPath,
        }));
        return;
      }
      const msg = err instanceof Error ? err.message : '';
      console.error('Initialization error:', err);
      get().showToast(msg || 'No se pudo inicializar el espacio de trabajo.', 'warning');
    }
  },

  signOutCloudflare: async () => {
    await logoutFromCloudflare();
    clearBackupZipCache();
    set({
      authRequired: true,
      authEmail: null,
      authUserId: null,
      workspace: null,
      profile: null,
      sessions: [],
      patients: [],
      providers: [],
      appointments: [],
      activityLogs: [],
      professionals: [],
      activeProfessionalId: null,
      clinicalEvolutions: [],
      odontograms: [],
      periodontograms: [],
      treatmentPlans: [],
      treatmentCatalog: [],
      financialTransactions: [],
      referralCommissions: [],
      labOrders: [],
      patientShares: [],
      shareInvitePreview: null,
      shareInviteError: null,
      shareInviteLoading: false,
      patientFiles: [],
      patientFilesLoading: false,
      patientFilesCloudError: null,
      patientFilesUsage: null,
      patientIndexes: EMPTY_PATIENT_INDEXES,
      selectedPatientId: null,
      selectedPatientSubView: 'overview',
      postLoginRedirect: null,
      activeSession: null,
      activeTranscript: [],
      workspaceSubscription: null,
      recordingQuota: null,
      transferRequests: [],
      isTransferModalOpen: false,
    });
  },

  requestMicrophonePermission: async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      get().showToast('Tu navegador no soporta captura de micrófono.', 'warning');
      return false;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      set({ micPermissionStatus: 'granted' });
      return true;
    } catch (err: unknown) {
      const name = err instanceof Error ? err.name : '';
      set({ micPermissionStatus: 'denied' });
      if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        get().showToast('No se detectó ningún micrófono conectado en este equipo.', 'warning');
      } else {
        get().showToast(
          'Permiso de micrófono denegado. Habilitalo desde la barra del navegador para dictar.',
          'warning'
        );
      }
      return false;
    }
  },

  setAgendaDate: (date: string | null) => {
    set({ selectedAgendaDate: date });
  },

  setReportType: (reportType: ReportTypeId) => {
    set({
      activeReportType: reportType,
      currentView: 'reports',
      currentSessionId: null,
      editingPatientId: null,
      editingProviderId: null,
      moduleQuery: {},
    });
  },

  setPatientSubView: (subView: PatientSubViewSlug) => {
    set({ selectedPatientSubView: subView, moduleQuery: {} });
  },

  setPostLoginRedirect: (path: string | null) => {
    set({ postLoginRedirect: sanitizeInternalNextPath(path) });
  },

  setModuleQuery: (patch: Partial<ModuleUrlQueryState>) => {
    set((state) => {
      const next: ModuleUrlQueryState = { ...state.moduleQuery };
      for (const [k, v] of Object.entries(patch) as Array<
        [keyof ModuleUrlQueryState, ModuleUrlQueryState[keyof ModuleUrlQueryState]]
      >) {
        if (v === undefined || v === null || v === '') {
          delete next[k];
        } else {
          (next as Record<string, unknown>)[k] = v;
        }
      }
      const prevKeys = Object.keys(state.moduleQuery);
      const nextKeys = Object.keys(next);
      if (
        prevKeys.length === nextKeys.length &&
        nextKeys.every(
          (k) =>
            state.moduleQuery[k as keyof ModuleUrlQueryState] ===
            next[k as keyof ModuleUrlQueryState]
        )
      ) {
        return state;
      }
      return { moduleQuery: next };
    });
  },

  setDraftDirty: (key: string, label: string | null) => {
    set((state) => {
      const exists = key in state.dirtyDraftKeys;
      if (!label) {
        if (!exists) return state;
        const copy = { ...state.dirtyDraftKeys };
        delete copy[key];
        return { dirtyDraftKeys: copy };
      }
      if (state.dirtyDraftKeys[key] === label) return state;
      return {
        dirtyDraftKeys: {
          ...state.dirtyDraftKeys,
          [key]: label,
        },
      };
    });
  },

  clearAllDirtyDrafts: () => {
    set({ dirtyDraftKeys: {} });
  },

  hasUnsavedChanges: () => Object.keys(get().dirtyDraftKeys).length > 0,

  guardNavigation: (action: () => void) => {
    const dirty = get().dirtyDraftKeys;
    const labels = Object.values(dirty);
    if (labels.length === 0) {
      action();
      return;
    }
    const detailText =
      labels.length === 1
        ? `Tenés cambios sin confirmar en "${labels[0]}".`
        : `Tenés cambios sin confirmar en: ${labels.join(', ')}.`;
    get().openConfirm({
      title: 'Tenés cambios sin guardar',
      description: `${detailText} Tenés cambios temporales en edición que aún no se guardaron en Cloudflare D1. ¿Querés salir de esta pantalla igual?`,
      confirmText: 'Salir igual',
      cancelText: 'Seguir editando',
      isDestructive: false,
      onConfirm: () => {
        get().clearAllDirtyDrafts();
        action();
      },
    });
  },

  exportSessionAudioWav: async (sessionId: string) => {
    try {
      const session =
        get().sessions.find((s) => s.id === sessionId) || (await sessionRepo.getById(sessionId));
      const hasLocal = await audioStore.hasAudio(sessionId);
      if (!hasLocal || session?.audioDeleted) {
        get().showToast(
          'El audio temporal de esta consulta ya no está disponible en memoria (los audios no quedan grabados tras cerrar la sesión).',
          'warning'
        );
        return;
      }
      const { blob } = await audioStore.createWavBlob(sessionId);
      const rawName =
        session?.audioFileName ||
        buildRecordingAudioFileName(session?.reference || session?.title, session?.createdAt);
      const fileName = rawName.toLowerCase().endsWith('.wav') ? rawName : `${rawName}.wav`;
      downloadBlob(fileName, blob);
      await get().logActivity('exported', 'session', `Audio WAV exportado: ${fileName}`, sessionId);
      get().showToast(`Audio exportado (${fileName})`, 'success');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo exportar el audio.';
      get().showToast(msg, 'warning');
    }
  },

  applyParsedRoute: (parsed: ParsedRouteState) => {
    if (parsed.isLoginRoute) {
      if (parsed.nextPath) {
        set({ postLoginRedirect: parsed.nextPath });
      }
      return;
    }
    const safeView: AppView = parsed.currentView;
    set({
      currentView: safeView,
      activeReportType: parsed.activeReportType,
      currentSessionId: parsed.currentSessionId,
      selectedPatientId: parsed.selectedPatientId,
      selectedPatientSubView: parsed.selectedPatientSubView,
      editingPatientId: parsed.editingPatientId,
      editingProviderId: parsed.editingProviderId,
      selectedAgendaDate: parsed.selectedAgendaDate,
      shareInviteToken: parsed.shareInviteToken || null,
      moduleQuery: parsed.moduleQuery || {},
    });
    if (parsed.shareInviteToken && get().workspace) {
      void get().loadShareInvitePreview(parsed.shareInviteToken);
    }
    if (safeView === 'detail' && parsed.currentSessionId && get().workspace) {
      void get().loadSessionDetail(parsed.currentSessionId);
    }
    if (safeView === 'patients-search' && parsed.selectedPatientId && get().workspace) {
      void get().loadPatientFiles(parsed.selectedPatientId);
    }
    if (safeView === 'home' && get().workspace) {
      void get().loadSessions();
    }
  },

  setView: (view: AppView, sessionId?: string) => {
    set((s) => ({
      currentView: view,
      currentSessionId: sessionId || null,
      editingPatientId: null,
      editingProviderId: null,
      shareInviteToken: null,
      shareInvitePreview: null,
      shareInviteError: null,
      moduleQuery: {},
      ...(view !== 'patients-search' && s.selectedPatientSubView !== 'overview'
        ? { selectedPatientSubView: 'overview' as PatientSubViewSlug }
        : {}),
    }));
    if (view === 'detail' && sessionId) {
      void get().loadSessionDetail(sessionId);
    }
    if (view === 'home') {
      void get().loadSessions();
    }
  },

  loadSessions: async () => {
    const ws = get().workspace;
    if (!ws) return;
    const list = await sessionRepo.getAll(ws.id);
    const [storage, availability] = await Promise.all([
      audioStore.getStorageEstimate(),
      audioStore.getAudioAvailabilityMap(list.map((s) => s.id)),
    ]);
    set({ sessions: list, storageUsage: storage, localAudioAvailability: availability });
  },

  loadEmrData: async () => {
    const ws = get().workspace;
    if (!ws) return;
    const boot = await fetchCloudflareBootstrap();
    const patients = boot.patients || [];
    const providers = boot.providers || [];
    const appointments = boot.appointments || [];
    const activityLogs = boot.activityLog || [];
    const professionals = boot.professionals || [];
    const clinicalEvolutions = boot.clinicalEvolutions || [];
    const odontograms = boot.odontograms || [];
    const periodontograms = boot.periodontograms || [];
    const treatmentPlans = boot.treatmentPlans || [];
    const treatmentCatalog = boot.treatmentCatalog || [];
    const financialTransactions = boot.financialTransactions || [];
    const referralCommissions = boot.referralCommissions || [];
    const labOrders = boot.labOrders || [];
    const patientShares = boot.patientShares || [];

    const patientIndexes = buildClinicPatientIndexes({
      patients,
      transactions: financialTransactions,
      labOrders,
      treatmentPlans,
      appointments,
    });

    const selectedPatId = get().selectedPatientId;

    set({
      patients,
      providers,
      appointments,
      activityLogs,
      professionals,
      activeProfessionalId: resolveDefaultActiveProfessionalId(professionals),
      clinicalEvolutions,
      odontograms,
      periodontograms,
      treatmentPlans,
      treatmentCatalog,
      financialTransactions,
      referralCommissions,
      labOrders,
      patientShares,
      patientIndexes,
      workspaceSubscription: boot.subscription,
      recordingQuota: boot.recordingQuota ?? get().recordingQuota,
      transferRequests: boot.transferRequests || [],
      ...(selectedPatId
        ? {}
        : { patientFiles: [], patientFilesCloudError: null, patientFilesLoading: false }),
    });
    void get().loadPatientFilesUsage();

    if (selectedPatId) {
      await get().loadPatientFiles(selectedPatId);
    }
  },

  loadPatientFiles: async (patientId: string) => {
    const ws = get().workspace;
    if (!ws || !patientId) return;
    const requestId = ++patientFilesLoadSeq;
    set({ patientFilesLoading: true, patientFilesCloudError: null });
    try {
      const files = await patientFileStore.getByPatientId(ws.id, patientId);
      void get().loadPatientFilesUsage();
      if (requestId !== patientFilesLoadSeq || get().selectedPatientId !== patientId) return;
      set({
        patientFiles: files,
        patientFilesCloudError: null,
        patientFilesLoading: false,
      });
    } catch (err: unknown) {
      // Una respuesta/error tardío de un paciente anterior no debe pisar la
      // ficha del paciente seleccionado actualmente.
      if (requestId !== patientFilesLoadSeq || get().selectedPatientId !== patientId) return;
      const msg =
        err instanceof Error
          ? err.message
          : 'No se pudieron cargar los archivos clínicos desde Cloudflare.';
      set({
        patientFiles: [],
        patientFilesCloudError: msg,
        patientFilesLoading: false,
      });
    }
  },

  loadPatientFilesUsage: async () => {
    const ws = get().workspace;
    if (!ws || typeof patientFileStore.getUsage !== 'function') return;
    try {
      const usage = await patientFileStore.getUsage(ws.id);
      if (get().workspace?.id === ws.id) {
        set({ patientFilesUsage: usage });
      }
    } catch {
      // El indicador de cuota es auxiliar: no bloquea la ficha del paciente.
    }
  },

  loadSessionDetail: async (sessionId: string) => {
    const requestId = ++sessionDetailLoadSeq;
    const [session, segments, hasLocal] = await Promise.all([
      sessionRepo.getById(sessionId),
      transcriptRepo.getBySessionId(sessionId),
      audioStore.hasAudio(sessionId),
    ]);
    if (!session) return;
    // Si el usuario ya cambió a otra consulta (o salió del detalle), la
    // respuesta tardía no debe sobrescribir la sesión/transcripción visible.
    if (requestId !== sessionDetailLoadSeq || get().currentSessionId !== sessionId) return;
    set((state) => ({
      activeSession: session,
      activeTranscript: segments,
      currentSessionId: sessionId,
      localAudioAvailability: {
        ...state.localAudioAvailability,
        [sessionId]: hasLocal,
      },
    }));
  },

  startRecording: async (reference = '', consentGiven = true, options = {}) => {
    if (get().isRecordingQuotaBlocked()) {
      await get().syncRecordingQuota();
      if (get().isRecordingQuotaBlocked()) {
        get().showToast(
          getRecordingBlockedMessage(get().workspaceSubscription, get().recordingQuota),
          'warning'
        );
        return;
      }
    }

    // El consentimiento informado no se puede saltear desde Agenda, ficha de
    // paciente u otro acceso directo: si la configuración lo exige y no viene
    // confirmado, se pide en el modal global antes de tocar el micrófono.
    if (get().settings?.requireConsent && consentGiven !== true) {
      set({
        pendingRecordConsent: {
          reference,
          options,
        },
      });
      return;
    }

    if (requiresCloudConsent()) {
      set({
        pendingCloudConsent: {
          kind: 'start-recording',
          reference,
          consentGiven,
          options,
        },
      });
      return;
    }

    await get().startRecordingNow(reference, consentGiven, options);
  },

  startRecordingNow: async (reference = '', consentGiven = true, options = {}) => {
    const ws = get().workspace;
    if (!ws) return;
    if (recordingStartInProgress || get().isRecording || get().recordingController) return;

    if (get().isRecordingQuotaBlocked()) {
      get().showToast(
        getRecordingBlockedMessage(get().workspaceSubscription, get().recordingQuota),
        'warning'
      );
      return;
    }

    recordingStartInProgress = true;
    set({ autoResumeSuppressed: false });
    const intakeTarget = options.intakeTarget || 'consultation';
    const now = new Date();
    const timeStr = now.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
    const sessionId = `session_${Date.now()}`;

    const defaultTitle =
      intakeTarget === 'patient'
        ? `Ficha por voz · Nuevo paciente (${timeStr} hs)`
        : intakeTarget === 'provider'
        ? `Ficha por voz · Nuevo proveedor (${timeStr} hs)`
        : reference.trim()
        ? `Consulta ${reference.trim()}`
        : `Consulta del ${now.toLocaleDateString('es-AR')}`;

    const createdAt = Date.now();
    const sessionReference =
      reference.trim() ||
      (intakeTarget === 'patient'
        ? `Dictado paciente ${timeStr}`
        : intakeTarget === 'provider'
        ? `Dictado proveedor ${timeStr}`
        : '');

    const newSession: Session = {
      id: sessionId,
      workspaceId: ws.id,
      title: defaultTitle,
      reference: sessionReference,
      patientId: options.patientId,
      intakeTarget,
      status: 'recording',
      durationSec: 0,
      consentGiven,
      audioDeleted: false,
      audioFileName: buildRecordingAudioFileName(sessionReference || defaultTitle, createdAt),
      createdAt,
      updatedAt: createdAt,
    };

    const controller = new RecordingController(sessionRepo, audioStore);
    attachRecordingCallbacks(controller, set, get, 0);

    const settings = get().settings;
    try {
      await controller.startRecording(newSession, {
        noiseSuppression: settings?.noiseSuppression ?? false,
        audioDeviceId: settings?.selectedAudioDeviceId,
      });

      set((state) => ({
        recordingController: controller,
        isRecording: true,
        isPaused: false,
        activeIntakeRecordingTarget:
          intakeTarget === 'patient' || intakeTarget === 'provider' ? intakeTarget : null,
        appendingToSessionId: null,
        dayPatientIndex: 1,
        recordingDurationSec: 0,
        currentView: 'recording',
        activeSession: newSession,
        currentSessionId: sessionId,
        lastSavedAt: Date.now(),
        silenceWarning: false,
        trackDisconnectedWarning: null,
        localAudioAvailability: {
          ...state.localAudioAvailability,
          [sessionId]: true,
        },
      }));

      await get().logActivity(
        'recorded',
        'session',
        `Grabación iniciada: ${newSession.reference || newSession.title}`,
        sessionId
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      console.error('Failed to start recording:', err);
      get().showToast(
        msg || 'No se pudo acceder al micrófono. Por favor verificá los permisos en tu navegador.',
        'warning'
      );
    } finally {
      recordingStartInProgress = false;
    }
  },

  resolveCloudConsent: async (accepted: boolean) => {
    const pending = get().pendingCloudConsent;
    if (!pending) return;
    set({ pendingCloudConsent: null });

    if (!accepted) {
      return;
    }

    writeGroqConfig({ consentAccepted: true, enabled: true });

    if (pending.kind === 'start-recording') {
      await get().startRecordingNow(pending.reference, pending.consentGiven, pending.options);
    } else if (pending.kind === 'append-recording') {
      await get().appendRecordingToSessionNow(pending.sessionId);
    }
  },

  cancelCloudConsent: () => {
    set({ pendingCloudConsent: null });
  },

  resolveRecordConsent: async (accepted: boolean) => {
    const pending = get().pendingRecordConsent;
    set({ pendingRecordConsent: null });
    if (!accepted || !pending) return;
    // Vuelve a pasar por startRecording para respetar también el aviso de nube.
    await get().startRecording(pending.reference, true, pending.options);
  },

  cancelRecordConsent: () => {
    set({ pendingRecordConsent: null });
  },

  startIntakeRecording: async (target: 'patient' | 'provider') => {
    await get().startRecording('', !get().settings?.requireConsent, {
      intakeTarget: target,
    });
  },

  applyTranscriptToIntake: (
    target: 'patient' | 'provider',
    transcriptText: string,
    sessionId?: string,
    options?: { discardCapture?: boolean }
  ) => {
    const clean = transcriptText.trim();
    if (!clean) {
      get().showToast('No hay texto transcrito para extraer datos.', 'warning');
      return;
    }

    // La captura de una ficha es un atajo administrativo: no se conserva como
    // consulta ni aparece en el historial de grabaciones clínicas.
    const captureToDiscard =
      options?.discardCapture && sessionId ? sessionId : null;

    if (target === 'patient') {
      const extractedPatient = extractPatientFromTranscript(clean);
      set({
        voiceIntakeDraft: {
          target: 'patient',
          sessionId: captureToDiscard ? undefined : sessionId,
          transcriptText: clean,
          extractedPatient,
          createdAt: Date.now(),
        },
        editingPatientId: null,
        currentView: 'patient-new',
      });
      get().showToast('Datos del paciente completados desde el dictado', 'success');
    } else {
      const extractedProvider = extractProviderFromTranscript(clean);
      set({
        voiceIntakeDraft: {
          target: 'provider',
          sessionId: captureToDiscard ? undefined : sessionId,
          transcriptText: clean,
          extractedProvider,
          createdAt: Date.now(),
        },
        editingProviderId: null,
        currentView: 'provider-new',
      });
      get().showToast('Datos del proveedor completados desde el dictado', 'success');
    }

    if (captureToDiscard) {
      const captureId = captureToDiscard;
      void (async () => {
        try {
          await audioStore.deleteAudio(captureId);
          await transcriptRepo.deleteBySessionId(captureId);
          await sessionRepo.delete(captureId);
          set((state) => ({
            activeIntakeRecordingTarget: null,
            ...(state.currentSessionId === captureId
              ? { activeSession: null, activeTranscript: [], currentSessionId: null }
              : {}),
          }));
          await get().loadSessions();
        } catch (err) {
          console.error('No se pudo descartar la grabación de la ficha:', err);
        }
      })();
    }
  },

  clearVoiceIntakeDraft: () => {
    set({ voiceIntakeDraft: null, activeIntakeRecordingTarget: null });
  },

  appendRecordingToSession: async (sessionId: string) => {
    if (get().isRecordingQuotaBlocked()) {
      get().showToast(
        getRecordingBlockedMessage(get().workspaceSubscription, get().recordingQuota),
        'warning'
      );
      return;
    }

    if (requiresCloudConsent()) {
      set({ pendingCloudConsent: { kind: 'append-recording', sessionId } });
      return;
    }

    await get().appendRecordingToSessionNow(sessionId);
  },

  appendRecordingToSessionNow: async (sessionId: string) => {
    const ws = get().workspace;
    if (!ws) return;
    if (recordingStartInProgress || get().isRecording || get().recordingController) return;

    if (get().isRecordingQuotaBlocked()) {
      get().showToast(
        getRecordingBlockedMessage(get().workspaceSubscription, get().recordingQuota),
        'warning'
      );
      return;
    }

    recordingStartInProgress = true;
    try {
    const existingSession = await sessionRepo.getById(sessionId);
    if (!existingSession || existingSession.audioDeleted) {
      get().showToast('No es posible anexar audio a esta consulta.', 'warning');
      return;
    }

    const existingChunks = await audioStore.getChunks(sessionId);
    const initialChunkIndex =
      existingChunks.length > 0
        ? Math.max(...existingChunks.map((c) => c.chunkIndex)) + 1
        : 0;
    const initialOffsetSec = existingChunks.reduce(
      (sum, c) => sum + Math.max(0, c.endTime - c.startTime),
      0
    );

    const controller = new RecordingController(sessionRepo, audioStore);
    attachRecordingCallbacks(controller, set, get, initialOffsetSec);

    const settings = get().settings;
    try {
      await controller.startRecording(existingSession, {
        noiseSuppression: settings?.noiseSuppression ?? false,
        audioDeviceId: settings?.selectedAudioDeviceId,
        initialChunkIndex,
        initialOffsetSec,
        skipSessionCreate: true,
      });

      set({
        recordingController: controller,
        isRecording: true,
        isPaused: false,
        appendingToSessionId: sessionId,
        dayPatientIndex: 1,
        recordingDurationSec: Math.round(initialOffsetSec),
        currentView: 'recording',
        activeSession: existingSession,
        currentSessionId: sessionId,
        lastSavedAt: Date.now(),
        silenceWarning: false,
        trackDisconnectedWarning: null,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      get().showToast(msg || 'No se pudo acceder al micrófono para anexar audio.', 'warning');
    }
    } finally {
      recordingStartInProgress = false;
    }
  },

  pauseRecording: () => {
    const controller = get().recordingController;
    if (controller) {
      controller.pauseRecording();
      set({ isPaused: true });
    }
  },

  resumeRecording: () => {
    const controller = get().recordingController;
    if (controller) {
      controller.resumeRecording();
      set({ isPaused: false, trackDisconnectedWarning: null });
    }
  },

  nextPatient: async () => {
    const controller = get().recordingController;
    const ws = get().workspace;
    if (
      !controller ||
      !ws ||
      !get().isRecording ||
      get().pendingNextPatientModal ||
      nextPatientInProgress ||
      recordingStopInProgress
    ) {
      return;
    }

    const nextIndex = get().dayPatientIndex + 1;
    const now = new Date();
    const timeStr = now.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
    const sessionId = `session_${Date.now()}`;

    const createdAt = Date.now();
    const newSession: Session = {
      id: sessionId,
      workspaceId: ws.id,
      title: `Consulta #${nextIndex} (${timeStr} hs)`,
      reference: `Paciente #${nextIndex}`,
      status: 'recording',
      durationSec: 0,
      consentGiven: true,
      audioDeleted: false,
      audioFileName: buildRecordingAudioFileName(`paciente_${nextIndex}`, createdAt),
      createdAt,
      updatedAt: createdAt,
    };

    nextPatientInProgress = true;
    try {
      const secBeforeSwitch = get().recordingDurationSec;
      const previousSession = await controller.switchNextPatient(newSession, {
        startPaused: true,
      });
      await flushPendingRecordingQuota(
        Math.max(secBeforeSwitch, previousSession.durationSec),
        get,
        set
      );
      resetQuotaSessionBaseline(0);

      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate([60, 40, 60]);
        } catch {
          // ignore
        }
      }

      set((state) => ({
        dayPatientIndex: nextIndex,
        isPaused: true,
        appendingToSessionId: null,
        activeSession: newSession,
        currentSessionId: sessionId,
        recordingDurationSec: 0,
        lastSavedAt: Date.now(),
        silenceWarning: false,
        pendingNextPatientModal: { sessionId, patientIndex: nextIndex, timeStr },
        localAudioAvailability: {
          ...state.localAudioAvailability,
          [sessionId]: true,
        },
      }));

      await get().loadSessions();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error al cambiar de paciente';
      console.error('Error switching to next patient:', err);
      get().showToast(msg, 'warning');
    } finally {
      nextPatientInProgress = false;
    }
  },

  confirmNextPatientName: async (customName?: string) => {
    const pending = get().pendingNextPatientModal;
    if (!pending) return;

    set({ pendingNextPatientModal: null });

    const trimmed = customName?.trim() || '';
    if (trimmed) {
      const currentActive = get().activeSession;
      const patch = {
        reference: trimmed,
        title: `Consulta ${trimmed} (${pending.timeStr} hs)`,
        audioFileName: buildRecordingAudioFileName(trimmed, currentActive?.createdAt || Date.now()),
      };
      await sessionRepo.update(pending.sessionId, patch);
      if (currentActive && currentActive.id === pending.sessionId) {
        set({ activeSession: { ...currentActive, ...patch } });
      }
      await get().loadSessions();
    }

    get().resumeRecording();
    get().showToast(
      `¡Consulta anterior guardada! Grabando ${trimmed || `Paciente #${pending.patientIndex}`}`,
      'success'
    );
  },

  stopRecording: async () => {
    const controller = get().recordingController;
    if (!controller || recordingStopInProgress) return;
    recordingStopInProgress = true;
    const fallbackId = get().currentSessionId || get().activeSession?.id || null;
    const clearRecordingState = {
      isRecording: false,
      isPaused: false,
      appendingToSessionId: null,
      trackDisconnectedWarning: null,
      recordingController: null,
      pendingNextPatientModal: null,
    } as const;

    try {
      // Primero se detiene el hardware y los timers para congelar la duración;
      // luego se informa a la cuota el total exacto grabado.
      const finishedSession = await controller.stopRecording();
      const finalDurationSec = Math.max(get().recordingDurationSec, finishedSession.durationSec);
      await flushPendingRecordingQuota(finalDurationSec, get, set, { force: true });
      set(clearRecordingState);
      quotaAutoStopInProgress = false;

      await get().loadSessions();
      get().setView('detail', finishedSession.id);

      const groqCfg = readGroqConfig({ force: true });
      if (groqCfg.enabled && groqCfg.consentAccepted) {
        void get().autoResumePendingTranscription(finishedSession.id);
      }
    } catch (err: unknown) {
      // El hardware ya pudo liberarse aunque falle el PATCH remoto: nunca dejar
      // la UI atascada en "Grabando".
      set(clearRecordingState);
      quotaAutoStopInProgress = false;
      const msg = err instanceof Error && err.message.trim() ? err.message : '';
      get().showToast(
        msg
          ? `No se pudo finalizar la grabación: ${msg}`
          : 'No se pudo finalizar la grabación. Se conservó el audio local.',
        'warning'
      );
      await get().loadSessions().catch(() => {});
      if (fallbackId) get().setView('detail', fallbackId);
    } finally {
      recordingStopInProgress = false;
    }
  },

  discardRecording: async () => {
    const controller = get().recordingController;
    const appendingId = get().appendingToSessionId;
    const intakeTarget = get().activeIntakeRecordingTarget;
    if (!controller || recordingStopInProgress) return;
    recordingStopInProgress = true;
    const clearRecordingState = {
      isRecording: false,
      isPaused: false,
      activeIntakeRecordingTarget: null,
      appendingToSessionId: null,
      trackDisconnectedWarning: null,
      recordingController: null,
      pendingNextPatientModal: null,
    } as const;

    try {
      if (appendingId) {
        const finished = await controller.stopRecording();
        await flushPendingRecordingQuota(
          Math.max(get().recordingDurationSec, finished.durationSec),
          get,
          set,
          { force: true }
        );
        set(clearRecordingState);
        quotaAutoStopInProgress = false;
        get().setView('detail', appendingId);
        get().showToast('Anexo detenido', 'info');
        return;
      }

      const durationBeforeDiscard = get().recordingDurationSec;
      await controller.discardRecording();
      await flushPendingRecordingQuota(durationBeforeDiscard, get, set, { force: true });
      set({ ...clearRecordingState, activeSession: null });
      quotaAutoStopInProgress = false;
      get().setView(
        intakeTarget === 'patient'
          ? 'patient-new'
          : intakeTarget === 'provider'
          ? 'provider-new'
          : 'home'
      );
      get().showToast('Grabación descartada', 'info');
    } catch (err: unknown) {
      set({ ...clearRecordingState, ...(appendingId ? {} : { activeSession: null }) });
      quotaAutoStopInProgress = false;
      const msg = err instanceof Error && err.message.trim() ? err.message : '';
      get().showToast(
        msg ? `No se pudo descartar la grabación: ${msg}` : 'No se pudo descartar la grabación.',
        'warning'
      );
      await get().loadSessions().catch(() => {});
      if (appendingId) get().setView('detail', appendingId);
    } finally {
      recordingStopInProgress = false;
    }
  },

  recoverRecording: async (session: Session) => {
    await sessionRepo.update(session.id, { status: 'recorded' });
    set({ unclosedSession: null });
    get().showToast('Grabación recuperada con éxito', 'success');
    get().setView('detail', session.id);
    await get().loadSessions();
    void get().autoResumePendingTranscription(session.id);
  },

  dismissRecovery: async () => {
    const unclosed = get().unclosedSession;
    if (unclosed) {
      await sessionRepo.delete(unclosed.id);
      await audioStore.deleteAudio(unclosed.id);
      set({ unclosedSession: null });
    }
  },

  dismissTranscriptionFallbackNotice: () => {
    set({ transcriptionFallbackNotice: null });
  },

  startTranscription: async (sessionId: string) => {
    const ws = get().workspace;
    if (!ws) return;

    if (get().autoResumeSuppressed) {
      set({ autoResumeSuppressed: false });
    }

    if (get().transcribingSessionId) {
      get().showToast('Ya hay una transcripción en curso.', 'info');
      return;
    }

    const pipeline = new TranscriptionPipeline(
      sessionRepo,
      transcriptRepo,
      audioStore,
      glossaryRepo,
      settingsRepo,
      {
        onCloudUnavailable: (reason) => {
          const detail = (reason || 'el servicio de Groq no está disponible').trim();
          const withPeriod = detail.endsWith('.') ? detail : `${detail}.`;
          set({
            transcriptionFallbackNotice: `No se pudo iniciar la transcripción con Groq: ${withPeriod}`,
          });
        },
        onCloudTooShort: (message) => {
          set({
            transcriptionFallbackNotice: `${message} No se gastó cupo de Groq.`,
          });
        },
      }
    );

    set({
      transcriptionPipeline: pipeline,
      transcribingSessionId: sessionId,
      transcriptionFallbackNotice: null,
      ...(get().currentSessionId === sessionId ? { activeTranscript: [] } : {}),
      transcriptionProgress: {
        sessionId,
        percent: 0,
        currentSegment: 0,
        totalSegments: 1,
        estimatedRemainingSec: 0,
        statusText: 'Preparando audio para Groq...',
        activeBackend: 'groq',
      },
    });

    const wakeLockReason = `transcription_${sessionId}_${Date.now()}`;
    await wakeLockManager.acquire(wakeLockReason);
    try {
      const segments = await pipeline.run(
        sessionId,
        ws.id,
        (prog) => {
          if (get().transcriptionPipeline !== pipeline) return;
          set({ transcriptionProgress: prog });
        },
        (newSegment) => {
          if (get().transcriptionPipeline !== pipeline) return;
          if (get().currentSessionId !== sessionId) return;
          set((state) => {
            const exists = state.activeTranscript.some((s) => s.id === newSegment.id);
            const updated = exists ? state.activeTranscript : [...state.activeTranscript, newSegment];
            return {
              activeTranscript: updated.sort((a, b) => a.start - b.start),
            };
          });
        }
      );

      if (get().transcriptionPipeline !== pipeline) {
        return;
      }

      const isCurrentSession = get().currentSessionId === sessionId;
      set({
        ...(isCurrentSession ? { activeTranscript: segments } : {}),
        transcribingSessionId: null,
        transcriptionProgress: null,
        transcriptionPipeline: null,
      });

      if (isCurrentSession) {
        await get().loadSessionDetail(sessionId);
      }
      await get().loadSessions();
      await get().logActivity(
        'transcribed',
        'session',
        `Transcripción completada con Groq (${segments.length} fragmentos)`,
        sessionId
      );

      const currentSession = await sessionRepo.getById(sessionId);
      const intakeTarget =
        get().activeIntakeRecordingTarget ||
        (currentSession?.intakeTarget === 'patient' || currentSession?.intakeTarget === 'provider'
          ? currentSession.intakeTarget
          : null);

      if (intakeTarget && segments.length > 0) {
        const joinedText = segments.map((s) => s.text).join(' ').trim();
        set({ activeIntakeRecordingTarget: null });
        get().applyTranscriptToIntake(intakeTarget, joinedText, sessionId, {
          discardCapture: true,
        });
      } else {
        set({ activeIntakeRecordingTarget: null });
        get().showToast('Transcripción completada con éxito', 'success');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error en la transcripción';
      console.error('Transcription error:', err);

      if (get().transcriptionPipeline === pipeline) {
        set({
          transcribingSessionId: null,
          transcriptionProgress: null,
          transcriptionPipeline: null,
        });
        if (!msg.includes('cancelada')) {
          await sessionRepo.update(sessionId, { status: 'error', error: msg }).catch(() => {});
        }
        if (get().currentSessionId === sessionId) {
          await get().loadSessionDetail(sessionId);
        }
        await get().loadSessions();
        get().showToast(msg, msg.includes('cancelada') ? 'info' : 'warning');
      }
    } finally {
      await wakeLockManager.release(wakeLockReason);
    }

    void get().autoResumePendingTranscription();
  },

  cancelTranscription: () => {
    const pipeline = get().transcriptionPipeline;
    const sessionId = get().transcribingSessionId;

    if (pipeline || sessionId) {
      set({ autoResumeSuppressed: true });
    }

    if (pipeline) {
      pipeline.cancel();
      set({
        transcribingSessionId: null,
        transcriptionProgress: null,
        transcriptionPipeline: null,
      });
      if (sessionId) {
        sessionRepo.update(sessionId, { status: 'recorded' }).catch(() => {});
      }
      get().showToast('Transcripción detenida', 'info');
    }
  },

  autoResumePendingTranscription: async (preferredSessionId?: string) => {
    const state = get();
    if (state.authRequired || !state.workspace) return;
    if (state.isRecording || state.recordingController) return;
    if (state.transcribingSessionId) return;
    if (state.autoResumeSuppressed) return;

    const groqCfg = readGroqConfig({ force: true });
    if (!groqCfg.enabled || !groqCfg.consentAccepted) return;

    const isEligible = (s: Session) =>
      !s.deletedAt &&
      !s.audioDeleted &&
      (s.status === 'recorded' || s.status === 'transcribing') &&
      state.localAudioAvailability[s.id] === true;

    const nextSession =
      (preferredSessionId
        ? state.sessions.find((s) => s.id === preferredSessionId && isEligible(s))
        : undefined) || state.sessions.find(isEligible);

    if (!nextSession) return;
    await get().startTranscription(nextSession.id);
  },

  updateSessionMeta: async (
    sessionId: string,
    patch: { title?: string; reference?: string; patientId?: string }
  ) => {
    await sessionRepo.update(sessionId, patch);
    const updated = await sessionRepo.getById(sessionId);
    if (updated && get().activeSession?.id === sessionId) {
      set({ activeSession: updated });
    }
    await get().loadSessions();
    get().showToast('Datos de la consulta actualizados', 'success');
  },

  saveClinicalNote: async (sessionId: string, note: ClinicalNote) => {
    const ws = get().workspace;
    const session =
      get().sessions.find((s) => s.id === sessionId) ||
      (get().activeSession?.id === sessionId ? get().activeSession : null);
    if (!ws || !session) {
      get().showToast('No se encontró la consulta para guardar la ficha clínica.', 'warning');
      return;
    }

    const patientName = clinicalNotePatientName(note, session);
    const patientFields = buildPatientFieldsFromClinicalNote(note);
    let patient = findPatientForClinicalNote(note, session, get().patients);
    let createdPatient = false;

    if (patient) {
      if (Object.keys(patientFields).length > 0) {
        await get().updatePatient(patient.id, patientFields);
      }
    } else if (patientName) {
      const created = await get().createPatient({
        ...patientFields,
        fullName: patientName,
        sourceSessionId: sessionId,
      } as PatientDraftInput);
      if (created) {
        patient = created;
        createdPatient = true;
      }
    }

    const linkedPatientId = patient?.id;
    const professional = resolvePractitionerDisplay(
      get().professionals,
      get().activeProfessionalId,
      get().profile
    );

    const savedNote: ClinicalNote = {
      ...note,
      patient: {
        ...(note.patient || { fullName: patientName }),
        fullName: note.patient?.fullName?.trim() || patientName,
        patientId: linkedPatientId,
      },
      professionalName: note.professionalName || professional.name,
      professionalSpecialty: note.professionalSpecialty || professional.specialty,
      professionalLicense: note.professionalLicense || professional.licenseNumber,
      updatedAt: Date.now(),
    };

    await sessionRepo.update(sessionId, {
      clinicalNote: savedNote,
      ...(linkedPatientId ? { patientId: linkedPatientId } : {}),
    });
    const updated = await sessionRepo.getById(sessionId);
    if (updated && get().activeSession?.id === sessionId) {
      set({ activeSession: updated });
    }
    await get().loadSessions();

    if (linkedPatientId) {
      const templateLabel =
        CLINICAL_TEMPLATES.find((t) => t.id === savedNote.templateId)?.label ||
        'Consulta odontológica';
      const procedureLabel =
        (savedNote.procedure || savedNote.diagnosis || templateLabel)
          .trim()
          .split(/[\n.]/)[0]
          .slice(0, 120) || templateLabel;
      const description =
        [
          savedNote.diagnosis ? `Diagnóstico: ${savedNote.diagnosis}` : '',
          savedNote.findings ? `Hallazgos: ${savedNote.findings}` : '',
          savedNote.procedure ? `Procedimiento: ${savedNote.procedure}` : '',
          savedNote.indications ? `Indicaciones: ${savedNote.indications}` : '',
          savedNote.nextVisit ? `Próximo control: ${savedNote.nextVisit}` : '',
        ]
          .filter(Boolean)
          .join('\n') || 'Ficha clínica registrada.';

      const now = Date.now();
      const evolutionPatch: Partial<ClinicalEvolutionEntry> = {
        patientId: linkedPatientId,
        date: savedNote.consultationDate || toLocalIsoDate(),
        toothFdi: savedNote.detectedTeeth.join(', ') || undefined,
        procedure: procedureLabel,
        description,
        highlightColor: 'teal',
        professionalId: get().activeProfessionalId || undefined,
        professionalName: savedNote.professionalName || professional.name,
        sourceSessionId: sessionId,
        updatedAt: now,
      };

      const existingEvolution = get().clinicalEvolutions.find(
        (e) => e.sourceSessionId === sessionId && !e.deletedAt
      );

      if (existingEvolution) {
        await evolutionRepo.update(existingEvolution.id, evolutionPatch);
        set((s) => ({
          clinicalEvolutions: s.clinicalEvolutions.map((e) =>
            e.id === existingEvolution.id ? { ...e, ...evolutionPatch, updatedAt: now } : e
          ),
        }));
      } else {
        const pat = get().patients.find((p) => p.id === linkedPatientId);
        const entry: ClinicalEvolutionEntry = {
          id: `evol_${now}_${Math.random().toString(36).slice(2, 6)}`,
          workspaceId: ws.id,
          patientId: linkedPatientId,
          date: evolutionPatch.date || toLocalIsoDate(),
          toothFdi: evolutionPatch.toothFdi,
          procedure: procedureLabel,
          description,
          highlightColor: 'teal',
          professionalId: evolutionPatch.professionalId,
          professionalName: evolutionPatch.professionalName,
          sourceSessionId: sessionId,
          authorUserId: get().authUserId || undefined,
          authorWorkspaceId: ws.id,
          createdAt: now,
          updatedAt: now,
        };
        await evolutionRepo.create(entry);
        set((s) => ({ clinicalEvolutions: [entry, ...s.clinicalEvolutions] }));
        await get().logActivity(
          'created',
          'evolution',
          `Evolución clínica: ${procedureLabel}${pat ? ` · ${pat.fullName}` : ''}`,
          entry.id
        );
      }
    }

    const message = createdPatient
      ? `Ficha guardada y paciente ${patient?.fullName} creado`
      : linkedPatientId
      ? 'Ficha clínica guardada y vinculada al paciente'
      : 'Ficha clínica guardada';
    get().showToast(message, 'success');
  },

  updateSegmentText: async (segmentId: string, newText: string) => {
    await transcriptRepo.updateSegment(segmentId, newText);
    const active = get().activeTranscript.map((s) =>
      s.id === segmentId ? { ...s, text: newText, edited: true } : s
    );
    set({ activeTranscript: active });
  },

  updateSegmentSpeaker: async (segmentId: string, speaker: string | undefined) => {
    await transcriptRepo.updateSegmentSpeaker(segmentId, speaker);
    const active = get().activeTranscript.map((s) =>
      s.id === segmentId ? { ...s, speaker } : s
    );
    set({ activeTranscript: active });
  },

  deleteSession: async (sessionId: string) => {
    await audioStore.deleteAudio(sessionId);
    await transcriptRepo.deleteBySessionId(sessionId);
    await sessionRepo.delete(sessionId);
    if (get().currentSessionId === sessionId) {
      set({ activeSession: null, activeTranscript: [], currentSessionId: null });
      get().setView('home');
    }
    await get().loadSessions();
    get().showToast('Consulta y datos asociados eliminados', 'info');
  },

  deleteAudioForSession: async (sessionId: string) => {
    await audioStore.deleteAudio(sessionId);
    await sessionRepo.update(sessionId, { audioDeleted: true });
    set((state) => ({
      localAudioAvailability: {
        ...state.localAudioAvailability,
        [sessionId]: false,
      },
      ...(state.activeSession?.id === sessionId
        ? { activeSession: { ...state.activeSession, audioDeleted: true } }
        : {}),
    }));
    await get().loadSessions();
    get().showToast('Audio liberado para ahorrar memoria. Transcripción intacta.', 'success');
  },

  clearTranscribedAudioAll: async () => {
    const sessions = get().sessions.filter((s) => s.status === 'completed' && !s.audioDeleted);
    const ids = sessions.map((s) => s.id);
    await audioStore.deleteAllTranscribedAudio(ids);
    await Promise.all(ids.map((id) => sessionRepo.update(id, { audioDeleted: true })));
    set((state) => {
      const nextAvail = { ...state.localAudioAvailability };
      for (const id of ids) nextAvail[id] = false;
      return { localAudioAvailability: nextAvail };
    });
    await get().loadSessions();
    get().showToast(`Audio de ${ids.length} consultas liberado.`, 'success');
  },

  clearAllLocalAudio: async () => {
    const sessions = get().sessions;
    await audioStore.clearAll();
    set({ localAudioAvailability: {} });
    await Promise.all(
      sessions.filter((s) => !s.audioDeleted).map((s) => sessionRepo.update(s.id, { audioDeleted: true }))
    );
    await get().loadSessions();
    get().showToast(
      'Todos los audios en memoria fueron eliminados. Tus fichas clínicas en Cloudflare D1 siguen intactas.',
      'info'
    );
  },

  updateSettings: async (patch: Partial<AppSettings>) => {
    const ws = get().workspace;
    if (!ws) return;
    await settingsRepo.update(ws.id, patch);
    const updated = await settingsRepo.get(ws.id);
    if (patch.theme) {
      applyThemeClass(patch.theme);
    }
    set({ settings: updated });
    const hasNonThemeChanges = Object.keys(patch).some((key) => key !== 'theme');
    if (hasNonThemeChanges) {
      get().showToast('Ajustes guardados', 'success');
    }
  },

  addGlossaryEntry: async (incorrect: string, correct: string) => {
    const ws = get().workspace;
    if (!ws) return;
    const entry: GlossaryEntry = {
      id: `glossary_${Date.now()}`,
      workspaceId: ws.id,
      incorrect: incorrect.trim(),
      correct: correct.trim(),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await glossaryRepo.add(entry);
    const updated = await glossaryRepo.getAll(ws.id);
    set({ glossary: updated });
  },

  removeGlossaryEntry: async (id: string) => {
    const ws = get().workspace;
    if (!ws) return;
    await glossaryRepo.remove(id);
    const updated = await glossaryRepo.getAll(ws.id);
    set({ glossary: updated });
  },

  exportGlossaryBackup: () => exportGlossaryJson(get().glossary),

  importGlossaryBackup: async (jsonText: string) => {
    const ws = get().workspace;
    if (!ws) return;
    const added = await importGlossaryJson(jsonText, ws.id);
    const updatedGlossary = await glossaryRepo.getAll(ws.id);
    set({ glossary: updatedGlossary });
    get().showToast(
      added > 0
        ? `Se agregaron ${added} términos nuevos al glosario`
        : 'El glosario ya contenía todos esos términos',
      'success'
    );
  },

  exportFullClinicBackup: async () => {
    const state = get();
    const ws = state.workspace;
    if (!ws || state.exportingFullBackup) return false;
    set({ exportingFullBackup: true });
    try {
      const cached = backupZipCache?.workspaceId === ws.id ? backupZipCache : null;
      const [loadedSessions, transcriptFetch, workspaceFiles] = await Promise.all([
        state.sessions.length > 0
          ? Promise.resolve(state.sessions)
          : sessionRepo.getAll(ws.id).catch(() => []),
        fetchAllWorkspaceTranscripts(cached?.transcriptEtag),
        patientFileStore.getAll(ws.id).catch(() => []),
      ]);

      if (transcriptFetch.notModified && !cached) {
        throw new Error(
          'La copia local del respaldo expiró. Volvé a intentar para descargar los datos completos.'
        );
      }

      const practitioner = resolvePractitionerDisplay(
        state.professionals,
        state.activeProfessionalId,
        state.profile
      );

      const patientNameById = new Map(state.patients.map((p) => [p.id, p.fullName]));
      const baseAttachments: ClinicBackupAttachment[] = workspaceFiles.map((file) => ({
        id: file.id,
        patientId: file.patientId,
        patientName: patientNameById.get(file.patientId),
        name: file.name,
        category: file.category,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
        capturedAt: file.capturedAt,
        notes: file.notes,
        uploadedBy: file.uploadedBy,
        sha256: file.sha256,
      }));

      const backupInput: Omit<ClinicBackupInput, 'exportedAt'> = {
        workspace: ws,
        practitionerName: practitioner.name,
        patients: state.patients,
        clinicalEvolutions: state.clinicalEvolutions,
        odontograms: state.odontograms,
        periodontograms: state.periodontograms,
        treatmentPlans: state.treatmentPlans,
        treatmentCatalog: state.treatmentCatalog,
        financialTransactions: state.financialTransactions,
        referralCommissions: state.referralCommissions,
        appointments: state.appointments,
        providers: state.providers,
        labOrders: state.labOrders,
        sessions: loadedSessions,
        professionals: state.professionals,
        glossary: state.glossary,
        settings: state.settings,
        patientFiles: baseAttachments,
      };
      const fingerprint = await computeBackupFingerprint(backupInput);
      const transcriptSegments = transcriptFetch.notModified
        ? cached?.transcriptSegments ?? []
        : transcriptFetch.segments;

      // Sin cambios locales ni remotos: se devuelve exactamente el mismo ZIP
      // sin volver a armar el archivo ni leer las transcripciones completas.
      if (cached && transcriptFetch.notModified && cached.fingerprint === fingerprint) {
        downloadBlob(cached.filename, cached.blob);
        const generatedLabel = new Date(cached.generatedAt).toLocaleTimeString('es-UY', {
          hour: '2-digit',
          minute: '2-digit',
        });
        get().showToast(
          `Sin cambios desde el último respaldo: se descargó el mismo ZIP generado a las ${generatedLabel}.`,
          'info'
        );
        return true;
      }

      // Solo se descargan los binarios si hace falta regenerar el ZIP.
      const hydratedAttachments = baseAttachments.slice();
      if (workspaceFiles.length > 0) {
        let cursor = 0;
        const workers = Array.from(
          { length: Math.min(3, workspaceFiles.length) },
          async () => {
            while (cursor < workspaceFiles.length) {
              const index = cursor;
              cursor += 1;
              const file = workspaceFiles[index];
              try {
                const content = await fetchCloudflarePatientFileBytes(file.dataUrl);
                hydratedAttachments[index] = { ...baseAttachments[index], content };
              } catch {
                hydratedAttachments[index] = {
                  ...baseAttachments[index],
                  contentUnavailable: true,
                };
              }
            }
          }
        );
        await Promise.all(workers);
      }

      const exportedAt = new Date();
      const { filename, blob, bytes, summary } = buildClinicBackupZip({
        ...backupInput,
        patientFiles: hydratedAttachments,
        transcriptSegments,
        exportedAt,
      });
      const hasUnavailableAttachments = hydratedAttachments.some((item) => item.contentUnavailable);

      downloadBlob(filename, blob);
      if (bytes.byteLength <= BACKUP_ZIP_CACHE_MAX_BYTES && !hasUnavailableAttachments) {
        backupZipCache = {
          workspaceId: ws.id,
          fingerprint,
          filename,
          blob,
          summary,
          transcriptSegments,
          transcriptEtag: transcriptFetch.etag,
          generatedAt: exportedAt.getTime(),
          bytes: bytes.byteLength,
        };
      } else {
        // Respaldos muy grandes o incompletos (algún adjunto no disponible):
        // no se retienen en caché para poder reintentar la descarga faltante.
        backupZipCache = null;
      }

      void get().logActivity(
        'exported',
        'system',
        `Respaldo completo descargado (${summary.patientsCount} fichas, ${summary.evolutionsCount} evoluciones, ${summary.transactionsCount} movimientos)`
      );
      get().showToast(
        summary.attachmentsCount > 0
          ? `Respaldo completo descargado (${summary.fileCount} archivos en .zip, ${summary.attachmentsIncludedCount} de ${summary.attachmentsCount} adjuntos clínicos incluidos${summary.attachmentsUnavailableCount > 0 ? `; ${summary.attachmentsUnavailableCount} no disponibles` : ''}).`
          : `Respaldo completo descargado (${summary.fileCount} archivos ordenados en .zip)`,
        'success'
      );
      return true;
    } catch (err: unknown) {
      if (err instanceof CloudflareApiError && err.status === 429) {
        const waitSeconds =
          err.retryAfterSeconds && err.retryAfterSeconds > 0
            ? err.retryAfterSeconds
            : 60;
        const waitLabel =
          waitSeconds >= 60
            ? `${Math.ceil(waitSeconds / 60)} minuto${Math.ceil(waitSeconds / 60) === 1 ? '' : 's'}`
            : `${waitSeconds} segundos`;
        get().showToast(
          `Para proteger la base de datos, esperá ${waitLabel} antes de generar otro respaldo completo. Si no hubo cambios, podés reutilizar el último ZIP.`,
          'warning'
        );
        return false;
      }
      const msg =
        err instanceof Error ? err.message : 'No se pudo generar el respaldo completo.';
      get().showToast(msg, 'warning');
      return false;
    } finally {
      set({ exportingFullBackup: false });
    }
  },

  showToast: (text: string, type: 'info' | 'success' | 'warning' = 'info') => {
    set({ toastMessage: { text, type } });
    setTimeout(() => {
      set({ toastMessage: null });
    }, 4000);
  },

  closeOnboarding: () => {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('escriba_onboarding_done', 'true');
    }
    set({ showOnboarding: false });
  },

  selectPatient: (patientId: string | null) => {
    if (!patientId) {
      set({
        selectedPatientId: null,
        selectedPatientSubView: 'overview',
        moduleQuery: {},
        patientFiles: [],
        patientFilesCloudError: null,
        patientFilesLoading: false,
      });
      return;
    }
    set({
      selectedPatientId: patientId,
      selectedPatientSubView: 'overview',
      moduleQuery: {},
      patientFiles: [],
      patientFilesCloudError: null,
    });
    void get().loadPatientFiles(patientId);
  },

  startEditPatient: (patientId: string) => {
    set({ editingPatientId: patientId, voiceIntakeDraft: null, currentView: 'patient-new' });
  },

  createPatient: async (input: PatientDraftInput) => {
    const ws = get().workspace;
    if (!ws) return null;
    const now = Date.now();
    const patient: Patient = {
      ...input,
      id: `pat_${now}_${Math.random().toString(36).slice(2, 6)}`,
      workspaceId: ws.id,
      fullName: input.fullName.trim(),
      createdAt: now,
      updatedAt: now,
    };
    await patientRepo.create(patient);
    set((s) =>
      withPatientIndexes(s, {
        patients: [patient, ...s.patients],
        voiceIntakeDraft: null,
        selectedPatientId: patient.id,
        patientFiles: [],
        patientFilesCloudError: null,
      })
    );
    await get().logActivity(
      'created',
      'patient',
      `Nuevo paciente registrado: ${patient.fullName}`,
      patient.id,
      patient.dni ? `DNI: ${patient.dni}` : undefined
    );
    get().showToast(`Paciente ${patient.fullName} guardado`, 'success');
    return patient;
  },

  updatePatient: async (id: string, patch: Partial<PatientDraftInput>) => {
    const ws = get().workspace;
    const target = get().patients.find((p) => p.id === id);
    if (target && ws && target.workspaceId !== ws.id) {
      get().showToast(
        'La ficha base pertenece al colega que derivó al paciente y no puede modificarse.',
        'warning'
      );
      return;
    }
    const now = Date.now();
    await patientRepo.update(id, patch);
    const normalizedPatch: Partial<PatientDraftInput> = {
      ...patch,
      ...(patch.fullName !== undefined ? { fullName: patch.fullName.trim() } : {}),
    };
    set((s) =>
      withPatientIndexes(s, {
        patients: s.patients.map((p) =>
          p.id === id ? { ...p, ...normalizedPatch, updatedAt: now } : p
        ),
        editingPatientId: null,
        voiceIntakeDraft: null,
      })
    );
    await get().logActivity(
      'updated',
      'patient',
      `Ficha de paciente actualizada${patch.fullName ? `: ${patch.fullName}` : ''}`,
      id
    );
    get().showToast('Datos del paciente actualizados', 'success');
  },

  deletePatient: async (id: string) => {
    const ws = get().workspace;
    const target = get().patients.find((p) => p.id === id);
    if (target && ws && target.workspaceId !== ws.id) {
      get().showToast(
        'Esta ficha es compartida por otro colega. Usá "Desvincular" para quitarla de tu consultorio.',
        'warning'
      );
      return;
    }
    await patientRepo.delete(id);
    set((s) => {
      const isSelected = s.selectedPatientId === id;
      return withPatientIndexes(s, {
        patients: s.patients.filter((p) => p.id !== id),
        ...(isSelected
          ? {
              selectedPatientId: null,
              patientFiles: [],
              patientFilesCloudError: null,
              patientFilesLoading: false,
            }
          : {}),
      });
    });
    await get().logActivity(
      'deleted',
      'patient',
      `Paciente eliminado: ${target?.fullName || id}`,
      id
    );
    get().showToast('Paciente eliminado', 'info');
  },

  deletePatientsBulk: async (ids: string[]) => {
    if (ids.length === 0) return;
    const wsId = get().workspace?.id;
    const ownIds = ids.filter((id) => {
      const p = get().patients.find((item) => item.id === id);
      return !wsId || !p || p.workspaceId === wsId;
    });
    if (ownIds.length === 0) {
      get().showToast(
        'Los pacientes compartidos por otro colega no se eliminan; podés desvincularlos desde su ficha.',
        'warning'
      );
      return;
    }
    await Promise.all(ownIds.map((id) => patientRepo.delete(id)));
    const idSet = new Set(ownIds);
    set((s) => {
      const clearedSelected = Boolean(s.selectedPatientId && idSet.has(s.selectedPatientId));
      return withPatientIndexes(s, {
        patients: s.patients.filter((p) => !idSet.has(p.id)),
        selectedPatientId: clearedSelected ? null : s.selectedPatientId,
        ...(clearedSelected
          ? { patientFiles: [], patientFilesCloudError: null, patientFilesLoading: false }
          : {}),
      });
    });
    await get().logActivity(
      'deleted',
      'patient',
      `Se eliminaron ${ids.length} pacientes seleccionados`
    );
    get().showToast(
      ids.length === 1 ? 'Paciente eliminado' : `${ids.length} pacientes eliminados`,
      'info'
    );
  },

  startEditProvider: (providerId: string) => {
    set({ editingProviderId: providerId, voiceIntakeDraft: null, currentView: 'provider-new' });
  },

  createProvider: async (input: ProviderDraftInput) => {
    const ws = get().workspace;
    if (!ws) return null;
    const now = Date.now();
    const provider: Provider = {
      ...input,
      id: `prov_${now}_${Math.random().toString(36).slice(2, 6)}`,
      workspaceId: ws.id,
      name: input.name.trim(),
      createdAt: now,
      updatedAt: now,
    };
    await providerRepo.create(provider);
    set((s) => ({
      providers: [provider, ...s.providers],
      voiceIntakeDraft: null,
    }));
    await get().logActivity(
      'created',
      'provider',
      `Nuevo proveedor registrado: ${provider.name}`,
      provider.id,
      provider.category
    );
    get().showToast(`Proveedor ${provider.name} guardado`, 'success');
    return provider;
  },

  updateProvider: async (id: string, patch: Partial<ProviderDraftInput>) => {
    const now = Date.now();
    await providerRepo.update(id, patch);
    set((s) => ({
      providers: s.providers.map((pr) =>
        pr.id === id
          ? {
              ...pr,
              ...patch,
              ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
              updatedAt: now,
            }
          : pr
      ),
      editingProviderId: null,
      voiceIntakeDraft: null,
    }));
    await get().logActivity(
      'updated',
      'provider',
      `Proveedor actualizado${patch.name ? `: ${patch.name}` : ''}`,
      id
    );
    get().showToast('Datos del proveedor actualizados', 'success');
  },

  deleteProvider: async (id: string) => {
    const target = get().providers.find((p) => p.id === id);
    await providerRepo.delete(id);
    set((s) => ({
      providers: s.providers.filter((pr) => pr.id !== id),
    }));
    await get().logActivity(
      'deleted',
      'provider',
      `Proveedor eliminado: ${target?.name || id}`,
      id
    );
    get().showToast('Proveedor eliminado', 'info');
  },

  deleteProvidersBulk: async (ids: string[]) => {
    if (ids.length === 0) return;
    await Promise.all(ids.map((id) => providerRepo.delete(id)));
    const idSet = new Set(ids);
    set((s) => ({
      providers: s.providers.filter((p) => !idSet.has(p.id)),
    }));
    await get().logActivity(
      'deleted',
      'provider',
      `Se eliminaron ${ids.length} proveedores seleccionados`
    );
    get().showToast(
      ids.length === 1 ? 'Proveedor eliminado' : `${ids.length} proveedores eliminados`,
      'info'
    );
  },

  createAppointment: async (input: AppointmentDraftInput) => {
    const ws = get().workspace;
    if (!ws) return null;
    const now = Date.now();
    const activeProf =
      get().professionals.find((p) => p.id === get().activeProfessionalId) ||
      get().professionals.find((p) => p.role === 'owner') ||
      get().professionals[0];
    const appointment: Appointment = {
      ...input,
      id: `appt_${now}_${Math.random().toString(36).slice(2, 6)}`,
      workspaceId: ws.id,
      professionalId: input.professionalId ?? activeProf?.id,
      professionalName: input.professionalName ?? activeProf?.fullName ?? get().profile?.fullName,
      createdAt: now,
      updatedAt: now,
    };
    await appointmentRepo.create(appointment);
    set((s) =>
      withPatientIndexes(s, {
        appointments: [appointment, ...s.appointments],
      })
    );
    await get().logActivity(
      'created',
      'appointment',
      `Turno agendado: ${appointment.patientName} (${appointment.date} ${appointment.startTime})`,
      appointment.id,
      appointment.procedure
    );
    get().showToast('Turno agendado correctamente', 'success');
    await autoSyncAppointmentToGoogle(appointment.id);
    return get().appointments.find((a) => a.id === appointment.id) ?? appointment;
  },

  updateAppointment: async (id: string, patch: Partial<AppointmentDraftInput>) => {
    const now = Date.now();
    await appointmentRepo.update(id, patch);
    set((s) =>
      withPatientIndexes(s, {
        appointments: s.appointments.map((a) =>
          a.id === id ? { ...a, ...patch, updatedAt: now } : a
        ),
      })
    );
    await get().logActivity('updated', 'appointment', 'Turno modificado en agenda', id);
    get().showToast('Turno actualizado', 'success');
    const updated = get().appointments.find((a) => a.id === id);
    if (updated?.googleEventId) {
      await autoSyncAppointmentToGoogle(id);
    }
  },

  updateAppointmentStatus: async (id: string, status: AppointmentStatus) => {
    const now = Date.now();
    const target = get().appointments.find((a) => a.id === id);
    await appointmentRepo.update(id, { status });
    set((s) =>
      withPatientIndexes(s, {
        appointments: s.appointments.map((a) =>
          a.id === id ? { ...a, status, updatedAt: now } : a
        ),
      })
    );
    await get().logActivity(
      'status_changed',
      'appointment',
      `Turno de ${target?.patientName || 'paciente'} marcado como ${status}`,
      id
    );
    const updated = get().appointments.find((a) => a.id === id);
    if (updated?.googleEventId) {
      await autoSyncAppointmentToGoogle(id);
    }
  },

  deleteAppointment: async (id: string) => {
    const target = get().appointments.find((a) => a.id === id);
    if (target?.googleEventId) {
      const connected = await ensureGoogleCalendarStatus();
      if (connected) {
        await get().removeAppointmentFromGoogleCalendar(id, { silent: true });
      }
    }
    await appointmentRepo.delete(id);
    set((s) =>
      withPatientIndexes(s, {
        appointments: s.appointments.filter((a) => a.id !== id),
      })
    );
    await get().logActivity(
      'deleted',
      'appointment',
      `Turno eliminado: ${target?.patientName || id}`,
      id
    );
    get().showToast('Turno eliminado', 'info');
  },

  initGoogleCalendarListener: () => {
    let cancelled = false;
    set({ googleCalendarStatusLoaded: false });
    void (async () => {
      try {
        const status = await fetchGoogleCalendarStatus();
        if (cancelled) return;
        set({
          googleCalendarAvailable: status.available,
          googleCalendarConnected: status.connected,
          googleCalendarUserEmail: status.connected ? status.email : null,
          googleCalendarStatusLoaded: true,
          ...(status.connected ? {} : { googleCalendarEvents: [] }),
        });
        if (status.available && status.connected) {
          await get().refreshGoogleCalendarEvents();
        }
      } catch {
        if (cancelled) return;
        set({
          googleCalendarAvailable: false,
          googleCalendarConnected: false,
          googleCalendarUserEmail: null,
          googleCalendarStatusLoaded: true,
          googleCalendarEvents: [],
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  },

  connectGoogleCalendar: async () => {
    try {
      const result = await connectGoogleCalendarPopup();
      if (result.status === 'redirecting') return false;
      if (result.status === 'cancelled') {
        get().showToast('Conexión con Google Calendar cancelada.', 'info');
        return false;
      }
      if (result.status === 'error') {
        get().showToast(result.message, 'warning');
        return false;
      }
      set({
        googleCalendarAvailable: true,
        googleCalendarConnected: true,
        googleCalendarStatusLoaded: true,
        googleCalendarUserEmail: result.email || 'Cuenta Google',
      });
      await get().refreshGoogleCalendarEvents();
      get().showToast(
        `Google Calendar conectado (${result.email || 'cuenta Google'})`,
        'success'
      );
      return true;
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'No se pudo conectar con Google Calendar.';
      get().showToast(msg, 'warning');
      return false;
    }
  },

  disconnectGoogleCalendar: async () => {
    try {
      await disconnectGoogleCalendarConnection();
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'No se pudo desconectar Google Calendar.';
      get().showToast(msg, 'warning');
      return;
    }
    set({
      googleCalendarConnected: false,
      googleCalendarUserEmail: null,
      googleCalendarEvents: [],
    });
    get().showToast('Cuenta de Google Calendar desconectada', 'info');
  },

  refreshGoogleCalendarEvents: async (centerDate?: string) => {
    set({ googleCalendarLoading: true });
    try {
      const token = await getGoogleCalendarAccessToken();
      if (!token) {
        set({
          googleCalendarConnected: false,
          googleCalendarUserEmail: null,
          googleCalendarEvents: [],
          googleCalendarLoading: false,
        });
        return;
      }
      const base = centerDate ? new Date(`${centerDate}T12:00:00`) : new Date();
      const validBase = Number.isNaN(base.getTime()) ? new Date() : base;
      const start = new Date(validBase);
      start.setDate(start.getDate() - 14);
      start.setHours(0, 0, 0, 0);
      const end = new Date(validBase);
      end.setDate(end.getDate() + 45);
      end.setHours(23, 59, 59, 999);

      const events = await listGoogleCalendarEvents(token, start.toISOString(), end.toISOString());
      set({ googleCalendarEvents: events, googleCalendarLoading: false });
    } catch (err: unknown) {
      set({ googleCalendarLoading: false });
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'No se pudieron leer eventos de Google Calendar.';
      const status = err && typeof err === 'object' ? (err as { status?: number }).status : undefined;
      const code = err && typeof err === 'object' ? (err as { code?: string }).code : undefined;
      if (code === 'GOOGLE_REAUTH_REQUIRED' || status === 404) {
        set({
          googleCalendarConnected: false,
          googleCalendarUserEmail: null,
          googleCalendarEvents: [],
        });
      }
      get().showToast(msg, 'warning');
    }
  },

  pushAppointmentToGoogleCalendar: async (
    appointmentId: string,
    options?: { silent?: boolean }
  ) => {
    const appt = get().appointments.find((a) => a.id === appointmentId && !a.deletedAt);
    if (!appt) return false;
    const silent = Boolean(options?.silent);
    set({ googleCalendarSyncing: true });
    try {
      const token = await getGoogleCalendarAccessToken();
      if (!token) throw new Error('Conectá tu cuenta de Google Calendar primero.');
      const result = await upsertAppointmentToGoogleCalendar(token, appt);
      await appointmentRepo.update(appt.id, {
        googleEventId: result.googleEventId,
        googleSyncedAt: result.syncedAt,
      });
      set((s) => ({
        googleCalendarSyncing: false,
        appointments: s.appointments.map((a) =>
          a.id === appt.id
            ? {
                ...a,
                googleEventId: result.googleEventId,
                googleSyncedAt: result.syncedAt,
                updatedAt: result.syncedAt,
              }
            : a
        ),
      }));
      if (!silent) {
        await get().refreshGoogleCalendarEvents(appt.date);
        get().showToast(
          appt.googleEventId
            ? 'Turno actualizado en Google Calendar'
            : 'Turno guardado en Google Calendar',
          'success'
        );
      }
      return true;
    } catch (err: unknown) {
      set({ googleCalendarSyncing: false });
      const code = err && typeof err === 'object' ? (err as { code?: string }).code : undefined;
      if (code === 'GOOGLE_REAUTH_REQUIRED') {
        set({ googleCalendarConnected: false, googleCalendarEvents: [] });
      }
      const msg =
        err instanceof Error ? err.message : 'Error al sincronizar con Google Calendar.';
      get().showToast(msg, 'warning');
      return false;
    }
  },

  syncPendingAppointmentsToGoogleCalendar: async (appointmentIds: string[]) => {
    if (appointmentIds.length === 0) return 0;
    set({ googleCalendarSyncing: true });
    let synced = 0;
    const updatedMap = new Map<string, { googleEventId: string; googleSyncedAt: number }>();
    try {
      const token = await getGoogleCalendarAccessToken();
      if (!token) throw new Error('Conectá tu cuenta de Google Calendar primero.');
      for (const id of appointmentIds) {
        const appt = get().appointments.find((a) => a.id === id && !a.deletedAt);
        if (!appt) continue;
        const result = await upsertAppointmentToGoogleCalendar(token, appt);
        await appointmentRepo.update(appt.id, {
          googleEventId: result.googleEventId,
          googleSyncedAt: result.syncedAt,
        });
        updatedMap.set(appt.id, {
          googleEventId: result.googleEventId,
          googleSyncedAt: result.syncedAt,
        });
        synced += 1;
      }
      if (updatedMap.size > 0) {
        set((s) => ({
          appointments: s.appointments.map((a) => {
            const upd = updatedMap.get(a.id);
            return upd
              ? {
                  ...a,
                  googleEventId: upd.googleEventId,
                  googleSyncedAt: upd.googleSyncedAt,
                  updatedAt: upd.googleSyncedAt,
                }
              : a;
          }),
        }));
      }
      await get().refreshGoogleCalendarEvents();
      get().showToast(
        `${synced} ${synced === 1 ? 'turno sincronizado' : 'turnos sincronizados'} con Google Calendar`,
        'success'
      );
      return synced;
    } catch (err: unknown) {
      const code = err && typeof err === 'object' ? (err as { code?: string }).code : undefined;
      if (code === 'GOOGLE_REAUTH_REQUIRED') {
        set({ googleCalendarConnected: false, googleCalendarEvents: [] });
      }
      const msg =
        err instanceof Error ? err.message : 'Error sincronizando turnos con Google Calendar.';
      get().showToast(msg, 'warning');
      return synced;
    } finally {
      set({ googleCalendarSyncing: false });
    }
  },

  removeAppointmentFromGoogleCalendar: async (
    appointmentId: string,
    options?: { silent?: boolean }
  ) => {
    const appt = get().appointments.find((a) => a.id === appointmentId);
    if (!appt?.googleEventId) return false;
    const silent = Boolean(options?.silent);
    set({ googleCalendarSyncing: true });
    try {
      const token = await getGoogleCalendarAccessToken();
      if (!token) throw new Error('Conectá tu cuenta de Google Calendar primero.');
      await deleteGoogleCalendarEvent(token, appt.googleEventId);
      await appointmentRepo.update(appt.id, {
        googleEventId: null,
        googleSyncedAt: null,
      });
      set((s) => ({
        googleCalendarSyncing: false,
        appointments: s.appointments.map((a) =>
          a.id === appt.id
            ? { ...a, googleEventId: undefined, googleSyncedAt: undefined, updatedAt: Date.now() }
            : a
        ),
      }));
      if (!silent) {
        await get().refreshGoogleCalendarEvents(appt.date);
        get().showToast('Evento quitado de Google Calendar', 'info');
      }
      return true;
    } catch (err: unknown) {
      set({ googleCalendarSyncing: false });
      const code = err && typeof err === 'object' ? (err as { code?: string }).code : undefined;
      if (code === 'GOOGLE_REAUTH_REQUIRED') {
        set({ googleCalendarConnected: false, googleCalendarEvents: [] });
      }
      const msg =
        err instanceof Error ? err.message : 'No se pudo quitar el evento de Google Calendar.';
      get().showToast(msg, 'warning');
      return false;
    }
  },

  regenerateCalendarFeedToken: async () => {
    const ws = get().workspace;
    if (!ws) return null;
    const nextToken = generateCalendarFeedToken();
    await get().updateSettings({ calendarFeedToken: nextToken });
    get().showToast(
      'Enlace privado de Apple Calendar regenerado. El enlace anterior quedó revocado.',
      'success'
    );
    return nextToken;
  },

  captureAppointmentFromTranscript: async (transcriptText, options = {}) => {
    const ws = get().workspace;
    if (!ws) return null;

    const extracted = extractAppointmentFromTranscript(
      transcriptText,
      options.referenceDate || new Date()
    );
    if (!extracted) {
      if (!options.silentIfNone) {
        get().showToast(
          'No se detectó ninguna fecha u horario de próximo turno en el texto.',
          'info'
        );
      }
      return null;
    }

    const extractedPatient = extractPatientFromTranscript(transcriptText);
    const resolvedName =
      options.patientName?.trim() ||
      extractedPatient.fullName?.trim() ||
      'Paciente de consulta';

    const matchedPatient = options.patientId
      ? get().patients.find((p) => p.id === options.patientId)
      : get().patients.find(
          (p) => p.fullName.trim().toLowerCase() === resolvedName.toLowerCase()
        );

    const activeProf =
      get().professionals.find((p) => p.id === get().activeProfessionalId) ||
      get().professionals.find((p) => p.role === 'owner') ||
      get().professionals[0];

    const duplicate = get().appointments.find(
      (a) =>
        !a.deletedAt &&
        a.status !== 'cancelled' &&
        a.date === extracted.date &&
        a.startTime === extracted.startTime &&
        a.patientName.toLowerCase() === (matchedPatient?.fullName || resolvedName).toLowerCase()
    );
    if (duplicate) {
      if (!options.silentIfNone) {
        get().showToast(
          `Ya existe un turno agendado para ${matchedPatient?.fullName || resolvedName} el ${extracted.date} a las ${extracted.startTime} hs.`,
          'info'
        );
      }
      return duplicate;
    }

    const now = Date.now();
    const appointment: Appointment = {
      id: `appt_${now}_${Math.random().toString(36).slice(2, 6)}`,
      workspaceId: ws.id,
      patientId: matchedPatient?.id || options.patientId,
      patientName: matchedPatient?.fullName || resolvedName,
      professionalId: activeProf?.id,
      professionalName: activeProf?.fullName || get().profile?.fullName,
      date: extracted.date,
      startTime: extracted.startTime,
      durationMin: extracted.durationMin,
      procedure: extracted.procedure,
      status: 'pending',
      notes: `Captado de conversación ("${extracted.matchedText}")`,
      sourceSessionId: options.sessionId,
      autoCaptured: true,
      createdAt: now,
      updatedAt: now,
    };

    await appointmentRepo.create(appointment);
    set((s) =>
      withPatientIndexes(s, {
        appointments: [appointment, ...s.appointments],
        selectedAgendaDate: appointment.date,
      })
    );
    await get().logActivity(
      'created',
      'appointment',
      `Turno captado por voz: ${appointment.patientName} (${appointment.date} ${appointment.startTime})`,
      appointment.id,
      appointment.procedure
    );

    if (!options.silentIfNone) {
      get().showToast(
        `Turno agregado a Agenda: ${appointment.date} · ${appointment.startTime} hs`,
        'success'
      );
    }
    await autoSyncAppointmentToGoogle(appointment.id);
    return get().appointments.find((a) => a.id === appointment.id) ?? appointment;
  },

  logActivity: async (
    actionType: ActivityActionType,
    entityType: ActivityEntityType,
    summary: string,
    entityId?: string,
    details?: string
  ) => {
    const ws = get().workspace;
    if (!ws) return;
    const entry: ActivityLogEntry = {
      id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      workspaceId: ws.id,
      actionType,
      entityType,
      entityId,
      summary,
      details,
      createdAt: Date.now(),
    };
    await activityRepo.add(entry);
    set((s) => ({
      activityLogs: [entry, ...s.activityLogs].slice(0, 200),
    }));
  },

  clearActivityLogs: async () => {
    const ws = get().workspace;
    if (!ws) return;
    await activityRepo.clearAll(ws.id);
    set({ activityLogs: [] });
    get().showToast('Historial de actividad limpiado', 'info');
  },

  setActiveProfessional: (id: string | null) => {
    set({ activeProfessionalId: id });
  },

  canAccessFinance: () => true,

  updatePersonalPractitioner: async (patch) => {
    const ws = get().workspace;
    if (!ws) return;
    const now = Date.now();
    const cleanName = patch.fullName.trim() || 'Odontólogo Titular';
    const existing =
      get().professionals.find((p) => p.id === get().activeProfessionalId) ||
      get().professionals.find((p) => p.role === 'owner') ||
      get().professionals[0];

    if (existing) {
      const updatePatch: Partial<ClinicProfessionalDraftInput> = {
        fullName: cleanName,
        specialty: patch.specialty?.trim() || undefined,
        licenseNumber: patch.licenseNumber?.trim() || undefined,
      };
      await professionalRepo.update(existing.id, updatePatch);
      set((s) => ({
        professionals: s.professionals.map((p) =>
          p.id === existing.id ? { ...p, ...updatePatch, updatedAt: now } : p
        ),
        activeProfessionalId: existing.id,
        profile: s.profile ? { ...s.profile, fullName: cleanName, updatedAt: now } : s.profile,
      }));
    } else {
      const created: ClinicProfessional = {
        id: `cprof_owner_${ws.id.slice(0, 12)}`,
        workspaceId: ws.id,
        fullName: cleanName,
        specialty: patch.specialty?.trim() || 'Odontología General',
        licenseNumber: patch.licenseNumber?.trim() || undefined,
        role: 'owner',
        agendaColor: '#0d9488',
        canViewFinance: true,
        active: true,
        createdAt: now,
        updatedAt: now,
      };
      await professionalRepo.create(created);
      set((s) => ({
        professionals: [created],
        activeProfessionalId: created.id,
        profile: s.profile ? { ...s.profile, fullName: cleanName, updatedAt: now } : s.profile,
      }));
    }

    await get().logActivity(
      'updated',
      'professional',
      `Perfil profesional actualizado: ${cleanName}`
    );
    get().showToast('Perfil profesional personal guardado', 'success');
  },

  createProfessional: async (input) => {
    const ws = get().workspace;
    if (!ws) return null;
    const now = Date.now();
    const prof: ClinicProfessional = {
      ...input,
      id: `cprof_${now}_${Math.random().toString(36).slice(2, 6)}`,
      workspaceId: ws.id,
      fullName: input.fullName.trim(),
      createdAt: now,
      updatedAt: now,
    };
    await professionalRepo.create(prof);
    set((s) => ({
      professionals: [...s.professionals, prof],
    }));
    await get().logActivity(
      'created',
      'professional',
      `Profesional agregado: ${prof.fullName} (${prof.role})`,
      prof.id
    );
    get().showToast(`Profesional ${prof.fullName} guardado`, 'success');
    return prof;
  },

  updateProfessional: async (id, patch) => {
    const now = Date.now();
    await professionalRepo.update(id, patch);
    set((s) => ({
      professionals: s.professionals.map((p) =>
        p.id === id ? { ...p, ...patch, updatedAt: now } : p
      ),
    }));
    await get().logActivity('updated', 'professional', 'Datos de profesional actualizados', id);
    get().showToast('Profesional actualizado', 'success');
  },

  deleteProfessional: async (id) => {
    const target = get().professionals.find((p) => p.id === id);
    await professionalRepo.delete(id);
    set((s) => ({
      professionals: s.professionals.filter((p) => p.id !== id),
    }));
    await get().logActivity(
      'deleted',
      'professional',
      `Profesional dado de baja: ${target?.fullName || id}`,
      id
    );
    get().showToast('Profesional eliminado', 'info');
  },

  saveOdontogramSnapshot: async (record) => {
    const ws = get().workspace;
    if (!ws) return null;
    const now = Date.now();
    const pat = get().patients.find((p) => p.id === record.patientId);
    const activeProf = get().professionals.find((p) => p.id === get().activeProfessionalId);
    const authorDisplay = resolvePractitionerDisplay(
      get().professionals,
      get().activeProfessionalId,
      get().profile
    );
    const fullRecord: OdontogramRecord = {
      ...record,
      id: `odon_${now}_${Math.random().toString(36).slice(2, 6)}`,
      workspaceId: ws.id,
      createdBy: record.createdBy || activeProf?.fullName || authorDisplay.name,
      authorUserId: get().authUserId || undefined,
      authorWorkspaceId: ws.id,
      createdAt: now,
      updatedAt: now,
    };
    await odontogramRepo.create(fullRecord);
    set((s) => ({
      odontograms: [fullRecord, ...s.odontograms],
    }));
    await get().logActivity(
      'created',
      'odontogram',
      `Odontograma guardado (${fullRecord.label})${pat ? ` · ${pat.fullName}` : ''}`,
      fullRecord.id
    );
    get().showToast('Medición de odontograma guardada', 'success');
    return fullRecord;
  },

  deleteOdontogramSnapshot: async (id) => {
    const target = get().odontograms.find((o) => o.id === id);
    if (
      target &&
      !canMutateClinicalRecord(target, get().workspace?.id, get().authUserId)
    ) {
      get().showToast(
        'Solo el colega autor puede eliminar su propia medición de odontograma.',
        'warning'
      );
      return;
    }
    await odontogramRepo.delete(id);
    set((s) => ({
      odontograms: s.odontograms.filter((o) => o.id !== id),
    }));
    get().showToast('Medición de odontograma eliminada', 'info');
  },

  createEvolutionEntry: async (input) => {
    const ws = get().workspace;
    if (!ws) return null;
    const pat = get().patients.find((p) => p.id === input.patientId);
    const prof = get().professionals.find(
      (p) => p.id === (input.professionalId || get().activeProfessionalId)
    );
    const authorDisplay = resolvePractitionerDisplay(
      get().professionals,
      get().activeProfessionalId,
      get().profile
    );

    const normalizedTooth = normalizeFdiTooth(input.toothFdi);
    if (input.toothFdi?.trim() && !normalizedTooth) {
      get().showToast(FDI_TOOTH_ERROR_MESSAGE, 'warning');
      return null;
    }

    const now = Date.now();
    const entry: ClinicalEvolutionEntry = {
      ...input,
      ...(normalizedTooth ? { toothFdi: normalizedTooth } : {}),
      id: `evol_${now}_${Math.random().toString(36).slice(2, 6)}`,
      workspaceId: ws.id,
      professionalId: input.professionalId || prof?.id,
      professionalName: input.professionalName || prof?.fullName || authorDisplay.name,
      authorUserId: get().authUserId || undefined,
      authorWorkspaceId: ws.id,
      createdAt: now,
      updatedAt: now,
    };
    await evolutionRepo.create(entry);
    set((s) => ({
      clinicalEvolutions: [entry, ...s.clinicalEvolutions],
    }));
    await get().logActivity(
      'created',
      'evolution',
      `Evolución clínica: ${entry.procedure}${pat ? ` · ${pat.fullName}` : ''}`,
      entry.id
    );
    get().showToast('Evolución clínica guardada', 'success');
    return entry;
  },

  recordTreatment: async ({ transaction, evolution }) => {
    const ws = get().workspace;
    if (!ws) return { transaction: null, evolution: null };
    const now = Date.now();
    const activeProf = get().professionals.find((p) => p.id === get().activeProfessionalId);
    const authorDisplay = resolvePractitionerDisplay(
      get().professionals,
      get().activeProfessionalId,
      get().profile
    );
    const profId = transaction.professionalId || evolution?.professionalId || activeProf?.id;
    const profName =
      transaction.professionalName ||
      evolution?.professionalName ||
      activeProf?.fullName ||
      authorDisplay.name;
    const activeCurrency = transaction.currency || get().settings?.currency || DEFAULT_CURRENCY;
    const tx: FinancialTransaction = {
      ...transaction,
      currency: activeCurrency,
      id: `ftx_${now}_${Math.random().toString(36).slice(2, 6)}`,
      workspaceId: ws.id,
      professionalId: profId,
      professionalName: profName,
      receiptNumber:
        transaction.receiptNumber ||
        (transaction.type === 'payment' ? `REC-${String(now).slice(-6)}` : undefined),
      createdAt: now,
      updatedAt: now,
    };

    let evo: ClinicalEvolutionEntry | null = null;
    if (evolution) {
      const normalizedTooth = evolution.toothFdi
        ? normalizeFdiTooth(evolution.toothFdi) ?? undefined
        : undefined;
      if (evolution.toothFdi?.trim() && !normalizedTooth) {
        throw new Error(FDI_TOOTH_ERROR_MESSAGE);
      }
      evo = {
        ...evolution,
        ...(normalizedTooth ? { toothFdi: normalizedTooth } : {}),
        id: `evol_${now}_${Math.random().toString(36).slice(2, 6)}`,
        workspaceId: ws.id,
        professionalId: evolution.professionalId || profId,
        professionalName: evolution.professionalName || profName,
        authorUserId: get().authUserId || undefined,
        authorWorkspaceId: ws.id,
        createdAt: now,
        updatedAt: now,
      };
    }

    const res = await financialTxRepo.recordTreatment({ transaction: tx, evolution: evo });
    const savedTx = res?.transaction || tx;
    const savedEvo = evo ? res?.evolution || evo : null;
    const accruedCommission = res?.accruedCommission ?? null;
    const updatedShare = res?.updatedShare ?? null;

    set((s) =>
      withPatientIndexes(s, {
        financialTransactions: [savedTx, ...s.financialTransactions],
        clinicalEvolutions: savedEvo ? [savedEvo, ...s.clinicalEvolutions] : s.clinicalEvolutions,
        referralCommissions: accruedCommission
          ? [accruedCommission, ...s.referralCommissions]
          : s.referralCommissions,
        patientShares: updatedShare
          ? s.patientShares.some((sh) => sh.id === updatedShare.id)
            ? s.patientShares.map((sh) => (sh.id === updatedShare.id ? updatedShare : sh))
            : [updatedShare, ...s.patientShares]
          : s.patientShares,
      })
    );

    await get().logActivity(
      'created',
      'finance',
      `${savedTx.type === 'payment' ? 'Cobro registrado' : savedTx.type === 'expense' ? 'Egreso registrado' : 'Cargo agregado'}: ${savedTx.concept}`,
      savedTx.id,
      `${savedTx.currency} ${savedTx.amount}`
    );
    if (savedEvo) {
      await get().logActivity(
        'created',
        'evolution',
        `Evolución clínica: ${savedEvo.procedure}`,
        savedEvo.id
      );
    }
    get().showToast(
      accruedCommission
        ? `Tratamiento registrado - Retribución 10% acreditada: USD ${accruedCommission.commissionUsd.toFixed(2)}`
        : savedEvo
        ? 'Tratamiento guardado en Historia Clínica y Cuenta Corriente'
        : savedTx.type === 'payment'
        ? 'Cobro registrado en Caja y Cuenta Corriente'
        : savedTx.type === 'expense'
        ? 'Egreso registrado en Caja'
        : 'Cargo agregado a Cuenta Corriente',
      'success'
    );

    return { transaction: savedTx, evolution: savedEvo };
  },

  deleteEvolutionEntry: async (id) => {
    const target = get().clinicalEvolutions.find((e) => e.id === id);
    if (
      target &&
      !canMutateClinicalRecord(target, get().workspace?.id, get().authUserId)
    ) {
      get().showToast(
        'Solo el colega autor puede eliminar su propia evolución clínica.',
        'warning'
      );
      return;
    }
    await evolutionRepo.delete(id);
    set((s) => ({
      clinicalEvolutions: s.clinicalEvolutions.filter((e) => e.id !== id),
    }));
    await get().logActivity('deleted', 'evolution', 'Nota de evolución eliminada', id);
    get().showToast('Evolución eliminada', 'info');
  },

  addPatientFile: async (input) => {
    const ws = get().workspace;
    if (!ws) return null;
    const authorDisplay = resolvePractitionerDisplay(
      get().professionals,
      get().activeProfessionalId,
      get().profile
    );
    const file: PatientFileAttachment = {
      id: `pfile_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      workspaceId: ws.id,
      patientId: input.patientId,
      name: input.name,
      category: input.category,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      dataUrl: input.dataUrl || '',
      notes: input.notes,
      uploadedBy: authorDisplay.name,
      authorUserId: get().authUserId || undefined,
      authorWorkspaceId: ws.id,
      capturedAt: input.capturedAt || toLocalIsoDate(),
      createdAt: Date.now(),
    };
    let saved: PatientFileAttachment | void;
    try {
      const addOptions =
        input.blob || input.thumbDataUrl
          ? {
              fileBlob: input.blob,
              thumbBlob: input.thumbBlob,
              thumbDataUrl: input.thumbDataUrl,
              onProgress: input.onProgress,
              signal: input.signal,
            }
          : undefined;
      saved = await patientFileStore.add(file, addOptions);
    } catch (err: unknown) {
      if (err instanceof CloudflareApiError && err.code === 'UPLOAD_ABORTED') {
        get().showToast('Subida cancelada.', 'info');
        return null;
      }
      const msg =
        err instanceof Error
          ? err.message
          : 'No se pudo guardar el archivo clínico en la nube.';
      if (err instanceof CloudflareApiError && err.status === 401) {
        set({ patientFilesCloudError: msg });
      }
      get().showToast(msg, 'warning');
      return null;
    }
    const storedFile = saved ?? file;
    const deduplicated = Boolean(saved && saved.id !== file.id);
    // Solo se inserta en la lista visible si el paciente de la ficha sigue
    // siendo el mismo al que pertenece el archivo.
    set((s) => ({
      ...(s.selectedPatientId === storedFile.patientId
        ? {
            patientFiles: [
              storedFile,
              ...s.patientFiles.filter((existing) => existing.id !== storedFile.id),
            ],
          }
        : {}),
      patientFilesCloudError: null,
    }));
    void get().loadPatientFilesUsage();
    get().showToast(
      deduplicated
        ? 'Ese archivo ya estaba en la ficha del paciente (no se duplicó).'
        : 'Imagen / archivo guardado en la nube (ficha del paciente)',
      deduplicated ? 'info' : 'success'
    );
    return storedFile;
  },

  deletePatientFile: async (id) => {
    const target = get().patientFiles.find((f) => f.id === id);
    if (
      target &&
      !canMutateClinicalRecord(target, get().workspace?.id, get().authUserId)
    ) {
      get().showToast(
        'Solo el colega que subió este archivo puede eliminarlo.',
        'warning'
      );
      return;
    }
    try {
      await patientFileStore.delete(id);
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'No se pudo eliminar el archivo clínico de la nube.';
      if (err instanceof CloudflareApiError && err.status === 401) {
        set({ patientFilesCloudError: msg });
      }
      get().showToast(msg, 'warning');
      return;
    }
    set((s) => ({
      patientFiles: s.patientFiles.filter((f) => f.id !== id),
    }));
    void get().loadPatientFilesUsage();
    get().showToast('Archivo eliminado de la nube', 'info');
  },

  createTreatmentPlan: async (input) => {
    const ws = get().workspace;
    if (!ws) return null;
    const now = Date.now();
    const activeProf = get().professionals.find((p) => p.id === get().activeProfessionalId);
    const activeCurrency = input.currency || get().settings?.currency || DEFAULT_CURRENCY;
    const plan: TreatmentPlan = {
      ...input,
      currency: activeCurrency,
      id: `plan_${now}_${Math.random().toString(36).slice(2, 6)}`,
      workspaceId: ws.id,
      professionalId: input.professionalId || activeProf?.id,
      professionalName: input.professionalName || activeProf?.fullName,
      createdAt: now,
      updatedAt: now,
    };
    await treatmentPlanRepo.create(plan);
    set((s) =>
      withPatientIndexes(s, {
        treatmentPlans: [plan, ...s.treatmentPlans],
      })
    );
    await get().logActivity(
      'created',
      'treatment_plan',
      `Presupuesto creado: ${plan.title} · ${plan.patientName}`,
      plan.id,
      `${plan.items.length} prestaciones (${plan.currency})`
    );
    get().showToast('Presupuesto y plan de tratamiento creado', 'success');
    return plan;
  },

  updateTreatmentPlan: async (id, patch) => {
    const now = Date.now();
    await treatmentPlanRepo.update(id, patch);
    set((s) =>
      withPatientIndexes(s, {
        treatmentPlans: s.treatmentPlans.map((p) =>
          p.id === id ? { ...p, ...patch, updatedAt: now } : p
        ),
      })
    );
    await get().logActivity('updated', 'treatment_plan', 'Plan de tratamiento actualizado', id);
    get().showToast('Plan de tratamiento actualizado', 'success');
  },

  deleteTreatmentPlan: async (id) => {
    await treatmentPlanRepo.delete(id);
    set((s) =>
      withPatientIndexes(s, {
        treatmentPlans: s.treatmentPlans.filter((p) => p.id !== id),
      })
    );
    await get().logActivity('deleted', 'treatment_plan', 'Presupuesto eliminado', id);
    get().showToast('Presupuesto eliminado', 'info');
  },

  toggleTreatmentItemCompleted: async (planId, itemId) => {
    const ws = get().workspace;
    if (!ws) return;
    const plan = get().treatmentPlans.find((p) => p.id === planId);
    if (!plan) return;

    const targetItem = plan.items.find((it) => it.id === itemId);
    if (!targetItem) return;

    const nextCompleted = !targetItem.completed;
    const now = Date.now();
    const activeProf = get().professionals.find(
      (p) => p.id === (targetItem.professionalId || plan.professionalId || get().activeProfessionalId)
    );

    const updatedItems = plan.items.map((it) =>
      it.id === itemId
        ? {
            ...it,
            completed: nextCompleted,
            completedAt: nextCompleted ? now : undefined,
            professionalId: it.professionalId || activeProf?.id,
            professionalName: it.professionalName || activeProf?.fullName,
          }
        : it
    );

    const allDone = updatedItems.length > 0 && updatedItems.every((it) => it.completed);
    const anyDone = updatedItems.some((it) => it.completed);
    const nextStatus: TreatmentPlan['status'] = allDone
      ? 'finalizado'
      : anyDone
      ? 'en_curso'
      : plan.status === 'finalizado'
      ? 'aprobado'
      : plan.status;

    await treatmentPlanRepo.update(plan.id, { items: updatedItems, status: nextStatus });

    let createdEvolution: ClinicalEvolutionEntry | null = null;
    let createdChargeTx: FinancialTransaction | null = null;
    let accruedCommission: ReferralCommission | null = null;
    let updatedShare: PatientShareLink | null = null;

    if (nextCompleted) {
      const todayStr = toLocalIsoDate();
      const amount = calculateTreatmentItemSubtotal(targetItem);

      const alreadyRecordedEvolution = get().clinicalEvolutions.some((ev) => {
        if (ev.deletedAt || ev.sourceTreatmentPlanId !== plan.id) return false;
        if (ev.sourceTreatmentItemId) return ev.sourceTreatmentItemId === itemId;
        return (
          ev.procedure === targetItem.procedure &&
          (ev.toothFdi || undefined) === (targetItem.toothFdi || undefined)
        );
      });
      if (!alreadyRecordedEvolution) {
        createdEvolution = {
          id: `evol_${now}_${Math.random().toString(36).slice(2, 6)}`,
          workspaceId: ws.id,
          patientId: plan.patientId,
          date: todayStr,
          toothFdi: targetItem.toothFdi,
          procedure: targetItem.procedure,
          description: `Prestación realizada del presupuesto "${plan.title}"${
            targetItem.toothFdi ? ` en pieza ${targetItem.toothFdi}` : ''
          }.`,
          highlightColor: 'teal',
          professionalId: activeProf?.id,
          professionalName: activeProf?.fullName,
          authorUserId: get().authUserId || undefined,
          authorWorkspaceId: ws.id,
          sourceTreatmentPlanId: plan.id,
          sourceTreatmentItemId: itemId,
          createdAt: now,
          updatedAt: now,
        };
        await evolutionRepo.create(createdEvolution);
      }

      const alreadyCharged = get().financialTransactions.some(
        (tx) =>
          !tx.deletedAt &&
          tx.sourceTreatmentPlanId === plan.id &&
          tx.sourceTreatmentItemId === itemId
      );
      if (!alreadyCharged && amount > 0) {
        createdChargeTx = {
          id: `ftx_${now}_${Math.random().toString(36).slice(2, 6)}`,
          workspaceId: ws.id,
          patientId: plan.patientId,
          patientName: plan.patientName,
          type: 'charge',
          currency: targetItem.currency || plan.currency,
          amount,
          paymentMethod: 'cargo_clinico',
          concept: `${targetItem.procedure}${targetItem.toothFdi ? ` (Pieza ${targetItem.toothFdi})` : ''}`,
          date: todayStr,
          professionalId: activeProf?.id,
          professionalName: activeProf?.fullName,
          sourceTreatmentPlanId: plan.id,
          sourceTreatmentItemId: itemId,
          createdAt: now,
          updatedAt: now,
        };
        const txRes = (await financialTxRepo.create(createdChargeTx)) as unknown as {
          accruedCommission?: ReferralCommission | null;
          updatedShare?: PatientShareLink | null;
        } | void;
        if (txRes && typeof txRes === 'object') {
          accruedCommission = txRes.accruedCommission ?? null;
          updatedShare = txRes.updatedShare ?? null;
        }
      }
    }

    set((s) =>
      withPatientIndexes(s, {
        treatmentPlans: s.treatmentPlans.map((p) =>
          p.id === plan.id ? { ...p, items: updatedItems, status: nextStatus, updatedAt: now } : p
        ),
        clinicalEvolutions: createdEvolution
          ? [createdEvolution, ...s.clinicalEvolutions]
          : s.clinicalEvolutions,
        financialTransactions: createdChargeTx
          ? [createdChargeTx, ...s.financialTransactions]
          : s.financialTransactions,
        referralCommissions: accruedCommission
          ? [accruedCommission, ...s.referralCommissions]
          : s.referralCommissions,
        patientShares: updatedShare
          ? s.patientShares.some((sh) => sh.id === updatedShare!.id)
            ? s.patientShares.map((sh) => (sh.id === updatedShare!.id ? updatedShare! : sh))
            : [updatedShare, ...s.patientShares]
          : s.patientShares,
      })
    );

    if (nextCompleted) {
      await get().logActivity(
        'status_changed',
        'treatment_plan',
        `Tratamiento realizado: ${targetItem.procedure} · ${plan.patientName}`,
        plan.id,
        'Sincronizado automáticamente en Evolución y Cuenta Corriente'
      );
      get().showToast(
        accruedCommission
          ? `Tratamiento realizado · Retribución 10% acreditada: USD ${accruedCommission.commissionUsd.toFixed(2)}`
          : 'Tratamiento marcado realizado · Agregado a Historia Clínica y Cuenta Corriente',
        'success'
      );
    } else {
      get().showToast('Prestación marcada como pendiente', 'info');
    }
  },

  createTreatmentCatalogItem: async (input) => {
    const ws = get().workspace;
    if (!ws) return null;
    const now = Date.now();
    const item: TreatmentCatalogItem = {
      id: `tcat_${now}_${Math.random().toString(36).slice(2, 6)}`,
      workspaceId: ws.id,
      code: input.code?.trim() || undefined,
      name: input.name.trim(),
      category: input.category?.trim() || undefined,
      defaultPrice: Math.max(0, Number(input.defaultPrice) || 0),
      currency: input.currency || get().settings?.currency || DEFAULT_CURRENCY,
      defaultDurationMin:
        input.defaultDurationMin !== undefined ? Number(input.defaultDurationMin) : undefined,
      isActive: input.isActive ?? true,
      createdAt: now,
      updatedAt: now,
    };
    await treatmentCatalogRepo.create(item);
    set((s) => ({
      treatmentCatalog: [...s.treatmentCatalog, item].sort((a, b) =>
        a.name.localeCompare(b.name, 'es')
      ),
    }));
    await get().logActivity(
      'created',
      'treatment_plan',
      `Prestación agregada al arancel: ${item.name} (${item.currency} ${item.defaultPrice})`,
      item.id
    );
    get().showToast(`Tratamiento "${item.name}" guardado en tu arancel`, 'success');
    return item;
  },

  updateTreatmentCatalogItem: async (id, patch) => {
    const now = Date.now();
    const normalized: Partial<TreatmentCatalogDraftInput> = {
      ...patch,
      ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
      ...(patch.code !== undefined ? { code: patch.code.trim() || undefined } : {}),
      ...(patch.category !== undefined ? { category: patch.category.trim() || undefined } : {}),
      ...(patch.defaultPrice !== undefined
        ? { defaultPrice: Math.max(0, Number(patch.defaultPrice) || 0) }
        : {}),
    };
    await treatmentCatalogRepo.update(id, normalized);
    set((s) => ({
      treatmentCatalog: s.treatmentCatalog
        .map((it) => (it.id === id ? { ...it, ...normalized, updatedAt: now } : it))
        .sort((a, b) => a.name.localeCompare(b.name, 'es')),
    }));
    get().showToast('Tratamiento del arancel actualizado', 'success');
  },

  deleteTreatmentCatalogItem: async (id) => {
    await treatmentCatalogRepo.delete(id);
    set((s) => ({
      treatmentCatalog: s.treatmentCatalog.filter((it) => it.id !== id),
    }));
    get().showToast('Tratamiento quitado del arancel', 'info');
  },

  syncRecordingQuota: async () => {
    try {
      const quota = await fetchRecordingQuota();
      set({ recordingQuota: quota });
      return quota;
    } catch {
      return get().recordingQuota;
    }
  },

  isRecordingQuotaBlocked: () => {
    if (evaluateSubscriptionStatus(get().workspaceSubscription).readOnly) return true;
    const quota = get().recordingQuota;
    if (!hasActiveRecordingCap(quota) || !quota) return false;
    const dailyHit = Boolean(
      quota.dailyLimitSec && quota.dailyLimitSec > 0 && quota.remainingSecondsToday === 0
    );
    const monthlyHit = Boolean(
      quota.monthlyLimitSec &&
        quota.monthlyLimitSec > 0 &&
        quota.remainingSecondsThisMonth === 0
    );
    return Boolean(quota.blocked || dailyHit || monthlyHit);
  },

  createFinancialTransaction: async (input) => {
    const ws = get().workspace;
    if (!ws) return null;
    const now = Date.now();
    const activeProf = get().professionals.find((p) => p.id === get().activeProfessionalId);
    const activeCurrency = input.currency || get().settings?.currency || DEFAULT_CURRENCY;
    const tx: FinancialTransaction = {
      ...input,
      currency: activeCurrency,
      id: `ftx_${now}_${Math.random().toString(36).slice(2, 6)}`,
      workspaceId: ws.id,
      professionalId: input.professionalId || activeProf?.id,
      professionalName: input.professionalName || activeProf?.fullName,
      receiptNumber:
        input.receiptNumber ||
        (input.type === 'payment' ? `REC-${String(now).slice(-6)}` : undefined),
      createdAt: now,
      updatedAt: now,
    };
    const txRes = (await financialTxRepo.create(tx)) as unknown as {
      accruedCommission?: ReferralCommission | null;
      updatedShare?: PatientShareLink | null;
    } | void;
    const accruedCommission =
      txRes && typeof txRes === 'object' ? (txRes.accruedCommission ?? null) : null;
    const updatedShare =
      txRes && typeof txRes === 'object' ? (txRes.updatedShare ?? null) : null;

    set((s) =>
      withPatientIndexes(s, {
        financialTransactions: [tx, ...s.financialTransactions],
        referralCommissions: accruedCommission
          ? [accruedCommission, ...s.referralCommissions]
          : s.referralCommissions,
        patientShares: updatedShare
          ? s.patientShares.some((sh) => sh.id === updatedShare.id)
            ? s.patientShares.map((sh) => (sh.id === updatedShare.id ? updatedShare : sh))
            : [updatedShare, ...s.patientShares]
          : s.patientShares,
      })
    );
    await get().logActivity(
      'created',
      'finance',
      `${tx.type === 'payment' ? 'Cobro registrado' : tx.type === 'expense' ? 'Egreso registrado' : 'Cargo agregado'}: ${tx.concept}`,
      tx.id,
      `${tx.currency} ${tx.amount}`
    );
    get().showToast(
      accruedCommission
        ? `Cargo agregado · Retribución 10% acreditada: USD ${accruedCommission.commissionUsd.toFixed(2)}`
        : tx.type === 'payment'
        ? 'Cobro registrado en Caja y Cuenta Corriente'
        : tx.type === 'expense'
        ? 'Egreso registrado en Caja'
        : 'Cargo agregado a Cuenta Corriente',
      'success'
    );
    return tx;
  },

  deleteFinancialTransaction: async (id) => {
    await financialTxRepo.delete(id);
    set((s) =>
      withPatientIndexes(s, {
        financialTransactions: s.financialTransactions.filter((t) => t.id !== id),
      })
    );
    await get().logActivity('deleted', 'finance', 'Movimiento financiero anulado', id);
    get().showToast('Movimiento eliminado', 'info');
  },

  createLabOrder: async (input) => {
    const ws = get().workspace;
    if (!ws) return null;
    const now = Date.now();
    const activeCurrency = input.currency || get().settings?.currency || DEFAULT_CURRENCY;
    const order: LabOrder = {
      ...input,
      currency: activeCurrency,
      id: `lab_${now}_${Math.random().toString(36).slice(2, 6)}`,
      workspaceId: ws.id,
      createdAt: now,
      updatedAt: now,
    };
    await labOrderRepo.create(order);
    set((s) =>
      withPatientIndexes(s, {
        labOrders: [order, ...s.labOrders],
      })
    );
    await get().logActivity(
      'created',
      'lab_order',
      `Orden de laboratorio: ${order.workType} · ${order.patientName}`,
      order.id,
      order.providerName
    );
    get().showToast('Orden de laboratorio creada', 'success');
    return order;
  },

  updateLabOrder: async (id, patch) => {
    const now = Date.now();
    await labOrderRepo.update(id, patch);
    set((s) =>
      withPatientIndexes(s, {
        labOrders: s.labOrders.map((o) =>
          o.id === id ? { ...o, ...patch, updatedAt: now } : o
        ),
      })
    );
    await get().logActivity('updated', 'lab_order', 'Orden de laboratorio actualizada', id);
    get().showToast('Orden actualizada', 'success');
  },

  updateLabOrderStatus: async (id, status) => {
    const now = Date.now();
    const target = get().labOrders.find((o) => o.id === id);
    const todayStr = toLocalIsoDate();
    const patch: Partial<LabOrder> = { status };
    if (status === 'en_laboratorio' && !target?.sentDate) patch.sentDate = todayStr;
    if (status === 'en_clinica' && !target?.receivedDate) patch.receivedDate = todayStr;
    await labOrderRepo.update(id, patch);
    set((s) =>
      withPatientIndexes(s, {
        labOrders: s.labOrders.map((o) =>
          o.id === id ? { ...o, ...patch, updatedAt: now } : o
        ),
      })
    );
    await get().logActivity(
      'status_changed',
      'lab_order',
      `Laboratorio (${target?.workType || id}): estado cambiado a ${status}`,
      id
    );
  },

  deleteLabOrder: async (id) => {
    await labOrderRepo.delete(id);
    set((s) =>
      withPatientIndexes(s, {
        labOrders: s.labOrders.filter((o) => o.id !== id),
      })
    );
    await get().logActivity('deleted', 'lab_order', 'Orden de laboratorio eliminada', id);
    get().showToast('Orden de laboratorio eliminada', 'info');
  },

  createPatientShareInvite: async (patientId, referralNote) => {
    const ws = get().workspace;
    if (!ws) return null;
    const patient = get().patients.find((p) => p.id === patientId);
    if (!patient) return null;
    if (patient.workspaceId !== ws.id) {
      get().showToast(
        'Solo el consultorio titular puede generar un enlace de derivación para este paciente.',
        'warning'
      );
      return null;
    }

    const practitioner = resolvePractitionerDisplay(
      get().professionals,
      get().activeProfessionalId,
      get().profile
    );
    const activeProf =
      get().professionals.find((p) => p.id === get().activeProfessionalId) ||
      get().professionals.find((p) => p.role === 'owner') ||
      get().professionals[0];
    const now = Date.now();
    const share: PatientShareLink = {
      id: `pshare_${now}_${Math.random().toString(36).slice(2, 6)}`,
      ownerWorkspaceId: ws.id,
      ownerUserId: get().authUserId || undefined,
      ownerName: practitioner.name,
      ownerSpecialty: activeProf?.specialty,
      ownerLicense: activeProf?.licenseNumber,
      patientId: patient.id,
      patientNameSnapshot: patient.fullName,
      inviteToken: generateShareInviteToken(),
      referralNote: referralNote?.trim() || undefined,
      status: 'pending',
      createdAt: now,
      updatedAt: now,
    };

    try {
      await patientShareRepo.create(share);
      set((s) => ({
        patientShares: [share, ...s.patientShares],
      }));
      await get().logActivity(
        'created',
        'share',
        `Enlace único creado para compartir ficha de ${patient.fullName}`,
        share.id
      );
      get().showToast('Enlace único generado para compartir por WhatsApp', 'success');
      return share;
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'No se pudo generar el enlace de derivación.';
      get().showToast(msg, 'warning');
      return null;
    }
  },

  unlinkPatientShare: async (shareId) => {
    const ws = get().workspace;
    const target = get().patientShares.find((s) => s.id === shareId);
    try {
      await patientShareRepo.unlinkShare(shareId);
      const isRecipientUnlinking = Boolean(
        target && ws && target.recipientWorkspaceId === ws.id && target.ownerWorkspaceId !== ws.id
      );
      await get().loadEmrData();
      if (isRecipientUnlinking && target && get().selectedPatientId === target.patientId) {
        get().selectPatient(null);
      }
      await get().logActivity(
        'status_changed',
        'share',
        `Vínculo clínico revocado${target ? `: ${target.patientNameSnapshot}` : ''}`,
        shareId
      );
      get().showToast('Vínculo compartido desvinculado correctamente', 'info');
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'No se pudo desvincular la ficha compartida.';
      get().showToast(msg, 'warning');
    }
  },

  loadShareInvitePreview: async (token) => {
    if (!token) return;
    set({ shareInviteLoading: true, shareInviteError: null, shareInvitePreview: null });
    try {
      const preview = await patientShareRepo.getPreviewByToken(token, get().workspace?.id);
      if (!preview) {
        set({
          shareInviteLoading: false,
          shareInviteError: 'Este enlace de derivación no existe o no es válido.',
          shareInvitePreview: null,
        });
        return;
      }
      set({
        shareInviteLoading: false,
        shareInvitePreview: preview,
        shareInviteError: null,
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'No se pudo verificar el enlace compartido.';
      set({
        shareInviteLoading: false,
        shareInviteError: msg,
        shareInvitePreview: null,
      });
    }
  },

  acceptShareInvite: async (token) => {
    const ws = get().workspace;
    if (!ws) return;
    set({ shareInviteLoading: true, shareInviteError: null });
    try {
      const practitioner = resolvePractitionerDisplay(
        get().professionals,
        get().activeProfessionalId,
        get().profile
      );
      const activeProf =
        get().professionals.find((p) => p.id === get().activeProfessionalId) ||
        get().professionals.find((p) => p.role === 'owner') ||
        get().professionals[0];
      const accepted = await patientShareRepo.acceptShare({
        token,
        recipientWorkspaceId: ws.id,
        recipientUserId: get().authUserId || undefined,
        recipientName: practitioner.name,
        recipientSpecialty: activeProf?.specialty,
        recipientLicense: activeProf?.licenseNumber,
      });
      await get().loadEmrData();
      set({
        shareInviteToken: null,
        shareInvitePreview: null,
        shareInviteError: null,
        shareInviteLoading: false,
        currentView: 'patients-search',
        selectedPatientId: accepted.patientId,
        selectedPatientSubView: 'overview',
      });
      void get().loadPatientFiles(accepted.patientId);
      await get().logActivity(
        'status_changed',
        'share',
        'Ficha clínica compartida aceptada y vinculada',
        accepted.id
      );
      get().showToast('Paciente vinculado a tu consultorio', 'success');
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'No se pudo aceptar la invitación.';
      set({ shareInviteLoading: false, shareInviteError: msg });
      get().showToast(msg, 'warning');
    }
  },

  dismissShareInvite: () => {
    set({
      shareInviteToken: null,
      shareInvitePreview: null,
      shareInviteError: null,
      shareInviteLoading: false,
    });
  },

  openTransferModal: (tier = 'base', cycle = 'annual') => {
    set({
      isTransferModalOpen: true,
      transferModalTier: tier,
      transferModalCycle: cycle,
    });
  },

  closeTransferModal: () => {
    set({ isTransferModalOpen: false });
  },

  submitBankTransferRequest: async (input) => {
    const ws = get().workspace;
    if (!ws) return null;
    const pricing = calculatePlanPricing(input.requestedTier, input.billingCycle);
    const now = Date.now();
    const request: SubscriptionTransferRequest = {
      id: `trf_${now}_${Math.random().toString(36).slice(2, 7)}`,
      workspaceId: ws.id,
      userId: get().authUserId || undefined,
      requestedTier: input.requestedTier,
      billingCycle: input.billingCycle,
      amountUsd: pricing.totalUsd,
      payerName: input.payerName.trim(),
      bankName: input.bankName.trim(),
      transferReference: input.transferReference.trim(),
      notes: input.notes?.trim() || undefined,
      status: 'pending',
      createdAt: now,
      updatedAt: now,
    };

    try {
      await sharedSubscriptionRepo.submitTransferRequest(request);
      const [updatedReqs, updatedSub] = await Promise.all([
        sharedSubscriptionRepo
          .listTransferRequests(ws.id)
          .catch(() => [request, ...get().transferRequests]),
        sharedSubscriptionRepo.getForWorkspace(ws.id).catch(() => get().workspaceSubscription),
      ]);
      set({
        transferRequests: updatedReqs,
        workspaceSubscription: updatedSub,
      });
      await get().logActivity(
        'created',
        'system',
        `Aviso de transferencia bancaria (${pricing.totalUsd} USD · ${input.requestedTier})`,
        request.transferReference
      );
      get().showToast(
        'Aviso de transferencia registrado. Lo validamos a la brevedad.',
        'success'
      );
      return request;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo registrar el comprobante.';
      get().showToast(msg, 'warning');
      return null;
    }
  },

  openConfirm: (config) => {
    set({ confirmDialog: config });
  },

  closeConfirm: () => {
    set({ confirmDialog: null });
  },
  };
});

function applyThemeClass(theme: 'light' | 'dark' | 'system') {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (theme === 'dark') {
    root.classList.add('dark');
  } else if (theme === 'light') {
    root.classList.remove('dark');
  } else {
    if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }
}
