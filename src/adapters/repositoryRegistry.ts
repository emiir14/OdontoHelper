import type {
  IAuthProvider,
  IGlossaryRepository,
  IPatientFileStore,
  ISessionRepository,
  ISettingsRepository,
  ITranscriptRepository,
} from '../core/interfaces';
import {
  cfAppointmentRepo,
  cfEvolutionRepo,
  cfFinancialTxRepo,
  cfLabOrderRepo,
  cfOdontogramRepo,
  cfPeriodontogramRepo,
  cfProfessionalRepo,
  cfProviderRepo,
  cfPatientRepo,
  cfTreatmentCatalogRepo,
  cfTreatmentPlanRepo,
  CloudflareActivityRepository,
  CloudflareAuthProvider,
  CloudflareCommissionRepository,
  CloudflareGlossaryRepository,
  CloudflarePatientFileStore,
  CloudflarePatientShareRepository,
  CloudflareSessionRepository,
  CloudflareSettingsRepository,
  CloudflareSubscriptionRepository,
  CloudflareTranscriptRepository,
} from './cloudflare/CloudflareRepositories';
import { MemoryAudioStore } from './memory/MemoryAudioStore';

export class CloudRequiredPatientFileError extends Error {
  constructor(
    message = 'Iniciá sesión para acceder o guardar archivos clínicos en la nube.'
  ) {
    super(message);
    this.name = 'CloudRequiredPatientFileError';
  }
}

export const isCloudflareConfigured = (): boolean => true;

export const sharedAudioStore = new MemoryAudioStore();
export const sharedAuthProvider: IAuthProvider = new CloudflareAuthProvider();
export const sharedSessionRepo: ISessionRepository = new CloudflareSessionRepository();
export const sharedTranscriptRepo: ITranscriptRepository = new CloudflareTranscriptRepository();
export const sharedSettingsRepo: ISettingsRepository = new CloudflareSettingsRepository();
export const sharedGlossaryRepo: IGlossaryRepository = new CloudflareGlossaryRepository();
export const sharedPatientFileStore: IPatientFileStore = new CloudflarePatientFileStore();

export const sharedPatientRepo = cfPatientRepo;
export const sharedProviderRepo = cfProviderRepo;
export const sharedAppointmentRepo = cfAppointmentRepo;
export const sharedActivityRepo = new CloudflareActivityRepository();
export const sharedProfessionalRepo = cfProfessionalRepo;
export const sharedEvolutionRepo = cfEvolutionRepo;
export const sharedOdontogramRepo = cfOdontogramRepo;
export const sharedPeriodontogramRepo = cfPeriodontogramRepo;
export const sharedTreatmentPlanRepo = cfTreatmentPlanRepo;
export const sharedTreatmentCatalogRepo = cfTreatmentCatalogRepo;
export const sharedFinancialTxRepo = cfFinancialTxRepo;
export const sharedLabOrderRepo = cfLabOrderRepo;
export const sharedPatientShareRepo = new CloudflarePatientShareRepository();
export const sharedCommissionRepo = new CloudflareCommissionRepository();
export const sharedSubscriptionRepo = new CloudflareSubscriptionRepository();
