import { describe, expect, it } from 'vitest';
import { buildAppointmentSuggestion } from '../src/core/clinical/appointmentSuggestion';

const REFERENCE = new Date(2026, 10, 27, 12, 0, 0); // viernes 27/11/2026

describe('buildAppointmentSuggestion', () => {
  it('detecta fecha y hora desde la transcripción y conserva paciente', () => {
    const suggestion = buildAppointmentSuggestion({
      transcriptText:
        'El plan de tratamiento es endodoncia en la pieza 4.6. Próximo control el próximo martes a las 9:30.',
      referenceDate: REFERENCE,
      patientId: 'pat_1',
      patientName: 'María González',
    });

    expect(suggestion).not.toBeNull();
    expect(suggestion).toMatchObject({
      date: '2026-12-01',
      startTime: '09:30',
      timeExplicit: true,
      patientId: 'pat_1',
      patientName: 'María González',
      source: 'transcript',
    });
    expect(suggestion?.procedure).toContain('endodoncia');
    expect(suggestion?.procedure).toContain('4.6');
  });

  it('interpreta fechas relativas en días y marca la hora como estimada', () => {
    const suggestion = buildAppointmentSuggestion({
      transcriptText: 'Nos vemos en 15 días para revisar la evolución.',
      referenceDate: REFERENCE,
    });

    expect(suggestion).toMatchObject({
      date: '2026-12-12',
      startTime: '09:30',
      timeExplicit: false,
      source: 'transcript',
    });
  });

  it('usa la fecha ISO del próximo control de la ficha como respaldo', () => {
    const suggestion = buildAppointmentSuggestion({
      transcriptText: 'Paciente con caries en pieza 3.6.',
      nextVisit: '2026-12-12 10:15 hs — Control post-endodoncia.',
      referenceDate: REFERENCE,
      patientId: 'pat_2',
      patientName: 'Juan Pérez',
    });

    expect(suggestion).toMatchObject({
      date: '2026-12-12',
      startTime: '10:15',
      procedure: 'Control post-endodoncia',
      timeExplicit: true,
      source: 'nextVisit',
      patientId: 'pat_2',
      patientName: 'Juan Pérez',
    });
  });

  it('interpreta fechas relativas escritas en el próximo control', () => {
    const suggestion = buildAppointmentSuggestion({
      transcriptText: '',
      nextVisit: 'Próximo control en 15 días.',
      referenceDate: REFERENCE,
    });

    expect(suggestion).toMatchObject({
      date: '2026-12-12',
      source: 'nextVisit',
    });
  });

  it('prioriza la transcripción sobre la ficha cuando ambas tienen fecha', () => {
    const suggestion = buildAppointmentSuggestion({
      transcriptText: 'Volvemos el próximo martes a las 9:30.',
      nextVisit: '2026-12-20 11:00 hs — Control.',
      referenceDate: REFERENCE,
    });

    expect(suggestion?.date).toBe('2026-12-01');
    expect(suggestion?.source).toBe('transcript');
  });

  it('devuelve null cuando no hay una fecha agendable', () => {
    const suggestion = buildAppointmentSuggestion({
      transcriptText: 'Paciente con caries en pieza 3.6 y dolor al frío.',
      nextVisit: '',
      referenceDate: REFERENCE,
    });

    expect(suggestion).toBeNull();
  });

  it('ignora fechas pasadas', () => {
    const suggestion = buildAppointmentSuggestion({
      nextVisit: '2026-01-10 09:00 hs — Control.',
      referenceDate: REFERENCE,
    });

    expect(suggestion).toBeNull();
  });

  it('no confunde fechas históricas de la anamnesis con un turno', () => {
    const suggestion = buildAppointmentSuggestion({
      transcriptText: 'Hace 15 días me duele la muela. La caries comenzó el 3 de octubre.',
      referenceDate: REFERENCE,
    });

    expect(suggestion).toBeNull();
  });
});
