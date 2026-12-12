import { router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { useService } from '../../components/ServiceBridge';
import { Btn, Card, H, P, Screen } from '../../components/ui';
import { useT } from '../../i18n';
import { useApp } from '../../store/app';
import { useTheme } from '../../theme';
import { Icon } from '../../components/Icon';

/** After-call debrief: thanks, honest outcome note, wellbeing check, support contact. */
export default function Debrief() {
  const { t } = useT();
  const { c, fs } = useTheme();
  const last = useApp((s) => s.lastMission);
  const [feeling, setFeeling] = useState<'good' | 'ok' | 'hard' | null>(null);
  const service = useService();

  const minutes = last ? Math.max(1, Math.round((last.endedAt - last.startedAt) / 60000)) : 0;
  const reasonKey = last ? (`mReleased_${last.reason}` as const) : null;

  return (
    <Screen title={t('dTitle')} showBack={false}>
      <View style={{ alignItems: 'center', paddingVertical: 12 }}>
        <View style={{ width: 88, height: 88, borderRadius: 44, backgroundColor: c.okSoft, alignItems: 'center', justifyContent: 'center', marginBottom: 8 }}>
          <Icon name="support" size={44} color={c.ok} />
        </View>
        <Text style={{ fontSize: fs(26), fontWeight: '900', color: c.ink }}>{t('dTitle')}</Text>
      </View>
      {reasonKey ? (
        <Card tone="brand">
          <P>{t(reasonKey)}</P>
        </Card>
      ) : null}
      <Card>
        <P>{t('dBody')}</P>
        {last && last.reason !== 'covered' && last.reason !== 'expired' ? <P muted>{t('dTime', { min: minutes })}</P> : null}
        <P muted size={13}>
          {t('dOutcome')}
        </P>
      </Card>
      <Card>
        <H size={16}>{t('dHowAreYou')}</H>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {(['good', 'ok', 'hard'] as const).map((f) => (
            <Btn
              key={f}
              label={f === 'good' ? t('dGood') : f === 'ok' ? t('dOk') : t('dHard')}
              variant={feeling === f ? 'primary' : 'outline'}
              onPress={() => setFeeling(f)}
              style={{ flex: 1 }}
            />
          ))}
        </View>
        {feeling === 'hard' || feeling === 'ok' ? <P>{t('dSupport')}</P> : null}
      </Card>
      <Btn
        label={t('done')}
        onPress={() => {
          // wellbeing goes to the backend only as ok / need_support, after the call has closed
          if (last && feeling && last.reason === 'closed') {
            service.send({ type: 'volunteer.debrief', callId: last.callId, wellbeing: feeling === 'good' ? 'ok' : 'need_support' });
          }
          useApp.getState().set({ lastMission: undefined });
          router.replace('/volunteer');
        }}
      />
    </Screen>
  );
}
