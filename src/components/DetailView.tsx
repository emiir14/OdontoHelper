import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Play,
  Pause,
  RotateCcw,
  Sparkles,
  Download,
  Copy,
  Check,
  Search,
  Clock,
  Edit2,
  Trash2,
  AlertTriangle,
  RotateCw,
  HardDrive,
  FileText,
  Volume2,
  ShieldCheck,
  Cloud,
  Radio,
  Sun,
  Mic,
  Printer,
  ClipboardList,
  UserCheck,
  RefreshCw,
  UserPlus,
  Truck,
  CalendarDays,
  CalendarPlus,
  RotateCcw as DiscardIcon,
  X,
} from 'lucide-react';
import {
  buildDraftClinicalNote,
  buildPatientSnapshot,
  createEmptyClinicalNote,
  extractFdiTeeth,
  formatClinicalNoteText,
  hydrateClinicalNote,
} from '../core/clinical/clinicalTemplates';
import { extractPatientFromTranscript } from '../core/clinical/entityExtractor';
import {
  AppointmentSuggestion,
  buildAppointmentSuggestion,
} from '../core/clinical/appointmentSuggestion';
import {
  AppointmentConfirmModal,
  AppointmentFormValues,
  AppointmentSuggestionCard,
  EmptyAppointmentCard,
  ScheduledAppointmentsCard,
} from './appointment/AppointmentPlanner';
import { downloadTextFile, resolvePractitionerDisplay } from '../core/clinic/clinicHelpers';
import { ExportFormatter, formatTimeDisplay } from '../core/export/formatter';
import { getRecordingQuotaStatusCopy } from '../core/clinic/subscriptionPlans';
import { ClinicalNote, Appointment, TranscriptSegment } from '../core/types';
import { clearLocalDraft, loadLocalDraft, saveLocalDraft } from '../core/utils/localDrafts';
import { audioStore, useAppStoreShallow } from '../store/useAppStore';
import { AnchoredDropdown } from './ui/AnchoredDropdown';
import { AutoResizeTextarea } from './ui/AutoResizeTextarea';
import { ClinicalRecordForm } from './ClinicalRecordForm';
import { Modal } from './ui/Modal';
import { getGroqReadinessIssue } from '../core/transcription/groq/groqConfig';
import { useGroqConfig, useGroqServerStatus } from './groq/useGroq';

const SPEAKER_CYCLE: Array<string | undefined> = [
  undefined,
  'Odontólogo',
  'Paciente',
  'Asistente',
];

const PLAYBACK_SPEEDS = [1, 1.25, 1.5, 2] as const;

function formatRemainingTime(seconds: number): string {
  if (seconds <= 0) return 'Calculando...';
  if (seconds < 60) return `~${seconds} s`;
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return secs > 0 ? `~${mins} min ${secs} s` : `~${mins} min`;
}

