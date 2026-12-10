import { router, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useConnection } from '../../components/useConnection';
import { Btn, Card, H, P, Screen, ToggleRow } from '../../components/ui';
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

      <View style={{ alignItems: 'center', marginVertical: 12 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('sosButton')}
          accessibilityHint={t('sosHint')}
          onPress={() => router.push('/patient/triage')}
          style={({ pressed }) => ({
            width: 240,
            height: 240,
            borderRadius: 120,
            backgroundColor: c.danger,
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 10,
            borderColor: c.dangerSoft,
            transform: [{ scale: pressed ? 0.96 : 1 }],
            shadowColor: c.danger,
            shadowOpacity: 0.35,
            shadowRadius: 18,
            elevation: 8,
          })}
        >
          <Text style={{ color: '#fff', fontSize: fs(44), fontWeight: '900' }}>SOS</Text>
          <Text style={{ color: '#fff', fontSize: fs(17), fontWeight: '800', textAlign: 'center', paddingHorizontal: 18 }}>{t('sosButton')}</Text>
        </Pressable>
        <Text style={{ color: c.muted, fontSize: fs(14), marginTop: 12, textAlign: 'center' }}>
          {offline ? t('offlineBanner') : t('sosHint')}
        </Text>
      </View>

      <Card>
        <ToggleRow label={t('cannotSpeak')} sub={t('cannotSpeakSub')} value={s.cannotSpeak} onChange={(v) => s.set({ cannotSpeak: v })} />
        <ToggleRow label={t('accessible')} value={s.settings.highContrast} onChange={(v) => s.setSettings({ highContrast: v })} />
      </Card>

      {s.scannedMedicalId ? (
        <Card tone="brand">
          <H size={16}>{t('scannedFrom')}</H>
          <MedicalSummary m={s.scannedMedicalId} />
          <Btn label={t('close')} variant="ghost" onPress={() => s.set({ scannedMedicalId: undefined })} />
        </Card>
      ) : null}

      <Card>
        <H size={16}>{t('medicalIdTitle')}</H>
        {s.medicalId ? (
          <>
            <MedicalSummary m={s.medicalId} />
            <ToggleRow label={t('consentMedical')} value={s.consentMedical} onChange={(v) => s.set({ consentMedical: v })} />
            <ToggleRow label={t('consentFamily')} value={s.consentFamily} onChange={(v) => s.set({ consentFamily: v })} />
          </>
        ) : null}
        <Btn label={s.medicalId ? t('medicalIdEdit') : t('medicalIdCreate')} variant="outline" onPress={() => router.push('/patient/medical-id')} />
        <Btn label={t('scanQr')} variant="ghost" onPress={() => router.push('/patient/scan')} />
      </Card>

      <Btn label={t('guideLink')} variant="outline" onPress={() => router.push('/guide')} />
      <Btn label={t('aedLink')} variant="outline" onPress={() => router.push('/aed')} />
    </Screen>
  );
}
