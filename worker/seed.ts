import { DEFAULT_DENTAL_GLOSSARY } from '../config/glossary.ts';
import { COMMON_DENTAL_PROCEDURES } from '../src/core/clinic/clinicHelpers.ts';
import {
  FOUNDING_PROMO_DAILY_RECORDING_SEC,
  FOUNDING_PROMO_FREE_DAYS,
  FREE_TRIAL_DAYS,
  TRIAL_DAILY_RECORDING_SEC,
} from '../src/core/clinic/subscriptionPlans.ts';
import type { Patient, Provider } from '../src/core/types.ts';
import { generateOpaqueToken, hashPassword } from './crypto.ts';
import { INIT_SCHEMA_STATEMENTS } from './schema.ts';
import type { D1Database, D1PreparedStatement } from './types.ts';

export const DEMO_WORKSPACE_ID = 'ws_demo_odonto';
export const DEMO_WORKSPACE_NAME = 'Consultorio Odontológico Dr. Test';
export const DEMO_USER_ID = 'usr_drtest';
export const DEMO_USER_EMAIL = 'drtest@odontohelper.local';
export const DEMO_USERNAME = 'drtest';
export const DEMO_OWNER_PROFESSIONAL_ID = 'prof_drtest_owner';

const SEED_TIMESTAMP = 1765000000000;
const DAY_MS = 24 * 60 * 60 * 1000;

function makeAvatarSvgDataUrl(initials: string, bgHex: string, fgHex = '#ffffff'): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><rect width="128" height="128" rx="64" fill="${bgHex}"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="${fgHex}" font-family="Arial,sans-serif" font-size="44" font-weight="700">${initials}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/**
 * Strictly 2 seeded patients with ALL Patient, PatientAnamnesis, and PatientPhysicalExam fields populated.
 */
