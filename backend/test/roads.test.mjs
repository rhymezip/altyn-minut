import assert from 'node:assert/strict';
import test from 'node:test';
import { RoadGraph, remainingRoute, travel, useRoads } from '../dist/roads.js';
import { haversineKm } from '../dist/geo.js';
import { brigades, hospitals, STAGE_LOCATION } from '../dist/model.js';
import { computeTick } from '../dist/simulation.js';

const graph = RoadGraph.load();

test('the offline Ashgabat street graph is shipped and routes along streets', () => {
  assert.ok(graph, 'assets/roads.json.gz exists');
  useRoads(graph);
  try {
    const from = brigades[0].location;
    const route = travel(from, STAGE_LOCATION, 'car');
    assert.equal(route.road, true);
    assert.ok(route.points.length > 20, 'many street points, not a straight line');
    assert.ok(route.km > haversineKm(from, STAGE_LOCATION), 'a street route is longer than the straight line');
    assert.ok(route.km < haversineKm(from, STAGE_LOCATION) * 2, 'and not absurdly long');
    assert.deepEqual(route.points[0], from);
    assert.deepEqual(route.points.at(-1), STAGE_LOCATION);
  } finally {
    useRoads(undefined);
  }
});

test('a moving responder keeps its route; without a graph every route is a straight line', () => {
  useRoads(graph);
  try {
    const first = remainingRoute('t:ambulance', brigades[0].location, STAGE_LOCATION, 'car');
    const mid = first.points[Math.floor(first.points.length / 2)];
    const later = remainingRoute('t:ambulance', mid, STAGE_LOCATION, 'car');
    assert.ok(later.km < first.km, 'the remaining part of the same line');
    assert.deepEqual(later.points.at(-1), STAGE_LOCATION);
  } finally {
    useRoads(undefined);
  }
  const straight = travel(brigades[0].location, STAGE_LOCATION, 'car');
  assert.equal(straight.road, false);
  assert.equal(straight.points.length, 2);
});

test('while transporting, the simulator drives the primary crew to the hospital and reports the handover there', () => {
  const hospital = hospitals[0].location;
  const near = { lat: hospital.lat + 0.0005, lng: hospital.lng };
  const step = computeTick({
    caseId: 'x', patient: STAGE_LOCATION, hospital, priority: 'P1', dispatched: true, crewStatus: 'transporting',
    ambulances: [{ responder: 'ambulance', position: near }], volunteers: [], seconds: 60,
  });
  assert.equal(step.crewStatus, 'handover');
  assert.deepEqual(step.moves[0].point, hospital);
  const onScene = computeTick({
    caseId: 'y', patient: STAGE_LOCATION, hospital, priority: 'P1', dispatched: true, crewStatus: 'arrived',
    ambulances: [{ responder: 'ambulance', position: STAGE_LOCATION }], volunteers: [], seconds: 60,
  });
  assert.equal(onScene.moves.length, 0, 'on scene the crew waits for the medic');
  assert.equal(onScene.finished, true);
});
