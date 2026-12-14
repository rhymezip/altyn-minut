import type { PoolClient } from 'pg';
import { t, type Lang, type MessageKey } from './i18n/index.js';

/**
 * Volunteer rating: points for every call a volunteer actually reached (closed, not cancelled), with extra points for
 * starting CPR and for bringing an AED. Shown to the volunteer and on a shared leaderboard, so helping is visible.
 * Demo volunteers start with a synthetic past (`past_points`, `past_missions`) so the board is not empty on stage.
 */
export const POINTS = { reached: 10, cpr: 5, aed: 10 } as const;
/** Star thresholds (points): 1 star from the start, 5 stars at 300. */
const STARS = [0, 30, 80, 160, 300];

export interface Rating {
  id: string; name: string; points: number; missions: number; cprStarts: number; aedDeliveries: number;
  stars: number; level: string; levelCode: string; rank: number; nextStarAt: number | null;
}

export function starsFor(points: number): number {
  return STARS.filter(threshold => points >= threshold).length;
}

/** Every volunteer with points and rank (1 = most points; ties share a rank). */
export async function ratings(db: PoolClient, lang: Lang): Promise<Rating[]> {
  const { rows } = await db.query<{
    id: string; name: string | null; past_points: number; past_missions: number;
    missions: string | null; cpr: string | null; aed: string | null;
  }>(`
    WITH reached AS (
      SELECT a.actor_id,
        bool_or(e.status IN ('arrived', 'cpr_started', 'aed_arrived')) AS reached,
        bool_or(e.status = 'cpr_started') AS cpr,
        bool_or(e.status = 'aed_arrived') AS aed
      FROM assignments a
      JOIN cases c ON c.id = a.case_id AND c.status = 'closed' AND c.cancelled_at IS NULL
      JOIN volunteer_events e ON e.case_id = a.case_id AND e.actor_id = a.actor_id
      GROUP BY a.actor_id, a.case_id
    ), totals AS (
      SELECT actor_id, count(*) FILTER (WHERE reached) AS missions,
        count(*) FILTER (WHERE reached AND cpr) AS cpr, count(*) FILTER (WHERE reached AND aed) AS aed
      FROM reached GROUP BY actor_id
    )
    SELECT v.actor_id AS id, act.display_name AS name, v.past_points, v.past_missions, t.missions, t.cpr, t.aed
    FROM volunteers v JOIN actors act ON act.id = v.actor_id
    LEFT JOIN totals t ON t.actor_id = v.actor_id
    WHERE NOT act.disabled
  `);
  const list = rows.map(row => {
    const missions = Number(row.missions ?? 0);
    const cprStarts = Number(row.cpr ?? 0);
    const aedDeliveries = Number(row.aed ?? 0);
    const points = row.past_points + missions * POINTS.reached + cprStarts * POINTS.cpr + aedDeliveries * POINTS.aed;
    const stars = starsFor(points);
    const levelCode = `rating.level.${stars}`;
    return {
      id: row.id, name: row.name ?? row.id, points, missions: row.past_missions + missions, cprStarts, aedDeliveries,
      stars, levelCode, level: t(levelCode as MessageKey, {}, lang), rank: 0, nextStarAt: STARS[stars] ?? null,
    };
  }).sort((a, b) => b.points - a.points || b.missions - a.missions || a.id.localeCompare(b.id, 'en', { numeric: true }));
  list.forEach((item, index) => {
    item.rank = index > 0 && list[index - 1].points === item.points ? list[index - 1].rank : index + 1;
  });
  return list;
}

/** Leaderboard for a viewer: the top entries plus the viewer's own line (a volunteer), names only. */
export async function leaderboard(db: PoolClient, lang: Lang, viewerId?: string, limit = 10) {
  const all = await ratings(db, lang);
  const me = viewerId ? all.find(item => item.id === viewerId) : undefined;
  const shown = all.slice(0, limit).map(item => ({ ...item, me: item.id === viewerId }));
  return {
    total: all.length, points: POINTS,
    entries: shown.map(({ id, ...rest }) => ({ ...rest, ...(rest.me ? { id } : {}) })),
    ...(me ? { me } : {}),
  };
}