export const SEED_PATIENTS: Patient[] = [
  {
    id: 'pat_seed_01',
    workspaceId: DEMO_WORKSPACE_ID,
    fullName: 'Valentina Sofía Rodríguez Méndez',
    dni: '4.892.315-7',
    birthDate: '1991-06-14',
    age: '35',
    gender: 'F',
    phone: '099 412 870',
    secondaryPhone: '2711 4590',
    email: 'valentina.rodriguez@correo.uy',
    address: 'Bvar. España 2480, Apto. 402, Pocitos, Montevideo',
    groupTag: 'Ortodoncia y Estética',
    photoDataUrl: makeAvatarSvgDataUrl('VR', '#0d9488'),
    insuranceProvider: 'MP Medicina Personalizada',
    insuranceNumber: 'MP-884210',
    documentType: 'CI',
    occupation: 'Arquitecta',
    maritalStatus: 'Soltera',
    emergencyContactName: 'Carlos Rodríguez (Padre)',
    emergencyContactPhone: '099 310 520',
    allergies: 'Alergia leve al látex y sulfamidas',
    medicalHistory:
      'Sin cirugías mayores previas. Episodios ocasionales de cefalea tensional asociados a bruxismo nocturno.',
    chiefComplaint:
      'Sensibilidad al frío en cuadrante inferior izquierdo (pieza 3.6) y control de placa oclusal.',
    notes:
      'Prefiere turnos matutinos antes de las 11:00. Solicitar radiografía periapical de control en próxima visita.',
    nextControlDate: '2026-12-22',
    nextControlNote: 'Control de sensibilidad en pieza 3.6 y ajuste de placa miorrelajante',
    sourceSessionId: 'registro_inicial',
    anamnesis: {
      diabetes: false,
      hypertension: false,
      heartCondition: false,
      coagulationDisorder: false,
      pregnancy: false,
      bruxism: true,
      smoking: false,
      anesthesiaReaction: false,
      infectiousHistory: false,
      takesMedication: true,
      medicationDetail: 'Citrato de magnesio 400 mg/día por la noche',
      otherNotes: 'Usa placa de descarga acrílica superior desde hace 14 meses.',
      updatedAt: SEED_TIMESTAMP,
    },
    physicalExam: {
      bloodPressure: '115/75 mmHg',
      mucosa: 'Mucosa yugal, labial y palatina normocoloreadas e hidratadas; leve línea alba bilateral',
      lymphNodes: 'Cadenas submandibulares y cervicales no palpables, indoloras',
      tmj: 'Leve chasquido articular derecho en apertura máxima sin desviación ni bloqueo',
      occlusion: 'Clase I de Angle bilateral, sobremordida 2 mm, facetas de desgaste en caninos',
      oralHygiene: 'Buena higiene oral; mínimo cálculo supragingival lingual inferior',
      observations:
        'Desgaste incisal leve compatible con bruxismo nocturno. Encías sin sangrado al sondaje.',
      updatedAt: SEED_TIMESTAMP,
    },
    createdAt: SEED_TIMESTAMP,
    updatedAt: SEED_TIMESTAMP,
    deletedAt: null,
  },
  {
    id: 'pat_seed_02',
    workspaceId: DEMO_WORKSPACE_ID,
    fullName: 'Martín Alejandro Pereyra Silva',
    dni: '3.641.809-2',
    birthDate: '1978-11-03',
    age: '48',
    gender: 'M',
    phone: '098 765 210',
    secondaryPhone: '2408 9912',
    email: 'martin.pereyra@empresa.uy',
    address: 'Av. 18 de Julio 1845, Piso 6, Cordón, Montevideo',
    groupTag: 'Rehabilitación e Implantes',
    photoDataUrl: makeAvatarSvgDataUrl('MP', '#0f766e'),
    insuranceProvider: 'CASMU Seguro Privado',
    insuranceNumber: 'CAS-339104',
    documentType: 'CI',
    occupation: 'Contador Público',
    maritalStatus: 'Casado',
    emergencyContactName: 'Lucía Silva (Cónyuge)',
    emergencyContactPhone: '098 112 340',
    allergies: 'Penicilina y amoxicilina (urticaria cutánea documentada)',
    medicalHistory:
      'Hipertensión arterial esencial controlada desde 2021. Ex fumador (dejó hace 4 años).',
    chiefComplaint:
      'Evaluación protésica para rehabilitación con implante unitario en zona 4.6 y control periodontal.',
    notes:
      'Requiere profilaxis antibiótica alternativa con clindamicina o azitromicina ante procedimientos quirúrgicos.',
    nextControlDate: '2027-01-12',
    nextControlNote: 'Control postoperatorio y toma de registro digital para corona sobre implante 4.6',
    sourceSessionId: 'registro_inicial',
    anamnesis: {
      diabetes: false,
      hypertension: true,
      heartCondition: false,
      coagulationDisorder: false,
      pregnancy: false,
      bruxism: false,
      smoking: false,
      anesthesiaReaction: false,
      infectiousHistory: false,
      takesMedication: true,
      medicationDetail: 'Losartán 50 mg/día por la mañana',
      otherNotes: 'Control cardiológico anual al día. Presión arterial estable.',
      updatedAt: SEED_TIMESTAMP,
    },
    physicalExam: {
      bloodPressure: '128/82 mmHg',
      mucosa: 'Mucosa oral íntegra, hidratada, sin lesiones blancas ni eritematosas',
      lymphNodes: 'Sin adenopatías palpables en región submentoniana ni cervical',
      tmj: 'Apertura bucal 44 mm sin ruidos articulares ni dolor muscular a la palpación',
      occlusion: 'Estable en sector anterior, ausencia clínica de pieza 4.6 con espacio mesiodistal conservado',
      oralHygiene: 'Higiene moderada; placa bacteriana leve en caras linguales de molares inferiores',
      observations:
        'Reborde alveolar cicatrizado en zona 4.6 con buena disponibilidad ósea vestibular-lingual.',
      updatedAt: SEED_TIMESTAMP,
    },
    createdAt: SEED_TIMESTAMP + 1000,
    updatedAt: SEED_TIMESTAMP + 1000,
    deletedAt: null,
  },
];

/**
 * Strictly 1 seeded provider with ALL Provider fields populated.
 */
