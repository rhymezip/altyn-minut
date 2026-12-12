import * as Haptics from 'expo-haptics';
import { useRef, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { Btn, Card, P, Screen } from '../../components/ui';
import { compressionFeedback, rateFromTaps } from '../../core/training';
import { useT } from '../../i18n';
import { useApp } from '../../store/app';
import { useTheme } from '../../theme';

/** CPR practice: tap with each compression on a manikin or pillow; live rate feedback (target 100–120/min). */
export default function Training() {
  const { t } = useT();
  const { c, fs } = useTheme();
  const taps = useRef<number[]>([]);
  const startedAt = useRef<number | null>(null);
  const [rate, setRate] = useState<number | null>(null);
  const [count, setCount] = useState(0);
  const [inZone, setInZone] = useState({ good: 0, total: 0 });

  const tap = () => {
    const now = Date.now();
    startedAt.current ??= now;
    taps.current = [...taps.current.slice(-6), now];
    if (Platform.OS !== 'web') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setCount((n) => n + 1);
    const r = rateFromTaps(taps.current);
    setRate(r);
    if (r !== null) setInZone((z) => ({ good: z.good + (compressionFeedback(r) === 'good' ? 1 : 0), total: z.total + 1 }));
  };

  const fb = rate === null ? null : compressionFeedback(rate);
  const color = fb === 'good' ? c.ok : fb ? c.warn : c.muted;
  const pct = inZone.total ? Math.round((inZone.good / inZone.total) * 100) : 0;

  const finish = () => {
    const s = useApp.getState();
    if (s.volunteer && startedAt.current) {
      const minutes = Math.max(1, Math.round((Date.now() - startedAt.current) / 60000));
      s.set({ volunteer: { ...s.volunteer, stats: { ...s.volunteer.stats, trainingMinutes: s.volunteer.stats.trainingMinutes + minutes } } });
    }
    taps.current = [];
    startedAt.current = null;
    setRate(null);
    setCount(0);
    setInZone({ good: 0, total: 0 });
  };

  return (
    <Screen title={t('tTitle')}>
      <P muted>{t('tHint')}</P>
      <Card style={{ alignItems: 'center' }}>
        <Text style={{ fontSize: fs(30), fontWeight: '900', color }}>
          {fb === 'good' ? t('tGood') : fb === 'slow' ? t('tTooSlow') : fb === 'fast' ? t('tTooFast') : '—'}
        </Text>
        <Text style={{ fontSize: fs(18), color: c.ink }}>{rate !== null ? t('tRate', { rate }) : ' '}</Text>
        <Text style={{ fontSize: fs(14), color: c.muted }}>
          {t('cprCount', { n: count })} · {(count % 30) || (count ? 30 : 0)}/30
        </Text>
      </Card>
      <View style={{ alignItems: 'center' }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('tTap')}
          onPressIn={tap}
          style={({ pressed }) => ({
            width: 230,
            height: 230,
            borderRadius: 115,
            backgroundColor: pressed ? c.danger : c.dangerSoft,
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 4,
            borderColor: c.danger,
          })}
        >
          <Text style={{ fontSize: fs(34), fontWeight: '900', color: c.danger }}>{t('tTap')}</Text>
        </Pressable>
      </View>
      <P center>{t('tInZone', { p: pct })}</P>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Btn label={t('tReset')} variant="outline" onPress={() => { taps.current = []; setRate(null); setCount(0); setInZone({ good: 0, total: 0 }); }} style={{ flex: 1 }} />
        <Btn label={t('tFinish')} onPress={finish} style={{ flex: 1 }} />
      </View>
    </Screen>
  );
}
