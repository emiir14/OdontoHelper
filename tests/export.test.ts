import { describe, it, expect } from 'vitest';
import { ExportFormatter, formatTimeDisplay, formatTimeSrt } from '../src/core/export/formatter';
import { Session, TranscriptSegment } from '../src/core/types';

describe('Export Formatters', () => {
  const mockSession: Session = {
    id: 'sess_1',
    workspaceId: 'ws_1',
    title: 'Consulta Prueba',
    reference: 'Paciente A.B.',
    status: 'completed',
    durationSec: 125,
    consentGiven: true,
    audioDeleted: false,
    createdAt: new Date('2026-11-05T10:00:00Z').getTime(),
    updatedAt: new Date('2026-11-05T10:05:00Z').getTime(),
  };

  const mockSegments: TranscriptSegment[] = [
    {
      id: 'seg_1',
      sessionId: 'sess_1',
      start: 0.5,
      end: 4.2,
      text: 'Buenos días, pasá y tomá asiento.',
      originalText: 'Buenos días, pasá y tomá asiento.',
      edited: false,
      createdAt: 1000,
      updatedAt: 1000,
    },
    {
      id: 'seg_2',
      sessionId: 'sess_1',
      start: 5.0,
      end: 12.8,
      text: 'Vamos a revisar la obturación en la pieza 1.6.',
      originalText: 'Vamos a revisar la obturación en la pieza 1.6.',
      edited: false,
      createdAt: 2000,
      updatedAt: 2000,
    },
  ];

  it('should format times correctly for SRT and display', () => {
    expect(formatTimeDisplay(125)).toBe('02:05');
    expect(formatTimeSrt(65.5)).toBe('00:01:05,500');
  });

  it('should generate valid plain text with metadata', () => {
    const txt = ExportFormatter.toTxt(mockSession, mockSegments);
    expect(txt).toContain('CONSULTA ODONTOLÓGICA');
    expect(txt).toContain('Paciente A.B.');
    expect(txt).toContain('Buenos días, pasá y tomá asiento.');
  });

  it('should generate valid Markdown with headers and timestamps', () => {
    const md = ExportFormatter.toMd(mockSession, mockSegments);
    expect(md).toContain('# Consulta Odontológica');
    expect(md).toContain('`00:00 - 00:04`');
  });

  it('should format valid SRT subtitle blocks', () => {
    const srt = ExportFormatter.toSrt(mockSegments);
    expect(srt).toContain('1\n00:00:00,500 --> 00:00:04,200\nBuenos días');
    expect(srt).toContain('2\n00:00:05,000 --> 00:00:12,800\nVamos a revisar');
  });

  it('should generate JSON export with session and segments', () => {
    const jsonStr = ExportFormatter.toJson(mockSession, mockSegments);
    const parsed = JSON.parse(jsonStr);
    expect(parsed.session.id).toBe('sess_1');
    expect(parsed.segments.length).toBe(2);
  });

  it('should format clean clinical AI prompt context without timestamps', () => {
    const aiText = ExportFormatter.toAiContext(mockSession, mockSegments);
    expect(aiText).toContain('Contexto: A continuación se transcribe');
    expect(aiText).toContain('Referencia / Código del paciente: Paciente A.B.');
    expect(aiText).toContain('Buenos días, pasá y tomá asiento.');
    expect(aiText).not.toContain('-->');
  });
});