export const SEED_PROVIDERS: Provider[] = [
  {
    id: 'prov_seed_01',
    workspaceId: DEMO_WORKSPACE_ID,
    name: 'Laboratorio Dental Río de la Plata',
    category: 'laboratorio',
    contactName: 'Téc. Dental Federico Álvarez',
    taxId: 'RUT 21-489203-0018',
    phone: '094 550 820',
    email: 'pedidos@labriodelaplata.uy',
    address: 'Av. Italia 2910, Local 3, Tres Cruces, Montevideo',
    specialtyOrProducts:
      'Coronas de circonio monolítico, disilicato de litio, prótesis sobre implantes y placas miorrelajantes CAD/CAM',
    paymentTerms: 'Cuenta corriente mensual a 30 días (transferencia BROU o efectivo UYU/USD)',
    notes:
      'Retiro y entrega sin costo en Montevideo de lunes a viernes de 09:00 a 18:00 hs. Acepta escaneos STL.',
    sourceSessionId: 'registro_inicial',
    createdAt: SEED_TIMESTAMP,
    updatedAt: SEED_TIMESTAMP,
    deletedAt: null,
  },
];

export function slugifyWorkspaceName(name: string, fallbackId: string): string {
  const clean = name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return clean || fallbackId;
}

async function runBatchChunked(db: D1Database, statements: D1PreparedStatement[]): Promise<void> {
  const CHUNK_SIZE = 50;
  for (let i = 0; i < statements.length; i += CHUNK_SIZE) {
    await db.batch(statements.slice(i, i + CHUNK_SIZE));
  }
}

function buildTreatmentCatalogSeedStatements(
  db: D1Database,
  workspaceId: string,
  now: number
): D1PreparedStatement[] {
  return COMMON_DENTAL_PROCEDURES.map((proc, idx) =>
    db
      .prepare(
        `INSERT OR IGNORE INTO treatment_catalog (
           id, workspace_id, code, name, category, default_price, currency,
           default_duration_min, is_active, created_at, updated_at, deleted_at
         ) VALUES (?, ?, ?, ?, ?, ?, 'UYU', ?, 1, ?, ?, NULL)`
      )
      .bind(
        `tcat_${workspaceId}_${idx}`,
        workspaceId,
        proc.code,
        proc.name,
        proc.category,
        proc.defaultPrice,
        proc.defaultDurationMin,
        now,
        now
      )
  );
}

