import assert from 'node:assert/strict';
import test from 'node:test';
import { pulseAt } from '../lib/terrain-pulse.ts';

void test('pulse is flat before a word lands and after it settles', () => {
  assert.equal(pulseAt(-0.1).strength, 0);
  assert.equal(pulseAt(0).strength, 0);
  assert.equal(pulseAt(2.8).strength, 0);
  assert.equal(pulseAt(Number.NaN).strength, 0);
});

void test('pulse peaks after the rise, then fades as the ring travels out', () => {
  assert.equal(pulseAt(0.2).strength, 1);
  assert.ok(pulseAt(0.1).strength < 1);
  assert.ok(pulseAt(1).strength < pulseAt(0.5).strength);
  assert.ok(pulseAt(2.7).strength < 0.08);
  assert.ok(pulseAt(1.5).radius > pulseAt(0.5).radius);
});
