import { test } from 'node:test';
import assert from 'node:assert/strict';
import { usedAssets, assetFate, sweepDue, formatBytes, GRACE_MS, SWEEP_EVERY_MS } from '../src/assets.js';

const now = 1_800_000_000_000;

test('the pictures items refer to: not deletions, not other kinds', () => {
  const items = [
    { id: 'a', kind: 'image', asset: 'p1' },
    { id: 'b', kind: 'stroke', pts: [] },
    { id: 'c', kind: 'text', text: 'p2' },
    { id: 'd', del: true, kind: 'image', asset: 'p3' },
    { id: 'e', del: true },
    { id: 'f', kind: 'image', asset: 'p1' },
    null,
  ];
  assert.deepEqual([...usedAssets(items)], ['p1']);
  const held = new Set(['k']);
  assert.equal(usedAssets([{ kind: 'image', asset: 'p4' }], held), held);
  assert.deepEqual([...held], ['k', 'p4']);
});

test('a picture used is kept, and loses its mark', () => {
  assert.equal(assetFate(undefined, true, now), 'keep');
  assert.equal(assetFate(now - 5, true, now), 'unmark');
  assert.equal(assetFate(now - 2 * GRACE_MS, true, now), 'unmark');
});

test('one unused is marked first, deleted only a day later', () => {
  assert.equal(assetFate(undefined, false, now), 'mark'); // new: never deleted by its first sweep
  assert.equal(assetFate(now, false, now), 'keep');
  assert.equal(assetFate(now - GRACE_MS + 1, false, now), 'keep');
  assert.equal(assetFate(now - GRACE_MS, false, now), 'delete');
  assert.equal(assetFate(now - 10 * GRACE_MS, false, now), 'delete');
});

test('a mark from the future (the clock went back) or a broken one is set again', () => {
  assert.equal(assetFate(now + 1000, false, now), 'mark');
  assert.equal(assetFate('yesterday', false, now), 'mark');
  assert.equal(assetFate(NaN, false, now), 'mark');
  assert.equal(assetFate(null, true, now), 'unmark');
});

test('a sweep is due once a day', () => {
  assert.equal(sweepDue(NaN, now), true);
  assert.equal(sweepDue(now - 1000, now), false);
  assert.equal(sweepDue(now - SWEEP_EVERY_MS, now), true);
  assert.equal(sweepDue(now + 1000, now), true); // the clock went back
});

test('bytes for people', () => {
  assert.equal(formatBytes(0), '0 bytes');
  assert.equal(formatBytes(999), '999 bytes');
  assert.equal(formatBytes(1500), '1.5 kB');
  assert.equal(formatBytes(640_000), '640 kB');
  assert.equal(formatBytes(12_345_678), '12 MB');
  assert.equal(formatBytes(1.5e9), '1.5 GB');
  assert.equal(formatBytes(undefined), '');
});
