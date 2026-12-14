import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';

type GoogleRecaptcha = {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      callback: (token: string) => void;
      'expired-callback': () => void;
      'error-callback': () => void;
    },
  ) => number;
  reset: (widgetId?: number) => void;
};

declare global {
  interface Window {
    grecaptcha?: GoogleRecaptcha;
    adminRecaptchaV2Onload?: () => void;
  }
}

type Props = {
  onTokenChange: (token: string) => void;
  resetSignal: number;
};

const containerId = 'admin-recaptcha-widget';
const scriptId = 'google-recaptcha-v2-script';
const siteKey = process.env.EXPO_PUBLIC_RECAPTCHA_SITE_KEY?.trim() || '';

export default function AdminRecaptcha({ onTokenChange, resetSignal }: Props) {
  const widgetId = useRef<number | null>(null);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    if (Platform.OS !== 'web' || !siteKey) return undefined;
    const container = document.getElementById(containerId);
    if (!container) return undefined;

    const renderOrReset = () => {
      const recaptcha = window.grecaptcha;
      if (!recaptcha || !container.isConnected) return;
      if (widgetId.current === null) {
        widgetId.current = recaptcha.render(container, {
          sitekey: siteKey,
          callback: (token) => {
            setLoadError(false);
            onTokenChange(token);
          },
          'expired-callback': () => onTokenChange(''),
          'error-callback': () => {
            onTokenChange('');
            setLoadError(true);
          },
        });
      } else {
        recaptcha.reset(widgetId.current);
      }
    };

    window.adminRecaptchaV2Onload = renderOrReset;
    if (window.grecaptcha?.render) {
      renderOrReset();
    } else if (!document.getElementById(scriptId)) {
      const script = document.createElement('script');
      script.id = scriptId;
      script.src = 'https://www.google.com/recaptcha/api.js?onload=adminRecaptchaV2Onload&render=explicit';
      script.async = true;
      script.defer = true;
      script.onerror = () => {
        setLoadError(true);
        onTokenChange('');
        script.remove();
      };
      document.head.appendChild(script);
    }

    return () => {
      if (window.adminRecaptchaV2Onload === renderOrReset) {
        delete window.adminRecaptchaV2Onload;
      }
    };
  }, [onTokenChange, resetSignal]);

  return (
    <View style={styles.wrapper}>
      {Platform.OS !== 'web' ? (
        <Text accessibilityRole="alert" style={styles.message}>
          Clinic sign-in CAPTCHA is available on the web version only.
        </Text>
      ) : !siteKey ? (
        <Text accessibilityRole="alert" style={styles.message}>
          Admin CAPTCHA is not configured. Set EXPO_PUBLIC_RECAPTCHA_SITE_KEY and rebuild the web app.
        </Text>
      ) : (
        <>
          <View nativeID={containerId} style={styles.widget} />
          {loadError && (
            <Text accessibilityRole="alert" style={styles.error}>
              CAPTCHA could not load or was rejected. Check your connection and reCAPTCHA v2 site key.
            </Text>
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { minHeight: 82, justifyContent: 'center', marginTop: 16 },
  widget: { minHeight: 78, alignSelf: 'flex-start' },
  message: { color: '#B42318', fontSize: 13, lineHeight: 19 },
  error: { color: '#B42318', fontSize: 13, lineHeight: 19, marginTop: 4 },
});
