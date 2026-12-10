import { findDemoRecord } from './demoHistory.js';
import { DEFAULT_LANG, languages } from './i18n/index.js';
import { STAGE_LOCATION, volunteerFixtures, type TriageAnswers } from './model.js';
import { localDate } from './geo.js';
import { selectInvitees } from './responders.js';

/** Triage answers of the live demo arrest call: heart, unconscious, not breathing (red flag skipped). */
export const SCENARIO_TRIAGE: TriageAnswers = { category: 'heart', conscious: 'no', breathing: 'no', redFlag: 'unknown' };

/** Who plays which device in the concept's "Live demo script". Ids are fixture ids; no secrets. */
export const SCENARIO_ACTORS = {
  patient: 'patient-1',
  volunteerCpr: 'volunteer-1',
  volunteerAed: 'volunteer-2',
  dispatcher: 'dispatcher-1',
  driver: 'driver-1',
  medic: 'medic-1',
  hospital: 'hospital-1',
} as const;

const HISTORY_DEMO_ID = 'DEMO-001';

export function demoScenario() {
  const record = findDemoRecord(HISTORY_DEMO_ID);
  const invitees = selectInvitees(
    volunteerFixtures.map(item => ({ ...item, available: true })), STAGE_LOCATION, localDate(new Date()),
  );
  return {
    stageLocation: STAGE_LOCATION,
    defaultLanguage: DEFAULT_LANG,
    languages,
    actors: SCENARIO_ACTORS,
    /** The crew (driver-1 / medic-1) belongs to this reanimation brigade, the recommended one for an arrest. */
    brigadeId: 'brigade-1',
    triageAnswers: SCENARIO_TRIAGE,
    expected: {
      priority: 'P1' as const,
      suspectedArrest: true,
      /** Volunteers alerted at the stage location, nearest first, with the distance shown on their phones. */
      invitees: invitees.map(item => ({ actorId: item.id, distanceM: item.distanceM })),
      aedRunner: SCENARIO_ACTORS.volunteerAed,
      aedId: 'aed-1',
    },
    history: {
      firstName: record?.firstName ?? '', lastName: record?.lastName ?? '', demoId: HISTORY_DEMO_ID,
      entryIds: record?.entries.map(item => item.id) ?? [],
    },
  };
}
