import { router, useLocalSearchParams } from 'expo-router';
import * as SMS from 'expo-sms';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Text, View } from 'react-native';
import { FirstAidCards } from '../../components/FirstAid';
import { useService } from '../../components/ServiceBridge';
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
  const service = useService();
  // Demo of the no-internet path: the coded SMS reaches 03, then the phone calls 03. Nothing real is sent.
  const [sim, setSim] = useState<'idle' | 'sending' | 'calling'>('idle');
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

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

  const startSim = () => {
    setSim('sending');
    timers.current.push(setTimeout(() => setSim('calling'), 1800));
  };
  // The SMS "arrives": the call is created from it (source SMS), with "cannot speak" when the caller is silent.
  const finishSim = (canSpeak: boolean) => {
    const sent = { ...call, cannotSpeak: call.cannotSpeak || !canSpeak, channel: 'sms_fallback' as const };
    const s = useApp.getState();
    s.set({ outbox: s.outbox.filter((x) => x.id !== call.id), activeCall: sent, callView: undefined });
    service.send({ type: 'call.create', call: sent });
    router.replace('/patient/tracking');
  };

  return (
    <Screen title={t('offlineTitle')}>
      <PriorityBadge priority={call.triage.priority} reasons={call.triage.reasons} />
      <Card tone="warn">
        <H size={18} icon="wifiOff" iconColor={c.warn}>{t('offlineTitle')}</H>
        <P>{t('offlineBody')}</P>
      </Card>

      {sim === 'idle' ? <Btn label={t('smsSimSend')} icon="siren" variant="danger" big onPress={startSim} /> : null}
      {sim === 'sending' ? (
        <Card>
          <View style={{ alignItems: 'center', gap: 10, paddingVertical: 10 }}>
            <ActivityIndicator size="large" />
            <P center>{t('smsSimSending')}</P>
          </View>
        </Card>
      ) : null}
      {sim === 'calling' ? (
        <Card tone="ok">
          <P icon="checkCircle">{t('smsSimSent')}</P>
          <H size={18} icon="phone">{t('smsSimCalling')}</H>
          <P>{t('smsSimQuestion')}</P>
          <Btn label={t('smsSimCanSpeak')} icon="phone" onPress={() => finishSim(true)} />
          <Btn label={t('smsSimCannotSpeak')} icon="ban" variant="danger" onPress={() => finishSim(false)} />
        </Card>
      ) : null}
      <P muted size={12} center>
        {t('smsSimNote')}
      </P>
      {sim === 'idle' && smsAvailable !== false && Platform.OS !== 'web' ? (
        <Btn label={t('sendSms')} icon="mail" variant="outline" onPress={() => void SMS.sendSMSAsync([EMERGENCY_SMS_NUMBER], text).catch(() => {})} />
      ) : null}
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
