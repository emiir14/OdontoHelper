import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Appointment } from '../src/core/types';
import { appointmentRepo, useAppStore } from '../src/store/useAppStore';

function buildAppointment(overrides: Partial<Appointment> = {}): Appointment {
  const now = Date.now();
  return {
    id: 'appt_auto_1',
    workspaceId: 'ws_test',
    patientName: 'Paciente Test',
    date: '2027-01-20',
    startTime: '10:00',
    durationMin: 30,
    procedure: 'Control',
    status: 'confirmed',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('Google Calendar automatic sync on appointment changes', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(appointmentRepo, 'create').mockResolvedValue(undefined);
    vi.spyOn(appointmentRepo, 'update').mockResolvedValue(undefined);
    vi.spyOn(appointmentRepo, 'delete').mockResolvedValue(undefined);
    vi.spyOn(useAppStore.getState(), 'logActivity').mockResolvedValue(undefined);
    vi.spyOn(useAppStore.getState(), 'showToast').mockImplementation(() => {});

    useAppStore.setState({
      workspace: { id: 'ws_test' } as never,
      profile: null,
      professionals: [],
      activeProfessionalId: null,
      appointments: [],
      googleCalendarAvailable: true,
      googleCalendarConnected: true,
      googleCalendarStatusLoaded: true,
      googleCalendarEvents: [],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('pushes a newly created appointment to Google Calendar silently', async () => {
    const pushSpy = vi
      .spyOn(useAppStore.getState(), 'pushAppointmentToGoogleCalendar')
      .mockImplementation(async (id) => {
        useAppStore.setState((s) => ({
          appointments: s.appointments.map((a) =>
            a.id === id ? { ...a, googleEventId: 'gevt_new', googleSyncedAt: Date.now() } : a
          ),
        }));
        return true;
      });

    const created = await useAppStore.getState().createAppointment({
      patientName: 'Paciente Test',
      date: '2027-01-20',
      startTime: '10:00',
      durationMin: 30,
      procedure: 'Control',
      status: 'confirmed',
    });

    expect(created).not.toBeNull();
    expect(pushSpy).toHaveBeenCalledTimes(1);
    expect(pushSpy).toHaveBeenCalledWith(created!.id, { silent: true });
    expect(created?.googleEventId).toBe('gevt_new');
    expect(useAppStore.getState().appointments[0].googleEventId).toBe('gevt_new');
  });

  it('does not call Google when the account is not connected', async () => {
    useAppStore.setState({ googleCalendarConnected: false });
    const pushSpy = vi.spyOn(useAppStore.getState(), 'pushAppointmentToGoogleCalendar');

    const created = await useAppStore.getState().createAppointment({
      patientName: 'Paciente Test',
      date: '2027-01-20',
      startTime: '10:00',
      durationMin: 30,
      procedure: 'Control',
      status: 'confirmed',
    });

    expect(created).not.toBeNull();
    expect(pushSpy).not.toHaveBeenCalled();
  });

  it('updates the linked Google event when an appointment is edited or its status changes', async () => {
    const appt = buildAppointment({ googleEventId: 'gevt_existing' });
    useAppStore.setState({ appointments: [appt] });
    const pushSpy = vi
      .spyOn(useAppStore.getState(), 'pushAppointmentToGoogleCalendar')
      .mockResolvedValue(true);

    await useAppStore.getState().updateAppointment(appt.id, { startTime: '11:00' });
    expect(pushSpy).toHaveBeenCalledWith(appt.id, { silent: true });

    pushSpy.mockClear();
    await useAppStore.getState().updateAppointmentStatus(appt.id, 'cancelled');
    expect(pushSpy).toHaveBeenCalledWith(appt.id, { silent: true });
  });

  it('does not auto-create on edit for appointments that were never synced', async () => {
    const appt = buildAppointment();
    useAppStore.setState({ appointments: [appt] });
    const pushSpy = vi.spyOn(useAppStore.getState(), 'pushAppointmentToGoogleCalendar');

    await useAppStore.getState().updateAppointment(appt.id, { startTime: '11:00' });

    expect(pushSpy).not.toHaveBeenCalled();
  });

  it('removes the Google event when a synced appointment is deleted', async () => {
    const appt = buildAppointment({ googleEventId: 'gevt_delete' });
    useAppStore.setState({ appointments: [appt] });
    const removeSpy = vi
      .spyOn(useAppStore.getState(), 'removeAppointmentFromGoogleCalendar')
      .mockResolvedValue(true);

    await useAppStore.getState().deleteAppointment(appt.id);

    expect(removeSpy).toHaveBeenCalledWith(appt.id, { silent: true });
    expect(useAppStore.getState().appointments).toHaveLength(0);
    expect(appointmentRepo.delete).toHaveBeenCalledWith(appt.id);
  });

  it('does not call Google when deleting an appointment that was never synced', async () => {
    const appt = buildAppointment();
    useAppStore.setState({ appointments: [appt] });
    const removeSpy = vi.spyOn(useAppStore.getState(), 'removeAppointmentFromGoogleCalendar');

    await useAppStore.getState().deleteAppointment(appt.id);

    expect(removeSpy).not.toHaveBeenCalled();
    expect(useAppStore.getState().appointments).toHaveLength(0);
  });
});
