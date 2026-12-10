import { router, useLocalSearchParams } from 'expo-router';
import { Linking, Platform, Text } from 'react-native';
import { Btn, Card, H, P, Screen } from '../../components/ui';
import { guideTopic, isGuideTopic } from '../../core/guide';
import { EMERGENCY_PHONE } from '../../core/sms';
import { useT } from '../../i18n';
import { useTheme } from '../../theme';

export default function GuideTopicScreen() {
  const { t, lang } = useT();
  const { c, fs } = useTheme();
  const { topic } = useLocalSearchParams<{ topic: string }>();
  if (!isGuideTopic(topic)) {
    return (
      <Screen title={t('guideTitle')}>
        <Btn label={t('back')} onPress={() => router.back()} />
      </Screen>
    );
  }
  const g = guideTopic(lang, topic);
  const line = (s: string, i: number, numbered: boolean) => (
    <Text key={s} style={{ fontSize: fs(16), color: c.ink, lineHeight: fs(23) }}>
      {numbered ? `${i + 1}. ` : '• '}
      {s}
    </Text>
  );

  return (
    <Screen title={`${g.icon} ${g.title}`}>
      <Card tone="danger">
        <H size={16}>{t('guideCallIf')}</H>
        {g.callIf.map((s, i) => line(s, i, false))}
        <Btn label={t('guideCallNow')} variant="danger" onPress={() => router.push('/patient')} />
        {Platform.OS !== 'web' ? (
          <Btn label={t('guidePhone', { n: EMERGENCY_PHONE })} variant="outline" onPress={() => void Linking.openURL(`tel:${EMERGENCY_PHONE}`).catch(() => {})} />
        ) : null}
      </Card>

      {topic === 'cpr' ? <Btn label={t('guideOpenCpr')} variant="danger" big onPress={() => router.push('/patient/cpr')} /> : null}
      {topic === 'stroke' ? <Btn label={t('guideOpenFast')} big onPress={() => router.push('/guide/fast')} /> : null}

      <Card tone="ok">
        <Text style={{ fontWeight: '800', fontSize: fs(16), color: c.ok }}>✓ {t('whatToDo')}</Text>
        {g.steps.map((s, i) => line(s, i, true))}
      </Card>
      <Card tone="danger">
        <Text style={{ fontWeight: '800', fontSize: fs(16), color: c.danger }}>✕ {t('whatNotToDo')}</Text>
        {g.dont.map((s, i) => line(s, i, false))}
      </Card>
      {g.note ? (
        <Card tone="warn">
          <H size={15}>{t('guideNote')}</H>
          <P>{g.note}</P>
        </Card>
      ) : null}
      <P muted size={12} center>
        {t('disclaimer')}
      </P>
    </Screen>
  );
}
