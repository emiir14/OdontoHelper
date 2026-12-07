import type {
  ActivityActionType,
  ActivityEntityType,
  ActivityLogEntry,
  Appointment,
  AppointmentStatus,
  AppSettings,
  ClinicProfessional,
  ClinicRole,
  ClinicalEvolutionEntry,
  ClinicalNote,
  ClinicalNoteDocumentType,
  CurrencyCode,
  EvolutionHighlightColor,
  FinancialTransaction,
  GlossaryEntry,
  LabOrder,
  LabOrderStatus,
  OdontogramRecord,
  Patient,
  PatientAnamnesis,
  PatientFileAttachment,
  PatientFileCategory,
  PatientPhysicalExam,
  PatientShareLink,
  PatientShareStatus,
  PaymentMethod,
  PeriodontogramRecord,
  PeriodontogramToothData,
  Provider,
  ProviderCategory,
  ReferralCommission,
  Session,
  SessionStatus,
  SubscriptionBillingCycle,
  SubscriptionPlanTier,
  SubscriptionStatus,
  SubscriptionTransferRequest,
  ToothRecord,
  TranscriptSegment,
  TransactionType,
  TranscriptionMode,
  TreatmentCatalogItem,
  TreatmentItem,
  TreatmentPlan,
  TreatmentPlanStatus,
  Workspace,
  WorkspaceSubscription,
} from '../src/core/types.ts';

type Row = Record<string, unknown>;

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

