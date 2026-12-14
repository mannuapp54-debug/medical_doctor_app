import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DoctorAvatar } from '@/components/doctor-avatar';
import { useAppointments } from '@/store/appointments';
import { useCatalog } from '@/store/catalog';
import {
  getUpcomingAppointmentDates,
  isAppointmentTimeBookable,
} from '@/utils/appointment-availability';
import { fetchDoctorAvailability } from '@/services/api';

export default function BookingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { doctors, loading: doctorsLoading, error: doctorsError, refreshDoctors } = useCatalog();
  const doctor = doctors.find((item) => item.id === id);
  const doctorId = doctor?.id;
  const { addAppointment, loading: bookingLoading } = useAppointments();
  const [dates] = useState(getUpcomingAppointmentDates);
  const [selectedDate, setSelectedDate] = useState(dates[0].iso);
  const [selectedTime, setSelectedTime] = useState('');
  const [patientName, setPatientName] = useState('');
  const [phone, setPhone] = useState('');
  const [reason, setReason] = useState('');
  const [now, setNow] = useState(() => new Date());
  const [availabilityResult, setAvailabilityResult] = useState<{
    key: string;
    times: string[];
    error: string | null;
  }>({ key: '', times: [], error: null });
  const availabilityKey = `${doctorId || ''}|${selectedDate}`;
  const availabilityLoading = availabilityResult.key !== availabilityKey;
  const availableTimes = availabilityLoading ? [] : availabilityResult.times;
  const availabilityError = availabilityLoading ? null : availabilityResult.error;

  useEffect(() => {
    const clockInterval = setInterval(() => setNow(new Date()), 10_000);
    return () => clearInterval(clockInterval);
  }, []);

  useEffect(() => {
    if (!doctorId) return;
    let active = true;
    void fetchDoctorAvailability(doctorId, selectedDate)
      .then((times) => {
        if (active) setAvailabilityResult({ key: `${doctorId}|${selectedDate}`, times, error: null });
      })
      .catch((availabilityLoadError: unknown) => {
        if (!active) return;
        setAvailabilityResult({
          key: `${doctorId}|${selectedDate}`,
          times: [],
          error: availabilityLoadError instanceof Error
            ? availabilityLoadError.message
            : 'Unable to load appointment times.',
        });
      });
    return () => {
      active = false;
    };
  }, [doctorId, selectedDate]);

  const hasAvailableTime = availableTimes.some((time) =>
    isAppointmentTimeBookable(selectedDate, time, now),
  );
  const selectedTimeAvailable =
    selectedTime.length > 0 &&
    availableTimes.includes(selectedTime) &&
    isAppointmentTimeBookable(selectedDate, selectedTime, now);

  const confirmBooking = async () => {
    if (!doctor) return;
    if (!patientName.trim()) {
      Alert.alert('Name required', 'Please enter the patient name.');
      return;
    }
    if (!/^\d{10}$/.test(phone.trim())) {
      Alert.alert('Valid mobile number required', 'Please enter a 10-digit mobile number.');
      return;
    }
    if (!selectedTime) {
      Alert.alert('Select a time', 'Please choose an available appointment time.');
      return;
    }
    if (!isAppointmentTimeBookable(selectedDate, selectedTime, new Date())) {
      setSelectedTime('');
      Alert.alert(
        'Time no longer available',
        'Appointments must be booked at least 3 hours ahead. Please choose another time.',
      );
      return;
    }

    try {
      const appointment = await addAppointment({
        doctorId: doctor.id,
        date: selectedDate,
        time: selectedTime,
        patientName: patientName.trim(),
        phone: phone.trim(),
        reason: reason.trim(),
      });
      router.replace({
        pathname: '/booking-confirmation',
        params: {
          appointmentId: appointment.id,
          doctorId: doctor.id,
          name: patientName.trim(),
        },
      });
    } catch (error) {
      Alert.alert(
        'Booking failed',
        error instanceof Error ? error.message : 'Please try again in a moment.',
      );
    }
  };

  if (!doctor) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.unavailable}>
          <Text style={styles.unavailableText}>
            {doctorsLoading ? 'Loading doctor…' : doctorsError || 'Doctor not found.'}
          </Text>
          {doctorsError && (
            <Pressable onPress={() => void refreshDoctors()} style={styles.retryButton}>
              <Text style={styles.retryText}>Try again</Text>
            </Pressable>
          )}
          <Pressable onPress={() => router.back()} style={styles.retryButton}>
            <Text style={styles.retryText}>Go back</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <View style={styles.topBar}>
          <Pressable onPress={() => router.back()} style={styles.roundButton}>
            <Text style={styles.roundButtonText}>‹</Text>
          </Pressable>
          <Text style={styles.topTitle}>Book appointment</Text>
          <View style={styles.roundButton} />
        </View>

        <View style={styles.doctorRow}>
          <DoctorAvatar doctor={doctor} size={64} style={styles.avatar} />
          <View style={styles.doctorInfo}>
            <Text style={styles.doctorName}>{doctor.name}</Text>
            <Text style={styles.specialty}>{doctor.specialty}</Text>
            <Text style={styles.location}>{doctor.location}</Text>
          </View>
        </View>

        <Text style={styles.sectionTitle}>Select date</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.dateRow}>
          {dates.map((item) => (
            <Pressable
              key={item.iso}
              onPress={() => {
                setSelectedDate(item.iso);
                setSelectedTime('');
              }}
              style={[styles.dateCard, selectedDate === item.iso && styles.dateCardActive]}>
              <Text style={[styles.day, selectedDate === item.iso && styles.activeText]}>{item.day}</Text>
              <Text style={[styles.date, selectedDate === item.iso && styles.activeText]}>{item.date}</Text>
            </Pressable>
          ))}
        </ScrollView>

        <Text style={styles.sectionTitle}>Available time</Text>
        <View style={styles.timeGrid}>
          {availableTimes.map((time) => {
            const available = isAppointmentTimeBookable(selectedDate, time, now);
            return (
              <Pressable
                key={time}
                disabled={!available}
                onPress={() => setSelectedTime(time)}
                style={[
                  styles.timeButton,
                  selectedTime === time && styles.timeButtonActive,
                  !available && styles.timeButtonDisabled,
                ]}>
                <Text
                  style={[
                    styles.timeText,
                    selectedTime === time && styles.timeTextActive,
                    !available && styles.timeTextDisabled,
                  ]}>
                  {time}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {availabilityLoading ? <Text style={styles.bookingNotice}>Loading available times…</Text> : null}
        {availabilityError ? <Text style={styles.noTimesNotice}>{availabilityError}</Text> : null}
        <Text style={styles.bookingNotice}>
          Times reflect this doctor’s weekly schedule, breaks, slot capacity, and current availability.
        </Text>
        {!availabilityLoading && !availabilityError && !hasAvailableTime && (
          <Text style={styles.noTimesNotice}>No times are available for this date. Please choose another date.</Text>
        )}

        <Text style={styles.sectionTitle}>Patient details</Text>
        <Text style={styles.label}>Patient name</Text>
        <TextInput
          autoCapitalize="words"
          onChangeText={setPatientName}
          placeholder="Enter full name"
          placeholderTextColor="#64738B"
          style={styles.input}
          value={patientName}
        />
        <Text style={styles.label}>Mobile number</Text>
        <TextInput
          keyboardType="phone-pad"
          maxLength={10}
          onChangeText={setPhone}
          placeholder="10-digit mobile number"
          placeholderTextColor="#64738B"
          style={styles.input}
          value={phone}
        />
        <Text style={styles.label}>Reason for visit <Text style={styles.optional}>(optional)</Text></Text>
        <TextInput
          multiline
          onChangeText={setReason}
          placeholder="Describe your symptoms"
          placeholderTextColor="#64738B"
          style={[styles.input, styles.textArea]}
          value={reason}
        />
      </ScrollView>

      <View style={styles.footer}>
        <View>
          <Text style={styles.feeLabel}>Consultation fee</Text>
          <Text style={styles.fee}>₹{doctor.fee}</Text>
        </View>
        <Pressable
          disabled={bookingLoading || (selectedTime.length > 0 && !selectedTimeAvailable)}
          onPress={() => void confirmBooking()}
          style={[
            styles.confirmButton,
            (bookingLoading || (selectedTime.length > 0 && !selectedTimeAvailable)) &&
              styles.confirmButtonDisabled,
          ]}>
          <Text style={styles.confirmText}>
            {bookingLoading ? 'Booking…' : 'Confirm booking'}
          </Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#FFF7F2' },
  scrollContent: { paddingHorizontal: 24, paddingBottom: 24 },
  topBar: { height: 62, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  roundButton: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  roundButtonText: { color: '#1F2937', fontSize: 32, lineHeight: 38 },
  topTitle: { color: '#1F2937', fontSize: 17, fontWeight: '800' },
  doctorRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFFFFF', borderRadius: 18, padding: 12, marginBottom: 6 },
  avatar: { borderRadius: 16 },
  doctorInfo: { flex: 1, marginLeft: 12 },
  doctorName: { color: '#1F2937', fontSize: 15, fontWeight: '800' },
  specialty: { color: '#087D73', fontSize: 13, marginTop: 3 },
  location: { color: '#64738B', fontSize: 11, marginTop: 4 },
  sectionTitle: { color: '#1F2937', fontSize: 17, fontWeight: '800', marginTop: 22, marginBottom: 12 },
  dateRow: { gap: 9 },
  dateCard: { width: 64, height: 78, borderRadius: 16, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E8DED8', alignItems: 'center', justifyContent: 'center' },
  dateCardActive: { backgroundColor: '#087D73', borderColor: '#087D73' },
  day: { color: '#64738B', fontSize: 12 },
  date: { color: '#1F2937', fontSize: 20, fontWeight: '800', marginTop: 5 },
  activeText: { color: '#FFFFFF' },
  timeGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 },
  timeButton: { width: '31%', height: 44, borderRadius: 12, borderWidth: 1, borderColor: '#E8DED8', backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  timeButtonActive: { backgroundColor: '#087D73', borderColor: '#087D73' },
  timeButtonDisabled: { backgroundColor: '#F2F4F7', borderColor: '#EAECF0', opacity: 0.65 },
  timeText: { color: '#64738B', fontSize: 12, fontWeight: '700' },
  timeTextActive: { color: '#FFFFFF' },
  timeTextDisabled: { color: '#98A2B3', textDecorationLine: 'line-through' },
  bookingNotice: { color: '#64738B', fontSize: 11, lineHeight: 16, marginTop: 9 },
  noTimesNotice: { color: '#B42318', fontSize: 12, lineHeight: 17, marginTop: 7 },
  label: { color: '#1F2937', fontSize: 12, marginBottom: 7, marginTop: 12 },
  optional: { color: '#64738B' },
  input: { height: 52, borderRadius: 14, borderWidth: 1, borderColor: '#E8DED8', backgroundColor: '#FFFFFF', paddingHorizontal: 14, color: '#1F2937' },
  textArea: { height: 86, paddingTop: 14, textAlignVertical: 'top' },
  footer: { minHeight: 86, backgroundColor: '#FFFFFF', borderTopWidth: 1, borderTopColor: '#E8DED8', paddingHorizontal: 24, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  feeLabel: { color: '#64738B', fontSize: 11 },
  fee: { color: '#1F2937', fontSize: 20, fontWeight: '800', marginTop: 2 },
  confirmButton: { height: 52, borderRadius: 14, backgroundColor: '#F97360', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18 },
  confirmButtonDisabled: { opacity: 0.6 },
  confirmText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
  unavailable: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  unavailableText: { color: '#1F2937', fontSize: 15, textAlign: 'center' },
  retryButton: { backgroundColor: '#087D73', borderRadius: 12, paddingHorizontal: 18, paddingVertical: 12, marginTop: 14 },
  retryText: { color: '#FFFFFF', fontWeight: '800' },
});
