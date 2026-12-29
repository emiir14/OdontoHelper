import { TranscriptionMode } from '../types';
import { clampGroqPrompt, GROQ_PROMPT_MAX_BYTES } from './groq/groqAudio';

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
  const baseBytes = new TextEncoder().encode(basePrompt).length;
  if (baseBytes >= GROQ_PROMPT_MAX_BYTES) {
    return basePrompt;
  }

  const trimmedPrev = (previousText || '').trim().replace(/\s+/g, ' ');
  if (!trimmedPrev) {
    return basePrompt;
  }

  // Keep the tail of previous transcribed text to preserve rolling context,
  // but never exceed Groq's 896-byte UTF-8 prompt limit.
  const availableBytes = Math.max(0, GROQ_PROMPT_MAX_BYTES - baseBytes - 1);
  const tailBudget = Math.min(150, availableBytes);
  if (tailBudget <= 0) {
    return basePrompt;
  }
  const rollingTail = clampGroqPrompt(trimmedPrev, tailBudget);
  if (!rollingTail) {
    return basePrompt;
  }

  return clampGroqPrompt(`${basePrompt} ${rollingTail}`);
}
