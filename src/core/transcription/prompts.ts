import { TranscriptionMode } from '../types';
import { clampGroqPrompt, GROQ_PROMPT_MAX_CHARS } from './groq/groqAudio';

/**
 * Whisper Prompts for OdontoHelper
 * Directs Whisper toward Rioplatense clinical dental vocabulary plus rolling previous-segment context.
 */

const CLINICAL_WHISPER_INITIAL_PROMPT =
  'Consulta odontológica en español rioplatense (Uruguay). Paciente: nombre, cédula o DNI, teléfono, domicilio, mutualista, FONASA, ASSE. ' +
  'Antecedentes: hipertensión, diabetes, cardiopatía, anticoagulantes, alergia a penicilina, embarazo, bruxismo, tabaquismo; medicación: enalapril, losartán, metformina, levotiroxina, ibuprofeno, amoxicilina, metronidazol, warfarina. ' +
  'Odontograma FDI (11, 16, 26, 36, 46). Diagnóstico: caries, pulpitis, periodontitis, gingivitis, pericoronaritis, alveolitis, ATM. ' +
  'Tratamiento: endodoncia, conductometría, gutapercha, composite, exodoncia, tercer molar, implante, injerto óseo, ortodoncia, brackets, alineadores, prótesis fija/removible, detartraje, raspaje, profilaxis, blanqueamiento. ' +
  'El paciente dice sarro, empaste, sacar una muela, frenos o limpieza.';

/**
 * Builds a bounded prompt combining clinical dental context with the tail of the previous segment
 * so Whisper maintains sentence continuity across VAD chunks.
 */
export function buildSegmentPrompt(_mode: TranscriptionMode = 'dental', previousText?: string): string {
  const basePrompt = clampGroqPrompt(CLINICAL_WHISPER_INITIAL_PROMPT);
  if (basePrompt.length >= GROQ_PROMPT_MAX_CHARS) {
    return basePrompt;
  }

  const trimmedPrev = (previousText || '').trim().replace(/\s+/g, ' ');
  if (!trimmedPrev) {
    return basePrompt;
  }

  // Keep the last ~150 characters of previous transcribed text to preserve rolling context,
  // but never exceed Groq's 896-character prompt limit.
  const available = Math.max(0, GROQ_PROMPT_MAX_CHARS - basePrompt.length - 1);
  const tailBudget = Math.min(150, available);
  if (tailBudget <= 0) {
    return basePrompt;
  }
  const rollingTail =
    trimmedPrev.length > tailBudget
      ? trimmedPrev.slice(-tailBudget).replace(/^\S*\s+/, '')
      : trimmedPrev;
  if (!rollingTail) {
    return basePrompt;
  }

  return clampGroqPrompt(`${basePrompt} ${rollingTail}`);
}
