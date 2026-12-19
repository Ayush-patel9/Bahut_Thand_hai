import test from 'node:test';
import assert from 'node:assert/strict';
import { ageLabel, destination, distanceKm, osrmUrl, parseOsrm, proposedStops, roadSeconds, straightLineSeconds } from '../src/routing.mjs';

const w = {
  stock: [{ id: 's', name: 'Depot', mapPoint: [28.68, 77.22] }],
  requests: [{ id: 'a', name: 'Shelter A', mapPoint: [28.66, 77.23] }, { id: 'b', name: 'Shelter B', mapPoint: [28.6, 77.3] }],
};

test('destination follows the trip stage', () => {
  assert.equal(destination(w, { status: 'claimed', stockId: 's', requestId: 'a' }).name, 'Depot');
  assert.equal(destination(w, { status: 'in_transit', stockId: 's', requestId: 'a' }).name, 'Shelter A');
  assert.equal(destination(w, { status: 'return_due', stockId: 's', requestId: 'a' }).name, 'Depot');
  assert.equal(destination(w, { status: 'delivered', stockId: 's', requestId: 'a' }), undefined);
});

test('a proposed revision lists stops in driving order', () => {
  const proposal = { legs: [{ leg: 'back', stockId: 's', requestId: 'a' }, { leg: 'send', requestId: 'b' }, { leg: 'keep', requestId: 'a' }] };
  assert.deepEqual(proposedStops(w, proposal).map((s) => s.name), ['Shelter A', 'Shelter B', 'Depot']);
  assert.deepEqual(proposedStops(w, undefined), []);
});

test('distance, fallback estimate and road parsing', () => {
  assert.ok(Math.abs(distanceKm([28.6, 77.2], [28.6, 77.2])) < 1e-9);
  assert.ok(Math.abs(distanceKm([28.6139, 77.209], [22.5726, 88.3639]) - 1305) < 20, 'Delhi to Kolkata is about 1,300 km');
  assert.ok(straightLineSeconds([28.68, 77.22], [28.66, 77.23]) > 0);
  assert.equal(parseOsrm({ routes: [{ duration: 612.4 }] }), 612);
  assert.equal(parseOsrm({ routes: [] }), null);
  assert.equal(parseOsrm({ code: 'NoRoute' }), null);
  assert.equal(osrmUrl([[28.68, 77.22], [28.66, 77.23]]), 'https://router.project-osrm.org/route/v1/driving/77.22000,28.68000;77.23000,28.66000?overview=false');
});

test('road lookup falls back to a labelled straight-line estimate', async () => {
  const points = [[28.68, 77.22], [28.66, 77.23], [28.6, 77.3]];
  const ok = await roadSeconds(points, async () => ({ json: async () => ({ routes: [{ duration: 900 }] }) }));
  assert.deepEqual(ok, { seconds: 900, source: 'road' });
  for (const broken of [async () => { throw new Error('offline'); }, async () => ({ json: async () => ({ routes: [] }) })]) {
    const fallback = await roadSeconds(points, broken);
    assert.equal(fallback.source, 'straight');
    assert.equal(fallback.seconds, straightLineSeconds(points[0], points[1]) + straightLineSeconds(points[1], points[2]));
  }
});

test('age labels', () => {
  assert.deepEqual([ageLabel(5), ageLabel(120), ageLabel(7200)], ['5s ago', '2 min ago', '2 h ago']);
});
