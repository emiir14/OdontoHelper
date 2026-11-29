import { extractAppointmentFromTranscript } from './entityExtractor';

/**
 * Sugerencia de turno construida a partir de la consulta.
 * Nunca crea el turno: solo propone fecha, hora y motivo para que el
 * profesional confirme explícitamente desde la UI.
 */
export interface AppointmentSuggestion {
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  durationMin: number;
  procedure: string;
  matchedText: string;
  timeExplicit: boolean;
  patientId?: string;
  patientName: string;
  source: 'transcript' | 'nextVisit';
}

export interface BuildAppointmentSuggestionInput {
  transcriptText?: string;
  nextVisit?: string;
  referenceDate?: Date;
  patientId?: string;
  patientName?: string;
}

const ISO_DATE_REGEX = /\b(20\d{2})-(\d{2})-(\d{2})\b/;
const TIME_REGEX = /\b([01]?\d|2[0-3]):([0-5]\d)\b/;

function toLocalIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isValidIsoDate(value: string): boolean {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0);
  return (
    date.getFullYear() === Number(match[1]) &&
    date.getMonth() === Number(match[2]) - 1 &&
    date.getDate() === Number(match[3])
  );
}

function isNotPast(date: string, referenceDate: Date): boolean {
  return date >= toLocalIsoDate(referenceDate);
}

function cleanNextVisitProcedure(nextVisit: string): string {
  const cleaned = nextVisit
    .replace(ISO_DATE_REGEX, ' ')
    .replace(TIME_REGEX, ' ')
    .replace(/\b(?:hs|hrs|horas)\b\.?/gi, ' ')
    .replace(/^[\s—–\-·:]+/, '')
    .replace(/[\s—–\-·:.,;]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  return cleaned || 'Próximo control odontológico';
}

/**
 * Intenta detectar un turno futuro desde la transcripción y, como respaldo,
 * desde el campo "Próximo control" de la ficha clínica.
 *
 * Devuelve `null` si no hay una fecha confiable o si la fecha ya pasó.
 */
export function buildAppointmentSuggestion(
  input: BuildAppointmentSuggestionInput
): AppointmentSuggestion | null {
  const referenceDate = input.referenceDate ?? new Date();
  const transcriptText = (input.transcriptText || '').trim();
  const nextVisit = (input.nextVisit || '').trim();
  const patientName = (input.patientName || '').trim();
  const patientId = input.patientId;

  const fromTranscript = transcriptText
    ? extractAppointmentFromTranscript(transcriptText, referenceDate)
    : null;

  if (fromTranscript && isNotPast(fromTranscript.date, referenceDate)) {
    return {
      ...fromTranscript,
      patientId,
      patientName,
      source: 'transcript',
    };
  }

  if (!nextVisit) return null;

  // 1. Fecha ISO explícita en la ficha (ej. "2026-12-12 09:30 hs — Control").
  const isoMatch = nextVisit.match(ISO_DATE_REGEX);
  if (isoMatch) {
    const isoDate = `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
    if (isValidIsoDate(isoDate) && isNotPast(isoDate, referenceDate)) {
      const timeMatch = nextVisit.match(TIME_REGEX);
      return {
        date: isoDate,
        startTime: timeMatch
          ? `${timeMatch[1].padStart(2, '0')}:${timeMatch[2]}`
          : '09:30',
        durationMin: 30,
        procedure: cleanNextVisitProcedure(nextVisit),
        matchedText: nextVisit,
        timeExplicit: Boolean(timeMatch),
        patientId,
        patientName,
        source: 'nextVisit',
      };
    }
    // Una fecha ISO explícita manda: si es inválida o pasada, no la
    // reinterpretamos como dd/mm para evitar turnos en fechas absurdas.
    return null;
  }

  // 2. Fecha relativa o escrita en la ficha (ej. "en 15 días", "próximo martes").
  const fromNote = extractAppointmentFromTranscript(nextVisit, referenceDate);
  if (fromNote && isNotPast(fromNote.date, referenceDate)) {
    return {
      ...fromNote,
      patientId,
      patientName,
      source: 'nextVisit',
    };
  }

  return null;
}
