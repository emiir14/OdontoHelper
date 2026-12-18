import {
  PAYMENT_METHOD_LABELS,
  buildCsvString,
  calculateTreatmentItemSubtotal,
  toLocalIsoDate,
} from '../clinic/clinicHelpers';
import type {
  Appointment,
  AppSettings,
  ClinicProfessional,
  ClinicalEvolutionEntry,
  FinancialTransaction,
  GlossaryEntry,
  LabOrder,
  OdontogramRecord,
  Patient,
  PeriodontogramRecord,
  Provider,
  ReferralCommission,
  Session,
  TranscriptSegment,
  TreatmentCatalogItem,
  TreatmentPlan,
  Workspace,
} from '../types';

export interface ZipEntryInput {
  name: string;
  content: string | Uint8Array;
  modifiedAt?: Date;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);
  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

/**
 * Pure-TypeScript PKZIP archive builder (STORE mode + UTF-8 filenames).
 * Runs 100% in the browser with zero external dependencies and zero server load.
 */
export function buildZipArchive(entries: ZipEntryInput[]): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const cleanName = entry.name.replace(/^\/+/, '');
    const nameBytes = encoder.encode(cleanName);
    const dataBytes =
      typeof entry.content === 'string' ? encoder.encode(entry.content) : entry.content;
    const crc = computeCrc32(dataBytes);
    const { dosTime, dosDate } = toDosDateTime(entry.modifiedAt || new Date());

    // Local file header (30 bytes + filename)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // method 0: STORE
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    // Central directory header (46 bytes + filename)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    localParts.push(localHeader, dataBytes);
    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  const centralDirSize = centralParts.reduce((sum, p) => sum + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralDirSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalBytes = offset + centralDirSize + eocd.length;
  const result = new Uint8Array(totalBytes);
  let cursor = 0;
  for (const part of localParts) {
    result.set(part, cursor);
    cursor += part.length;
  }
  for (const part of centralParts) {
    result.set(part, cursor);
    cursor += part.length;
  }
  result.set(eocd, cursor);
  return result;
}

export interface ClinicBackupAttachment {
  id: string;
  patientId: string;
  patientName?: string;
  name: string;
  category: string;
  mimeType: string;
  sizeBytes: number;
  capturedAt: string;
  notes?: string;
  uploadedBy?: string;
  sha256?: string;
  /** Contenido binario descargado del almacenamiento clínico (opcional). */
  content?: Uint8Array;
  contentUnavailable?: boolean;
}

export interface ClinicBackupInput {
  workspace: Workspace | null;
  practitionerName: string;
  exportedAt?: Date;
  patients: Patient[];
  clinicalEvolutions: ClinicalEvolutionEntry[];
  odontograms: OdontogramRecord[];
  periodontograms: PeriodontogramRecord[];
  treatmentPlans: TreatmentPlan[];
  treatmentCatalog: TreatmentCatalogItem[];
  financialTransactions: FinancialTransaction[];
  referralCommissions: ReferralCommission[];
  appointments: Appointment[];
  providers: Provider[];
  labOrders: LabOrder[];
  sessions: Session[];
  transcriptSegments?: TranscriptSegment[];
  professionals?: ClinicProfessional[];
  glossary?: GlossaryEntry[];
  settings?: AppSettings | null;
  /** Archivos clínicos adjuntos (radiografías, fotos, PDF, DICOM). */
  patientFiles?: ClinicBackupAttachment[];
}

export interface ClinicBackupSummary {
  patientsCount: number;
  evolutionsCount: number;
  sessionsCount: number;
  treatmentPlansCount: number;
  transactionsCount: number;
  appointmentsCount: number;
  labOrdersCount: number;
  providersCount: number;
  fileCount: number;
  attachmentsCount: number;
  attachmentsIncludedCount: number;
  attachmentsUnavailableCount: number;
  attachmentsBytes: number;
}

const TX_TYPE_LABELS: Record<FinancialTransaction['type'], string> = {
  payment: 'Ingreso (Cobro)',
  expense: 'Egreso (Gasto)',
  charge: 'Cargo / Tratamiento facturado',
};

