import type {
  IAuthProvider,
  IGlossaryRepository,
  IPatientFileStore,
  PatientFileStoreAddOptions,
  ISessionRepository,
  ISettingsRepository,
  ITranscriptRepository,
} from '../../core/interfaces';
import type {
  ActivityLogEntry,
  Appointment,
  AppSettings,
  ClinicProfessional,
  ClinicalEvolutionEntry,
  FinancialTransaction,
  GlossaryEntry,
  LabOrder,
  OdontogramRecord,
  Patient,
  PatientFileAttachment,
  PatientFileUsage,
  PatientShareLink,
  PatientSharePreview,
  Profile,
  Provider,
  ReferralCommission,
  Session,
  SubscriptionTransferRequest,
  TranscriptSegment,
  TreatmentCatalogItem,
  TreatmentPlan,
  Workspace,
  WorkspaceSubscription,
} from '../../core/types';
import { apiRequest, apiUploadFormData, fetchCloudflareBootstrap } from './CloudflareClient';

function createCrudRepository<T extends { id: string }>(
  basePath: string,
  collectionKey: string,
  itemKey: string
) {
  return {
    async getAll(_workspaceId: string): Promise<T[]> {
      const res = await apiRequest<Record<string, T[]>>(basePath, { method: 'GET' });
      return res[collectionKey] || [];
    },
    async create(item: T): Promise<void> {
      await apiRequest<Record<string, T>>(basePath, {
        method: 'POST',
        body: JSON.stringify(item),
      });
    },
    async update(id: string, patch: Partial<T>): Promise<void> {
      await apiRequest<Record<string, T>>(`${basePath}/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
    },
    async delete(id: string): Promise<void> {
      await apiRequest(`${basePath}/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
    },
    async getById(id: string): Promise<T | undefined> {
      const res = await apiRequest<Record<string, T>>(`${basePath}/${encodeURIComponent(id)}`, {
        method: 'GET',
      });
      return res[itemKey];
    },
  };
}

export class CloudflareAuthProvider implements IAuthProvider {
  public async getCurrentWorkspace(): Promise<Workspace> {
    const res = await apiRequest<{ workspace: Workspace }>('/api/auth/me', { method: 'GET' });
    return res.workspace;
  }

  public async getCurrentProfile(): Promise<Profile> {
    const res = await apiRequest<{ profile: Profile }>('/api/auth/me', { method: 'GET' });
    return res.profile;
  }
}

export class CloudflareSessionRepository implements ISessionRepository {
  private readonly crud = createCrudRepository<Session>('/api/sessions', 'sessions', 'session');

  public getAll(workspaceId: string): Promise<Session[]> {
    return this.crud.getAll(workspaceId);
  }

  public async getById(id: string): Promise<Session | undefined> {
    try {
      return await this.crud.getById(id);
    } catch {
      return undefined;
    }
  }

  public create(session: Session): Promise<void> {
    return this.crud.create(session);
  }

  public update(id: string, patch: Partial<Session>): Promise<void> {
    return this.crud.update(id, patch);
  }

  public delete(id: string): Promise<void> {
    return this.crud.delete(id);
  }

  public async findUnclosedRecording(workspaceId: string): Promise<Session | undefined> {
    const list = await this.getAll(workspaceId);
    return list.find((s) => s.status === 'recording' && !s.deletedAt);
  }
}

export class CloudflareTranscriptRepository implements ITranscriptRepository {
  public async getBySessionId(sessionId: string): Promise<TranscriptSegment[]> {
    const res = await apiRequest<{ segments: TranscriptSegment[] }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/transcripts`,
      { method: 'GET' }
    );
    return res.segments || [];
  }

  public async addSegment(segment: TranscriptSegment): Promise<void> {
    await apiRequest(`/api/sessions/${encodeURIComponent(segment.sessionId)}/transcripts`, {
      method: 'POST',
      body: JSON.stringify({ segments: [segment] }),
    });
  }

  public async saveSegments(segments: TranscriptSegment[]): Promise<void> {
    if (segments.length === 0) return;
    const sessionId = segments[0].sessionId;
    await apiRequest(`/api/sessions/${encodeURIComponent(sessionId)}/transcripts`, {
      method: 'PUT',
      body: JSON.stringify({ segments, replace: true }),
    });
  }

  public async updateSegment(id: string, text: string): Promise<void> {
    await apiRequest(`/api/transcripts/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ text }),
    });
  }

  public async updateSegmentSpeaker(id: string, speaker: string | undefined): Promise<void> {
    await apiRequest(`/api/transcripts/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ speaker: speaker ?? null }),
    });
  }

  public async deleteSegment(id: string): Promise<void> {
    await apiRequest(`/api/transcripts/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  public async deleteBySessionId(sessionId: string): Promise<void> {
    await apiRequest(`/api/sessions/${encodeURIComponent(sessionId)}/transcripts`, {
      method: 'DELETE',
    });
  }
}

export class CloudflareSettingsRepository implements ISettingsRepository {
  public async get(_workspaceId: string): Promise<AppSettings> {
    const res = await apiRequest<{ settings: AppSettings }>('/api/settings', { method: 'GET' });
    return res.settings;
  }

  public async update(_workspaceId: string, patch: Partial<AppSettings>): Promise<void> {
    await apiRequest('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  }
}

export class CloudflareGlossaryRepository implements IGlossaryRepository {
  public async getAll(_workspaceId: string): Promise<GlossaryEntry[]> {
    const res = await apiRequest<{ entries: GlossaryEntry[] }>('/api/glossary', { method: 'GET' });
    return res.entries || [];
  }

  public async add(entry: GlossaryEntry): Promise<void> {
    await apiRequest('/api/glossary', {
      method: 'POST',
      body: JSON.stringify(entry),
    });
  }

  public async remove(id: string): Promise<void> {
    await apiRequest(`/api/glossary/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  public async update(id: string, incorrect: string, correct: string): Promise<void> {
    await apiRequest(`/api/glossary/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ incorrect, correct }),
    });
  }

  public async seedDefaultsIfEmpty(_workspaceId: string): Promise<void> {
    // Automatically provisioned server-side in D1 workspace creation.
  }
}

