import { createContext, PropsWithChildren, useCallback, useContext, useMemo, useState } from 'react';
import {
  cancelAppointmentRequest,
  createAppointment,
  fetchAppointments,
  type Appointment,
} from '@/services/api';

type NewAppointment = Pick<
  Appointment,
  'doctorId' | 'patientName' | 'phone' | 'date' | 'time' | 'reason'
>;

type AppointmentContextValue = {
  appointments: Appointment[];
  loading: boolean;
  error: string | null;
  addAppointment: (appointment: NewAppointment) => Promise<Appointment>;
  loadAppointments: () => Promise<void>;
  cancelAppointment: (id: string) => Promise<void>;
};

const AppointmentContext = createContext<AppointmentContextValue | null>(null);

export function AppointmentProvider({ children }: PropsWithChildren) {
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const addAppointment = useCallback(async (appointment: NewAppointment) => {
    setLoading(true);
    setError(null);
    try {
      const created = await createAppointment(appointment);
      setAppointments((current) => [created, ...current]);
      return created;
    } catch (requestError) {
      const message = requestError instanceof Error ? requestError.message : 'Booking failed.';
      setError(message);
      throw new Error(message);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadAppointments = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setAppointments(await fetchAppointments());
    } catch (requestError) {
      const message = requestError instanceof Error ? requestError.message : 'Unable to load appointments.';
      setError(message);
    } finally {
      setLoading(false);
    }
  }, []);

  const cancelAppointment = useCallback(async (id: string) => {
    setLoading(true);
    setError(null);
    try {
      await cancelAppointmentRequest(id);
      setAppointments((current) =>
        current.map((appointment) =>
          appointment.id === id ? { ...appointment, status: 'cancelled' } : appointment,
        ),
      );
    } catch (requestError) {
      const message = requestError instanceof Error ? requestError.message : 'Unable to cancel appointment.';
      setError(message);
      throw new Error(message);
    } finally {
      setLoading(false);
    }
  }, []);

  const value = useMemo(
    () => ({ appointments, loading, error, addAppointment, loadAppointments, cancelAppointment }),
    [appointments, loading, error, addAppointment, loadAppointments, cancelAppointment],
  );

  return (
    <AppointmentContext.Provider value={value}>
      {children}
    </AppointmentContext.Provider>
  );
}

export function useAppointments() {
  const context = useContext(AppointmentContext);
  if (!context) {
    throw new Error('useAppointments must be used within AppointmentProvider');
  }
  return context;
}
