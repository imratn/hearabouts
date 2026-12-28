import test from 'node:test';
import assert from 'node:assert/strict';
import { eyeFor, onLevel, rayFrom, toScreen } from '../view3d.js';

const room = { w: 7, d: 6, h: 2.7 }, cam = { yaw: -0.5, pitch: 0.62, zoom: 1, look: 0 }, W = 800, H = 500;
test('a point on screen leads back to the same place in the room', () => {
  for (const seat of [null, { x: 3, y: 1, z: 1.6, f: 20 }]) { const e = eyeFor(room, cam, seat, W / H); for (const p of [[3.5, 4, 0], [2, 5, 1.2], [5, 3.5, 0.4]]) { const s = toScreen(e.vp, p, W, H), q = onLevel(e.eye, rayFrom(e.vp, e.eye, s.x, s.y, W, H), p[2]); assert.ok(q && Math.hypot(q.x - p[0], q.y - p[1]) < 1e-3, JSON.stringify([p, q])); } }
});
test('the whole room fits, from any side and in any window', () => {
  for (const yaw of [0, 1, 2, 3, 4, 5, 6]) for (const [w, h] of [[800, 500], [360, 300], [1600, 300]]) { const e = eyeFor({ w: 36, d: 18, h: 14 }, { ...cam, yaw }, null, w / h); for (let i = 0; i < 8; i++) { const s = toScreen(e.vp, [i & 1 ? 36 : 0, i & 2 ? 18 : 0, i & 4 ? 14 : 0], w, h); assert.ok(s.x >= 0 && s.x <= w && s.y >= 0 && s.y <= h && !s.behind); } }
});
test('from the seat, right is right and behind is behind', () => {
  const e = eyeFor(room, cam, { x: 3, y: 3, z: 1.6, f: 90 }, W / H); // facing right on the plan
  assert.ok(Math.abs(toScreen(e.vp, [6, 3, 1.6], W, H).x - W / 2) < 1); assert.ok(toScreen(e.vp, [5, 2, 1.6], W, H).x > W / 2); assert.ok(toScreen(e.vp, [1, 3, 1.6], W, H).behind); assert.ok(toScreen(e.vp, [5, 3, 2.4], W, H).y < H / 2);
});
test('looking up never lands on the floor', () => { const e = eyeFor(room, { ...cam, look: 30 }, { x: 3, y: 3, z: 1.6, f: 0 }, W / H); assert.equal(onLevel(e.eye, rayFrom(e.vp, e.eye, 400, 100, W, H), 0), null); });
