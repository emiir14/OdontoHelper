import React, { useEffect, useState } from 'react';
import {
  CalendarCheck,
  CalendarDays,
  CalendarPlus,
  Clock,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import { Appointment, ClinicProfessional, Patient } from '../../core/types';
import { AppointmentSuggestion } from '../../core/clinical/appointmentSuggestion';
import { validateAppointmentFields } from '../../core/clinic/appointmentValidation';
import type { AppointmentFieldKey } from '../../core/clinic/appointmentValidation';
import { Button } from '../ui/Button';
import { FieldError } from '../ui/FieldError';
import { Modal } from '../ui/Modal';
import { useFieldValidation } from '../ui/useFieldValidation';
import { inputClass, inputMonoClass, labelClass, selectClass } from '../ui/uiClasses';

const APPOINTMENT_CONFIRM_FIELDS: readonly AppointmentFieldKey[] = [
  'patientName',
  'procedure',
  'date',
  'startTime',
];

export interface AppointmentFormValues {
  patientId: string;
  patientName: string;
  date: string;
  startTime: string;
  durationMin: number;
  procedure: string;
  professionalId: string;
  notes: string;
}

function formatSuggestionLongDate(date: string): string {
  const parsed = new Date(`${date}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return date;
  return parsed.toLocaleDateString('es-UY', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
}

export const AppointmentSuggestionCard: React.FC<{
  suggestion: AppointmentSuggestion;
  onSchedule: () => void;
  onDismiss: () => void;
}> = ({ suggestion, onSchedule, onDismiss }) => {
  return (
    <section
      aria-label="Turno sugerido"
      className="p-4 rounded-2xl bg-teal-50/80 dark:bg-teal-950/40 border border-teal-200/90 dark:border-teal-800/70 space-y-3"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-white/80 dark:bg-teal-900/60 border border-teal-200/80 dark:border-teal-800 flex items-center justify-center text-teal-700 dark:text-teal-300 shrink-0">
            <CalendarPlus className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs font-semibold text-teal-950 dark:text-teal-100">
              Turno sugerido
            </h3>
            <p className="text-[11px] text-teal-800/80 dark:text-teal-300/80">
              Detectado en la consulta · confirmá antes de agendar
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Descartar sugerencia de turno"
          title="Descartar sugerencia"
          className="p-1.5 -m-1 rounded-lg text-teal-700/70 dark:text-teal-300/70 hover:bg-teal-100 dark:hover:bg-teal-900/60 hover:text-teal-900 dark:hover:text-teal-100 transition-colors shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="space-y-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {formatSuggestionLongDate(suggestion.date)}
          </span>
          <span className="text-xs font-semibold text-teal-800 dark:text-teal-200 tabular-nums">
            {suggestion.startTime} hs
          </span>
          {!suggestion.timeExplicit && (
            <span className="text-[10px] font-medium uppercase tracking-wide text-amber-700 dark:text-amber-300 bg-amber-100/80 dark:bg-amber-950/60 px-1.5 py-0.5 rounded">
              Hora estimada
            </span>
          )}
        </div>
        <p className="text-xs text-slate-700 dark:text-slate-200">{suggestion.procedure}</p>
        {suggestion.matchedText && (
          <p className="text-[11px] text-slate-500 dark:text-slate-400 italic leading-relaxed">
            “{suggestion.matchedText}”
          </p>
        )}
        {suggestion.patientName && (
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Paciente: <span className="font-medium">{suggestion.patientName}</span>
          </p>
        )}
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <Button
          variant="primary"
          size="sm"
          fullWidth
          icon={<CalendarCheck className="w-3.5 h-3.5" />}
          onClick={onSchedule}
          title="Abrir confirmación para agendar este turno sugerido en la Agenda"
          className="sm:w-auto"
        >
          Agendar turno
        </Button>
        <Button
          variant="ghost"
          size="sm"
          fullWidth
          onClick={onDismiss}
          title="Descartar esta sugerencia de turno"
          className="sm:w-auto"
        >
          Descartar
        </Button>
      </div>
    </section>
  );
};

export const ScheduledAppointmentsCard: React.FC<{
  appointments: Appointment[];
  onView: (date: string) => void;
  onReschedule: (appointment: Appointment) => void;
  onRemove: (appointment: Appointment) => void;
}> = ({ appointments, onView, onReschedule, onRemove }) => {
  return (
    <section
      aria-label="Turnos agendados de la consulta"
      className="p-4 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-900/60 space-y-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-emerald-900 dark:text-emerald-200">
          <CalendarCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span>Turno agendado</span>
        </span>
        <button
          type="button"
          onClick={() => onView(appointments[0].date)}
          title="Abrir la Agenda en el día de este turno"
          className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 hover:underline"
        >
          Ver en Agenda
        </button>
      </div>

      {appointments.map((appointment) => (
        <div
          key={appointment.id}
          className="rounded-xl bg-white/70 dark:bg-slate-900/50 border border-emerald-100 dark:border-emerald-900/50 p-2.5 space-y-1.5"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 tabular-nums">
              {formatSuggestionLongDate(appointment.date)} · {appointment.startTime} hs
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
              <Clock className="w-3 h-3" />
              {appointment.durationMin} min
            </div>
          </div>
          <div className="text-xs text-slate-600 dark:text-slate-300">
            {appointment.procedure}
          </div>
          {appointment.professionalName && (
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {appointment.professionalName}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={() => onReschedule(appointment)}
              title="Modificar fecha, horario o detalles de este turno"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors min-h-[32px]"
            >
              <Pencil className="w-3 h-3" />
              Reprogramar
            </button>
            <button
              type="button"
              onClick={() => onRemove(appointment)}
              title="Quitar este turno de la Agenda"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/40 transition-colors min-h-[32px]"
            >
              <Trash2 className="w-3 h-3" />
              Quitar
            </button>
          </div>
        </div>
      ))}
    </section>
  );
};

export const EmptyAppointmentCard: React.FC<{ onSchedule: () => void }> = ({ onSchedule }) => {
  return (
    <section
      aria-label="Agendar turno"
      className="p-4 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-900/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <CalendarDays className="w-4 h-4 text-slate-400 shrink-0" />
        <div className="min-w-0">
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            Sin turno agendado
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Agendá el próximo control desde esta consulta.
          </p>
        </div>
      </div>
      <Button
        variant="secondary"
        size="sm"
        icon={<CalendarPlus className="w-3.5 h-3.5" />}
        onClick={onSchedule}
        title="Agendar un nuevo turno de control desde esta consulta"
        fullWidth
        className="sm:w-auto"
      >
        Agendar turno
      </Button>
    </section>
  );
};

export const AppointmentConfirmModal: React.FC<{
  mode: 'create' | 'edit';
  initialValues: AppointmentFormValues;
  patients: Patient[];
  professionals: ClinicProfessional[];
  sourceQuote?: string;
  saving?: boolean;
  onClose: () => void;
  onSubmit: (values: AppointmentFormValues) => void | Promise<void>;
}> = ({ mode, initialValues, patients, professionals, sourceQuote, saving, onClose, onSubmit }) => {
  const [values, setValues] = useState<AppointmentFormValues>(initialValues);
  const fieldErrors = validateAppointmentFields({
    patientName: values.patientName,
    procedure: values.procedure,
    date: values.date,
    startTime: values.startTime,
  });
  const validation = useFieldValidation(APPOINTMENT_CONFIRM_FIELDS, fieldErrors);
  const patientNameError = validation.getError('patientName');
  const procedureError = validation.getError('procedure');
  const dateError = validation.getError('date');
  const startTimeError = validation.getError('startTime');

  useEffect(() => {
    setValues(initialValues);
    validation.reset();
  }, [initialValues]);

  const set = <K extends keyof AppointmentFormValues>(key: K, value: AppointmentFormValues[K]) => {
    setValues((prev) => ({ ...prev, [key]: value }));
  };

  return (
    <Modal
      onClose={onClose}
      size="lg"
      mobileSheet
      title={mode === 'edit' ? 'Reprogramar turno' : 'Agendar turno'}
      subtitle={
        mode === 'edit'
          ? 'Ajustá los datos del turno y guardá los cambios.'
          : 'Revisá los datos detectados y confirmá para agregarlo a la Agenda.'
      }
      icon={<CalendarCheck className="w-4 h-4 text-teal-600" />}
      footer={
        <>
          <Button
            variant="ghost"
            onClick={onClose}
            disabled={saving}
            title="Cancelar y cerrar sin guardar el turno"
            className="w-full sm:w-auto"
          >
            Cancelar
          </Button>
          <Button
            type="submit"
            form="appointment-confirm-form"
            variant="primary"
            loading={saving}
            icon={<CalendarCheck className="w-4 h-4" />}
            title={mode === 'edit' ? 'Guardar los cambios realizados en el turno' : 'Confirmar y guardar el turno en la Agenda'}
            className="w-full sm:w-auto"
          >
            {mode === 'edit' ? 'Guardar cambios' : 'Confirmar y agendar'}
          </Button>
        </>
      }
    >
      <form
        id="appointment-confirm-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (saving) return;
          if (!validation.validate()) return;
          void onSubmit({
            ...values,
            patientName: values.patientName.trim(),
            procedure: values.procedure.trim(),
          });
        }}
        className="space-y-4"
      >
        {sourceQuote && (
          <div className="p-3 rounded-xl bg-teal-50/80 dark:bg-teal-950/40 border border-teal-200/80 dark:border-teal-800/60">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-teal-700 dark:text-teal-300">
              Detectado en la consulta
            </p>
            <p className="text-xs text-slate-700 dark:text-slate-200 italic mt-1 leading-relaxed">
              “{sourceQuote}”
            </p>
          </div>
        )}

        <div>
          <label className={labelClass}>Paciente registrado</label>
          <select
            value={values.patientId}
            onChange={(event) => {
              const patient = patients.find((item) => item.id === event.target.value);
              setValues((prev) => ({
                ...prev,
                patientId: event.target.value,
                patientName: patient?.fullName || prev.patientName,
              }));
            }}
            className={selectClass}
          >
            <option value="">Sin vincular / escribir nombre abajo</option>
            {patients.map((patient) => (
              <option key={patient.id} value={patient.id}>
                {patient.fullName}
                {patient.dni ? ` (CI ${patient.dni})` : ''}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className={labelClass}>Nombre del paciente *</label>
          <input
            ref={validation.registerField('patientName')}
            type="text"
            required
            value={values.patientName}
            onChange={(event) => set('patientName', event.target.value)}
            onBlur={() => validation.handleBlur('patientName')}
            placeholder="Ej: María González"
            {...validation.ariaProps('patientName')}
            className={`${inputClass} ${
              patientNameError ? 'border-rose-400 dark:border-rose-600' : ''
            }`}
          />
          <FieldError id={validation.errorId('patientName')} error={patientNameError} />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={labelClass}>Fecha *</label>
            <input
              ref={validation.registerField('date')}
              type="date"
              required
              value={values.date}
              onChange={(event) => set('date', event.target.value)}
              onBlur={() => validation.handleBlur('date')}
              {...validation.ariaProps('date')}
              className={`${inputMonoClass} ${
                dateError ? 'border-rose-400 dark:border-rose-600' : ''
              }`}
            />
            <FieldError id={validation.errorId('date')} error={dateError} />
          </div>
          <div>
            <label className={labelClass}>Hora de inicio *</label>
            <input
              ref={validation.registerField('startTime')}
              type="time"
              required
              value={values.startTime}
              onChange={(event) => set('startTime', event.target.value)}
              onBlur={() => validation.handleBlur('startTime')}
              {...validation.ariaProps('startTime')}
              className={`${inputMonoClass} ${
                startTimeError ? 'border-rose-400 dark:border-rose-600' : ''
              }`}
            />
            <FieldError id={validation.errorId('startTime')} error={startTimeError} />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={labelClass}>Duración</label>
            <select
              value={values.durationMin}
              onChange={(event) => set('durationMin', Number(event.target.value))}
              className={`${selectClass} font-mono tabular-nums`}
            >
              <option value={15}>15 min</option>
              <option value={30}>30 min</option>
              <option value={45}>45 min</option>
              <option value={60}>60 min</option>
              <option value={90}>90 min</option>
            </select>
          </div>
          <div>
            <label className={labelClass}>Profesional</label>
            <select
              value={values.professionalId}
              onChange={(event) => set('professionalId', event.target.value)}
              className={selectClass}
            >
              <option value="">Profesional activo</option>
              {professionals.map((professional) => (
                <option key={professional.id} value={professional.id}>
                  {professional.fullName}
                  {professional.specialty ? ` · ${professional.specialty}` : ''}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className={labelClass}>Tratamiento / Motivo *</label>
          <input
            ref={validation.registerField('procedure')}
            type="text"
            required
            value={values.procedure}
            onChange={(event) => set('procedure', event.target.value)}
            onBlur={() => validation.handleBlur('procedure')}
            placeholder="Ej: Control post-endodoncia pieza 4.6"
            {...validation.ariaProps('procedure')}
            className={`${inputClass} ${
              procedureError ? 'border-rose-400 dark:border-rose-600' : ''
            }`}
          />
          <FieldError id={validation.errorId('procedure')} error={procedureError} />
        </div>

        <div>
          <label className={labelClass}>Observaciones</label>
          <textarea
            rows={3}
            value={values.notes}
            onChange={(event) => set('notes', event.target.value)}
            placeholder="Notas para la atención..."
            className={inputClass}
          />
        </div>
      </form>
    </Modal>
  );
};