export async function provisionWorkspaceDefaults(
  db: D1Database,
  input: {
    workspaceId: string;
    workspaceName: string;
    ownerUserId: string;
    ownerFullName: string;
    ownerEmail: string;
    ownerProfessionalId: string;
    isDemoWorkspace?: boolean;
    foundingSlot?: number | null;
    intendedPlan?: string;
    intendedCycle?: string;
    now?: number;
  }
): Promise<void> {
  const now = input.now ?? Date.now();
  const feedToken = `ohcal_${generateOpaqueToken(18)}`;
  const slug = slugifyWorkspaceName(input.workspaceName, input.workspaceId);
  const billingCycle =
    input.intendedCycle === 'quarterly' || input.intendedCycle === 'annual'
      ? input.intendedCycle
      : 'monthly';
  const foundingSlot =
    !input.isDemoWorkspace && typeof input.foundingSlot === 'number' && input.foundingSlot > 0
      ? input.foundingSlot
      : null;
  const isFoundingPromo = Boolean(foundingSlot);
  const trialDays = isFoundingPromo ? FOUNDING_PROMO_FREE_DAYS : FREE_TRIAL_DAYS;
  // La demo no tiene tope; todo workspace en prueba (fundador o 7 días) queda en 1 h/día.
  const dailyRecordingLimitSec = input.isDemoWorkspace
    ? null
    : isFoundingPromo
    ? FOUNDING_PROMO_DAILY_RECORDING_SEC
    : TRIAL_DAILY_RECORDING_SEC;

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT OR IGNORE INTO workspaces (id, name, slug, owner_user_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .bind(input.workspaceId, input.workspaceName, slug, input.ownerUserId, now, now),

    db
      .prepare(
        `INSERT OR IGNORE INTO workspace_members (id, workspace_id, user_id, role, created_at)
         VALUES (?, ?, ?, 'owner', ?)`
      )
      .bind(`wm_${input.workspaceId}_${input.ownerUserId}`, input.workspaceId, input.ownerUserId, now),

    db
      .prepare(
        `INSERT OR IGNORE INTO clinic_professionals (
           id, workspace_id, name, specialty, license_number, role, email, phone, color, can_view_finance, active, created_at, updated_at, deleted_at
         ) VALUES (?, ?, ?, ?, ?, 'owner', ?, ?, '#0d9488', 1, 1, ?, ?, NULL)`
      )
      .bind(
        input.ownerProfessionalId,
        input.workspaceId,
        input.ownerFullName,
        'Odontología General',
        input.isDemoWorkspace ? 'UY-1042' : '',
        input.ownerEmail,
        input.isDemoWorkspace ? '099 100 200' : '',
        now,
        now
      ),

    db
      .prepare(
        `INSERT OR IGNORE INTO settings (
           workspace_id, theme, transcription_mode, currency_display, show_currency_code,
           noise_suppression, selected_audio_device_id, require_consent, auto_transcribe,
           sample_rate, active_professional_id, onboarding_completed, calendar_feed_token,
           usd_exchange_rate, catalog_seeded, updated_at
         ) VALUES (?, 'system', 'dental', 'UYU', 0, 1, NULL, 1, 1, 16000, ?, 1, ?, 42, 1, ?)`
      )
      .bind(input.workspaceId, input.ownerProfessionalId, feedToken, now),

    db
      .prepare(
        `INSERT OR IGNORE INTO workspace_subscriptions (
           workspace_id, plan_tier, billing_cycle, status, trial_starts_at, trial_ends_at,
           current_period_start, current_period_end, is_indefinite, is_founding_promo,
           founding_slot, daily_recording_limit_sec, last_payment_method, notes, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, 'bank_transfer', ?, ?, ?)`
      )
      .bind(
        input.workspaceId,
        input.isDemoWorkspace ? 'base' : 'trial',
        input.isDemoWorkspace ? 'annual' : billingCycle,
        input.isDemoWorkspace ? 'active' : 'trialing',
        now,
        now + trialDays * DAY_MS,
        input.isDemoWorkspace ? now : null,
        input.isDemoWorkspace ? 1 : 0,
        isFoundingPromo ? 1 : 0,
        foundingSlot,
        dailyRecordingLimitSec,
        input.isDemoWorkspace
          ? 'Plan Base activo · Cuenta demo Dr. Test'
          : isFoundingPromo
          ? `Mes gratis promocional (#${foundingSlot}/5) · Tope 1 h/día de grabación`
          : input.intendedPlan
          ? `Prueba gratuita de 7 días (plan elegido: ${input.intendedPlan}) · Tope 1 h/día`
          : 'Prueba gratuita de 7 días · Tope 1 h/día de grabación',
        now,
        now
      ),
  ];

  DEFAULT_DENTAL_GLOSSARY.forEach((entry, idx) => {
    statements.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO glossary_entries (id, workspace_id, incorrect, correct, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .bind(`glo_${input.workspaceId}_${idx}`, input.workspaceId, entry.incorrect, entry.correct, now, now)
    );
  });

  statements.push(...buildTreatmentCatalogSeedStatements(db, input.workspaceId, now));

  await runBatchChunked(db, statements);
}

