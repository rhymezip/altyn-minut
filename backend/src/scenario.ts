import { findDemoRecord } from './demoHistory.js';
import { DEFAULT_LANG, languages, t, type Lang, type MessageKey } from './i18n/index.js';
import { haversineKm, localDate } from './geo.js';
import { mapConfig, type MapConfig } from './map.js';
import { encodeQr, type MedicalId } from './medicalId.js';
import { computeNews2 } from './news2.js';
import { aeds, brigades, hospitals, STAGE_LOCATION, volunteerFixtures, type TriageAnswers } from './model.js';
import { suggestPrepositioning } from './prepositioning.js';
import { selectInvitees } from './responders.js';
import { ambulanceKmh, MAX_SPEED, MIN_SPEED, volunteerKmh } from './simulation.js';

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

/**
 * Synthetic medical ID of the stage patient (never real data); the QR sticker carries exactly this. It is what a
 * Turkmen patient would type on the phone, so it is written in Turkmen and matches the DEMO-001 record.
 */
export const SCENARIO_MEDICAL_ID: MedicalId = {
  bloodType: 'A+', allergies: ['Penisillin'], chronicConditions: ['Gipertoniýa'], medications: ['Aspirin'],
  emergencyContact: { name: 'Demo garyndaşy', phone: '+993 12 345678' }, birthYear: 1968, notes: 'Toslama demo maglumatlary',
};

/** Demo step 9: vitals that give NEWS2 = 8 (respiratory rate 3, SpO2 3, oxygen 2), high risk. */
export const SCENARIO_VITALS = {
  respiratoryRate: 26, spo2: 90, oxygen: true, systolicBp: 120, pulse: 88, consciousness: 'A', temperature: 37,
} as const;

/** Computed, not hard-coded: the scenario stays true if the vitals sample changes. */
function expectedNews2() {
  const news2 = computeNews2(SCENARIO_VITALS);
  return news2.applicable ? { total: news2.total, risk: news2.risk } : { total: null, risk: null };
}

/** The stage demo should show the whole chase in about three minutes. */
export const STAGE_TARGET_SECONDS = 180;

/**
 * Real-time (speed 1) arrival times at the stage location. Volunteers walk 7 km/h straight, the AED runner
 * detours via the AED, the reanimation brigade drives P1 (45 km/h with the 1.35 road factor). The first
 * volunteer arrives about 3.6 min after the start and the ambulance about 8.3 min, so the order never depends on
 * the speed: every speed scales all travel times by the same factor.
 */
function stageTimings() {
  const seconds = (km: number, kmh: number) => Math.round(km / kmh * 3600);
  const volunteers = volunteerFixtures
    .filter(item => selectInvitees(volunteerFixtures.map(v => ({ ...v, available: true })), STAGE_LOCATION, localDate(new Date()))
      .some(invitee => invitee.id === item.id))
    .map(item => ({ actorId: item.id, km: haversineKm({ lat: item.lat, lng: item.lng }, STAGE_LOCATION) }));
  const aed = aeds.find(item => item.id === 'aed-1');
  const runner = volunteerFixtures.find(item => item.id === SCENARIO_ACTORS.volunteerAed);
  const brigade = brigades.find(item => item.id === 'brigade-1');
  const runnerKm = aed && runner
    ? haversineKm({ lat: runner.lat, lng: runner.lng }, aed.location) + haversineKm(aed.location, STAGE_LOCATION) : 0;
  const ambulance = brigade ? seconds(haversineKm(brigade.location, STAGE_LOCATION), ambulanceKmh('P1')) : 0;
  return {
    volunteers: volunteers
      .map(item => ({ actorId: item.actorId, seconds: item.actorId === SCENARIO_ACTORS.volunteerAed
        ? seconds(runnerKm, volunteerKmh) : seconds(item.km, volunteerKmh) }))
      .sort((a, b) => a.seconds - b.seconds),
    ambulance,
  };
}

function stageSimulation() {
  const timings = stageTimings();
  const speed = Math.min(MAX_SPEED, Math.max(MIN_SPEED, Math.round(timings.ambulance / STAGE_TARGET_SECONDS)));
  const at = (value: number) => Math.round(value / speed);
  return {
    /** POST /api/demo/simulation { caseId, action: 'start', speed }: start it after dispatching brigade-1. */
    recommendedSpeed: speed,
    speedRange: [MIN_SPEED, MAX_SPEED],
    targetSeconds: STAGE_TARGET_SECONDS,
    secondsAtSpeed1: timings,
    secondsAtRecommendedSpeed: {
      volunteers: timings.volunteers.map(item => ({ actorId: item.actorId, seconds: at(item.seconds) })),
      ambulance: at(timings.ambulance),
    },
    volunteersArriveBeforeAmbulance: (timings.volunteers[timings.volunteers.length - 1]?.seconds ?? 0) < timings.ambulance,
  };
}

/** Hour of day (local) where pre-positioning shows the most suggested moves with every brigade free. */
function prepositioningHour() {
  const free = brigades.map(item => ({ id: item.id, label: item.label, location: item.location }));
  let best = { hour: 12, moves: -1 };
  for (let hour = 0; hour < 24; hour++) {
    const moves = suggestPrepositioning(hour, free).suggestions.length;
    if (moves > best.moves) best = { hour, moves };
  }
  return best;
}

/** Opening map view: the stage, every brigade base, hospital and AED (Leaflet `fitBounds(map.bounds)`). */
export function stageMapConfig(): MapConfig {
  return mapConfig([
    STAGE_LOCATION, ...brigades.map(item => item.location), ...hospitals.map(item => item.location),
    ...aeds.map(item => item.location),
  ]);
}

/** Honesty labels every screen needs (rules 6.6, 8.4, 6.5), rendered in the request language with their keys. */
const LABEL_KEYS = {
  decisionSupport: 'label.decision_support', fictional: 'label.fictional', simulation: 'label.simulation',
  estimate: 'label.estimate', routeEstimate: 'label.route_estimate',
} as const satisfies Record<string, MessageKey>;

export function scenarioLabels(lang: Lang) {
  return Object.fromEntries(Object.entries(LABEL_KEYS).map(([name, key]) => [name, { text: t(key, {}, lang), textCode: key }])) as
    Record<keyof typeof LABEL_KEYS, { text: string; textCode: MessageKey }>;
}

export function demoScenario(lang: Lang = DEFAULT_LANG) {
  const record = findDemoRecord(HISTORY_DEMO_ID);
  const preposition = prepositioningHour();
  const invitees = selectInvitees(
    volunteerFixtures.map(item => ({ ...item, available: true })), STAGE_LOCATION, localDate(new Date()),
  );
  return {
    stageLocation: STAGE_LOCATION,
    map: stageMapConfig(),
    synthetic: true as const,
    labels: scenarioLabels(lang),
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
      news2: expectedNews2(),
    },
    /** POST /api/cases/:id/vitals body for demo step 9. */
    vitals: SCENARIO_VITALS,
    simulation: stageSimulation(),
    medicalId: { actorId: SCENARIO_ACTORS.patient, synthetic: true as const, data: SCENARIO_MEDICAL_ID, qrPayload: encodeQr(SCENARIO_MEDICAL_ID) },
    prepositioning: { suggestedHour: preposition.hour, suggestedMoves: preposition.moves },
    history: {
      firstName: record?.firstName ?? '', lastName: record?.lastName ?? '', demoId: HISTORY_DEMO_ID,
      entryIds: record?.entries.map(item => item.id) ?? [],
    },
  };
}
