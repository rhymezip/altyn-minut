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
import { serviceConfigFrom } from '../components/ServiceBridge';
import { serviceMode } from '../services';
import { fetchRosterAeds } from '../services/api';
import { useApp } from '../store/app';
import type { AedPoint } from '../core/types';
import { useTheme } from '../theme';
import { Icon } from '../components/Icon';

export default function AedFinder() {
  const { t } = useT();
  const { c, fs } = useTheme();
  const forceDemo = useApp((s) => s.settings.alwaysDemoLocation);
  const [me, setMe] = useState<LatLng | null>(null);
  const [selected, setSelected] = useState(0);
  const settings = useApp((s) => s.settings);
  const [registry, setRegistry] = useState<AedPoint[] | null>(null); // from the backend, when this device may read it

  useEffect(() => {
    const cfg = serviceConfigFrom(settings);
    if (serviceMode(cfg.serverUrl) !== 'api' || !cfg.volunteerActor) return;
    let alive = true;
    const base = /^https?:\/\//i.test(cfg.serverUrl) ? cfg.serverUrl : `http://${cfg.serverUrl}`;
    fetchRosterAeds(base, cfg.volunteerActor, cfg.volunteerPin, cfg.lang)
      .then((list) => alive && list.length > 0 && setRegistry(list))
      .catch(() => {}); // offline: the built-in sample list below still helps
    return () => {
      alive = false;
    };
  }, [settings]);

  useEffect(() => {
    let alive = true;
    getLocation(forceDemo).then((r) => alive && setMe(r.position));
    return () => {
      alive = false;
    };
  }, [forceDemo]);

  const ranked = useMemo(() => (me ? rankAeds(registry ?? demoAedsAround(me), me, new Date()) : []), [me, registry]);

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
          <H size={17} icon="aed" iconColor={c.ok}>{chosen.aed.name}</H>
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
              <Icon name="aed" size={18} color="#fff" fill="#fff" />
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

      {registry ? null : (
        <P muted size={12} center>
          {t('aedDemoNote')}
        </P>
      )}
    </Screen>
  );
}
