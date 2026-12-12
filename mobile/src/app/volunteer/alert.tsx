import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text, Vibration, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MapPanel } from '../../components/MapPanel';
import { useService } from '../../components/ServiceBridge';
import { Btn } from '../../components/ui';
import { formatDistance } from '../../core/geo';
import { useT } from '../../i18n';
import { useApp } from '../../store/app';
import { useTheme } from '../../theme';
import { Icon } from '../../components/Icon';

/** Full-screen incoming alert. Shows only location, type and priority — no personal data. */
export default function VolunteerAlertScreen() {
  const { t } = useT();
  const { fs } = useTheme();
  const service = useService();
  const alert = useApp((s) => s.alert);
  const volunteer = useApp((s) => s.volunteer);
  const mission = useApp((s) => s.mission);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // accepted → mission arrives; released/expired → alert cleared
  useEffect(() => {
    if (mission) {
      Vibration.cancel();
      router.replace('/volunteer/mission');
    } else if (!alert) {
      Vibration.cancel();
      if (router.canGoBack()) router.back();
      else router.replace('/volunteer');
    }
  }, [alert, mission]);

  if (!alert || !volunteer) return null;
  const secondsLeft = Math.max(0, Math.round((alert.expiresAt - now) / 1000));

  const respond = (accept: boolean) => {
    Vibration.cancel();
    service.send({ type: 'volunteer.respond', callId: alert.callId, volunteerId: volunteer.id, accept });
    if (!accept) useApp.getState().set({ alert: undefined });
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#B91C1C' }}>
      <View style={{ flex: 1, padding: 20, gap: 16, justifyContent: 'space-between' }}>
        <View style={{ gap: 6, alignItems: 'center', marginTop: 12 }}>
          <Text style={{ color: '#fff', fontSize: fs(16), fontWeight: '800', letterSpacing: 1 }}>{t('aTitle')}</Text>
          <Icon name="heartPulse" size={44} color="#fff" />
          <Text style={{ color: '#fff', fontSize: fs(30), fontWeight: '900', textAlign: 'center' }}>{t('aArrest')}</Text>
          <Text style={{ color: '#fff', fontSize: fs(44), fontWeight: '900' }}>{formatDistance(alert.distanceM)}</Text>
          <Text style={{ color: '#FECACA', fontSize: fs(14) }}>{t('aExpires', { s: secondsLeft })}</Text>
        </View>
        <MapPanel points={[{ id: 'p', kind: 'patient', position: alert.location, label: t('patientLabel') }]} height={200} />
        <View style={{ gap: 12 }}>
          <Btn label={t('aAccept')} icon="check" variant="success" big onPress={() => respond(true)} />
          <Btn label={t('aDecline')} variant="ghost" color="#FFFFFF" onPress={() => respond(false)} style={{ backgroundColor: 'rgba(255,255,255,0.15)' }} />
        </View>
      </View>
    </SafeAreaView>
  );
}