export class CloudflarePatientFileStore implements IPatientFileStore {
  public async getAll(_workspaceId: string): Promise<PatientFileAttachment[]> {
    const res = await apiRequest<{ files: PatientFileAttachment[] }>('/api/patient-files', {
      method: 'GET',
    });
    return res.files || [];
  }

  public async getByPatientId(
    _workspaceId: string,
    patientId: string
  ): Promise<PatientFileAttachment[]> {
    const res = await apiRequest<{ files: PatientFileAttachment[] }>(
      `/api/patient-files?patientId=${encodeURIComponent(patientId)}`,
      { method: 'GET' }
    );
    return res.files || [];
  }

  public async add(
    file: PatientFileAttachment,
    options?: PatientFileStoreAddOptions
  ): Promise<PatientFileAttachment | void> {
    if (options?.fileBlob) {
      // Subida multipart: el binario viaja sin base64 (+33% menos tráfico).
      const form = new FormData();
      form.append('id', file.id);
      form.append('patientId', file.patientId);
      form.append('name', file.name);
      form.append('category', file.category);
      if (file.capturedAt) form.append('capturedAt', file.capturedAt);
      if (file.notes) form.append('notes', file.notes);
      if (file.uploadedBy) form.append('uploadedBy', file.uploadedBy);
      form.append('file', options.fileBlob, file.name);
      if (options.thumbBlob) {
        form.append('thumb', options.thumbBlob, `${file.name}.thumb`);
      }
      const res = await apiUploadFormData<{ file?: PatientFileAttachment }>(
        '/api/patient-files',
        form,
        { onProgress: options.onProgress, signal: options.signal }
      );
      return res.file;
    }
    const payload = options?.thumbDataUrl ? { ...file, thumbDataUrl: options.thumbDataUrl } : file;
    const res = await apiRequest<{ file?: PatientFileAttachment }>('/api/patient-files', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return res.file;
  }

  public async delete(id: string): Promise<void> {
    await apiRequest(`/api/patient-files/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  public async getUsage(_workspaceId: string): Promise<PatientFileUsage> {
    const res = await apiRequest<{ usage: PatientFileUsage }>('/api/patient-files/usage', {
      method: 'GET',
    });
    return res.usage;
  }
}

export class CloudflareActivityRepository {
  public async getAll(_workspaceId: string): Promise<ActivityLogEntry[]> {
    const boot = await fetchCloudflareBootstrap();
    return boot.activityLog || [];
  }

  public async add(entry: ActivityLogEntry): Promise<void> {
    await apiRequest('/api/activity', {
      method: 'POST',
      body: JSON.stringify(entry),
    });
  }

  public async clearAll(_workspaceId: string): Promise<void> {
    await apiRequest('/api/activity', { method: 'DELETE' });
  }
}

export class CloudflarePatientShareRepository {
  public async getAllForWorkspace(_workspaceId: string): Promise<PatientShareLink[]> {
    const res = await apiRequest<{ shares: PatientShareLink[] }>('/api/shares', { method: 'GET' });
    return res.shares || [];
  }

  public async create(share: PatientShareLink): Promise<PatientShareLink> {
    const res = await apiRequest<{ share: PatientShareLink }>('/api/shares', {
      method: 'POST',
      body: JSON.stringify(share),
    });
    return res.share;
  }

  public async getPreviewByToken(
    token: string,
    _callerWorkspaceId?: string
  ): Promise<PatientSharePreview | null> {
    try {
      const res = await apiRequest<{ preview: PatientSharePreview }>(
        `/api/shares/preview/${encodeURIComponent(token)}`,
        { method: 'GET' }
      );
      return res.preview || null;
    } catch {
      return null;
    }
  }

  public async acceptShare(input: {
    token: string;
    recipientWorkspaceId: string;
    recipientUserId?: string;
    recipientName: string;
    recipientSpecialty?: string;
    recipientLicense?: string;
  }): Promise<PatientShareLink> {
    const res = await apiRequest<{ share: PatientShareLink }>('/api/shares/accept', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return res.share;
  }

  public async unlinkShare(shareId: string): Promise<void> {
    await apiRequest(`/api/shares/${encodeURIComponent(shareId)}`, { method: 'DELETE' });
  }
}

export class CloudflareSubscriptionRepository {
  public async getForWorkspace(_workspaceId: string): Promise<WorkspaceSubscription | null> {
    const boot = await fetchCloudflareBootstrap();
    return boot.subscription;
  }

  public async listTransferRequests(
    _workspaceId: string
  ): Promise<SubscriptionTransferRequest[]> {
    const boot = await fetchCloudflareBootstrap();
    return boot.transferRequests || [];
  }

  public async submitTransferRequest(req: SubscriptionTransferRequest): Promise<void> {
    await apiRequest('/api/subscriptions/transfer', {
      method: 'POST',
      body: JSON.stringify(req),
    });
  }
}

export const cfPatientRepo = createCrudRepository<Patient>('/api/patients', 'patients', 'patient');
export const cfProviderRepo = createCrudRepository<Provider>(
  '/api/providers',
  'providers',
  'provider'
);
export const cfAppointmentRepo = createCrudRepository<Appointment>(
  '/api/appointments',
  'appointments',
  'appointment'
);
export const cfProfessionalRepo = createCrudRepository<ClinicProfessional>(
  '/api/professionals',
  'professionals',
  'professional'
);
export const cfEvolutionRepo = createCrudRepository<ClinicalEvolutionEntry>(
  '/api/evolutions',
  'evolutions',
  'evolution'
);
export const cfOdontogramRepo = createCrudRepository<OdontogramRecord>(
  '/api/odontograms',
  'odontograms',
  'odontogram'
);
export const cfTreatmentPlanRepo = createCrudRepository<TreatmentPlan>(
  '/api/treatment-plans',
  'treatmentPlans',
  'plan'
);
export const cfTreatmentCatalogRepo = createCrudRepository<TreatmentCatalogItem>(
  '/api/treatment-catalog',
  'items',
  'item'
);
const baseTxRepo = createCrudRepository<FinancialTransaction>(
  '/api/transactions',
  'transactions',
  'transaction'
);
export const cfFinancialTxRepo = {
  ...baseTxRepo,
  async create(item: FinancialTransaction): Promise<void> {
    return (await apiRequest<{
      transaction?: FinancialTransaction;
      accruedCommission?: ReferralCommission | null;
      updatedShare?: PatientShareLink | null;
    }>('/api/transactions', {
      method: 'POST',
      body: JSON.stringify(item),
    })) as unknown as void;
  },
  async createWithCommission(item: FinancialTransaction): Promise<{
    transaction?: FinancialTransaction;
    accruedCommission?: ReferralCommission | null;
    updatedShare?: PatientShareLink | null;
  }> {
    return apiRequest<{
      transaction?: FinancialTransaction;
      accruedCommission?: ReferralCommission | null;
      updatedShare?: PatientShareLink | null;
    }>('/api/transactions', {
      method: 'POST',
      body: JSON.stringify(item),
    });
  },
  async recordTreatment(input: {
    transaction: FinancialTransaction;
    evolution?: ClinicalEvolutionEntry | null;
  }): Promise<{
    transaction?: FinancialTransaction | null;
    evolution?: ClinicalEvolutionEntry | null;
    accruedCommission?: ReferralCommission | null;
    updatedShare?: PatientShareLink | null;
  }> {
    return apiRequest<{
      transaction?: FinancialTransaction | null;
      evolution?: ClinicalEvolutionEntry | null;
      accruedCommission?: ReferralCommission | null;
      updatedShare?: PatientShareLink | null;
    }>('/api/treatments/record', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
};
export const cfLabOrderRepo = createCrudRepository<LabOrder>(
  '/api/lab-orders',
  'labOrders',
  'order'
);
