import { TranscriptionMode } from '../types';

/**
 * Whisper Prompts for Escriba
 * Directs Whisper's probability distribution toward either clinical dental vocabulary
 * or neutral Rioplatense conversational Spanish, plus rolling previous-segment context.
 */

const CLINICAL_WHISPER_INITIAL_PROMPT =
  'Conversación clínica odontológica en español rioplatense de Uruguay. Paciente: nombre completo, cédula o DNI, nacimiento, sexo, teléfono, correo, domicilio, ocupación, estado civil, contacto de emergencia, FONASA, ASSE, mutualista, policlínica, carné de salud. ' +
  'Antecedentes: hipertensión, diabetes, cardiopatía, anticoagulantes, alergia a penicilina, embarazo, bruxismo, tabaquismo; medicación: enalapril, losartán, metformina, levotiroxina, ibuprofeno, amoxicilina, metronidazol, clindamicina, warfarina, rivaroxabán. ' +
  'Odontograma FDI piezas 11, 16, 26, 36, 46. Diagnóstico: caries, pulpitis, periodontitis, gingivitis, pericoronaritis, alveolitis, ATM. ' +
  'Tratamiento: endodoncia, conductometría, gutapercha, composite, exodoncia, tercer molar, implante, injerto óseo, elevación de seno, ortodoncia, brackets, alineadores, prótesis fija y removible, detartraje, raspaje, profilaxis, blanqueamiento. ' +
  'El paciente dice sarro, empaste, sacar una muela, frenos o limpieza; se registran como términos clínicos.';

const GENERAL_WHISPER_INITIAL_PROMPT =
  'Conversación natural en español rioplatense de Uruguay con palabras claras y puntuación correcta.';

/**
 * Builds a bounded prompt combining domain context with the tail of the previous segment
 * so Whisper maintains sentence continuity across VAD chunks.
 */
export function buildSegmentPrompt(mode: TranscriptionMode = 'dental', previousText?: string): string {
  const basePrompt =
    mode === 'general' ? GENERAL_WHISPER_INITIAL_PROMPT : CLINICAL_WHISPER_INITIAL_PROMPT;

  const trimmedPrev = (previousText || '').trim().replace(/\s+/g, ' ');
  if (!trimmedPrev) {
    return basePrompt;
  }

  // Keep the last ~150 characters of previous transcribed text to preserve rolling context
  const rollingTail = trimmedPrev.length > 150 ? trimmedPrev.slice(-150).replace(/^\S*\s+/, '') : trimmedPrev;
  if (!rollingTail) {
    return basePrompt;
  }

  return `${basePrompt} ${rollingTail}`;
}