export const DetailView: React.FC = () => {
  const {
    activeSession,
    activeTranscript,
    setView,
    startTranscription,
    cancelTranscription,
    appendRecordingToSession,
    updateSessionMeta,
    saveClinicalNote,
    transcribingSessionId,
    transcriptionProgress,
    transcriptionFallbackNotice,
    dismissTranscriptionFallbackNotice,
    updateSegmentText,
    updateSegmentSpeaker,
    deleteSession,
    deleteAudioForSession,
    openConfirm,
    showToast,
    wakeLockActive,
    applyTranscriptToIntake,
    appointments,
    patients,
    professionals,
    activeProfessionalId,
    profile,
    createAppointment,
    updateAppointment,
    deleteAppointment,
    setAgendaDate,
    localAudioAvailability,
    exportSessionAudioWav,
    setDraftDirty,
    guardNavigation,
    recordingQuota,
    moduleQuery,
    setModuleQuery,
  } = useAppStoreShallow((s) => ({
    activeSession: s.activeSession,
    activeTranscript: s.activeTranscript,
    setView: s.setView,
    startTranscription: s.startTranscription,
    cancelTranscription: s.cancelTranscription,
    appendRecordingToSession: s.appendRecordingToSession,
    updateSessionMeta: s.updateSessionMeta,
    saveClinicalNote: s.saveClinicalNote,
    transcribingSessionId: s.transcribingSessionId,
    transcriptionProgress: s.transcriptionProgress,
    transcriptionFallbackNotice: s.transcriptionFallbackNotice,
    dismissTranscriptionFallbackNotice: s.dismissTranscriptionFallbackNotice,
    updateSegmentText: s.updateSegmentText,
    updateSegmentSpeaker: s.updateSegmentSpeaker,
    deleteSession: s.deleteSession,
    deleteAudioForSession: s.deleteAudioForSession,
    openConfirm: s.openConfirm,
    showToast: s.showToast,
    wakeLockActive: s.wakeLockActive,
    applyTranscriptToIntake: s.applyTranscriptToIntake,
    appointments: s.appointments,
    patients: s.patients,
    professionals: s.professionals,
    activeProfessionalId: s.activeProfessionalId,
    profile: s.profile,
    createAppointment: s.createAppointment,
    updateAppointment: s.updateAppointment,
    deleteAppointment: s.deleteAppointment,
    setAgendaDate: s.setAgendaDate,
    localAudioAvailability: s.localAudioAvailability,
    exportSessionAudioWav: s.exportSessionAudioWav,
    setDraftDirty: s.setDraftDirty,
    guardNavigation: s.guardNavigation,
    recordingQuota: s.recordingQuota,
    moduleQuery: s.moduleQuery,
    setModuleQuery: s.setModuleQuery,
  }));

  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [totalAudioDuration, setTotalAudioDuration] = useState(0);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);

  const isClinicalNoteOpen = moduleQuery.tab === 'ficha';
  const openClinicalNote = () => setModuleQuery({ tab: 'ficha' });
  const closeClinicalNote = () => setModuleQuery({ tab: undefined });

  const [groqConfig, updateGroqConfig] = useGroqConfig();
  const groqServer = useGroqServerStatus();
  const cloudReady = groqConfig.enabled && groqConfig.consentAccepted && groqServer.available;
  const cloudIssue = groqConfig.enabled ? getGroqReadinessIssue(groqConfig) : null;
  const [autoScroll, setAutoScroll] = useState(true);
  const [transcriptSearch, setTranscriptSearch] = useState('');
  const [editingSegmentId, setEditingSegmentId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [copiedType, setCopiedType] = useState<string | null>(null);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const exportMenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const copiedResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const printTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copiedResetTimerRef.current) clearTimeout(copiedResetTimerRef.current);
      if (printTimerRef.current) clearTimeout(printTimerRef.current);
    };
  }, []);

  // Inline Session Title / Reference editor
  const [isEditingMeta, setIsEditingMeta] = useState(false);
  const [metaRefInput, setMetaRefInput] = useState('');
  const [metaTitleInput, setMetaTitleInput] = useState('');

  // Local Clinical Note state & auto-saved draft tracking
  const [noteDraft, setNoteDraft] = useState<ClinicalNote>(() =>
    createEmptyClinicalNote()
  );
  const [restoredDraftAt, setRestoredDraftAt] = useState<number | null>(null);
  const [isNoteDirty, setIsNoteDirty] = useState(false);
  const [suggestionDismissed, setSuggestionDismissed] = useState(false);
  const [appointmentModal, setAppointmentModal] = useState<{
    mode: 'create' | 'edit';
    appointmentId?: string;
    values: AppointmentFormValues;
    sourceQuote?: string;
  } | null>(null);
  const [appointmentSaving, setAppointmentSaving] = useState(false);
  const baselineNoteSnapshotRef = useRef<string>('');
  const noteDraftKey = activeSession ? `detail:clinical_note:${activeSession.id}` : '';
  const noteDirtyKey = activeSession ? `detail_note:${activeSession.id}` : '';

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const transcriptBottomRef = useRef<HTMLDivElement | null>(null);
  const isTranscribingThisSession = transcribingSessionId === activeSession?.id;

  const linkedPatient = useMemo(
    () =>
      activeSession?.patientId
        ? patients.find((p) => p.id === activeSession.patientId && !p.deletedAt)
        : undefined,
    [activeSession?.patientId, patients]
  );

  const practitioner = useMemo(
    () => resolvePractitionerDisplay(professionals, activeProfessionalId, profile),
    [professionals, activeProfessionalId, profile]
  );

  const normalizeNoteForCompare = (n: ClinicalNote) =>
    JSON.stringify({ ...n, updatedAt: 0 });

  // Sync ClinicalNote draft when switching session or saving, recovering any unsaved localStorage draft
  useEffect(() => {
    if (!activeSession) return;
    const baseNote: ClinicalNote = hydrateClinicalNote(
      activeSession.clinicalNote
        ? activeSession.clinicalNote
        : activeTranscript.length > 0
        ? buildDraftClinicalNote(activeTranscript, 'general')
        : createEmptyClinicalNote(),
      activeSession,
      linkedPatient,
      practitioner
    );
    baselineNoteSnapshotRef.current = normalizeNoteForCompare(baseNote);

    const localKey = `detail:clinical_note:${activeSession.id}`;
    const recovered = loadLocalDraft<ClinicalNote>(localKey);
    if (
      recovered?.data &&
      normalizeNoteForCompare(recovered.data) !== baselineNoteSnapshotRef.current
    ) {
      setNoteDraft(recovered.data);
      setRestoredDraftAt(recovered.updatedAt);
      setIsNoteDirty(true);
      setDraftDirty(`detail_note:${activeSession.id}`, 'Ficha clínica de la consulta');
    } else {
      setNoteDraft(baseNote);
      setRestoredDraftAt(null);
      setIsNoteDirty(false);
      setDraftDirty(`detail_note:${activeSession.id}`, null);
    }

    return () => {
      setDraftDirty(`detail_note:${activeSession.id}`, null);
    };
  }, [
    activeSession?.id,
    activeSession?.clinicalNote,
    activeSession?.patientId,
    linkedPatient?.id,
    practitioner.name,
  ]);

  // Extract FDI teeth detected across full transcript
  const detectedFdiTeeth = useMemo(() => {
    const joined = activeTranscript.map((s) => s.text).join(' ');
    return extractFdiTeeth(joined);
  }, [activeTranscript]);

  const linkedAppointments = useMemo(() => {
    if (!activeSession) return [];
    return appointments.filter((a) => !a.deletedAt && a.sourceSessionId === activeSession.id);
  }, [appointments, activeSession?.id]);

  const appointmentSuggestion = useMemo(() => {
    if (!activeSession || linkedAppointments.length > 0 || suggestionDismissed) return null;
    const transcriptText = activeTranscript.map((s) => s.text).join(' ').trim();
    return buildAppointmentSuggestion({
      transcriptText,
      nextVisit: noteDraft.nextVisit || activeSession.clinicalNote?.nextVisit || '',
      referenceDate: new Date(activeSession.createdAt || Date.now()),
      patientId: linkedPatient?.id,
      patientName:
        linkedPatient?.fullName || activeSession.reference?.trim() || '',
    });
  }, [
    activeSession?.id,
    activeSession?.createdAt,
    activeSession?.clinicalNote?.nextVisit,
    activeTranscript,
    noteDraft.nextVisit,
    linkedPatient?.id,
    linkedPatient?.fullName,
    linkedAppointments.length,
    suggestionDismissed,
  ]);

  useEffect(() => {
    if (!activeSession) {
      setSuggestionDismissed(false);
      return;
    }
    try {
      setSuggestionDismissed(
        window.localStorage.getItem(`detail:appt-suggestion-dismissed:${activeSession.id}`) === '1'
      );
    } catch {
      setSuggestionDismissed(false);
    }
  }, [activeSession?.id]);

  // Auto-scroll to latest segment as new chunks stream in
  useEffect(() => {
    if (isTranscribingThisSession && autoScroll && transcriptBottomRef.current) {
      transcriptBottomRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [activeTranscript.length, isTranscribingThisSession, autoScroll]);

  // Low-RAM audio playback loading using direct WAV Blob concatenation over Int16 chunks
  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;

    async function loadAudio() {
      if (!activeSession || activeSession.audioDeleted) {
        setAudioUrl(null);
        setTotalAudioDuration(0);
        return;
      }

      try {
        const { blob, durationSec } = await audioStore.createWavBlob(activeSession.id);
        if (cancelled) return;
        if (durationSec === 0) {
          setAudioUrl(null);
          setTotalAudioDuration(0);
          return;
        }

        objectUrl = URL.createObjectURL(blob);
        setAudioUrl(objectUrl);
        setTotalAudioDuration(durationSec);
      } catch (err) {
        console.error('Error preparing audio playback:', err);
      }
    }

    loadAudio();

    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [activeSession?.id, activeSession?.audioDeleted, activeSession?.durationSec]);

  // Sync audio playbackRate cleanly
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, audioUrl]);

  if (!activeSession) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-12 text-center">
        <p className="text-slate-500">Sesión no encontrada</p>
        <button
          onClick={() => setView('home')}
          title="Volver a la pantalla de inicio del consultorio"
          className="mt-4 text-teal-600 font-medium"
        >
          Volver a grabaciones
        </button>
      </div>
    );
  }

  const handleAudioTimeUpdate = () => {
    if (audioRef.current) {
      setCurrentTime(audioRef.current.currentTime);
    }
  };

  const handleTogglePlay = () => {
    if (!audioRef.current) return;
    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
    } else {
      audioRef.current.playbackRate = playbackRate;
      audioRef.current.play();
      setIsPlaying(true);
    }
  };

  const seekTo = (seconds: number) => {
    if (audioRef.current) {
      audioRef.current.currentTime = seconds;
      setCurrentTime(seconds);
      if (!isPlaying) {
        audioRef.current.playbackRate = playbackRate;
        audioRef.current.play();
        setIsPlaying(true);
      }
    }
  };

  const activeSegmentIndex = activeTranscript.findIndex(
    (s) => currentTime >= s.start && currentTime <= s.end
  );

  const filteredSegments = activeTranscript.filter((s) => {
    if (!transcriptSearch.trim()) return true;
    return s.text.toLowerCase().includes(transcriptSearch.toLowerCase());
  });

  const markCopiedType = (type: string) => {
    setCopiedType(type);
    if (copiedResetTimerRef.current) clearTimeout(copiedResetTimerRef.current);
    copiedResetTimerRef.current = setTimeout(() => setCopiedType(null), 2500);
  };

  const writeClipboard = async (
    text: string,
    successMessage: string,
    onCopied?: () => void
  ): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      onCopied?.();
      showToast(successMessage, 'success');
    } catch {
      showToast(
        'No se pudo copiar al portapapeles. Verificá los permisos del navegador.',
        'warning'
      );
    }
  };

  const handleCopyCleanAll = () => {
    const cleanTxt = ExportFormatter.toCleanPlainText(activeTranscript);
    void writeClipboard(cleanTxt, 'Toda la transcripción copiada al portapapeles', () =>
      markCopiedType('clean')
    );
  };

  const handleCopyTextWithTimestamps = () => {
    const txt = ExportFormatter.toTxt(activeSession, activeTranscript);
    setShowExportMenu(false);
    void writeClipboard(txt, 'Transcripción con tiempos copiada', () => markCopiedType('txt'));
  };

  const handleDownload = (format: 'txt' | 'md' | 'srt' | 'json') => {
    let content = '';
    const ext = format;
    let mime = 'text/plain';

    if (format === 'txt') {
      content = ExportFormatter.toTxt(activeSession, activeTranscript);
      mime = 'text/plain';
    } else if (format === 'md') {
      content = ExportFormatter.toMd(activeSession, activeTranscript);
      mime = 'text/markdown';
    } else if (format === 'srt') {
      content = ExportFormatter.toSrt(activeTranscript);
      mime = 'text/plain';
    } else if (format === 'json') {
      content = ExportFormatter.toJson(activeSession, activeTranscript);
      mime = 'application/json';
    }

    downloadTextFile(
      `consulta_${activeSession.reference || activeSession.id}.${ext}`,
      content,
      mime
    );
    setShowExportMenu(false);
  };

  const handlePrintPdf = () => {
    setShowExportMenu(false);
    if (printTimerRef.current) clearTimeout(printTimerRef.current);
    printTimerRef.current = setTimeout(() => {
      printTimerRef.current = null;
      window.print();
    }, 100);
  };

  const handleStartEditMeta = () => {
    setMetaRefInput(activeSession.reference || '');
    setMetaTitleInput(activeSession.title || '');
    setIsEditingMeta(true);
  };

  const handleSaveMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    await updateSessionMeta(activeSession.id, {
      reference: metaRefInput.trim(),
      title: metaTitleInput.trim() || activeSession.title,
    });
    setIsEditingMeta(false);
  };

  const handleRetranscribe = () => {
    const hasManualEdits = activeTranscript.some((s) => s.edited || Boolean(s.speaker));
    if (hasManualEdits) {
      openConfirm({
        title: '¿Volver a transcribir la consulta?',
        description:
          'Se volverá a procesar el audio con el modelo y glosario dental actuales. Las ediciones manuales y etiquetas de hablante de esta transcripción se reemplazarán.',
        confirmText: 'Volver a transcribir',
        cancelText: 'Cancelar',
        isDestructive: true,
        onConfirm: () => startTranscription(activeSession.id),
      });
    } else {
      startTranscription(activeSession.id);
    }
  };

  const startEdit = (segment: TranscriptSegment) => {
    setEditingSegmentId(segment.id);
    setEditingText(segment.text);
  };

  const saveEdit = async (segmentId: string) => {
    await updateSegmentText(segmentId, editingText.trim());
    setEditingSegmentId(null);
  };

  const cycleSpeaker = async (segment: TranscriptSegment) => {
    const currentIndex = SPEAKER_CYCLE.indexOf(segment.speaker);
    const nextSpeaker = SPEAKER_CYCLE[(currentIndex + 1) % SPEAKER_CYCLE.length];
    await updateSegmentSpeaker(segment.id, nextSpeaker);
  };

  const updateNoteDraftWithAutoSave = (
    updater: ClinicalNote | ((prev: ClinicalNote) => ClinicalNote)
  ) => {
    setNoteDraft((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      const dirty = normalizeNoteForCompare(next) !== baselineNoteSnapshotRef.current;
      setIsNoteDirty(dirty);
      if (activeSession) {
        if (dirty) {
          saveLocalDraft(noteDraftKey, next);
          setDraftDirty(noteDirtyKey, 'Ficha clínica de la consulta');
        } else {
          clearLocalDraft(noteDraftKey);
          setRestoredDraftAt(null);
          setDraftDirty(noteDirtyKey, null);
        }
      }
      return next;
    });
  };

  const handleAutofillClinicalNote = () => {
    const fullText = activeTranscript.map((s) => s.text).join(' ').trim();
    const rawDraft = buildDraftClinicalNote(activeTranscript, noteDraft.templateId);
    const extractedPatient = extractPatientFromTranscript(fullText);

    const basePatient = noteDraft.patient || { fullName: '' };
    const isGenericName =
      !basePatient.fullName?.trim() ||
      (!linkedPatient &&
        (basePatient.fullName === activeSession?.title ||
          basePatient.fullName === activeSession?.reference));

    const mergedPatient = {
      ...basePatient,
      fullName:
        !isGenericName
          ? basePatient.fullName
          : extractedPatient.fullName || basePatient.fullName || '',
      documentType: basePatient.documentType || extractedPatient.documentType,
      documentNumber: basePatient.documentNumber || extractedPatient.dni,
      birthDate: basePatient.birthDate || extractedPatient.birthDate,
      age: basePatient.age || extractedPatient.age,
      gender: basePatient.gender || extractedPatient.gender,
      phone: basePatient.phone || extractedPatient.phone,
      secondaryPhone: basePatient.secondaryPhone || extractedPatient.secondaryPhone,
      email: basePatient.email || extractedPatient.email,
      address: basePatient.address || extractedPatient.address,
      insuranceProvider:
        basePatient.insuranceProvider || extractedPatient.insuranceProvider,
      insuranceNumber: basePatient.insuranceNumber || extractedPatient.insuranceNumber,
      occupation: basePatient.occupation || extractedPatient.occupation,
      maritalStatus: basePatient.maritalStatus || extractedPatient.maritalStatus,
      emergencyContactName:
        basePatient.emergencyContactName || extractedPatient.emergencyContactName,
      emergencyContactPhone:
        basePatient.emergencyContactPhone || extractedPatient.emergencyContactPhone,
    };

    const draft = hydrateClinicalNote(
      {
        ...rawDraft,
        patient: mergedPatient,
        allergies: rawDraft.allergies || extractedPatient.allergies || noteDraft.allergies,
        medicalHistory:
          rawDraft.medicalHistory ||
          extractedPatient.medicalHistory ||
          noteDraft.medicalHistory,
        chiefComplaint:
          rawDraft.chiefComplaint ||
          extractedPatient.chiefComplaint ||
          noteDraft.chiefComplaint,
        medications:
          rawDraft.medications ||
          extractedPatient.anamnesis?.medicationDetail ||
          noteDraft.medications,
        consultationDate: noteDraft.consultationDate,
        consultationTime: noteDraft.consultationTime,
        consultationType: rawDraft.consultationType || noteDraft.consultationType,
        professionalName: noteDraft.professionalName,
        professionalSpecialty: noteDraft.professionalSpecialty,
        professionalLicense: noteDraft.professionalLicense,
        consentGiven: Boolean(noteDraft.consentGiven || rawDraft.consentGiven),
        consentNotes: noteDraft.consentNotes || rawDraft.consentNotes || '',
      },
      activeSession,
      linkedPatient,
      practitioner
    );
    updateNoteDraftWithAutoSave(draft);
    showToast('Ficha autocompletada desde la transcripción', 'info');
  };

  const handleSelectPatient = (patientId: string) => {
    const selected = patients.find((p) => p.id === patientId && !p.deletedAt);
    if (!selected) {
      updateNoteDraftWithAutoSave((prev) => ({
        ...prev,
        patient: {
          ...(prev.patient || { fullName: '' }),
          patientId: undefined,
        },
      }));
      return;
    }

    const snapshot = buildPatientSnapshot(selected, activeSession);
    updateNoteDraftWithAutoSave((prev) => ({
      ...prev,
      patient: snapshot,
      allergies: prev.allergies || selected.allergies || '',
      medicalHistory: prev.medicalHistory || selected.medicalHistory || '',
      chiefComplaint: prev.chiefComplaint || selected.chiefComplaint || '',
    }));
    showToast(`Paciente ${selected.fullName} vinculado a la ficha`, 'info');
  };

  const buildAppointmentDefaults = (
    suggestion?: AppointmentSuggestion | null
  ): AppointmentFormValues => {
    const fallback = new Date();
    fallback.setDate(fallback.getDate() + 7);
    const pad = (n: number) => String(n).padStart(2, '0');
    const fallbackDate = `${fallback.getFullYear()}-${pad(fallback.getMonth() + 1)}-${pad(
      fallback.getDate()
    )}`;
    const defaultProfessional =
      professionals.find((p) => p.id === activeProfessionalId) ||
      professionals.find((p) => p.role === 'owner') ||
      professionals[0];

    return {
      patientId: linkedPatient?.id || '',
      patientName:
        linkedPatient?.fullName ||
        noteDraft.patient?.fullName?.trim() ||
        activeSession.reference?.trim() ||
        '',
      date: suggestion?.date || fallbackDate,
      startTime: suggestion?.startTime || '09:30',
      durationMin: suggestion?.durationMin || 30,
      procedure: suggestion?.procedure || noteDraft.nextVisit?.trim() || 'Control odontológico',
      professionalId: defaultProfessional?.id || '',
      notes: suggestion ? `Sugerido desde la consulta: "${suggestion.matchedText}"` : '',
    };
  };

  const openAppointmentPlanner = (suggestion?: AppointmentSuggestion | null) => {
    setAppointmentModal({
      mode: 'create',
      values: buildAppointmentDefaults(suggestion),
      sourceQuote: suggestion?.matchedText,
    });
  };

  const openAppointmentEditor = (appointment: Appointment) => {
    setAppointmentModal({
      mode: 'edit',
      appointmentId: appointment.id,
      values: {
        patientId: appointment.patientId || '',
        patientName: appointment.patientName,
        date: appointment.date,
        startTime: appointment.startTime,
        durationMin: appointment.durationMin,
        procedure: appointment.procedure,
        professionalId: appointment.professionalId || '',
        notes: appointment.notes || '',
      },
    });
  };

  const handleAppointmentSubmit = async (values: AppointmentFormValues) => {
    if (appointmentSaving) return;
    if (!values.patientName.trim()) {
      showToast('Indicá el nombre del paciente para agendar el turno.', 'warning');
      return;
    }
    if (!values.procedure.trim()) {
      showToast('Indicá el motivo del turno.', 'warning');
      return;
    }

    setAppointmentSaving(true);
    try {
      const chosenPatient = patients.find((p) => p.id === values.patientId && !p.deletedAt);
      const chosenProfessional = professionals.find((p) => p.id === values.professionalId);
      const payload = {
        patientId: chosenPatient?.id,
        patientName: chosenPatient?.fullName || values.patientName.trim(),
        professionalId: chosenProfessional?.id,
        professionalName: chosenProfessional?.fullName,
        date: values.date,
        startTime: values.startTime,
        durationMin: values.durationMin,
        procedure: values.procedure.trim(),
        status: 'pending' as const,
        notes: values.notes.trim() || undefined,
      };

      if (appointmentModal?.mode === 'edit' && appointmentModal.appointmentId) {
        await updateAppointment(appointmentModal.appointmentId, payload);
      } else {
        await createAppointment({
          ...payload,
          sourceSessionId: activeSession.id,
          autoCaptured: true,
        });
        try {
          window.localStorage.setItem(
            `detail:appt-suggestion-dismissed:${activeSession.id}`,
            '1'
          );
        } catch {
          // localStorage puede no estar disponible; no bloquea el agendado.
        }
        setSuggestionDismissed(true);
      }

      setAppointmentModal(null);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'No se pudo guardar el turno.',
        'warning'
      );
    } finally {
      setAppointmentSaving(false);
    }
  };

  const handleRemoveAppointment = (appointment: Appointment) => {
    openConfirm({
      title: '¿Quitar turno de la Agenda?',
      description: `Se eliminará el turno de ${appointment.patientName} del ${appointment.date} a las ${appointment.startTime} hs.`,
      confirmText: 'Quitar turno',
      cancelText: 'Cancelar',
      isDestructive: true,
      onConfirm: () => deleteAppointment(appointment.id),
    });
  };

  const dismissAppointmentSuggestion = () => {
    setSuggestionDismissed(true);
    try {
      window.localStorage.setItem(
        `detail:appt-suggestion-dismissed:${activeSession.id}`,
        '1'
      );
    } catch {
      // localStorage puede no estar disponible; la sugerencia igual se oculta.
    }
  };

  const handleSaveClinicalNote = async (): Promise<boolean> => {
    const patientName =
      noteDraft.patient?.fullName?.trim() || activeSession.reference?.trim() || '';
    if (!patientName) {
      showToast(
        'Ingresá el nombre del paciente para guardar la ficha clínica.',
        'warning'
      );
      return false;
    }

    const noteToSave: ClinicalNote = hydrateClinicalNote(
      {
        ...noteDraft,
        patient: {
          ...(noteDraft.patient || { fullName: patientName }),
          fullName: patientName,
        },
        updatedAt: Date.now(),
      },
      activeSession,
      linkedPatient,
      practitioner
    );
    await saveClinicalNote(activeSession.id, noteToSave);
    baselineNoteSnapshotRef.current = normalizeNoteForCompare(noteToSave);
    setNoteDraft(noteToSave);
    if (noteDraftKey) clearLocalDraft(noteDraftKey);
    if (noteDirtyKey) setDraftDirty(noteDirtyKey, null);
    setRestoredDraftAt(null);
    setIsNoteDirty(false);
    return true;
  };

  const handleDiscardNoteDraft = () => {
    const baseNote: ClinicalNote = hydrateClinicalNote(
      activeSession.clinicalNote
        ? activeSession.clinicalNote
        : activeTranscript.length > 0
        ? buildDraftClinicalNote(activeTranscript, 'general')
        : createEmptyClinicalNote(),
      activeSession,
      linkedPatient,
      practitioner
    );
    baselineNoteSnapshotRef.current = normalizeNoteForCompare(baseNote);
    setNoteDraft(baseNote);
    if (noteDraftKey) clearLocalDraft(noteDraftKey);
    if (noteDirtyKey) setDraftDirty(noteDirtyKey, null);
    setRestoredDraftAt(null);
    setIsNoteDirty(false);
    showToast('Borrador local descartado', 'info');
  };

  const handleCopyClinicalNote = () => {
    const txt = formatClinicalNoteText(activeSession, noteDraft);
    void writeClipboard(txt, 'Ficha clínica copiada al portapapeles');
  };

  const hasLocalAudio = Boolean(
    !activeSession.audioDeleted &&
      (localAudioAvailability[activeSession.id] === true || Boolean(audioUrl))
  );
  const isAudioRemoteOtherDevice = Boolean(
    !activeSession.audioDeleted &&
      localAudioAvailability[activeSession.id] === false &&
      !audioUrl
  );

  const hasLinkedPatient = Boolean(linkedPatient || noteDraft.patient?.patientId);
  const willCreatePatient =
    !hasLinkedPatient &&
    Boolean(noteDraft.patient?.fullName?.trim() || activeSession.reference?.trim());

  const appointmentSuggestionDateLabel = appointmentSuggestion
    ? new Date(`${appointmentSuggestion.date}T12:00:00`).toLocaleDateString('es-UY', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
      })
    : '';

  return (
    <div
      className={`w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-5 space-y-5 lg:h-full lg:flex lg:flex-col lg:overflow-hidden print:h-auto print:overflow-visible ${
        appointmentSuggestion ? 'pb-28 lg:pb-5' : 'pb-5'
      }`}
    >
      {/* Hidden Audio Player Element */}
      {audioUrl && (
        <audio
          ref={audioRef}
          src={audioUrl}
          onTimeUpdate={handleAudioTimeUpdate}
          onEnded={() => setIsPlaying(false)}
        />
      )}

      {/* Printable Clinical Sheet (Visible only when printing / Save as PDF) */}
      <div className="hidden print-only space-y-6 text-slate-900">
        <div className="border-b border-slate-300 pb-4 flex items-start justify-between">
          <div>
            <div className="text-xl font-bold">OdontoHelper · Registro Clínico Odontológico</div>
            <p className="text-sm text-slate-600 mt-1">
              Paciente:{' '}
              <strong>
                {noteDraft.patient?.fullName ||
                  activeSession.reference ||
                  activeSession.title}
              </strong>
            </p>
          </div>
          <div className="text-right text-xs text-slate-600">
            <div>{new Date(activeSession.createdAt).toLocaleDateString('es-UY')}</div>
            <div>Duración: {formatTimeDisplay(activeSession.durationSec)}</div>
          </div>
        </div>

        <div className="border border-slate-300 rounded-xl p-4 print-break-inside-avoid">
          <pre className="text-[11px] leading-relaxed whitespace-pre-wrap break-words font-sans">
            {formatClinicalNoteText(activeSession, noteDraft)}
          </pre>
        </div>

        <div className="space-y-3">
          <div className="text-sm font-bold uppercase tracking-wide">Transcripción de la consulta</div>
          {activeTranscript.map((seg) => (
            <div key={seg.id} className="text-xs leading-relaxed border-b border-slate-100 pb-2">
              {seg.speaker && <strong className="mr-1.5">{seg.speaker}:</strong>}
              <span>{seg.text}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Top Navigation & Session Header */}
      <div className="no-print shrink-0 relative z-20 flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200/80 dark:border-slate-800/80">
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          <button
            onClick={() => guardNavigation(() => setView('home'))}
            className="p-2 rounded-xl text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center shrink-0 cursor-pointer"
            title="Volver a la lista de grabaciones"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>

          {isEditingMeta ? (
            <form onSubmit={handleSaveMeta} className="flex flex-wrap items-center gap-2 w-full">
              <input
                type="text"
                value={metaRefInput}
                onChange={(e) => setMetaRefInput(e.target.value)}
                placeholder="Referencia / Paciente (ej. M.G.)"
                className="w-full sm:w-auto px-3 py-1.5 text-xs rounded-xl bg-white dark:bg-slate-900 border border-teal-500 text-slate-900 dark:text-slate-100 focus:outline-hidden"
                autoFocus
              />
              <input
                type="text"
                value={metaTitleInput}
                onChange={(e) => setMetaTitleInput(e.target.value)}
                placeholder="Título de la consulta"
                className="w-full sm:w-auto px-3 py-1.5 text-xs rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-hidden"
              />
              <button
                type="submit"
                title="Guardar la referencia y el título editados de la consulta"
                className="px-3 py-1.5 text-xs font-semibold rounded-xl bg-teal-600 text-white hover:bg-teal-700 min-h-[36px]"
              >
                Guardar
              </button>
              <button
                type="button"
                onClick={() => setIsEditingMeta(false)}
                title="Cancelar la edición del título o referencia"
                className="px-2.5 py-1.5 text-xs text-slate-500 hover:text-slate-800 min-h-[36px]"
              >
                Cancelar
              </button>
            </form>
          ) : (
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 leading-snug break-words">
                  {activeSession.reference ? activeSession.reference : activeSession.title}
                </h1>
                <button
                  type="button"
                  onClick={handleStartEditMeta}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-teal-600 dark:hover:text-teal-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors min-h-[36px] min-w-[36px] flex items-center justify-center shrink-0"
                  title="Editar nombre o referencia del paciente"
                >
                  <Edit2 className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                <span>{new Date(activeSession.createdAt).toLocaleDateString('es-AR')}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{formatTimeDisplay(activeSession.durationSec)}</span>
              </div>
            </div>
          )}
        </div>

        {/* Top Actions */}
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {activeTranscript.length > 0 && (
            <>
              <button
                onClick={handleCopyCleanAll}
                className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap min-h-[38px]"
                title="Copia toda la transcripción en texto limpio sin marcas de tiempo"
              >
                {copiedType === 'clean' ? (
                  <Check className="w-3.5 h-3.5 text-teal-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-slate-500" />
                )}
                <span>{copiedType === 'clean' ? 'Copiado' : 'Copiar todo'}</span>
              </button>

              <button
                onClick={() => handleDownload('txt')}
                className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap min-h-[38px]"
                title="Descargar transcripción completa en archivo .txt"
              >
                <Download className="w-3.5 h-3.5 text-slate-500" />
                <span>Descargar .txt</span>
              </button>

              <div className="relative">
                <button
                  ref={exportMenuTriggerRef}
                  type="button"
                  onClick={() => setShowExportMenu((v) => !v)}
                  aria-expanded={showExportMenu}
                  aria-haspopup="menu"
                  title="Abrir más formatos de exportación y acciones sobre esta consulta"
                  className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors min-h-[38px] whitespace-nowrap"
                >
                  <FileText className="w-3.5 h-3.5 text-slate-500" />
                  <span>Más formatos</span>
                </button>

                <AnchoredDropdown
                  open={showExportMenu}
                  onClose={() => setShowExportMenu(false)}
                  anchorRef={exportMenuTriggerRef}
                  preferredWidth={240}
                  className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl p-1.5 space-y-0.5"
                >
                    <button
                      onClick={handlePrintPdf}
                      title="Imprimir o guardar en PDF la ficha y la transcripción"
                      className="w-full text-left px-3 py-2.5 text-xs font-semibold rounded-lg text-teal-700 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/50 flex items-center justify-between"
                    >
                      <span>Imprimir / Guardar PDF</span>
                      <Printer className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={handleCopyTextWithTimestamps}
                      title="Copiar la transcripción incluyendo cabecera y marcas de tiempo"
                      className="w-full text-left px-3 py-2 text-xs rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between"
                    >
                      <span>Copiar con tiempos y cabecera</span>
                      <Copy className="w-3.5 h-3.5 text-slate-400" />
                    </button>
                    <button
                      onClick={() => handleDownload('md')}
                      title="Descargar la consulta en formato Markdown (.md)"
                      className="w-full text-left px-3 py-2 text-xs rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between"
                    >
                      <span>Descargar Markdown (.md)</span>
                      <FileText className="w-3.5 h-3.5 text-slate-400" />
                    </button>
                    <button
                      onClick={() => handleDownload('srt')}
                      title="Descargar la transcripción como subtítulos (.srt)"
                      className="w-full text-left px-3 py-2 text-xs rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between"
                    >
                      <span>Descargar Subtítulos (.srt)</span>
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                    </button>
                    <button
                      onClick={() => {
                        setShowExportMenu(false);
                        void exportSessionAudioWav(activeSession.id);
                      }}
                      disabled={!hasLocalAudio}
                      className="w-full text-left px-3 py-2 text-xs font-medium rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed flex items-center justify-between cursor-pointer"
                      title={
                        hasLocalAudio
                          ? 'Exportar audio temporal de la sesión (.wav)'
                          : 'Audio temporal no disponible en esta sesión'
                      }
                    >
                      <span>Exportar audio (.wav)</span>
                      <Volume2 className="w-3.5 h-3.5 text-teal-600" />
                    </button>
                    <button
                      onClick={() => handleDownload('json')}
                      title="Descargar todos los datos estructurados de la consulta en JSON"
                      className="w-full text-left px-3 py-2 text-xs rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between"
                    >
                      <span>Descargar Datos (.json)</span>
                      <FileText className="w-3.5 h-3.5 text-slate-400" />
                    </button>
                    <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                    <button
                      onClick={() => {
                        setShowExportMenu(false);
                        applyTranscriptToIntake(
                          'patient',
                          ExportFormatter.toCleanPlainText(activeTranscript),
                          activeSession.id
                        );
                      }}
                      title="Abrir formulario de Nuevo paciente autocompletado con esta consulta"
                      className="w-full text-left px-3 py-2 text-xs font-medium rounded-lg text-teal-700 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/50 flex items-center justify-between"
                    >
                      <span>Crear ficha de paciente con esta consulta</span>
                      <UserPlus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => {
                        setShowExportMenu(false);
                        applyTranscriptToIntake(
                          'provider',
                          ExportFormatter.toCleanPlainText(activeTranscript),
                          activeSession.id
                        );
                      }}
                      title="Abrir formulario de Nuevo proveedor autocompletado con estos datos"
                      className="w-full text-left px-3 py-2 text-xs font-medium rounded-lg text-teal-700 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/50 flex items-center justify-between"
                    >
                      <span>Crear proveedor con estos datos</span>
                      <Truck className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => {
                        setShowExportMenu(false);
                        openAppointmentPlanner(appointmentSuggestion);
                      }}
                      title="Agendar un nuevo turno en la Agenda a partir de esta consulta"
                      className="w-full text-left px-3 py-2 text-xs font-medium rounded-lg text-teal-700 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/50 flex items-center justify-between"
                    >
                      <span>Agendar turno</span>
                      <CalendarDays className="w-3.5 h-3.5" />
                    </button>
                </AnchoredDropdown>
              </div>
            </>
          )}

          <button
            onClick={() => {
              openConfirm({
                title: '¿Eliminar consulta?',
                description: `Se eliminará permanentemente la consulta "${activeSession.reference || activeSession.title}", incluyendo su transcripción y el audio asociado.`,
                confirmText: 'Eliminar consulta',
                cancelText: 'Cancelar',
                isDestructive: true,
                onConfirm: () => deleteSession(activeSession.id),
              });
            }}
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-xl text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 border border-slate-200 dark:border-slate-800 transition-colors min-h-[38px] whitespace-nowrap"
            title="Eliminar consulta y transcripción"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Eliminar</span>
          </button>
        </div>
      </div>

      {/* Fallback Notice */}
      {transcriptionFallbackNotice && (
        <div className="no-print shrink-0 p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <span className="flex-1">{transcriptionFallbackNotice}</span>
          <button
            type="button"
            onClick={dismissTranscriptionFallbackNotice}
            className="p-1 -m-1 rounded-lg hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors shrink-0"
            aria-label="Cerrar aviso"
            title="Cerrar aviso"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main 2-Column Responsive Layout */}
      <div className="no-print grid grid-cols-1 lg:grid-cols-12 gap-8 items-start lg:flex-1 lg:min-h-0 lg:items-stretch">
        {/* Left Column: Audio Player & Action Controls */}
        <div className="lg:col-span-5 space-y-5 lg:h-full lg:overflow-y-auto lg:pr-1 scrollbar-thin">
          {/* Synchronized Audio Player Card OR Cross-Device / Deleted Notice */}
          {!activeSession.audioDeleted && audioUrl ? (
            <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800/80 shadow-xs space-y-4">
              <div className="flex items-start justify-between gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                <div className="min-w-0 space-y-0.5">
                  <span className="flex items-center gap-1.5">
                    <Volume2 className="w-4 h-4 text-teal-600 shrink-0" />
                    <span>Reproductor de consulta</span>
                  </span>
                  {activeSession.audioFileName && (
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="font-mono truncate max-w-[220px] inline-block">
                        {activeSession.audioFileName}
                      </span>
                    </div>
                  )}
                </div>
                <span className="font-mono tabular-nums text-slate-500 shrink-0">
                  {formatTimeDisplay(currentTime)} / {formatTimeDisplay(totalAudioDuration)}
                </span>
              </div>

              <input
                type="range"
                min="0"
                max={totalAudioDuration || 1}
                step="0.1"
                value={currentTime}
                onChange={(e) => seekTo(parseFloat(e.target.value))}
                className="w-full accent-teal-600 cursor-pointer"
              />

              {/* Playback Controls + Speed Selector */}
              <div className="flex items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => seekTo(Math.max(0, currentTime - 5))}
                    className="p-2.5 rounded-full text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[44px] min-w-[44px] flex items-center justify-center cursor-pointer"
                    title="Retroceder 5 segundos"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>

                  <button
                    onClick={handleTogglePlay}
                    title={isPlaying ? 'Pausar reproducción de audio' : 'Reproducir audio de la consulta'}
                    className="w-12 h-12 rounded-full bg-teal-600 hover:bg-teal-700 text-white flex items-center justify-center shadow-md shadow-teal-600/20 active:scale-95 transition-all min-h-[48px] min-w-[48px] cursor-pointer"
                  >
                    {isPlaying ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current ml-0.5" />}
                  </button>
                </div>

                {/* Speed Control */}
                <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
                  {PLAYBACK_SPEEDS.map((spd) => (
                    <button
                      key={spd}
                      type="button"
                      onClick={() => setPlaybackRate(spd)}
                      title={`Reproducir audio a velocidad ${spd}x`}
                      className={`px-2 py-1 text-[11px] font-mono font-semibold rounded-lg transition-colors min-h-[32px] cursor-pointer ${
                        playbackRate === spd
                          ? 'bg-white dark:bg-slate-700 text-teal-700 dark:text-teal-300 shadow-xs'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {spd}x
                    </button>
                  ))}
                </div>
              </div>

              <p className="text-[11px] text-center text-slate-400 dark:text-slate-500">
                Al tocar cualquier fragmento de la transcripción, el audio saltará a ese momento.
              </p>

              {/* Direct WAV Export + Append voice note */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void exportSessionAudioWav(activeSession.id)}
                  title="Descargar el audio temporal de esta consulta en formato .wav"
                  className="w-full py-2.5 px-3 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200/80 dark:border-slate-700 transition-colors flex items-center justify-center gap-2 min-h-[44px] cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-teal-600" />
                  <span>Exportar audio (.wav)</span>
                </button>

                {!isTranscribingThisSession && (() => {
                  const quotaCopy = getRecordingQuotaStatusCopy(recordingQuota);
                  return (
                    <button
                      type="button"
                      disabled={Boolean(recordingQuota?.blocked)}
                      onClick={() => appendRecordingToSession(activeSession.id)}
                      title={
                        recordingQuota?.blocked
                          ? quotaCopy.detail
                          : 'Anexar nota de voz a esta consulta'
                      }
                      className="w-full py-2.5 px-3 rounded-xl text-xs font-semibold text-teal-800 dark:text-teal-200 bg-teal-50/70 dark:bg-teal-950/40 hover:bg-teal-100 dark:hover:bg-teal-900/50 border border-teal-200/80 dark:border-teal-800/60 disabled:opacity-45 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2 min-h-[44px] cursor-pointer"
                    >
                      <Mic className="w-3.5 h-3.5 text-teal-600" />
                      <span>
                        {recordingQuota?.blocked
                          ? quotaCopy.shortBadge
                          : 'Anexar nota de voz'}
                      </span>
                    </button>
                  );
                })()}
              </div>
            </div>
          ) : isAudioRemoteOtherDevice ? (
            <div className="p-5 rounded-3xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 space-y-2.5">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                  <HardDrive className="w-4 h-4" />
                </div>
                <div className="min-w-0 space-y-1">
                  <h2 className="text-xs font-semibold text-amber-950 dark:text-amber-100">
                    Audio no disponible en esta sesión
                  </h2>
                  <div className="text-[11px] text-amber-900/90 dark:text-amber-200/90 space-y-0.5">
                    <div className="font-mono break-all">
                      Archivo: {activeSession.audioFileName || `audio_${activeSession.id}.wav`}
                    </div>
                    <div>Duración {formatTimeDisplay(activeSession.durationSec)}</div>
                  </div>
                  <p className="text-[11px] text-amber-800/85 dark:text-amber-300/85 leading-relaxed pt-0.5">
                    El audio grabado se mantiene en memoria únicamente durante la sesión donde se capturó y no se sube al servidor. Podés ver, editar y exportar la transcripción desde cualquier dispositivo.
                  </p>
                </div>
              </div>
            </div>
          ) : activeSession.audioDeleted ? (
            <div className="p-5 rounded-3xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800/80 text-center space-y-2">
              <HardDrive className="w-6 h-6 mx-auto text-slate-400" />
              <p className="text-xs text-slate-600 dark:text-slate-300 font-medium">
                Audio liberado para ahorrar memoria
              </p>
              <p className="text-[11px] text-slate-400">
                La transcripción se conserva intacta en tu historia clínica.
              </p>
            </div>
          ) : null}

          {/* Appointment suggestion / linked appointment */}
          {linkedAppointments.length > 0 ? (
            <ScheduledAppointmentsCard
              appointments={linkedAppointments}
              onView={(date) => {
                setAgendaDate(date);
                setView('agenda');
              }}
              onReschedule={openAppointmentEditor}
              onRemove={handleRemoveAppointment}
            />
          ) : appointmentSuggestion ? (
            <AppointmentSuggestionCard
              suggestion={appointmentSuggestion}
              onSchedule={() => openAppointmentPlanner(appointmentSuggestion)}
              onDismiss={dismissAppointmentSuggestion}
            />
          ) : activeTranscript.length > 0 ? (
            <EmptyAppointmentCard onSchedule={() => openAppointmentPlanner(null)} />
          ) : null}

          {/* Transcription CTA, Progress, or Completed Data Management Card */}
          {activeSession.status !== 'completed' || isTranscribingThisSession ? (
            <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-teal-200/90 dark:border-teal-900/60 shadow-md shadow-teal-500/5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 flex items-center justify-center text-teal-600 dark:text-teal-400">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                      {isTranscribingThisSession ? (
                        <>
                          <span className="relative flex h-2.5 w-2.5">
                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-teal-400 opacity-75"></span>
                            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-teal-500"></span>
                          </span>
                          <span>Transcribiendo en vivo</span>
                        </>
                      ) : activeTranscript.length > 0 ? (
                        'Transcripción pausada'
                      ) : (
                        'Transcripción pendiente'
                      )}
                    </h2>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {isTranscribingThisSession
                        ? 'Procesando audio...'
                        : activeTranscript.length > 0
                        ? `${activeTranscript.length} fragmentos ya transcritos`
                        : cloudReady
                        ? 'Transcripción rápida disponible (mínimo 5 s de voz)'
                        : 'Aceptá el aviso de privacidad para transcribir este audio'}
                    </p>
                    {!isTranscribingThisSession && groqConfig.enabled && groqServer.checked && !cloudReady && (
                      <div className="space-y-1.5">
                        <p className="text-[11px] text-amber-600 dark:text-amber-400">
                          Transcripción no disponible: {cloudIssue || 'revisá la configuración en Ajustes.'}
                        </p>
                        {!groqConfig.consentAccepted && (
                          <button
                            type="button"
                            onClick={() => {
                              updateGroqConfig({ consentAccepted: true });
                              void startTranscription(activeSession.id);
                            }}
                            title="Aceptar el aviso de privacidad e iniciar la transcripción del audio"
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800/80 hover:bg-teal-100 dark:hover:bg-teal-900/40 transition-colors min-h-[32px]"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>Aceptar aviso y transcribir</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {isTranscribingThisSession && (
                  <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-300 font-mono">
                    {wakeLockActive && (
                      <span
                        className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300"
                        title="La pantalla se mantendrá activa mientras transcribe"
                      >
                        <Sun className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Pantalla activa</span>
                      </span>
                    )}
                    <span
                      className="inline-flex items-center gap-1"
                      title="Procesando audio..."
                    >
                      <Cloud className="w-3.5 h-3.5 text-teal-600" />
                      EN VIVO
                    </span>
                  </div>
                )}
              </div>

              {isTranscribingThisSession ? (
                <div className="space-y-3.5 pt-1">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        Fragmento {transcriptionProgress?.currentSegment || 1} de {transcriptionProgress?.totalSegments || 1}
                      </span>
                      <span className="font-mono tabular-nums font-bold text-teal-600 dark:text-teal-400 text-sm">
                        {transcriptionProgress?.percent || 0}%
                      </span>
                    </div>

                    <div className="h-2.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-linear-to-r from-teal-500 to-teal-600 rounded-full transition-all duration-300"
                        style={{ width: `${Math.max(3, transcriptionProgress?.percent || 0)}%` }}
                      />
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono">
                      <span>Analizando fragmento de voz...</span>
                      <span>Restan: {formatRemainingTime(transcriptionProgress?.estimatedRemainingSec || 0)}</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-center gap-1 py-1.5 px-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl">
                    <RotateCw className="w-3.5 h-3.5 text-teal-600 animate-spin shrink-0" />
                    <span className="ml-2 text-[11px] text-slate-600 dark:text-slate-300 font-medium break-words">
                      {transcriptionProgress?.statusText || 'Procesando audio...'}
                    </span>
                  </div>

                  {transcriptionProgress?.lastTranscribedText && (
                    <div className="p-3 rounded-2xl bg-teal-50/70 dark:bg-teal-950/40 border border-teal-200/70 dark:border-teal-800/60 space-y-1">
                      <div className="flex items-center gap-1.5 text-[10px] font-semibold tracking-wide uppercase text-teal-700 dark:text-teal-300">
                        <Radio className="w-3 h-3 text-teal-600 animate-pulse" />
                        <span>Última frase detectada:</span>
                      </div>
                      <p className="text-xs text-slate-800 dark:text-slate-100 font-medium italic leading-relaxed break-words">
                        "{transcriptionProgress.lastTranscribedText}"
                      </p>
                    </div>
                  )}

                  <div className="p-3 rounded-2xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-900/40 text-[11px] text-amber-900 dark:text-amber-200 space-y-1">
                    <div className="flex items-center gap-1.5 font-semibold text-amber-800 dark:text-amber-300">
                      <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                      <span>Guardado incremental activo</span>
                    </div>
                    <p className="text-[10.5px] leading-relaxed text-amber-800/90 dark:text-amber-300/90">
                      Cada fragmento transcrito se guarda de inmediato en la historia clínica.
                    </p>
                  </div>

                  <button
                    onClick={() => cancelTranscription()}
                    title="Detener la transcripción conservando los fragmentos ya procesados"
                    className="w-full py-2.5 px-4 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors min-h-[44px]"
                  >
                    Detener transcripción (guarda progreso actual)
                  </button>
                </div>
              ) : (
                <div className="space-y-4 pt-2">
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    Se segmentará el audio, se filtrarán silencios y se aplicará el vocabulario odontológico clínico junto con tu glosario.
                  </p>
                  <button
                    onClick={() => startTranscription(activeSession.id)}
                    disabled={isAudioRemoteOtherDevice}
                    title={
                      isAudioRemoteOtherDevice
                        ? 'El audio temporal solo existe en el dispositivo donde se grabó'
                        : 'Iniciar o reanudar la transcripción automática del audio'
                    }
                    className="w-full py-3.5 px-4 rounded-2xl text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 disabled:opacity-50 disabled:cursor-not-allowed shadow-md shadow-teal-600/20 active:scale-[0.98] transition-all flex items-center justify-center gap-2 min-h-[48px] cursor-pointer"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>
                      {isAudioRemoteOtherDevice
                        ? 'Audio no disponible en esta sesión'
                        : activeTranscript.length > 0
                        ? 'Reanudar transcripción'
                        : 'Iniciar transcripción'}
                    </span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800/80 shadow-xs space-y-3">
              <div className="flex items-center gap-2.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                <HardDrive className="w-4 h-4 text-slate-500" />
                <span>Acciones de audio y transcripción</span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {isAudioRemoteOtherDevice
                  ? 'El audio temporal de esta consulta no está disponible en esta sesión (los audios no se guardan en el servidor). Podés ver, editar y exportar la transcripción desde cualquier dispositivo.'
                  : 'Podés volver a transcribir con el audio en memoria aplicando tu glosario odontológico actual, o liberar el archivo de audio.'}
              </p>
              <div className="space-y-2.5 pt-1">
                {hasLocalAudio && (
                  <>
                    <button
                      onClick={handleRetranscribe}
                      title="Volver a transcribir el audio aplicando tu glosario odontológico actual"
                      className="w-full py-2.5 px-3 rounded-xl text-xs font-semibold text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/60 hover:bg-teal-100 dark:hover:bg-teal-900/40 border border-teal-200/80 dark:border-teal-800/60 transition-colors flex items-center justify-center gap-2 min-h-[44px] cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5 text-teal-600" />
                      <span>Volver a transcribir con ajustes actuales</span>
                    </button>

                    {groqConfig.enabled && !groqConfig.consentAccepted && (
                      <button
                        onClick={() => {
                          updateGroqConfig({ consentAccepted: true });
                          void startTranscription(activeSession.id);
                        }}
                        title="Aceptar el aviso de privacidad e iniciar la transcripción"
                        className="w-full py-2.5 px-3 rounded-xl text-xs font-semibold text-teal-800 dark:text-teal-200 bg-white dark:bg-slate-900 border border-teal-300 dark:border-teal-700 hover:bg-teal-50 dark:hover:bg-teal-950/40 transition-colors flex items-center justify-center gap-2 min-h-[44px] cursor-pointer"
                      >
                        <ShieldCheck className="w-3.5 h-3.5 text-teal-600" />
                        <span>Aceptar aviso y transcribir</span>
                      </button>
                    )}

                    <button
                      onClick={() => {
                        openConfirm({
                          title: '¿Borrar archivo de audio?',
                          description: 'Se liberará el audio en memoria de esta sesión. La transcripción de texto se conservará intacta.',
                          confirmText: 'Borrar solo audio',
                          cancelText: 'Cancelar',
                          isDestructive: false,
                          onConfirm: () => deleteAudioForSession(activeSession.id),
                        });
                      }}
                      title="Liberar el audio temporal conservando el texto de la transcripción"
                      className="w-full py-2.5 px-3 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors flex items-center justify-center gap-2 min-h-[44px] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5 text-slate-500" />
                      <span>Borrar solo el archivo de audio</span>
                    </button>
                  </>
                )}

                <button
                  onClick={() => {
                    openConfirm({
                      title: '¿Eliminar consulta completa?',
                      description: `Se eliminarán permanentemente el audio y la transcripción de "${activeSession.reference || activeSession.title}". Esta acción no se puede deshacer.`,
                      confirmText: 'Eliminar consulta',
                      cancelText: 'Cancelar',
                      isDestructive: true,
                      onConfirm: () => deleteSession(activeSession.id),
                    });
                  }}
                  title="Eliminar permanentemente la consulta, su transcripción y su audio"
                  className="w-full py-2.5 px-3 rounded-xl text-xs font-medium text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/40 border border-rose-200 dark:border-rose-900/60 transition-colors flex items-center justify-center gap-2 min-h-[44px]"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Eliminar consulta completa</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Right Column: Transcript OR Structured Clinical Sheet */}
        <div className="lg:col-span-7 flex flex-col gap-4 lg:h-full lg:min-h-0">
          {/* Mode Switcher + Detected FDI Teeth strip */}
          <div className="shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center justify-center gap-1 p-1 bg-slate-100 dark:bg-slate-900/80 rounded-xl border border-slate-200/60 dark:border-slate-800/60 self-center sm:self-start max-w-full">
              <button
                type="button"
                onClick={closeClinicalNote}
                title="Ver la transcripción completa y editable de la consulta"
                className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap min-h-[36px] ${
                  !isClinicalNoteOpen
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <FileText className="w-3.5 h-3.5 text-teal-600" />
                <span>Transcripción</span>
              </button>
              <button
                type="button"
                onClick={openClinicalNote}
                title="Abrir el formulario de ficha clínica estructurada para esta consulta"
                className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap min-h-[36px] ${
                  isClinicalNoteOpen
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <ClipboardList className="w-3.5 h-3.5 text-teal-600" />
                <span>Ficha clínica</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {detectedFdiTeeth.length > 0 && (
                <div className="text-xs text-slate-600 dark:text-slate-300 flex items-center gap-1.5 flex-wrap">
                  <span className="font-medium text-slate-500 dark:text-slate-400">Piezas FDI:</span>
                  <span className="font-mono font-semibold text-teal-700 dark:text-teal-300">
                    {detectedFdiTeeth.join(' · ')}
                  </span>
                </div>
              )}

              {!hasLinkedPatient && activeTranscript.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    applyTranscriptToIntake(
                      'patient',
                      ExportFormatter.toCleanPlainText(activeTranscript),
                      activeSession.id
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800/70 hover:bg-teal-100 dark:hover:bg-teal-900/50 transition-colors whitespace-nowrap shrink-0 min-h-[36px] cursor-pointer"
                  title="Completa la ficha de Nuevo paciente usando los datos detectados en este dictado"
                >
                  <UserPlus className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                  <span>Crear paciente desde dictado</span>
                </button>
              )}
            </div>
          </div>

          <>
              {/* Transcript Control Bar */}
              <div className="shrink-0 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 p-3 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800/80 shadow-xs">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={transcriptSearch}
                    onChange={(e) => setTranscriptSearch(e.target.value)}
                    placeholder="Buscar en el texto de la consulta..."
                    className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border border-transparent focus:border-teal-500 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-hidden min-h-[36px]"
                  />
                </div>

                {isTranscribingThisSession && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setAutoScroll(!autoScroll)}
                      title="Activar o desactivar el desplazamiento automático mientras transcribe"
                      className={`px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap transition-colors flex items-center gap-1.5 min-h-[36px] ${
                        autoScroll
                          ? 'bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800/60'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${autoScroll ? 'bg-teal-500 animate-ping' : 'bg-slate-400'}`} />
                      <span>Auto-scroll</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Transcript Feed */}
              <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/80 dark:border-slate-800/80 shadow-xs p-4 sm:p-6 min-h-[280px] sm:min-h-[320px] lg:flex-1 lg:min-h-0 lg:overflow-y-auto scrollbar-thin">
                {filteredSegments.length > 0 ? (
                  <div className="space-y-3">
                    {filteredSegments.map((segment, index) => {
                      const isActive = index === activeSegmentIndex;
                      const isEditing = editingSegmentId === segment.id;
                      const isLatestStreaming = isTranscribingThisSession && index === filteredSegments.length - 1;

                      return (
                        <div
                          key={segment.id}
                          onClick={() => !isEditing && audioUrl && seekTo(segment.start)}
                          className={`group p-3.5 rounded-2xl transition-all border ${
                            isActive
                              ? 'bg-teal-50/70 dark:bg-teal-950/40 border-teal-300 dark:border-teal-800 shadow-xs'
                              : isLatestStreaming
                              ? 'bg-teal-50/30 dark:bg-teal-950/20 border-teal-200/80 dark:border-teal-800/50'
                              : 'border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/40 hover:border-slate-200/60 dark:hover:border-slate-700/60'
                          } ${audioUrl ? 'cursor-pointer' : ''}`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            {/* Metadata */}
                            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 dark:text-slate-500">
                              {segment.speaker && (
                                <span
                                  className={`font-sans font-semibold ${
                                    segment.speaker === 'Paciente'
                                      ? 'text-indigo-700 dark:text-indigo-300'
                                      : segment.speaker === 'Asistente'
                                      ? 'text-amber-700 dark:text-amber-300'
                                      : 'text-teal-700 dark:text-teal-400'
                                  }`}
                                >
                                  {segment.speaker}
                                </span>
                              )}
                              {segment.edited && (
                                <span className="font-sans text-[11px] text-slate-400">
                                  {segment.speaker ? '· editado' : 'editado'}
                                </span>
                              )}
                              {isLatestStreaming && (
                                <span className="font-sans text-[11px] font-medium text-teal-700 dark:text-teal-300">
                                  {segment.speaker || segment.edited ? '· Reciente' : 'Reciente'}
                                </span>
                              )}
                            </div>

                            {/* Always-accessible Touch Actions: Speaker Role + Edit */}
                            {!isEditing && (
                              <div className="flex items-center gap-1 ml-auto opacity-100 sm:opacity-75 sm:group-hover:opacity-100 transition-opacity">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    cycleSpeaker(segment);
                                  }}
                                  className="px-2.5 py-1.5 rounded-xl text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700 flex items-center gap-1 min-h-[36px]"
                                  title="Cambiar hablante (Odontólogo / Paciente / Asistente)"
                                >
                                  <UserCheck className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                                  <span>{segment.speaker || 'Hablante'}</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    startEdit(segment);
                                  }}
                                  className="p-2 rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-700 min-h-[36px] min-w-[36px] flex items-center justify-center"
                                  title="Editar texto del fragmento"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>

                          {isEditing ? (
                            <div className="mt-2 space-y-2" onClick={(e) => e.stopPropagation()}>
                              <AutoResizeTextarea
                                minRows={3}
                                value={editingText}
                                onChange={(e) => setEditingText(e.target.value)}
                                className="bg-slate-50 dark:bg-slate-800 border-teal-500"
                              />
                              <div className="flex items-center justify-end gap-2">
                                <button
                                  onClick={() => setEditingSegmentId(null)}
                                  title="Cancelar la edición de este fragmento"
                                  className="px-3 py-1.5 text-xs text-slate-500 hover:text-slate-800 min-h-[36px]"
                                >
                                  Cancelar
                                </button>
                                <button
                                  onClick={() => saveEdit(segment.id)}
                                  title="Guardar los cambios en el texto del fragmento"
                                  className="px-3.5 py-1.5 text-xs font-semibold rounded-xl bg-teal-600 text-white hover:bg-teal-700 min-h-[36px]"
                                >
                                  Guardar
                                </button>
                              </div>
                            </div>
                          ) : (
                            <p className="mt-1.5 text-xs sm:text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
                              {renderFormattedSegmentText(segment.text, transcriptSearch)}
                            </p>
                          )}
                        </div>
                      );
                    })}

                    {isTranscribingThisSession && (
                      <div className="p-4 rounded-2xl border border-dashed border-teal-300 dark:border-teal-700 bg-teal-50/50 dark:bg-teal-950/20 flex items-center gap-3">
                        <div className="w-6 h-6 rounded-full bg-teal-100 dark:bg-teal-900 flex items-center justify-center shrink-0">
                          <RotateCw className="w-3.5 h-3.5 text-teal-600 animate-spin" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-teal-900 dark:text-teal-200">
                              Procesando siguiente bloque de voz...
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 break-words leading-relaxed mt-0.5">
                            {transcriptionProgress?.lastTranscribedText
                              ? `Último texto: "${transcriptionProgress.lastTranscribedText}"`
                              : 'Analizando fragmento acústico...'}
                          </p>
                        </div>
                      </div>
                    )}
                    <div ref={transcriptBottomRef} />
                  </div>
                ) : isTranscribingThisSession ? (
                  <div className="py-16 px-4 text-center space-y-4">
                    <div className="relative inline-flex items-center justify-center">
                      <div className="w-16 h-16 rounded-full bg-teal-100 dark:bg-teal-950/70 flex items-center justify-center text-teal-600 animate-pulse">
                        <RotateCw className="w-7 h-7 animate-spin" />
                      </div>
                    </div>
                    <div className="max-w-md mx-auto space-y-1.5">
                      <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        Iniciando transcripción...
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                        Se está procesando el primer fragmento de voz. En cuanto termine, aparecerá aquí inmediatamente.
                      </p>
                    </div>
                    {transcriptionProgress && (
                      <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-mono text-slate-600 dark:text-slate-300">
                        <Radio className="w-3 h-3 text-teal-600 animate-pulse" />
                        <span>{transcriptionProgress.statusText}</span>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="py-20 text-center space-y-2">
                    <FileText className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-700" />
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {transcriptSearch
                        ? 'No se encontraron coincidencias para la búsqueda.'
                        : 'Esta consulta todavía no ha sido transcrita.'}
                    </p>
                  </div>
                )}
              </div>
          </>
        </div>
      </div>

      {/* Mobile sticky appointment suggestion */}
      {appointmentSuggestion && (
        <div className="no-print lg:hidden fixed inset-x-0 bottom-0 z-40 border-t border-teal-200/80 dark:border-teal-900/60 bg-white/95 dark:bg-slate-900/95 backdrop-blur px-3 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] shadow-[0_-8px_24px_rgba(15,23,42,0.12)]">
          <div className="flex items-center gap-2.5">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-teal-700 dark:text-teal-300">
                <CalendarPlus className="w-3 h-3 shrink-0" />
                <span>Turno detectado</span>
              </div>
              <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate tabular-nums">
                {appointmentSuggestionDateLabel} · {appointmentSuggestion.startTime} hs
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {appointmentSuggestion.procedure}
              </div>
            </div>
            <button
              type="button"
              onClick={() => openAppointmentPlanner(appointmentSuggestion)}
              title="Abrir formulario para agendar este turno en la Agenda"
              className="shrink-0 px-3.5 py-2.5 rounded-xl text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 transition-colors min-h-[44px]"
            >
              Agendar
            </button>
            <button
              type="button"
              onClick={dismissAppointmentSuggestion}
              aria-label="Descartar sugerencia de turno"
              title="Descartar esta sugerencia de turno"
              className="shrink-0 p-2.5 rounded-xl text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800 transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Clinical note modal */}
      <Modal
        open={isClinicalNoteOpen}
        onClose={closeClinicalNote}
        title="Ficha clínica estructurada"
        subtitle="Organizá la historia clínica por especialidad y copiala o imprimila directo en PDF."
        icon={<ClipboardList className="w-5 h-5" />}
        size="6xl"
        headerVariant="teal"
        bodyClassName="p-4 sm:p-6 space-y-5"
        footer={
          <>
            <button
              type="button"
              onClick={handleCopyClinicalNote}
              title="Copiar la ficha clínica estructurada al portapapeles"
              className="px-4 py-2.5 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors flex items-center gap-1.5 min-h-[44px]"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Copiar ficha</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                const saved = await handleSaveClinicalNote();
                if (saved) closeClinicalNote();
              }}
              title={
                willCreatePatient
                  ? 'Guardar la ficha clínica y crear el nuevo paciente en la base de datos'
                  : 'Guardar los cambios de la ficha clínica'
              }
              className="px-5 py-2.5 rounded-xl text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 transition-colors flex items-center gap-1.5 min-h-[44px]"
            >
              <Check className="w-3.5 h-3.5" />
              <span>{willCreatePatient ? 'Guardar ficha y crear paciente' : 'Guardar ficha'}</span>
            </button>
          </>
        }
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Datos de la consulta
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Completá la ficha o autocompletala desde la transcripción.
            </p>
          </div>
          <button
            type="button"
            onClick={handleAutofillClinicalNote}
            disabled={activeTranscript.length === 0}
            title="Completar automáticamente los campos de la ficha clínica desde la transcripción"
            className="px-3.5 py-2 rounded-xl text-xs font-semibold text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800/80 hover:bg-teal-100 disabled:opacity-50 transition-colors whitespace-normal sm:whitespace-nowrap text-center min-h-[40px] w-full sm:w-auto"
          >
            Autocompletar desde transcripción
          </button>
        </div>

        {(restoredDraftAt || isNoteDirty) && (
          <div className="p-3 rounded-2xl bg-amber-50/90 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/60 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200">
            <span>
              {restoredDraftAt
                ? 'Se recuperó un borrador automático sin guardar.'
                : 'Borrador temporal en edición (falta confirmar con "Guardar ficha").'}
            </span>
            <button
              type="button"
              onClick={handleDiscardNoteDraft}
              title="Descartar cambios no guardados y restaurar la versión guardada"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200 hover:bg-amber-100/70 cursor-pointer"
            >
              <DiscardIcon className="w-3 h-3" />
              <span>Descartar borrador</span>
            </button>
          </div>
        )}

        <ClinicalRecordForm
          note={noteDraft}
          onChange={updateNoteDraftWithAutoSave}
          patients={patients}
          session={activeSession}
          onSelectPatient={handleSelectPatient}
        />

        {willCreatePatient && (
          <p className="text-[11px] text-teal-800 dark:text-teal-200 bg-teal-50/80 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800/60 rounded-xl px-3 py-2">
            Al guardar se creará un paciente nuevo con estos datos y la consulta quedará
            vinculada a su historia clínica.
          </p>
        )}
      </Modal>

      {/* Appointment confirmation modal */}
      {appointmentModal && (
        <AppointmentConfirmModal
          mode={appointmentModal.mode}
          initialValues={appointmentModal.values}
          patients={patients.filter((p) => !p.deletedAt)}
          professionals={professionals}
          sourceQuote={appointmentModal.sourceQuote}
          saving={appointmentSaving}
          onClose={() => {
            if (!appointmentSaving) setAppointmentModal(null);
          }}
          onSubmit={handleAppointmentSubmit}
        />
      )}
    </div>
  );
};

// Highlights search terms cleanly within transcript text
function renderFormattedSegmentText(text: string, search: string) {
  if (!search.trim()) return text;

  const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = text.split(new RegExp(`(${escaped})`, 'gi'));
  return parts.map((part, i) =>
    part.toLowerCase() === search.toLowerCase() ? (
      <mark key={i} className="bg-amber-200 dark:bg-amber-900/60 text-slate-900 dark:text-slate-100 px-0.5 rounded">
        {part}
      </mark>
    ) : (
      part
    )
  );
}