async function ensureColumnExists(
  db: D1Database,
  table: string,
  column: string,
  definition: string
): Promise<void> {
  const res = await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>();
  const exists = res.results.some((col) => col.name === column);
  if (!exists) {
    await db.prepare(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`).run();
  }
}

async function ensureColumnDropped(
  db: D1Database,
  table: string,
  column: string
): Promise<void> {
  const res = await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>();
  const exists = res.results.some((col) => col.name === column);
  if (exists) {
    await db.prepare(`ALTER TABLE ${table} DROP COLUMN ${column}`).run();
  }
}

async function ensureSchemaUpgrades(db: D1Database): Promise<void> {
  await ensureColumnExists(db, 'sessions', 'intake_target', 'TEXT');
  await ensureColumnExists(db, 'clinical_evolutions', 'source_treatment_item_id', 'TEXT');
  await ensureColumnExists(db, 'users', 'founding_slot', 'INTEGER');
  await ensureColumnExists(db, 'settings', 'usd_exchange_rate', 'REAL NOT NULL DEFAULT 42');
  await ensureColumnExists(db, 'settings', 'catalog_seeded', 'INTEGER NOT NULL DEFAULT 0');
  await ensureColumnExists(db, 'patient_shares', 'commission_pct', 'REAL NOT NULL DEFAULT 10');
  await ensureColumnExists(db, 'patient_shares', 'commission_cap_usd', 'REAL NOT NULL DEFAULT 100');
  await ensureColumnExists(db, 'patient_shares', 'commission_earned_usd', 'REAL NOT NULL DEFAULT 0');
  await ensureColumnExists(db, 'workspace_subscriptions', 'is_founding_promo', 'INTEGER NOT NULL DEFAULT 0');
  await ensureColumnExists(db, 'workspace_subscriptions', 'founding_slot', 'INTEGER');
  await ensureColumnExists(db, 'workspace_subscriptions', 'daily_recording_limit_sec', 'INTEGER');
  await ensureColumnExists(db, 'patient_files', 'sha256', 'TEXT');
  await ensureColumnExists(db, 'patient_files', 'thumb_key', 'TEXT');
  await ensureColumnExists(db, 'patient_files', 'thumb_mime_type', 'TEXT');

  await ensureColumnDropped(db, 'settings', 'audio_cloud_tier');
  await ensureColumnDropped(db, 'settings', 'audio_cloud_auto_sync');
  await ensureColumnDropped(db, 'sessions', 'recorded_device_id');
  await ensureColumnDropped(db, 'sessions', 'recorded_device_label');
  await ensureColumnDropped(db, 'sessions', 'audio_cloud_status');
  await ensureColumnDropped(db, 'sessions', 'audio_cloud_key');
  await ensureColumnDropped(db, 'sessions', 'audio_cloud_bytes');
  await ensureColumnDropped(db, 'sessions', 'audio_cloud_codec');
  await ensureColumnDropped(db, 'sessions', 'audio_cloud_duration_sec');

  // One-time backfill of default dental treatment catalog for existing workspaces that have not been seeded yet
  const unseeded = await db
    .prepare(`SELECT workspace_id FROM settings WHERE catalog_seeded = 0`)
    .all<{ workspace_id: string }>();

  if (unseeded.results.length > 0) {
    const now = Date.now();
    const stmts: D1PreparedStatement[] = [];
    for (const row of unseeded.results) {
      const existingCount = await db
        .prepare(`SELECT COUNT(*) AS cnt FROM treatment_catalog WHERE workspace_id = ?`)
        .bind(row.workspace_id)
        .first<{ cnt: number }>();
      if ((existingCount?.cnt || 0) === 0) {
        stmts.push(...buildTreatmentCatalogSeedStatements(db, row.workspace_id, now));
      }
      stmts.push(
        db
          .prepare(`UPDATE settings SET catalog_seeded = 1 WHERE workspace_id = ?`)
          .bind(row.workspace_id)
      );
    }
    if (stmts.length > 0) {
      await runBatchChunked(db, stmts);
    }
  }
}

const initializedDbs = new WeakMap<object, Promise<void>>();

/**
 * Subir esta versión cuando cambien `INIT_SCHEMA_STATEMENTS` o `ensureSchemaUpgrades`.
 * Así cada isolate nuevo resuelve el estado del esquema con 2 lecturas baratas en D1
 * en lugar de re-ejecutar todo el DDL (26 tablas + PRAGMAs) en cada arranque en frío.
 */
const SCHEMA_VERSION = '2026-12-17.1';

export async function ensureDatabaseReady(db: D1Database): Promise<void> {
  const existing = initializedDbs.get(db as unknown as object);
  if (existing) {
    return existing;
  }

  const initPromise = (async () => {
    await db
      .prepare(`CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`)
      .run();
    const versionRow = await db
      .prepare(`SELECT value FROM app_meta WHERE key = 'schema_version' LIMIT 1`)
      .first<{ value: string }>();

    if (versionRow?.value === SCHEMA_VERSION) {
      return;
    }

    const tableStatements = INIT_SCHEMA_STATEMENTS.filter(
      (sql) => !/^CREATE\s+(?:UNIQUE\s+)?INDEX\b/i.test(sql.trim())
    );
    const indexStatements = INIT_SCHEMA_STATEMENTS.filter((sql) =>
      /^CREATE\s+(?:UNIQUE\s+)?INDEX\b/i.test(sql.trim())
    );
    await runBatchChunked(
      db,
      tableStatements.map((sql) => db.prepare(sql))
    );
    await ensureSchemaUpgrades(db);
    if (indexStatements.length > 0) {
      await runBatchChunked(
        db,
        indexStatements.map((sql) => db.prepare(sql))
      );
    }

    const existingDemoUser = await db
      .prepare(`SELECT id FROM users WHERE id = ?`)
      .bind(DEMO_USER_ID)
      .first<{ id: string }>();

    if (!existingDemoUser) {
      const demoPassHash = await hashPassword('test');
      await db
        .prepare(
          `INSERT OR IGNORE INTO users (id, email, username, password_hash, full_name, default_workspace_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          DEMO_USER_ID,
          DEMO_USER_EMAIL,
          DEMO_USERNAME,
          demoPassHash,
          'Dr. Test',
          DEMO_WORKSPACE_ID,
          SEED_TIMESTAMP,
          SEED_TIMESTAMP
        )
        .run();

      await provisionWorkspaceDefaults(db, {
        workspaceId: DEMO_WORKSPACE_ID,
        workspaceName: DEMO_WORKSPACE_NAME,
        ownerUserId: DEMO_USER_ID,
        ownerFullName: 'Dr. Test',
        ownerEmail: DEMO_USER_EMAIL,
        ownerProfessionalId: DEMO_OWNER_PROFESSIONAL_ID,
        isDemoWorkspace: true,
        now: SEED_TIMESTAMP,
      });

      const seedEntities: D1PreparedStatement[] = [
        ...SEED_PATIENTS.map((p) =>
          db
            .prepare(
              `INSERT OR IGNORE INTO patients (
                id, workspace_id, full_name, dni, birth_date, age, gender, phone, secondary_phone,
                email, address, group_tag, photo_data_url, insurance_provider, insurance_number,
                document_type, occupation, marital_status, emergency_contact_name, emergency_contact_phone,
                allergies, medical_history, chief_complaint, notes, next_control_date, next_control_note,
                anamnesis_json, physical_exam_json, source_session_id, created_at, updated_at, deleted_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
            )
            .bind(
              p.id,
              p.workspaceId,
              p.fullName,
              p.dni ?? null,
              p.birthDate ?? null,
              p.age ?? null,
              p.gender ?? null,
              p.phone ?? null,
              p.secondaryPhone ?? null,
              p.email ?? null,
              p.address ?? null,
              p.groupTag ?? null,
              p.photoDataUrl ?? null,
              p.insuranceProvider ?? null,
              p.insuranceNumber ?? null,
              p.documentType ?? null,
              p.occupation ?? null,
              p.maritalStatus ?? null,
              p.emergencyContactName ?? null,
              p.emergencyContactPhone ?? null,
              p.allergies ?? null,
              p.medicalHistory ?? null,
              p.chiefComplaint ?? null,
              p.notes ?? null,
              p.nextControlDate ?? null,
              p.nextControlNote ?? null,
              JSON.stringify(p.anamnesis || {}),
              JSON.stringify(p.physicalExam || {}),
              p.sourceSessionId ?? null,
              p.createdAt,
              p.updatedAt
            )
        ),
        ...SEED_PROVIDERS.map((prov) =>
          db
            .prepare(
              `INSERT OR IGNORE INTO providers (
                id, workspace_id, name, category, contact_name, tax_id, phone, email, address,
                specialty_or_products, payment_terms, notes, source_session_id, created_at, updated_at, deleted_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
            )
            .bind(
              prov.id,
              prov.workspaceId,
              prov.name,
              prov.category,
              prov.contactName ?? null,
              prov.taxId ?? null,
              prov.phone ?? null,
              prov.email ?? null,
              prov.address ?? null,
              prov.specialtyOrProducts ?? null,
              prov.paymentTerms ?? null,
              prov.notes ?? null,
              prov.sourceSessionId ?? null,
              prov.createdAt,
              prov.updatedAt
            )
        ),
      ];

      await runBatchChunked(db, seedEntities);
    }

    await db
      .prepare(
        `INSERT INTO app_meta (key, value) VALUES ('schema_version', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      )
      .bind(SCHEMA_VERSION)
      .run();
  })().catch((err) => {
    initializedDbs.delete(db as unknown as object);
    throw err;
  });

  initializedDbs.set(db as unknown as object, initPromise);
  return initPromise;
}
