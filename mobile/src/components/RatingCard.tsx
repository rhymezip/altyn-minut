import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import type { Leaderboard } from '../services';
import { useT } from '../i18n';
import { useTheme } from '../theme';
import { Icon } from './Icon';
import { Card, H, P } from './ui';
import { useService } from './ServiceBridge';

function Stars({ n, size = 16 }: { n: number; size?: number }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: 2 }} accessibilityLabel={`${n}/5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Icon key={i} name="star" size={size} color={i <= n ? '#F59E0B' : c.line} />
      ))}
    </View>
  );
}

/** The volunteer's own rating and the shared top list (backend mode only), refreshed every 30 s. */
export function RatingCard() {
  const { t } = useT();
  const { c, fs } = useTheme();
  const service = useService();
  const [board, setBoard] = useState<Leaderboard | null>(null);

  useEffect(() => {
    if (!service.leaderboard) return;
    let alive = true;
    const load = () =>
      service
        .leaderboard?.()
        .then((b) => alive && setBoard(b))
        .catch(() => {});
    void load();
    const timer = setInterval(load, 30_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [service]);

  if (!board) return null;
  const me = board.me;
  return (
    <>
      {me ? (
        <Card>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <View style={{ width: 64, height: 64, borderRadius: 20, backgroundColor: '#FEF3C7', alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="medal" size={32} color="#B45309" />
            </View>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={{ fontSize: fs(13), color: c.muted, fontWeight: '700' }}>{t('ratingTitle')}</Text>
              <Text style={{ fontSize: fs(26), fontWeight: '900', color: c.ink }}>
                {me.points} <Text style={{ fontSize: fs(15), fontWeight: '700', color: c.muted }}>{t('ratingPoints')}</Text>
              </Text>
              <Stars n={me.stars} />
            </View>
          </View>
          <P size={14}>
            {me.level} · {t('ratingRank', { rank: me.rank, total: board.total })} · {me.missions} {t('ratingMissions')}
          </P>
          {me.nextStarAt ? (
            <P muted size={13}>
              {t('ratingNext', { n: Math.max(0, me.nextStarAt - me.points) })}
            </P>
          ) : null}
        </Card>
      ) : null}
      <Card>
        <H size={16} icon="star">
          {t('ratingTop')}
        </H>
        {board.entries.slice(0, 5).map((entry) => (
          <View
            key={`${entry.rank}-${entry.name}`}
            style={{
              flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 14,
              backgroundColor: entry.me ? c.brandSoft : 'transparent',
            }}
          >
            <Text style={{ width: 30, fontSize: fs(15), fontWeight: '900', color: entry.rank <= 3 ? '#B45309' : c.muted }}>#{entry.rank}</Text>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: fs(15), fontWeight: '800', color: c.ink }}>
                {entry.name}
                {entry.me ? ` · ${t('ratingYou')}` : ''}
              </Text>
              <Stars n={entry.stars} size={12} />
            </View>
            <Text style={{ fontSize: fs(16), fontWeight: '900', color: c.ink }}>{entry.points}</Text>
          </View>
        ))}
        <P muted size={12}>
          {t('ratingRule')}
        </P>
      </Card>
    </>
  );
}