const APPOINTMENT_STATUS_LABELS: Record<Appointment['status'], string> = {
  pending: 'Pendiente',
  confirmed: 'Confirmada',
  waiting: 'En sala de espera',
  in_progress: 'En atención',
  completed: 'Atendido',
  cancelled: 'Cancelada',
};

const PLAN_STATUS_LABELS: Record<TreatmentPlan['status'], string> = {
  borrador: 'Borrador',
  presentado: 'Presentado',
  aprobado: 'Aprobado',
  en_curso: 'En curso',
  finalizado: 'Finalizado',
};

const LAB_STATUS_LABELS: Record<LabOrder['status'], string> = {
  sin_enviar: 'Sin enviar',
  en_laboratorio: 'En laboratorio',
  en_clinica: 'En clínica',
  instalado: 'Instalado',
};

function sanitizeFileSlug(text: string): string {
  const cleaned = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'consultorio';
}

function sanitizeBackupFilename(name: string): string {
  const base = (name || 'archivo')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/[\u0000-\u001f]/g, '')
    .replace(/^\.+/, '_')
    .trim()
    .slice(0, 140);
  return base || 'archivo';
}

function formatEpochDateTime(ts?: number | null): { date: string; time: string } {
  if (!ts || !Number.isFinite(ts)) return { date: '', time: '' };
  const d = new Date(ts);
  return {
    date: toLocalIsoDate(d),
    time: d.toLocaleTimeString('es-UY', { hour: '2-digit', minute: '2-digit' }),
  };
}

