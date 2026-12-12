import { beforeEach, describe, expect, it, vi } from 'vitest';
import { audioStore, sessionRepo, transcriptRepo, useAppStore } from '../src/store/useAppStore';

const INTAKE_TEXT =
  'Nuevo paciente Lucía Fernández, documento 3.542.118, teléfono 099 123 456, alergia a la penicilina, motivo de consulta dolor en pieza 3.6.';

describe('Carga de fichas por voz', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAppStore.setState({
      voiceIntakeDraft: null,
      editingPatientId: null,
      editingProviderId: null,
      currentView: 'patient-new',
      toastMessage: null,
    });
  });

  it('descarta la captura: no deja una consulta en el historial de grabaciones', async () => {
    const deleteAudio = vi
      .spyOn(audioStore, 'deleteAudio')
      .mockResolvedValue(undefined);
    const deleteSegments = vi
      .spyOn(transcriptRepo, 'deleteBySessionId')
      .mockResolvedValue(undefined);
    const deleteSession = vi
      .spyOn(sessionRepo, 'delete')
      .mockResolvedValue(undefined);
    vi.spyOn(useAppStore.getState(), 'loadSessions').mockResolvedValue(undefined);

    useAppStore
      .getState()
      .applyTranscriptToIntake('patient', INTAKE_TEXT, 'sess_intake', {
        discardCapture: true,
      });

    const draft = useAppStore.getState().voiceIntakeDraft;
    expect(draft?.target).toBe('patient');
    expect(draft?.transcriptText).toContain('Lucía Fernández');
    expect(draft?.extractedPatient?.fullName).toContain('Lucía');
    expect(draft?.sessionId).toBeUndefined();

    await vi.waitFor(() => {
      expect(deleteSession).toHaveBeenCalledWith('sess_intake');
    });
    expect(deleteAudio).toHaveBeenCalledWith('sess_intake');
    expect(deleteSegments).toHaveBeenCalledWith('sess_intake');
  });

  it('conserva la consulta clínica cuando la ficha se crea desde su detalle', async () => {
    const deleteSession = vi
      .spyOn(sessionRepo, 'delete')
      .mockResolvedValue(undefined);
    vi.spyOn(useAppStore.getState(), 'loadSessions').mockResolvedValue(undefined);

    useAppStore
      .getState()
      .applyTranscriptToIntake('patient', INTAKE_TEXT, 'sess_clinical');

    expect(useAppStore.getState().voiceIntakeDraft?.sessionId).toBe('sess_clinical');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(deleteSession).not.toHaveBeenCalled();
  });
});
