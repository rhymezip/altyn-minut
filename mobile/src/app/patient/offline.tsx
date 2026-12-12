import { router, useLocalSearchParams } from 'expo-router';
import * as SMS from 'expo-sms';
import { useEffect, useState } from 'react';
import { Platform, Text } from 'react-native';
import { FirstAidCards } from '../../components/FirstAid';
import { Btn, Card, H, P, PriorityBadge, Screen } from '../../components/ui';
import { buildSosSms, EMERGENCY_SMS_NUMBER } from '../../core/sms';
import { categoryLabel, useT } from '../../i18n';
import { useApp } from '../../store/app';
import { useTheme } from '../../theme';

export default function Offline() {
  const { t } = useT();
  const { c, fs } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const call = useApp((s) => s.outbox.find((x) => x.id === id) ?? (s.activeCall?.id === id ? s.activeCall : undefined));
  const activeCall = useApp((s) => s.activeCall);
  const [smsAvailable, setSmsAvailable] = useState<boolean | null>(null);

  useEffect(() => {
    SMS.isAvailableAsync()
      .then(setSmsAvailable)
      .catch(() => setSmsAvailable(false));
  }, []);

  // once the outbox was flushed (network back), continue to live tracking
  useEffect(() => {
    if (activeCall?.id === id) router.replace('/patient/tracking');
  }, [activeCall, id]);

  if (!call) {
    return (
      <Screen title={t('offlineTitle')}>
        <Btn label={t('newCall')} onPress={() => router.replace('/')} />
      </Screen>
    );
  }

  const human = `${t('smsHuman')} ${t(categoryLabel(call.answers.category))}.`;
  const text = buildSosSms(call, human);

  return (
    <Screen title={t('offlineTitle')}>
      <PriorityBadge priority={call.triage.priority} reasons={call.triage.reasons} />
      <Card tone="warn">
        <H size={18} icon="wifiOff" iconColor={c.warn}>{t('offlineTitle')}</H>
        <P>{t('offlineBody')}</P>
      </Card>

      {smsAvailable !== false && Platform.OS !== 'web' ? (
        <Btn label={t('sendSms')} icon="mail" variant="danger" big onPress={() => void SMS.sendSMSAsync([EMERGENCY_SMS_NUMBER], text).catch(() => {})} />
      ) : (
        <P>{t('smsUnavailable')}</P>
      )}
      <Card>
        <Text selectable style={{ fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }), fontSize: fs(13), color: c.ink }}>
          {text}
        </Text>
      </Card>
      <P muted size={13}>
        {t('smsNote')}
      </P>

      {call.triage.suspectedArrest ? <Btn label={t('startCpr')} icon="heartPulse" variant="danger" onPress={() => router.push('/patient/cpr')} /> : null}
      <FirstAidCards category={call.answers.category} suspectedArrest={call.triage.suspectedArrest} />
    </Screen>
  );
}
