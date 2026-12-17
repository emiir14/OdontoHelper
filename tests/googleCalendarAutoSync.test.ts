import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearGoogleCalendarTokenCache } from '../src/core/calendar/googleCalendarClient';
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
    // Algunos tests espiaban una acción del store; al mutar el estado la referencia
    // espiada puede quedar copiada en el estado actual. Restauramos la acción real.
    useAppStore.setState({
      removeAppointmentFromGoogleCalendar:
        useAppStore.getInitialState().removeAppointmentFromGoogleCalendar,
    });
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
    vi.unstubAllGlobals();
    clearGoogleCalendarTokenCache();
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

  it('sends explicit nulls to persistence when removing an appointment from Google', async () => {
    clearGoogleCalendarTokenCache();
    const appt = buildAppointment({ googleEventId: 'gevt_unlink', googleSyncedAt: 123 });
    useAppStore.setState({ appointments: [appt] });
    const updateSpy = vi
      .spyOn(appointmentRepo, 'update')
      .mockResolvedValue(undefined);
    updateSpy.mockClear();

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/api/calendar/google/access-token')) {
          return new Response(
            JSON.stringify({ accessToken: 'tok-access', expiresAt: Date.now() + 3600_000 }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('googleapis.com/calendar/v3/') && init?.method === 'DELETE') {
          return new Response(null, { status: 204 });
        }
        throw new Error(`Unexpected fetch in test: ${url}`);
      })
    );

    const ok = await useAppStore
      .getState()
      .removeAppointmentFromGoogleCalendar(appt.id, { silent: true });

    expect(ok).toBe(true);
    expect(updateSpy).toHaveBeenCalledWith(appt.id, {
      googleEventId: null,
      googleSyncedAt: null,
    });
    expect(JSON.stringify(updateSpy.mock.calls[0][1])).toContain('"googleEventId":null');
    expect(JSON.stringify(updateSpy.mock.calls[0][1])).toContain('"googleSyncedAt":null');
    expect(useAppStore.getState().appointments[0].googleEventId).toBeUndefined();
  });
});
