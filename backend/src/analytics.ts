import { localHour } from './geo.js';

export interface CaseFacts {
  id: string; category: string; priority: string; suspected_arrest: boolean;
  status: string; cancelled_at: string | null; created_at: string;
}
export interface AuditFacts {
  case_id: string; action: string; created_at: string; detail: { status?: string } | null;
}

type Seconds = number | null;
const seconds = (from?: number, to?: number): Seconds =>
  from === undefined || to === undefined ? null : Math.round((to - from) / 100) / 10;

export function median(values: number[]): Seconds {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) * 5) / 10;
}

const summary = (values: Seconds[]) => {
  const present = values.filter((value): value is number => value !== null);
  return { count: present.length, medianSeconds: median(present) };
};

function times(entries: AuditFacts[]) {
  const first = (action: string, status?: string) => {
    const entry = entries.find(item => item.action === action && (status === undefined || item.detail?.status === status));
    return entry ? Date.parse(entry.created_at) : undefined;
  };
  return {
    call: first('create'), dispatch: first('dispatch'), accept: first('accept'),
    arrived: first('crew_status', 'arrived'), handover: first('crew_status', 'handover'),
    close: first('close'), cpr: first('volunteer_status', 'cpr_started'),
    aed: first('volunteer_status', 'aed_arrived'),
  };
}

const tally = (values: string[]) => values.reduce<Record<string, number>>((counts, value) => {
  counts[value] = (counts[value] ?? 0) + 1;
  return counts;
}, {});

/** All intervals derive from audit timestamps; a missing step yields null for that interval. */
export function computeAnalytics(cases: CaseFacts[], audit: AuditFacts[]) {
  const perCase = cases.map(item => {
    const t = times(audit.filter(entry => entry.case_id === item.id));
    const cprBeforeAmbulance = item.suspected_arrest && t.cpr !== undefined
      ? t.arrived === undefined || t.cpr < t.arrived : null;
    return {
      caseId: item.id, category: item.category, priority: item.priority,
      suspectedArrest: item.suspected_arrest, status: item.status, cancelled: item.cancelled_at !== null,
      callToDispatchSeconds: seconds(t.call, t.dispatch),
      dispatchToArrivalSeconds: seconds(t.dispatch, t.arrived),
      arrivalToHandoverSeconds: seconds(t.arrived, t.handover),
      callToCloseSeconds: seconds(t.call, t.close),
      timeToFirstVolunteerSeconds: seconds(t.call, t.accept),
      timeToAedSeconds: seconds(t.call, t.aed),
      cprBeforeAmbulance,
    };
  });
  const arrests = perCase.filter(item => item.suspectedArrest && !item.cancelled);
  const before = arrests.filter(item => item.cprBeforeAmbulance === true).length;
  const column = (key: 'callToDispatchSeconds' | 'dispatchToArrivalSeconds' | 'arrivalToHandoverSeconds'
    | 'callToCloseSeconds' | 'timeToFirstVolunteerSeconds' | 'timeToAedSeconds') => summary(perCase.map(item => item[key]));
  return {
    totals: {
      cases: cases.length,
      closed: cases.filter(item => item.status === 'closed' && !item.cancelled_at).length,
      cancelled: cases.filter(item => item.cancelled_at).length,
      suspectedArrests: arrests.length,
    },
    byCategory: tally(cases.map(item => item.category)),
    byPriority: tally(cases.map(item => item.priority)),
    byHour: tally(cases.map(item => String(localHour(new Date(item.created_at))).padStart(2, '0'))),
    intervals: {
      callToDispatch: column('callToDispatchSeconds'),
      dispatchToArrival: column('dispatchToArrivalSeconds'),
      arrivalToHandover: column('arrivalToHandoverSeconds'),
      callToClose: column('callToCloseSeconds'),
    },
    volunteers: {
      timeToFirstVolunteer: column('timeToFirstVolunteerSeconds'),
      timeToAed: column('timeToAedSeconds'),
    },
    cprBeforeAmbulance: {
      suspectedArrests: arrests.length,
      withCprBeforeAmbulance: before,
      percent: arrests.length === 0 ? null : Math.round(before / arrests.length * 1000) / 10,
    },
    cases: perCase,
  };
}
