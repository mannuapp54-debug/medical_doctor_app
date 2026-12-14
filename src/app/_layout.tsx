import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';

import { AnimatedSplashOverlay } from '@/components/animated-icon';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { AppointmentProvider } from '@/store/appointments';
import { CatalogProvider } from '@/store/catalog';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const colorScheme = useColorScheme();
  return (
    <CatalogProvider>
      <AppointmentProvider>
        <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
          <AnimatedSplashOverlay />
          <Stack screenOptions={{ headerShown: false }}>
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="doctor/[id]" />
            <Stack.Screen name="booking/[id]" />
            <Stack.Screen name="booking-confirmation" />
            <Stack.Screen name="specialties" />
            <Stack.Screen name="signup" />
            <Stack.Screen name="admin/login" />
            <Stack.Screen name="admin" />
            <Stack.Screen name="admin/specialties" />
            <Stack.Screen name="portal" />
            <Stack.Screen name="admin/banners" />
            <Stack.Screen name="admin/doctor-accounts" />
            <Stack.Screen name="admin/doctor-logins" />
            <Stack.Screen name="reception" />
            <Stack.Screen name="queue-display" />
            <Stack.Screen name="billing" />
            <Stack.Screen name="doctor/login" />
            <Stack.Screen name="doctor/index" />
            <Stack.Screen name="doctor/[section]" />
            <Stack.Screen name="doctor/appointment/[id]" />
            <Stack.Screen name="doctor/patient/[id]" />
            <Stack.Screen name="doctor/consultation/[appointmentId]" />
            <Stack.Screen name="doctor/prescriptions/[consultationId]" />
          </Stack>
        </ThemeProvider>
      </AppointmentProvider>
    </CatalogProvider>
  );
}