describe('1-Click Complete Clinic Backup (.zip)', () => {
  it('generates an ordered PKZIP archive with clinical records, evolutions, budgets, and accountant-ready cash CSVs', async () => {
    const { buildClinicBackupEntries, buildClinicBackupZip } = await import(
      '../src/core/export/clinicBackup'
    );
    const { createNodeSqliteD1 } = await import('../worker/nodeSqliteD1');
    const { handleWorkerRequest } = await import('../worker/router');

    const input = {
      workspace: {
        id: 'ws_demo',
        name: 'Clínica Pocitos',
        slug: 'clinica-pocitos',
        createdAt: 1000,
        updatedAt: 1000,
      },
      practitionerName: 'Dra. Lucía Rodríguez',
      exportedAt: new Date('2026-12-08T10:30:00Z'),
      patients: [
        {
          id: 'pat_1',
          workspaceId: 'ws_demo',
          fullName: 'María Candelaria Rodríguez',
          dni: '41234567',
          phone: '099111222',
          allergies: 'Penicilina',
          createdAt: 1000,
          updatedAt: 1000,
        },
      ],
      clinicalEvolutions: [
        {
          id: 'ev_1',
          workspaceId: 'ws_demo',
          patientId: 'pat_1',
          date: '2026-12-08',
          toothFdi: '16',
          procedure: 'Mantenimiento periodontal',
          description: 'Limpieza supragingival sin sangrado.',
          highlightColor: 'teal' as const,
          professionalName: 'Dra. Lucía Rodríguez',
          createdAt: 2000,
          updatedAt: 2000,
        },
      ],
      odontograms: [],
      periodontograms: [],
      treatmentPlans: [
        {
          id: 'plan_1',
          workspaceId: 'ws_demo',
          patientId: 'pat_1',
          patientName: 'María Candelaria Rodríguez',
          title: 'Plan Integral',
          status: 'aprobado' as const,
          currency: 'UYU' as const,
          items: [
            {
              id: 'item_1',
              procedure: 'Mantenimiento periodontal',
              toothFdi: '16',
              quantity: 1,
              unitPrice: 3000,
              discountPct: 0,
              completed: true,
            },
          ],
          createdAt: 2000,
          updatedAt: 2000,
        },
      ],
      treatmentCatalog: [],
      financialTransactions: [
        {
          id: 'tx_1',
          workspaceId: 'ws_demo',
          type: 'payment' as const,
          concept: 'Cobro mantenimiento periodontal',
          paymentMethod: 'transferencia' as const,
          currency: 'UYU' as const,
          amount: 3000,
          date: '2026-12-08',
          patientId: 'pat_1',
          patientName: 'María Candelaria Rodríguez',
          createdAt: 2000,
          updatedAt: 2000,
        },
        {
          id: 'tx_2',
          workspaceId: 'ws_demo',
          type: 'expense' as const,
          concept: 'Insumos esterilización',
          paymentMethod: 'tarjeta_debito' as const,
          currency: 'UYU' as const,
          amount: 800,
          date: '2026-12-08',
          createdAt: 2100,
          updatedAt: 2100,
        },
      ],
      referralCommissions: [],
      appointments: [
        {
          id: 'apt_1',
          workspaceId: 'ws_demo',
          patientId: 'pat_1',
          patientName: 'María Candelaria Rodríguez',
          date: '2026-12-15',
          startTime: '15:00',
          durationMin: 30,
          procedure: 'Control',
          status: 'confirmed' as const,
          createdAt: 2000,
          updatedAt: 2000,
        },
      ],
      providers: [
        {
          id: 'prov_1',
          workspaceId: 'ws_demo',
          name: 'Laboratorio Sur',
          category: 'laboratorio' as const,
          phone: '099888777',
          createdAt: 1000,
          updatedAt: 1000,
        },
      ],
      labOrders: [],
      sessions: [
        {
          id: 'sess_1',
          workspaceId: 'ws_demo',
          title: 'Consulta control',
          patientId: 'pat_1',
          status: 'completed' as const,
          durationSec: 45,
          consentGiven: true,
          audioDeleted: false,
          createdAt: 2000,
          updatedAt: 2000,
        },
      ],
      transcriptSegments: [
        {
          id: 'seg_1',
          sessionId: 'sess_1',
          start: 0,
          end: 5,
          text: 'Paciente refiere sensibilidad leve en pieza 1.6.',
          originalText: 'Paciente refiere sensibilidad leve en pieza 1.6.',
          edited: false,
          createdAt: 2000,
          updatedAt: 2000,
        },
      ],
    };

    const { entries, summary } = buildClinicBackupEntries(input);
    expect(summary.fileCount).toBe(13);
    expect(summary.patientsCount).toBe(1);
    expect(summary.evolutionsCount).toBe(1);
    expect(summary.transactionsCount).toBe(2);

    const entryMap = new Map(entries.map((e) => [e.name, String(e.content)]));
    expect(entryMap.get('LEEME_RESPALDO.txt')).toContain('Clínica Pocitos');
    expect(entryMap.get('01_archivo_clinico/pacientes_fichas.csv')).toContain('María Candelaria Rodríguez');
    expect(entryMap.get('01_archivo_clinico/evoluciones_clinicas.csv')).toContain('Limpieza supragingival');
    expect(entryMap.get('01_archivo_clinico/consultas_y_dictados.csv')).toContain('sensibilidad leve en pieza 1.6');
    expect(entryMap.get('02_contabilidad_caja/movimientos_caja.csv')).toContain('3000');
    expect(entryMap.get('02_contabilidad_caja/resumen_caja_por_moneda.csv')).toContain('"UYU","2","3000","800","2200","0"');

    const { filename, bytes } = buildClinicBackupZip(input);
    expect(filename).toMatch(/^odontohelper_respaldo_clinica_pocitos_2026-12-08\.zip$/);
    // PKZIP local header signature "PK\x03\x04" and EOCD signature "PK\x05\x06"
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(bytes[2]).toBe(0x03);
    expect(bytes[3]).toBe(0x04);
    const eocdOffset = bytes.length - 22;
    expect(bytes[eocdOffset]).toBe(0x50);
    expect(bytes[eocdOffset + 1]).toBe(0x4b);
    expect(bytes[eocdOffset + 2]).toBe(0x05);
    expect(bytes[eocdOffset + 3]).toBe(0x06);

    // Verify GET /api/transcripts worker endpoint returns tenant transcripts in 1 call
    const db = createNodeSqliteD1(':memory:');
    const env = { DB: db, GROQ_API_KEY: '' };
    const demoRes = await handleWorkerRequest(
      new Request('https://app.odontohelper.local/api/auth/demo', { method: 'POST' }),
      env
    );
    const { token } = (await demoRes.json()) as { token: string };
    const trRes = await handleWorkerRequest(
      new Request('https://app.odontohelper.local/api/transcripts', {
        headers: { Authorization: `Bearer ${token}` },
      }),
      env
    );
    expect(trRes.status).toBe(200);
    const trJson = (await trRes.json()) as { ok: boolean; segments: unknown[] };
    expect(trJson.ok).toBe(true);
    expect(Array.isArray(trJson.segments)).toBe(true);
  });

  it('incluye los archivos clínicos adjuntos originales en 05_archivos_clinicos con índice CSV', async () => {
    const { buildClinicBackupEntries, buildClinicBackupZip } = await import(
      '../src/core/export/clinicBackup'
    );
    const content = new TextEncoder().encode('RADIOGRAFIA-PANORAMICA-BYTES-2026');
    const thumbContent = new TextEncoder().encode('THUMB-BYTES');
    const { entries, summary } = buildClinicBackupEntries({
      workspace: {
        id: 'ws_demo',
        name: 'Clínica Pocitos',
        slug: 'clinica-pocitos',
        createdAt: 1000,
        updatedAt: 1000,
      },
      practitionerName: 'Dra. Lucía Rodríguez',
      exportedAt: new Date('2026-12-08T10:30:00Z'),
      patients: [
        {
          id: 'pat_1',
          workspaceId: 'ws_demo',
          fullName: 'María Candelaria Rodríguez',
          dni: '41234567',
          phone: '099111222',
          allergies: '',
          createdAt: 1000,
          updatedAt: 1000,
        },
      ],
      clinicalEvolutions: [],
      odontograms: [],
      periodontograms: [],
      treatmentPlans: [],
      treatmentCatalog: [],
      financialTransactions: [],
      referralCommissions: [],
      appointments: [],
      providers: [],
      labOrders: [],
      sessions: [],
      patientFiles: [
        {
          id: 'pf_1',
          patientId: 'pat_1',
          name: '../panoramica.png',
          category: 'radiografia',
          mimeType: 'image/png',
          sizeBytes: content.length,
          capturedAt: '2026-12-01',
          notes: 'Control',
          uploadedBy: 'Dra. Lucía Rodríguez',
          sha256: 'abc123',
          content,
        },
        {
          id: 'pf_2',
          patientId: 'pat_1',
          name: 'panoramica.png',
          category: 'radiografia',
          mimeType: 'image/png',
          sizeBytes: content.length,
          capturedAt: '2026-12-02',
          content,
        },
        {
          id: 'pf_3',
          patientId: 'pat_1',
          name: 'sin-descarga.pdf',
          category: 'documento',
          mimeType: 'application/pdf',
          sizeBytes: 2048,
          capturedAt: '2026-12-03',
          contentUnavailable: true,
        },
        {
          id: 'pf_4',
          patientId: 'pat_unknown',
          name: 'foto.webp',
          category: 'foto_clinica',
          mimeType: 'image/webp',
          sizeBytes: thumbContent.length,
          capturedAt: '2026-12-04',
          content: thumbContent,
        },
      ],
    });
    expect(summary.attachmentsCount).toBe(4);
    expect(summary.attachmentsIncludedCount).toBe(3);
    expect(summary.attachmentsUnavailableCount).toBe(1);
    expect(summary.attachmentsBytes).toBe(content.length * 2 + thumbContent.length);

    const attachmentEntries = entries.filter((e) => e.name.startsWith('05_archivos_clinicos/'));
    expect(attachmentEntries.map((e) => e.name)).toContain(
      '05_archivos_clinicos/indice_archivos.csv'
    );
    // No permite path traversal en nombres de archivo.
    for (const entry of attachmentEntries) {
      expect(entry.name.includes('..')).toBe(false);
      expect(entry.name.includes('\\')).toBe(false);
    }
    const binaryEntries = attachmentEntries.filter(
      (e) => e.name !== '05_archivos_clinicos/indice_archivos.csv'
    );
    expect(binaryEntries.length).toBe(3);
    const firstBinary = binaryEntries[0];
    expect(firstBinary.content).toBeInstanceOf(Uint8Array);
    expect(
      Buffer.from(firstBinary.content as Uint8Array).equals(Buffer.from(content))
    ).toBe(true);
    // Dos archivos con el mismo nombre no se pisan entre sí.
    const uniqueNames = new Set(binaryEntries.map((e) => e.name));
    expect(uniqueNames.size).toBe(3);

    const indexEntry = attachmentEntries.find(
      (e) => e.name === '05_archivos_clinicos/indice_archivos.csv'
    );
    const indexCsv = String(indexEntry!.content);
    expect(indexCsv).toContain('incluido');
    expect(indexCsv).toContain('no disponible');
    expect(indexCsv).toContain('panoramica.png');

    const readme = String(entries.find((e) => e.name === 'LEEME_RESPALDO.txt')!.content);
    expect(readme).toContain('Archivos clínicos adjuntos: 4 (incluidos: 3, no disponibles: 1)');
    expect(readme).toContain('05_archivos_clinicos/');

    const jsonEntry = entries.find(
      (e) => e.name === '04_respaldo_integral/respaldo_completo_odontohelper.json'
    );
    const parsed = JSON.parse(String(jsonEntry!.content));
    expect(parsed.counts.patientFiles).toBe(4);
    expect(parsed.data.patientFiles[0].contentIncluded).toBe(true);
    expect(parsed.data.patientFiles[0].content).toBeUndefined();
    expect(parsed.data.patientFiles[2].contentIncluded).toBe(false);

    const { bytes } = buildClinicBackupZip({
      workspace: {
        id: 'ws_demo',
        name: 'Clínica Pocitos',
        slug: 'clinica-pocitos',
        createdAt: 1000,
        updatedAt: 1000,
      },
      practitionerName: 'Dra. Lucía Rodríguez',
      exportedAt: new Date('2026-12-08T10:30:00Z'),
      patients: [],
      clinicalEvolutions: [],
      odontograms: [],
      periodontograms: [],
      treatmentPlans: [],
      treatmentCatalog: [],
      financialTransactions: [],
      referralCommissions: [],
      appointments: [],
      providers: [],
      labOrders: [],
      sessions: [],
      patientFiles: [
        {
          id: 'pf_zip',
          patientId: 'pat_1',
          name: 'rx.png',
          category: 'radiografia',
          mimeType: 'image/png',
          sizeBytes: content.length,
          capturedAt: '2026-12-01',
          content,
        },
      ],
    });
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
  });
});