export function buildClinicBackupEntries(input: ClinicBackupInput): {
  entries: ZipEntryInput[];
  summary: ClinicBackupSummary;
} {
  const exportedAt = input.exportedAt || new Date();
  const clinicName = input.workspace?.name?.trim() || 'Consultorio Odontológico';
  const myWorkspaceId = input.workspace?.id || '';

  const patientMap = new Map<string, Patient>();
  for (const p of input.patients) {
    patientMap.set(p.id, p);
  }
  const providerMap = new Map<string, Provider>();
  for (const pr of input.providers) {
    providerMap.set(pr.id, pr);
  }

  const segmentsBySession = new Map<string, TranscriptSegment[]>();
  for (const seg of input.transcriptSegments || []) {
    const existing = segmentsBySession.get(seg.sessionId);
    if (existing) {
      existing.push(seg);
    } else {
      segmentsBySession.set(seg.sessionId, [seg]);
    }
  }
  for (const list of segmentsBySession.values()) {
    list.sort((a, b) => a.start - b.start);
  }

  // 1. Pacientes / Fichas clínicas
  const patientsSorted = [...input.patients].sort((a, b) =>
    a.fullName.localeCompare(b.fullName, 'es')
  );
  const patientsCsv = buildCsvString(
    [
      'ID',
      'Nombre completo',
      'Tipo doc.',
      'Documento',
      'Fecha nacimiento',
      'Sexo',
      'Teléfono',
      'Tel. secundario',
      'Email',
      'Dirección',
      'Obra social / Cobertura',
      'N° afiliado',
      'Alergias',
      'Antecedentes médicos',
      'Medicación actual',
      'Motivo consulta',
      'Próximo control',
      'Nota próximo control',
      'Etiqueta',
      'Notas generales',
      'Fecha alta',
    ],
    patientsSorted.map((p) => [
      p.id,
      p.fullName,
      p.documentType || '',
      p.dni || '',
      p.birthDate || '',
      p.gender || '',
      p.phone || '',
      p.secondaryPhone || '',
      p.email || '',
      p.address || '',
      p.insuranceProvider || '',
      p.insuranceNumber || '',
      p.allergies || '',
      p.medicalHistory || '',
      p.anamnesis?.medicationDetail || '',
      p.chiefComplaint || '',
      p.nextControlDate || '',
      p.nextControlNote || '',
      p.groupTag || '',
      p.notes || '',
      formatEpochDateTime(p.createdAt).date,
    ]),
    true
  );

  // 2. Evoluciones clínicas
  const evolutionsSorted = [...input.clinicalEvolutions].sort(
    (a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt
  );
  const evolutionsCsv = buildCsvString(
    [
      'Fecha',
      'Hora',
      'Paciente',
      'Documento',
      'Pieza FDI',
      'Procedimiento / Motivo',
      'Evolución clínica',
      'Profesional',
      'ID',
    ],
    evolutionsSorted.map((ev) => {
      const pat = patientMap.get(ev.patientId);
      return [
        ev.date,
        formatEpochDateTime(ev.createdAt).time,
        pat?.fullName || ev.patientId,
        pat?.dni || '',
        ev.toothFdi || '',
        ev.procedure,
        ev.description,
        ev.professionalName || input.practitionerName,
        ev.id,
      ];
    }),
    true
  );

  // 3. Consultas y dictados por voz
  const sessionsSorted = [...input.sessions].sort((a, b) => b.createdAt - a.createdAt);
  const sessionsCsv = buildCsvString(
    [
      'Fecha',
      'Hora',
      'Paciente',
      'Referencia',
      'Título',
      'Duración (seg)',
      'Motivo consulta',
      'Hallazgos',
      'Diagnóstico',
      'Procedimiento',
      'Indicaciones',
      'Próximo control',
      'Observaciones',
      'Transcripción',
      'Estado',
    ],
    sessionsSorted.map((ses) => {
      const dt = formatEpochDateTime(ses.createdAt);
      const pat = ses.patientId ? patientMap.get(ses.patientId) : undefined;
      const segs = segmentsBySession.get(ses.id) || [];
      const transcriptText = segs.map((s) => s.text.trim()).filter(Boolean).join(' ');
      return [
        dt.date,
        dt.time,
        pat?.fullName || ses.clinicalNote?.patient?.fullName || '',
        ses.reference || '',
        ses.title,
        Math.round(ses.durationSec || 0),
        ses.clinicalNote?.chiefComplaint || '',
        ses.clinicalNote?.findings || '',
        ses.clinicalNote?.diagnosis || '',
        ses.clinicalNote?.procedure || '',
        ses.clinicalNote?.indications || '',
        ses.clinicalNote?.nextVisit || '',
        ses.clinicalNote?.observations || '',
        transcriptText,
        ses.status,
      ];
    }),
    true
  );

  // 4. Presupuestos y tratamientos
  const plansSorted = [...input.treatmentPlans].sort((a, b) => b.createdAt - a.createdAt);
  const budgetRows: Array<Array<string | number>> = [];
  for (const plan of plansSorted) {
    const pat = patientMap.get(plan.patientId);
    const planDate = formatEpochDateTime(plan.createdAt).date;
    if (plan.items.length === 0) {
      budgetRows.push([
        planDate,
        pat?.fullName || plan.patientName || plan.patientId,
        plan.title,
        PLAN_STATUS_LABELS[plan.status] || plan.status,
        plan.currency,
        '(Sin ítems cargados)',
        '',
        0,
        0,
        0,
        0,
        '',
        plan.notes || '',
      ]);
      continue;
    }
    for (const item of plan.items) {
      budgetRows.push([
        item.date || planDate,
        pat?.fullName || plan.patientName || plan.patientId,
        plan.title,
        PLAN_STATUS_LABELS[plan.status] || plan.status,
        item.currency || plan.currency,
        item.procedure,
        item.toothFdi || '',
        item.quantity,
        item.unitPrice,
        item.discountPct || 0,
        calculateTreatmentItemSubtotal(item),
        item.completed ? 'Realizado' : 'Pendiente',
        plan.notes || '',
      ]);
    }
  }
  const budgetsCsv = buildCsvString(
    [
      'Fecha',
      'Paciente',
      'Plan',
      'Estado plan',
      'Moneda',
      'Tratamiento',
      'Pieza FDI',
      'Cantidad',
      'Precio unitario',
      'Descuento %',
      'Subtotal',
      'Estado ítem',
      'Notas',
    ],
    budgetRows,
    true
  );

  // 5. Odontogramas y periodontogramas (JSON estructurado)
  const dentalChartsJson = JSON.stringify(
    {
      exportedAt: exportedAt.toISOString(),
      odontograms: input.odontograms.map((o) => ({
        ...o,
        patientName: patientMap.get(o.patientId)?.fullName || o.patientId,
      })),
      periodontograms: input.periodontograms.map((p) => ({
        ...p,
        patientName: patientMap.get(p.patientId)?.fullName || p.patientId,
      })),
    },
    null,
    2
  );

  // 6. Contabilidad y movimientos de caja (formato contador)
  const txSorted = [...input.financialTransactions].sort(
    (a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt
  );
  const cashCsv = buildCsvString(
    [
      'Fecha',
      'Tipo',
      'Concepto',
      'Método de pago',
      'Moneda',
      'Monto',
      'Ingreso (Cobro)',
      'Egreso (Gasto)',
      'Cargo / Facturado',
      'Paciente',
      'Comprobante',
      'Notas',
      'Profesional',
      'ID',
    ],
    txSorted.map((tx) => {
      const patName =
        tx.patientName || (tx.patientId ? patientMap.get(tx.patientId)?.fullName : '') || '';
      return [
        tx.date,
        TX_TYPE_LABELS[tx.type] || tx.type,
        tx.concept,
        tx.paymentMethod ? PAYMENT_METHOD_LABELS[tx.paymentMethod] || tx.paymentMethod : '',
        tx.currency,
        tx.amount,
        tx.type === 'payment' ? tx.amount : 0,
        tx.type === 'expense' ? tx.amount : 0,
        tx.type === 'charge' ? tx.amount : 0,
        patName,
        tx.receiptNumber || '',
        tx.notes || '',
        tx.professionalName || input.practitionerName,
        tx.id,
      ];
    }),
    true
  );

  // 7. Resumen contable por moneda
  const currencyTotals = new Map<
    string,
    { count: number; income: number; expense: number; charged: number }
  >();
  for (const tx of txSorted) {
    const cur = tx.currency || 'UYU';
    const bucket = currencyTotals.get(cur) || { count: 0, income: 0, expense: 0, charged: 0 };
    bucket.count += 1;
    if (tx.type === 'payment') bucket.income += tx.amount;
    else if (tx.type === 'expense') bucket.expense += tx.amount;
    else if (tx.type === 'charge') bucket.charged += tx.amount;
    currencyTotals.set(cur, bucket);
  }
  const cashSummaryCsv = buildCsvString(
    [
      'Moneda',
      'Movimientos',
      'Total Ingresos (Cobros)',
      'Total Egresos (Gastos)',
      'Saldo Neto de Caja',
      'Total Cargos / Facturado a pacientes',
    ],
    Array.from(currencyTotals.entries()).map(([cur, t]) => [
      cur,
      t.count,
      Math.round(t.income * 100) / 100,
      Math.round(t.expense * 100) / 100,
      Math.round((t.income - t.expense) * 100) / 100,
      Math.round(t.charged * 100) / 100,
    ]),
    true
  );

  // 8. Comisiones por derivaciones (10% hasta USD 100)
  const commissionsSorted = [...input.referralCommissions].sort(
    (a, b) => b.createdAt - a.createdAt
  );
  const commissionsCsv = buildCsvString(
    [
      'Fecha',
      'Paciente',
      'Tratamiento',
      'Rol en derivación',
      'Moneda origen',
      'Monto origen',
      'Equivalente USD',
      'Comisión 10% (USD)',
      'Estado',
    ],
    commissionsSorted.map((c) => [
      formatEpochDateTime(c.createdAt).date,
      c.patientName || patientMap.get(c.patientId)?.fullName || c.patientId,
      c.treatmentConcept,
      myWorkspaceId && c.ownerWorkspaceId === myWorkspaceId
        ? 'A cobrar (derivaste)'
        : 'A liquidar (recibiste)',
      c.originalCurrency,
      c.originalAmount,
      c.usdAmount,
      c.commissionUsd,
      c.status === 'settled' ? 'Liquidada' : 'Pendiente',
    ]),
    true
  );

  // 9. Agenda de turnos
  const apptsSorted = [...input.appointments].sort(
    (a, b) => b.date.localeCompare(a.date) || b.startTime.localeCompare(a.startTime)
  );
  const appointmentsCsv = buildCsvString(
    [
      'Fecha',
      'Hora inicio',
      'Duración (min)',
      'Paciente',
      'Teléfono',
      'Procedimiento / Motivo',
      'Estado',
      'Profesional',
      'Notas',
    ],
    apptsSorted.map((a) => {
      const pat = a.patientId ? patientMap.get(a.patientId) : undefined;
      return [
        a.date,
        a.startTime,
        a.durationMin,
        a.patientName,
        pat?.phone || '',
        a.procedure,
        APPOINTMENT_STATUS_LABELS[a.status] || a.status,
        a.professionalName || input.practitionerName,
        a.notes || '',
      ];
    }),
    true
  );

  // 10. Trabajos de laboratorio
  const labSorted = [...input.labOrders].sort((a, b) => b.updatedAt - a.updatedAt);
  const labOrdersCsv = buildCsvString(
    [
      'Fecha envío',
      'Paciente',
      'Trabajo',
      'Pieza FDI',
      'Color / Tono',
      'Laboratorio / Proveedor',
      'Estado',
      'Entrega estimada',
      'Fecha recibido',
      'Costo',
      'Moneda',
      'Notas',
    ],
    labSorted.map((l) => [
      l.sentDate || formatEpochDateTime(l.createdAt).date,
      l.patientName || (l.patientId ? patientMap.get(l.patientId)?.fullName || l.patientId : ''),
      l.workType,
      l.toothFdi || '',
      l.shade || '',
      l.providerName || (l.providerId ? providerMap.get(l.providerId)?.name || '' : ''),
      LAB_STATUS_LABELS[l.status] || l.status,
      l.dueDate || '',
      l.receivedDate || '',
      l.cost ?? '',
      l.currency,
      l.notes || '',
    ]),
    true
  );

  // 11. Proveedores y laboratorios
  const providersSorted = [...input.providers].sort((a, b) => a.name.localeCompare(b.name, 'es'));
  const providersCsv = buildCsvString(
    ['Nombre', 'Categoría', 'Teléfono', 'Email', 'Dirección', 'Notas'],
    providersSorted.map((pr) => [
      pr.name,
      pr.category,
      pr.phone || '',
      pr.email || '',
      pr.address || '',
      pr.notes || '',
    ]),
    true
  );

  // 12. Archivos clínicos adjuntos (radiografías, fotos, PDF, DICOM)
  const backupAttachments = input.patientFiles || [];
  const usedAttachmentPaths = new Set<string>();
  const attachmentEntries: ZipEntryInput[] = [];
  const attachmentRows: Array<Array<string | number>> = [];
  let attachmentsIncludedCount = 0;
  let attachmentsUnavailableCount = 0;
  let attachmentsBytes = 0;
  for (const att of backupAttachments) {
    const patientName =
      att.patientName || patientMap.get(att.patientId)?.fullName || att.patientId || 'Sin paciente';
    const included = Boolean(att.content && att.content.length > 0);
    let entryName = '';
    if (included && att.content) {
      const folder = `${sanitizeFileSlug(patientName)}_${sanitizeFileSlug(att.patientId).slice(0, 16)}`;
      const filename = sanitizeBackupFilename(att.name);
      let candidate = `05_archivos_clinicos/${folder}/${filename}`;
      let suffix = 1;
      while (usedAttachmentPaths.has(candidate)) {
        const dot = filename.lastIndexOf('.');
        const base = dot > 0 ? filename.slice(0, dot) : filename;
        const ext = dot > 0 ? filename.slice(dot) : '';
        candidate = `05_archivos_clinicos/${folder}/${base}_${suffix}${ext}`;
        suffix += 1;
      }
      usedAttachmentPaths.add(candidate);
      entryName = candidate;
      attachmentEntries.push({
        name: candidate,
        content: att.content,
        modifiedAt: exportedAt,
      });
      attachmentsIncludedCount += 1;
      attachmentsBytes += att.content.length;
    } else {
      attachmentsUnavailableCount += 1;
    }
    attachmentRows.push([
      patientName,
      att.name,
      att.category,
      att.mimeType,
      att.sizeBytes,
      att.capturedAt,
      att.uploadedBy || '',
      att.notes || '',
      att.sha256 || '',
      included ? 'incluido' : 'no disponible',
      entryName,
    ]);
  }
  const attachmentsCsv = buildCsvString(
    [
      'Paciente',
      'Archivo',
      'Categoría',
      'MIME',
      'Bytes',
      'Fecha',
      'Subido por',
      'Nota',
      'SHA-256',
      'Estado',
      'Ruta en el ZIP',
    ],
    attachmentRows,
    true
  );

  // 13. Snapshot JSON integral (sin binarios: se incluyen como archivos)
  const fullJson = JSON.stringify(
    {
      schema: 'odontohelper_clinic_backup_v1',
      exportedAt: exportedAt.toISOString(),
      workspace: input.workspace,
      practitionerName: input.practitionerName,
      counts: {
        patients: input.patients.length,
        clinicalEvolutions: input.clinicalEvolutions.length,
        odontograms: input.odontograms.length,
        periodontograms: input.periodontograms.length,
        treatmentPlans: input.treatmentPlans.length,
        treatmentCatalog: input.treatmentCatalog.length,
        financialTransactions: input.financialTransactions.length,
        referralCommissions: input.referralCommissions.length,
        appointments: input.appointments.length,
        providers: input.providers.length,
        labOrders: input.labOrders.length,
        sessions: input.sessions.length,
        transcriptSegments: (input.transcriptSegments || []).length,
        patientFiles: backupAttachments.length,
      },
      data: {
        patients: input.patients,
        clinicalEvolutions: input.clinicalEvolutions,
        odontograms: input.odontograms,
        periodontograms: input.periodontograms,
        treatmentPlans: input.treatmentPlans,
        treatmentCatalog: input.treatmentCatalog,
        financialTransactions: input.financialTransactions,
        referralCommissions: input.referralCommissions,
        appointments: input.appointments,
        providers: input.providers,
        labOrders: input.labOrders,
        sessions: input.sessions,
        transcriptSegments: input.transcriptSegments || [],
        professionals: input.professionals || [],
        glossary: input.glossary || [],
        settings: input.settings || null,
        patientFiles: backupAttachments.map(({ content, ...meta }) => ({
          ...meta,
          contentIncluded: Boolean(content && content.length > 0),
        })),
      },
    },
    null,
    2
  );

  // 14. Guía legible para el profesional y su contador
  const readmeTxt = [
    `RESPALDO COMPLETO DEL CONSULTORIO — ODONTOHELPER`,
    `================================================`,
    `Consultorio: ${clinicName}`,
    `Profesional responsable: ${input.practitionerName}`,
    `Fecha de exportación: ${exportedAt.toLocaleString('es-UY')}`,
    ``,
    `CONTENIDO INCLUIDO EN ESTE ARCHIVO:`,
    `- Pacientes / fichas clínicas: ${input.patients.length}`,
    `- Evoluciones clínicas: ${input.clinicalEvolutions.length}`,
    `- Consultas / dictados registrados: ${input.sessions.length}`,
    `- Presupuestos y planes de tratamiento: ${input.treatmentPlans.length}`,
    `- Movimientos de caja: ${input.financialTransactions.length}`,
    `- Turnos en agenda: ${input.appointments.length}`,
    `- Trabajos de laboratorio: ${input.labOrders.length}`,
    `- Proveedores y laboratorios: ${input.providers.length}`,
    `- Archivos clínicos adjuntos: ${backupAttachments.length} (incluidos: ${attachmentsIncludedCount}, no disponibles: ${attachmentsUnavailableCount})`,
    ...(attachmentsUnavailableCount > 0
      ? [
          `  ATENCIÓN: ${attachmentsUnavailableCount} archivo(s) no se pudieron descargar al momento`,
          `  del respaldo. Aparecen listados en 05_archivos_clinicos/indice_archivos.csv.`,
        ]
      : []),
    ``,
    `ESTRUCTURA DE CARPETAS:`,
    `1) 01_archivo_clinico/`,
    `   Fichas de pacientes, evoluciones, consultas/dictados, presupuestos (en CSV listo para Excel)`,
    `   y respaldo de odontogramas/periodontogramas.`,
    `2) 02_contabilidad_caja/`,
    `   Movimientos de caja con columnas separadas de Ingreso, Egreso y Cargo, resumen por moneda`,
    `   y detalle de comisiones por derivaciones (ideal para entregar directo a tu contador).`,
    `3) 03_agenda_y_laboratorio/`,
    `   Historial de turnos, trabajos enviados a laboratorio y directorio de proveedores.`,
    `4) 04_respaldo_integral/`,
    `   Archivo JSON completo con toda la estructura técnica del consultorio para resguardo propio.`,
    `5) 05_archivos_clinicos/`,
    `   Archivos adjuntos originales de cada paciente (radiografías, fotos, PDF, DICOM)`,
    `   e índice CSV con metadatos y estado de inclusión.`,
  ].join('\n');

  const entries: ZipEntryInput[] = [
    { name: 'LEEME_RESPALDO.txt', content: readmeTxt, modifiedAt: exportedAt },
    { name: '01_archivo_clinico/pacientes_fichas.csv', content: patientsCsv, modifiedAt: exportedAt },
    { name: '01_archivo_clinico/evoluciones_clinicas.csv', content: evolutionsCsv, modifiedAt: exportedAt },
    { name: '01_archivo_clinico/consultas_y_dictados.csv', content: sessionsCsv, modifiedAt: exportedAt },
    { name: '01_archivo_clinico/presupuestos_y_tratamientos.csv', content: budgetsCsv, modifiedAt: exportedAt },
    { name: '01_archivo_clinico/odontogramas_y_periodontogramas.json', content: dentalChartsJson, modifiedAt: exportedAt },
    { name: '02_contabilidad_caja/movimientos_caja.csv', content: cashCsv, modifiedAt: exportedAt },
    { name: '02_contabilidad_caja/resumen_caja_por_moneda.csv', content: cashSummaryCsv, modifiedAt: exportedAt },
    { name: '02_contabilidad_caja/comisiones_derivaciones.csv', content: commissionsCsv, modifiedAt: exportedAt },
    { name: '03_agenda_y_laboratorio/agenda_turnos.csv', content: appointmentsCsv, modifiedAt: exportedAt },
    { name: '03_agenda_y_laboratorio/trabajos_laboratorio.csv', content: labOrdersCsv, modifiedAt: exportedAt },
    { name: '03_agenda_y_laboratorio/proveedores_y_laboratorios.csv', content: providersCsv, modifiedAt: exportedAt },
    { name: '04_respaldo_integral/respaldo_completo_odontohelper.json', content: fullJson, modifiedAt: exportedAt },
    ...(backupAttachments.length > 0
      ? [
          {
            name: '05_archivos_clinicos/indice_archivos.csv',
            content: attachmentsCsv,
            modifiedAt: exportedAt,
          },
          ...attachmentEntries,
        ]
      : []),
  ];

  const summary: ClinicBackupSummary = {
    patientsCount: input.patients.length,
    evolutionsCount: input.clinicalEvolutions.length,
    sessionsCount: input.sessions.length,
    treatmentPlansCount: input.treatmentPlans.length,
    transactionsCount: input.financialTransactions.length,
    appointmentsCount: input.appointments.length,
    labOrdersCount: input.labOrders.length,
    providersCount: input.providers.length,
    fileCount: entries.length,
    attachmentsCount: backupAttachments.length,
    attachmentsIncludedCount,
    attachmentsUnavailableCount,
    attachmentsBytes,
  };

  return { entries, summary };
}

export function buildClinicBackupZip(input: ClinicBackupInput): {
  filename: string;
  blob: Blob;
  bytes: Uint8Array;
  summary: ClinicBackupSummary;
} {
  const exportedAt = input.exportedAt || new Date();
  const dateTag = toLocalIsoDate(exportedAt);
  const slug = sanitizeFileSlug(input.workspace?.name || 'consultorio');
  const { entries, summary } = buildClinicBackupEntries({ ...input, exportedAt });
  const bytes = buildZipArchive(entries);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: 'application/zip' });
  return {
    filename: `odontohelper_respaldo_${slug}_${dateTag}.zip`,
    blob,
    bytes,
    summary,
  };
}
