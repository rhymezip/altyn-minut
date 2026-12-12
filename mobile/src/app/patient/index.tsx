import { router, useLocalSearchParams } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useConnection } from '../../components/useConnection';
import { Btn, Card, H, P, PulseRings, Screen, ToggleRow } from '../../components/ui';
import { Icon } from '../../components/Icon';
import { decodeMedicalIdParam } from '../../core/medicalIdQr';
import { MedicalSummary } from '../../components/MedicalSummary';
import { useT } from '../../i18n';
import { useApp } from '../../store/app';
import { useTheme } from '../../theme';

export default function PatientHome() {
  const { t } = useT();
  const { c, fs } = useTheme();
  const s = useApp();
  const { offline } = useConnection();
  const params = useLocalSearchParams<{ mid?: string }>();

  // opened from a Medical ID QR code (deep link altynminut://patient?mid=…)
  useEffect(() => {
    const m = decodeMedicalIdParam(params.mid);
    if (m) useApp.getState().set({ scannedMedicalId: m });
  }, [params.mid]);

  return (
    <Screen title={t('roleNeedHelp')}>
      {s.activeCall ? (
        <Card tone="danger">
          <P>{t('activeCall')}</P>
          <Btn label={t('openTracking')} variant="danger" onPress={() => router.push('/patient/tracking')} />
        </Card>
      ) : null}
      {s.outbox.length > 0 ? (
        <Card tone="warn">
          <P>{t('outboxPending')}</P>
        </Card>
      ) : null}

      <View style={{ alignItems: 'center', marginVertical: 18 }}>
        <View style={{ width: 300, height: 300, alignItems: 'center', justifyContent: 'center' }}>
          {s.settings.highContrast ? null : <PulseRings size={236} color={c.danger} rings={3} />}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('sosButton')}
            accessibilityHint={t('sosHint')}
            onPress={() => router.push('/patient/triage')}
            style={({ pressed }) => ({
              width: 236,
              height: 236,
              borderRadius: 118,
              overflow: 'hidden',
              borderWidth: 6,
              borderColor: '#FFFFFF',
              transform: [{ scale: pressed ? 0.96 : 1 }],
              shadowColor: c.danger,
              shadowOpacity: 0.45,
              shadowRadius: 24,
              shadowOffset: { width: 0, height: 12 },
              elevation: 10,
            })}
          >
            <LinearGradient colors={c.dangerGrad} start={{ x: 0.2, y: 0 }} end={{ x: 0.8, y: 1 }} style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4 }}>
              <Text style={{ color: '#fff', fontSize: fs(54), fontWeight: '900', letterSpacing: 1 }}>SOS</Text>
              <Text style={{ color: 'rgba(255,255,255,0.95)', fontSize: fs(15), fontWeight: '800', textAlign: 'center', paddingHorizontal: 22, letterSpacing: 0.3 }}>
                {t('sosButton')}
              </Text>
            </LinearGradient>
          </Pressable>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: offline ? c.warnSoft : c.card }}>
          <Icon name={offline ? 'wifiOff' : 'pin'} size={15} color={offline ? c.warn : c.brand} />
          <Text style={{ color: offline ? c.warn : c.muted, fontSize: fs(13), fontWeight: '600', flexShrink: 1 }}>{offline ? t('offlineBanner') : t('sosHint')}</Text>
        </View>
      </View>

      <Card>
        <ToggleRow label={t('cannotSpeak')} sub={t('cannotSpeakSub')} value={s.cannotSpeak} onChange={(v) => s.set({ cannotSpeak: v })} />
        <ToggleRow label={t('accessible')} value={s.settings.highContrast} onChange={(v) => s.setSettings({ highContrast: v })} />
      </Card>

      {s.scannedMedicalId ? (
        <Card tone="brand">
          <H size={16}>{t('scannedFrom')}</H>
          <MedicalSummary m={s.scannedMedicalId} />
          <Btn label={t('close')} variant="ghost" onPress={() => s.set({ scannedMedicalId: undefined, scannedQrPayload: undefined })} />
        </Card>
      ) : null}

      <Card>
        <H size={16} icon="idCard" iconColor={c.amber}>{t('medicalIdTitle')}</H>
        {s.medicalId ? (
          <>
            <MedicalSummary m={s.medicalId} />
            <ToggleRow label={t('consentMedical')} value={s.consentMedical} onChange={(v) => s.set({ consentMedical: v })} />
            <ToggleRow label={t('consentFamily')} value={s.consentFamily} onChange={(v) => s.set({ consentFamily: v })} />
          </>
        ) : null}
        <Btn label={s.medicalId ? t('medicalIdEdit') : t('medicalIdCreate')} variant="outline" onPress={() => router.push('/patient/medical-id')} />
        <Btn label={t('scanQr')} icon="scan" variant="ghost" onPress={() => router.push('/patient/scan')} />
      </Card>

      <Btn label={t('guideLink')} icon="book" variant="outline" onPress={() => router.push('/guide')} />
      <Btn label={t('aedLink')} icon="aed" variant="outline" onPress={() => router.push('/aed')} />
    </Screen>
  );
}