function strOrEmpty(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function num(v: unknown, fallback = 0): number {
  const parsed = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function optNum(v: unknown): number | undefined {
  if (v === null || v === undefined || v === '') return undefined;
  const parsed = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function bool(v: unknown, fallback = false): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  return fallback;
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function mapWorkspaceRow(row: Row): Workspace {
  return {
    id: strOrEmpty(row.id),
    name: strOrEmpty(row.name),
    slug: strOrEmpty(row.slug || row.id),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
  };
}

export function mapSettingsRow(row: Row): AppSettings {
  return {
    id: strOrEmpty(row.workspace_id),
    workspaceId: strOrEmpty(row.workspace_id),
    noiseSuppression: bool(row.noise_suppression, true),
    selectedAudioDeviceId: str(row.selected_audio_device_id),
    requireConsent: bool(row.require_consent, true),
    autoTranscribeOnStop: bool(row.auto_transcribe, true),
    transcriptionMode: (str(row.transcription_mode) as TranscriptionMode) || 'dental',
    theme: (str(row.theme) as AppSettings['theme']) || 'system',
    currency: (str(row.currency_display) as CurrencyCode) || 'UYU',
    showCurrencyCode: bool(row.show_currency_code, false),
    audioCloudTier: (str(row.audio_cloud_tier) as AppSettings['audioCloudTier']) || 'free',
    audioCloudAutoSync: bool(row.audio_cloud_auto_sync, false),
    calendarFeedToken: str(row.calendar_feed_token),
    usdExchangeRate: optNum(row.usd_exchange_rate) ?? 42,
    updatedAt: num(row.updated_at),
  };
}

export function mapGlossaryRow(row: Row): GlossaryEntry {
  return {
    id: strOrEmpty(row.id),
    workspaceId: strOrEmpty(row.workspace_id),
    incorrect: strOrEmpty(row.incorrect),
    correct: strOrEmpty(row.correct),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
  };
}

export function mapPatientRow(row: Row): Patient {
  const anamnesis = parseJson<PatientAnamnesis>(row.anamnesis_json, {});
  const physicalExam = parseJson<PatientPhysicalExam>(row.physical_exam_json, {});
  return {
    id: strOrEmpty(row.id),
    workspaceId: strOrEmpty(row.workspace_id),
    fullName: strOrEmpty(row.full_name),
    dni: str(row.dni),
    birthDate: str(row.birth_date),
    age: str(row.age),
    gender: str(row.gender) as Patient['gender'],
    phone: str(row.phone),
    secondaryPhone: str(row.secondary_phone),
    email: str(row.email),
    address: str(row.address),
    groupTag: str(row.group_tag),
    photoDataUrl: str(row.photo_data_url),
    insuranceProvider: str(row.insurance_provider),
    insuranceNumber: str(row.insurance_number),
    documentType: str(row.document_type) as ClinicalNoteDocumentType | undefined,
    occupation: str(row.occupation),
    maritalStatus: str(row.marital_status),
    emergencyContactName: str(row.emergency_contact_name),
    emergencyContactPhone: str(row.emergency_contact_phone),
    allergies: str(row.allergies),
    medicalHistory: str(row.medical_history),
    chiefComplaint: str(row.chief_complaint),
    notes: str(row.notes),
    nextControlDate: str(row.next_control_date),
    nextControlNote: str(row.next_control_note),
    anamnesis: Object.keys(anamnesis).length > 0 ? anamnesis : undefined,
    physicalExam: Object.keys(physicalExam).length > 0 ? physicalExam : undefined,
    sourceSessionId: str(row.source_session_id),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
    deletedAt: optNum(row.deleted_at) ?? null,
  };
}

export function mapProviderRow(row: Row): Provider {
  return {
    id: strOrEmpty(row.id),
    workspaceId: strOrEmpty(row.workspace_id),
    name: strOrEmpty(row.name),
    category: (str(row.category) as ProviderCategory) || 'otro',
    contactName: str(row.contact_name),
    taxId: str(row.tax_id),
    phone: str(row.phone),
    email: str(row.email),
    address: str(row.address),
    specialtyOrProducts: str(row.specialty_or_products),
    paymentTerms: str(row.payment_terms),
    notes: str(row.notes),
    sourceSessionId: str(row.source_session_id),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
    deletedAt: optNum(row.deleted_at) ?? null,
  };
}

export function mapAppointmentRow(row: Row): Appointment {
  return {
    id: strOrEmpty(row.id),
    workspaceId: strOrEmpty(row.workspace_id),
    patientId: str(row.patient_id),
    patientName: strOrEmpty(row.patient_name),
    providerId: str(row.provider_id),
    providerName: str(row.provider_name),
    professionalId: str(row.professional_id),
    professionalName: str(row.professional_name),
    date: strOrEmpty(row.date),
    startTime: strOrEmpty(row.start_time),
    durationMin: num(row.duration_min, 30),
    procedure: strOrEmpty(row.procedure),
    status: (str(row.status) as AppointmentStatus) || 'pending',
    notes: str(row.notes),
    sourceSessionId: str(row.source_session_id),
    autoCaptured: bool(row.auto_captured, false),
    googleEventId: str(row.google_event_id),
    googleSyncedAt: optNum(row.google_synced_at),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
    deletedAt: optNum(row.deleted_at) ?? null,
  };
}

export function mapSessionRow(row: Row): Session {
  return {
    id: strOrEmpty(row.id),
    workspaceId: strOrEmpty(row.workspace_id),
    title: strOrEmpty(row.title),
    reference: str(row.reference),
    patientId: str(row.patient_id),
    intakeTarget: str(row.intake_target) as Session['intakeTarget'],
    status: (str(row.status) as SessionStatus) || 'recorded',
    durationSec: num(row.duration_sec, 0),
    consentGiven: bool(row.consent_given, false),
    audioDeleted: bool(row.audio_deleted, false),
    audioFileName: str(row.audio_file_name),
    recordedDeviceId: str(row.recorded_device_id),
    recordedDeviceLabel: str(row.recorded_device_label),
    audioCloudStatus: str(row.audio_cloud_status) as Session['audioCloudStatus'],
    audioCloudKey: str(row.audio_cloud_key),
    audioCloudBytes: optNum(row.audio_cloud_bytes),
    audioCloudCodec: str(row.audio_cloud_codec) as Session['audioCloudCodec'],
    audioCloudDurationSec: optNum(row.audio_cloud_duration_sec),
    clinicalNote: row.clinical_note_json
      ? parseJson<ClinicalNote | undefined>(row.clinical_note_json, undefined)
      : undefined,
    error: str(row.error),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
    deletedAt: optNum(row.deleted_at) ?? null,
  };
}

export function mapTranscriptSegmentRow(row: Row): TranscriptSegment {
  return {
    id: strOrEmpty(row.id),
    sessionId: strOrEmpty(row.session_id),
    start: num(row.start_sec, 0),
    end: num(row.end_sec, 0),
    text: strOrEmpty(row.text),
    originalText: strOrEmpty(row.original_text || row.text),
    speaker: str(row.speaker),
    edited: bool(row.edited, false),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
  };
}

export function mapActivityLogRow(row: Row): ActivityLogEntry {
  return {
    id: strOrEmpty(row.id),
    workspaceId: strOrEmpty(row.workspace_id),
    actionType: (str(row.action_type) as ActivityActionType) || 'updated',
    entityType: (str(row.entity_type) as ActivityEntityType) || 'system',
    entityId: str(row.entity_id),
    summary: strOrEmpty(row.summary),
    details: str(row.details),
    createdAt: num(row.created_at),
  };
}

export function mapProfessionalRow(row: Row): ClinicProfessional {
  return {
    id: strOrEmpty(row.id),
    workspaceId: strOrEmpty(row.workspace_id),
    fullName: strOrEmpty(row.name),
    specialty: str(row.specialty),
    licenseNumber: str(row.license_number),
    email: str(row.email),
    phone: str(row.phone),
    role: (str(row.role) as ClinicRole) || 'odontologo',
    agendaColor: strOrEmpty(row.color) || '#0d9488',
    canViewFinance: bool(row.can_view_finance, false),
    active: bool(row.active, true),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
    deletedAt: optNum(row.deleted_at) ?? null,
  };
}

export function mapEvolutionRow(row: Row): ClinicalEvolutionEntry {
  return {
    id: strOrEmpty(row.id),
    workspaceId: strOrEmpty(row.workspace_id),
    patientId: strOrEmpty(row.patient_id),
    date: strOrEmpty(row.date),
    toothFdi: str(row.tooth_fdi),
    procedure: strOrEmpty(row.procedure),
    description: strOrEmpty(row.description),
    highlightColor: (str(row.highlight_color) as EvolutionHighlightColor) || 'default',
    professionalId: str(row.professional_id),
    professionalName: str(row.professional_name),
    authorUserId: str(row.author_user_id),
    authorWorkspaceId: str(row.author_workspace_id),
    sourceSessionId: str(row.session_id),
    sourceTreatmentPlanId: str(row.source_treatment_plan_id),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
    deletedAt: optNum(row.deleted_at) ?? null,
  };
}

export function mapOdontogramRow(row: Row): OdontogramRecord {
  return {
    id: strOrEmpty(row.id),
    workspaceId: strOrEmpty(row.workspace_id),
    patientId: strOrEmpty(row.patient_id),
    label: strOrEmpty(row.label),
    dentition: (str(row.dentition) as OdontogramRecord['dentition']) || 'adulto',
    teeth: parseJson<Record<string, ToothRecord>>(row.teeth_json, {}),
    notes: str(row.notes),
    createdBy: str(row.created_by),
    authorUserId: str(row.author_user_id),
    authorWorkspaceId: str(row.author_workspace_id),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
    deletedAt: optNum(row.deleted_at) ?? null,
  };
}

export function mapPeriodontogramRow(row: Row): PeriodontogramRecord {
  return {
    id: strOrEmpty(row.id),
    workspaceId: strOrEmpty(row.workspace_id),
    patientId: strOrEmpty(row.patient_id),
    label: strOrEmpty(row.label),
    teeth: parseJson<Record<string, PeriodontogramToothData>>(row.sites_json, {}),
    notes: str(row.notes),
    createdBy: str(row.created_by),
    authorUserId: str(row.author_user_id),
    authorWorkspaceId: str(row.author_workspace_id),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
    deletedAt: optNum(row.deleted_at) ?? null,
  };
}

export function mapTreatmentPlanRow(row: Row): TreatmentPlan {
  return {
    id: strOrEmpty(row.id),
    workspaceId: strOrEmpty(row.workspace_id),
    patientId: strOrEmpty(row.patient_id),
    patientName: strOrEmpty(row.patient_name),
    title: strOrEmpty(row.title),
    currency: (str(row.currency) as CurrencyCode) || 'UYU',
    status: (str(row.status) as TreatmentPlanStatus) || 'borrador',
    professionalId: str(row.professional_id),
    professionalName: str(row.professional_name),
    items: parseJson<TreatmentItem[]>(row.items_json, []),
    notes: str(row.notes),
    validUntil: str(row.valid_until),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
    deletedAt: optNum(row.deleted_at) ?? null,
  };
}

export function mapTransactionRow(row: Row): FinancialTransaction {
  return {
    id: strOrEmpty(row.id),
    workspaceId: strOrEmpty(row.workspace_id),
    patientId: str(row.patient_id),
    patientName: str(row.patient_name),
    type: (str(row.type) as TransactionType) || 'charge',
    currency: (str(row.currency) as CurrencyCode) || 'UYU',
    amount: num(row.amount, 0),
    paymentMethod: (str(row.payment_method) as PaymentMethod) || 'efectivo',
    concept: strOrEmpty(row.concept),
    date: strOrEmpty(row.date),
    professionalId: str(row.professional_id),
    professionalName: str(row.professional_name),
    receiptNumber: str(row.receipt_number),
    sourceTreatmentPlanId: str(row.treatment_plan_id),
    sourceTreatmentItemId: str(row.source_treatment_item_id),
    notes: str(row.notes),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
    deletedAt: optNum(row.deleted_at) ?? null,
  };
}

export function mapLabOrderRow(row: Row): LabOrder {
  return {
    id: strOrEmpty(row.id),
    workspaceId: strOrEmpty(row.workspace_id),
    patientId: str(row.patient_id),
    patientName: strOrEmpty(row.patient_name),
    providerId: str(row.provider_id),
    providerName: str(row.provider_name),
    workType: strOrEmpty(row.work_type),
    toothFdi: str(row.tooth_fdi),
    shade: str(row.shade),
    sentDate: str(row.sent_date),
    dueDate: str(row.due_date),
    receivedDate: str(row.received_date),
    cost: optNum(row.cost),
    currency: (str(row.currency) as CurrencyCode) || 'UYU',
    status: (str(row.status) as LabOrderStatus) || 'sin_enviar',
    notes: str(row.notes),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
    deletedAt: optNum(row.deleted_at) ?? null,
  };
}

export function mapPatientFileRow(row: Row): PatientFileAttachment {
  const id = strOrEmpty(row.id);
  const storedDataUrl = str(row.data_url);
  return {
    id,
    workspaceId: strOrEmpty(row.workspace_id),
    patientId: strOrEmpty(row.patient_id),
    name: strOrEmpty(row.name),
    category: (str(row.category) as PatientFileCategory) || 'documento',
    mimeType: strOrEmpty(row.mime_type) || 'application/octet-stream',
    sizeBytes: num(row.size_bytes, 0),
    dataUrl: storedDataUrl || `/api/patient-files/${encodeURIComponent(id)}/content`,
    storagePath: str(row.r2_key),
    notes: str(row.notes),
    uploadedBy: str(row.uploaded_by),
    authorUserId: str(row.author_user_id),
    authorWorkspaceId: str(row.author_workspace_id),
    capturedAt: strOrEmpty(row.captured_at),
    createdAt: num(row.created_at),
  };
}

export function mapShareRow(row: Row): PatientShareLink {
  return {
    id: strOrEmpty(row.id),
    ownerWorkspaceId: strOrEmpty(row.owner_workspace_id),
    ownerUserId: str(row.owner_user_id),
    ownerName: strOrEmpty(row.owner_name),
    ownerSpecialty: str(row.owner_specialty),
    ownerLicense: str(row.owner_license),
    patientId: strOrEmpty(row.patient_id),
    patientNameSnapshot: strOrEmpty(row.patient_name_snapshot),
    inviteToken: strOrEmpty(row.invite_token),
    referralNote: str(row.referral_note),
    status: (str(row.status) as PatientShareStatus) || 'pending',
    recipientWorkspaceId: str(row.recipient_workspace_id),
    recipientUserId: str(row.recipient_user_id),
    recipientName: str(row.recipient_name),
    recipientSpecialty: str(row.recipient_specialty),
    recipientLicense: str(row.recipient_license),
    commissionPct: optNum(row.commission_pct) ?? 10,
    commissionCapUsd: optNum(row.commission_cap_usd) ?? 100,
    commissionEarnedUsd: optNum(row.commission_earned_usd) ?? 0,
    acceptedAt: optNum(row.accepted_at),
    revokedAt: optNum(row.revoked_at),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at || row.created_at),
  };
}

export function mapSubscriptionRow(row: Row): WorkspaceSubscription {
  return {
    workspaceId: strOrEmpty(row.workspace_id),
    planTier: (str(row.plan_tier) as SubscriptionPlanTier) || 'trial',
    billingCycle: (str(row.billing_cycle) as SubscriptionBillingCycle) || 'monthly',
    status: (str(row.status) as SubscriptionStatus) || 'trialing',
    trialStartsAt: num(row.trial_starts_at),
    trialEndsAt: num(row.trial_ends_at),
    currentPeriodStart: optNum(row.current_period_start),
    currentPeriodEnd: optNum(row.current_period_end),
    isIndefinite: bool(row.is_indefinite, false),
    isFoundingPromo: bool(row.is_founding_promo, false),
    foundingSlot: optNum(row.founding_slot) ?? null,
    dailyRecordingLimitSec: optNum(row.daily_recording_limit_sec) ?? null,
    lastPaymentMethod: 'bank_transfer',
    pendingTransferId: str(row.pending_transfer_id),
    notes: str(row.notes),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
  };
}

export function mapTransferRequestRow(row: Row): SubscriptionTransferRequest {
  return {
    id: strOrEmpty(row.id),
    workspaceId: strOrEmpty(row.workspace_id),
    userId: str(row.user_id),
    requestedTier: (str(row.requested_tier) as SubscriptionTransferRequest['requestedTier']) || 'base',
    billingCycle: (str(row.billing_cycle) as SubscriptionBillingCycle) || 'monthly',
    amountUsd: num(row.amount_usd, 0),
    payerName: strOrEmpty(row.payer_name),
    bankName: strOrEmpty(row.bank_name),
    transferReference: strOrEmpty(row.transfer_reference),
    notes: str(row.notes),
    status: (str(row.status) as SubscriptionTransferRequest['status']) || 'pending',
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at || row.created_at),
  };
}

export function mapTreatmentCatalogRow(row: Row): TreatmentCatalogItem {
  return {
    id: strOrEmpty(row.id),
    workspaceId: strOrEmpty(row.workspace_id),
    code: str(row.code),
    name: strOrEmpty(row.name),
    category: str(row.category),
    defaultPrice: num(row.default_price, 0),
    currency: (str(row.currency) as CurrencyCode) || 'UYU',
    defaultDurationMin: optNum(row.default_duration_min),
    isActive: bool(row.is_active, true),
    createdAt: num(row.created_at),
    updatedAt: num(row.updated_at),
    deletedAt: optNum(row.deleted_at) ?? null,
  };
}

export function mapReferralCommissionRow(row: Row): ReferralCommission {
  return {
    id: strOrEmpty(row.id),
    shareId: strOrEmpty(row.share_id),
    patientId: strOrEmpty(row.patient_id),
    patientName: strOrEmpty(row.patient_name),
    ownerWorkspaceId: strOrEmpty(row.owner_workspace_id),
    ownerName: str(row.owner_name),
    recipientWorkspaceId: strOrEmpty(row.recipient_workspace_id),
    recipientName: str(row.recipient_name),
    sourceType: (str(row.source_type) as ReferralCommission['sourceType']) || 'transaction',
    sourceId: strOrEmpty(row.source_id),
    treatmentConcept: strOrEmpty(row.treatment_concept),
    originalAmount: num(row.original_amount, 0),
    originalCurrency: (str(row.original_currency) as CurrencyCode) || 'UYU',
    exchangeRateUsed: num(row.exchange_rate_used, 42),
    usdAmount: num(row.usd_amount, 0),
    commissionPct: num(row.commission_pct, 10),
    commissionUsd: num(row.commission_usd, 0),
    status: (str(row.status) as ReferralCommission['status']) || 'accrued',
    createdAt: num(row.created_at),
  };
}
