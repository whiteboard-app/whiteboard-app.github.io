import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barFitsTop, leftRoom, roomAbove, GAP } from '../src/layout.js';

test('the toolbar stays at the top only while it clears both corners', () => {
  // 1300 px: a 785 px toolbar between a name that ends at 175 and buttons from 1062
  assert.equal(barFitsTop(1300, 785, 175, 1062), true);
  // 1320 px with two avatars: the buttons start at 1017, the toolbar would end at 1052
  assert.equal(barFitsTop(1320, 785, 253, 1017), false);
  // 1310 px with a selection: 857 px wide, over both corners
  assert.equal(barFitsTop(1310, 857, 253, 1072), false);
  // the gap is kept on both sides
  assert.equal(barFitsTop(1000, 500, 250 - GAP, 750 + GAP), true);
  assert.equal(barFitsTop(1000, 500, 250 - GAP + 1, 750 + GAP), false);
  assert.equal(barFitsTop(1000, 500, 250 - GAP, 750 + GAP - 1), false);
  // nothing in the corners (presenting): it fits if the window holds it
  assert.equal(barFitsTop(800, 785, 0, 800), false);
  assert.equal(barFitsTop(900, 785, 0, 900), true);
});

test('the board\'s name gives way to the buttons on the right, down to a least width', () => {
  assert.equal(leftRoom(12, 1062, 140), 1062 - GAP - 12);
  // a phone: the buttons start at 137, too soon for even a short name, so they go below it
  assert.equal(leftRoom(12, 137, 140), null);
  assert.equal(leftRoom(12, 12 + GAP + 140, 140), 140);
});

test('what stands above a bar is clear of it', () => {
  // the view bar at the bottom, 42 px high, 12 px from the edge: the toolbar 60 px up, as before
  assert.equal(roomAbove(800, 746), 60);
  // wrapped into two rows
  assert.equal(roomAbove(700, 610), 96);
  assert.equal(roomAbove(700, 800), 6);
});
