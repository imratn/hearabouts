import test from 'node:test';
import assert from 'node:assert/strict';
import { MATERIALS, SPEED, acoustics, bearing, paths, tail } from '../engine.js';

const room = { w: 7, d: 6, h: 2.8, walls: 'plaster', floor: 'wood', ceiling: 'plaster', furnish: 0.7, open: false };
const scene = (x, y, facing = 0, r = room) => ({ room: r, ear: { x: 3, y: 3, z: 1.6 }, voice: { x, y, z: 1.6 }, facing });

test('direct path: distance, direction and bearing', () => {
  const s = scene(5, 3), p = paths(s)[0];
  assert.equal(p.order, 0);
  assert.ok(Math.abs(p.dist - 2) < 1e-9 && p.dir[0] > 0.999 && p.delay === 0);
  assert.equal(Math.round(bearing(s)), 90);
});
test('turning to face the voice puts it straight ahead', () => {
  const s = scene(5, 3, 90);
  assert.equal(Math.round(bearing(s)), 0);
  assert.ok(paths(s)[0].dir[2] < -0.999);
});
test('6 single and 18 double bounces, none shorter than the direct path', () => {
  const list = paths(scene(5, 4));
  assert.deepEqual([0, 1, 2].map(o => list.filter(p => p.order === o).length), [1, 6, 18]);
  assert.ok(list.every(p => p.dist >= list[0].dist && p.gain <= list[0].gain));
});
test('floor bounce length matches geometry', () => {
  const want = Math.hypot(2, 3.2);
  assert.ok(paths(scene(5, 3)).some(p => p.order === 1 && Math.abs(p.dist - want) < 1e-9 && Math.abs(p.delay - (want - 2) / SPEED) < 1e-9));
});
test('softer rooms ring for less time', () => {
  assert.ok(acoustics({ ...room, walls: 'curtain' }).rt[1] < acoustics(room).rt[1]);
});
test('outdoors keeps only the ground bounce and has no tail', () => {
  const open = { ...room, open: true };
  assert.equal(paths(scene(5, 3, 0, open)).filter(p => p.gain > 0).length, 2);
  assert.ok(tail(open, 48000)[0].every(v => v === 0));
});
test('every material absorbs between 0 and 1', () => {
  for (const m of Object.values(MATERIALS)) assert.ok(m.a.length === 3 && m.a.every(v => v > 0 && v < 1));
});
