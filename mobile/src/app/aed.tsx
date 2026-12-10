import { useEffect, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { MapPanel } from '../components/MapPanel';
import type { MapPoint } from '../components/mapTypes';
import { RouteButton } from '../components/RouteButton';
import { Card, H, P, Screen } from '../components/ui';
import { demoAedsAround, rankAeds } from '../core/aed';
import { formatDistance } from '../core/geo';
import { getLocation } from '../core/location';
import type { LatLng } from '../core/types';
import { useT } from '../i18n';
import { useApp } from '../store/app';
import { useTheme } from '../theme';

export default function AedFinder() {
  const { t } = useT();
  const { c, fs } = useTheme();
  const forceDemo = useApp((s) => s.settings.alwaysDemoLocation);
  const [me, setMe] = useState<LatLng | null>(null);
  const [selected, setSelected] = useState(0);

  useEffect(() => {
    let alive = true;
    getLocation(forceDemo).then((r) => alive && setMe(r.position));
    return () => {
      alive = false;
    };
  }, [forceDemo]);

  const ranked = useMemo(() => (me ? rankAeds(demoAedsAround(me), me, new Date()) : []), [me]);

  if (!me) {
    return (
      <Screen title={t('aedTitle')}>
        <P muted>{t('locating')}</P>
      </Screen>
    );
  }

  const chosen = ranked[selected];
  const points: MapPoint[] = [
    { id: 'me', kind: 'me', position: me, label: t('you') },
    ...ranked.map((r) => ({ id: r.aed.id, kind: 'aed' as const, position: r.aed.position, label: r.aed.name })),
  ];

  return (
    <Screen title={t('aedTitle')}>
      <Card tone="brand">
        <P>{t('aedWhatIs')}</P>
      </Card>

      <MapPanel points={points} />

      {chosen ? (
        <Card tone={chosen.open ? 'ok' : 'warn'}>
          <H size={17}>⚡ {chosen.aed.name}</H>
          <P>
            {formatDistance(chosen.distanceM)} · {t('aedWalk', { min: Math.max(1, Math.round(chosen.walkMin)) })}
          </P>
          <RouteButton from={me} to={chosen.aed.position} />
        </Card>
      ) : null}

      <Card>
        {ranked.map((r, i) => (
          <Pressable
            key={r.aed.id}
            accessibilityRole="button"
            accessibilityState={{ selected: i === selected }}
            onPress={() => setSelected(i)}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              paddingVertical: 10,
              borderBottomWidth: i < ranked.length - 1 ? 1 : 0,
              borderBottomColor: c.line,
              opacity: r.open ? 1 : 0.55,
            }}
          >
            <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: r.open ? c.ok : c.muted, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: '#fff', fontSize: fs(16) }}>⚡</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: fs(15), fontWeight: i === selected ? '800' : '600', color: c.ink }}>{r.aed.name}</Text>
              <Text style={{ fontSize: fs(13), color: c.muted }}>
                {formatDistance(r.distanceM)} · {r.open ? t('aedOpenNow') : t('aedClosedNow')} ·{' '}
                {r.aed.access === '24h' ? t('aed24h') : t('aedHours', { from: r.aed.openFrom ?? '', to: r.aed.openTo ?? '' })}
              </Text>
            </View>
          </Pressable>
        ))}
      </Card>

      <P muted size={12} center>
        {t('aedDemoNote')}
      </P>
    </Screen>
  );
}
