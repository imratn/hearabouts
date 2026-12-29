import test from 'node:test';
import assert from 'node:assert/strict';
import { SHAPES, clear, goodShape, groundAt, inside, keepIn, outline, route, seatsOf } from '../rooms.js';
import { acoustics, clarity, paths } from '../engine.js';

const base = { open: false, w: 10, d: 8, h: 3, walls: 'plaster', floor: 'wood', ceiling: 'plaster', furnish: 0.3 }, ell = { ...base, shape: SHAPES.ell.shape }, square = { ...base, shape: [[0, 0], [1, 0], [1, 1], [0, 1]] };
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`);
test('a box drawn as a shape sounds the same as a box', () => {
  for (const [voice, ear] of [[{ x: 7, y: 6, z: 1.6 }, { x: 2, y: 3, z: 1.5 }], [{ x: 1, y: 1.3, z: 1 }, { x: 8, y: 5, z: 2 }]]) {
    const s = { voice, ear, facing: 30 }, sum = l => l.sort((a, b) => a.dist - b.dist || a.dir[0] - b.dir[0]).filter(p => p.gain > 1e-6), a = sum(paths({ room: base, ...s })), b = sum(paths({ room: square, ...s }));
    const [ea, eb] = [a, b].map(l => l.reduce((n, p) => n + p.gain ** 2, 0)); near(ea / eb, 1, 0.01); assert.equal(a.length, 25); a.forEach(p => assert.ok(b.some(q => Math.abs(p.dist - q.dist) < 1e-6 && Math.abs(p.gain - q.gain) < 1e-3 && Math.hypot(...p.dir.map((v, i) => v - q.dir[i])) < 1e-6)));
  }
  near(acoustics(base).rt[1], acoustics(square).rt[1]);
});
test('every built-in shape is usable and fills its room', () => { for (const [k, { shape }] of Object.entries(SHAPES)) { if (!shape) continue; assert.ok(goodShape(shape), k); const c = outline({ ...base, shape }); near(Math.max(...c.map(p => p[0])), 10, 0.02); near(Math.max(...c.map(p => p[1])), 8, 0.02); } });
test('bad shapes are refused, and clockwise ones are turned round', () => { for (const s of [null, 'x', [[0, 0], [1, 1]], [[0, 0], [1, 1], [1, 0], [0, 1]], [[0, 0], [NaN, 0], [1, 1]], [[0, 0], [0.1, 0], [0.1, 0.1]]]) assert.equal(goodShape(s), null); assert.deepEqual(goodShape([[0, 0], [0, 1], [1, 1], [1, 0]]), [[1, 0], [1, 1], [0, 1], [0, 0]]); });
test('round a corner, a voice is farther, duller and comes from the corner', () => {
  const ear = { x: 9, y: 2, z: 1.6 }, voice = { x: 2, y: 7, z: 1.6 }; assert.equal(clear(ell, ear, voice), false); const way = route(ell, ear, voice); assert.equal(way.length, 3); near(way[1].x, 4.5, 0.01); near(way[1].y, 4, 0.01);
  const [p] = paths({ room: ell, voice, ear, facing: 0 }), [q] = paths({ room: base, voice, ear, facing: 0 }); assert.ok(p.dist > q.dist && p.gain < q.gain * 0.7 && p.shelf < q.shelf - 2); assert.ok(p.dir[0] < 0 && -p.dir[2] / -p.dir[0] < 0.6);
});
test('nothing jumps as someone steps out from behind a corner', () => {
  const ear = { x: 9, y: 2, z: 1.6 }; let last = null, worst = 0; for (let y = 7.5; y > 0.4; y -= 0.01) { const l = paths({ room: ell, voice: { x: 2, y, z: 1.6 }, ear, facing: 0 }); if (last) worst = Math.max(worst, Math.abs(l[0].gain / last - 1)); last = l[0].gain; } assert.ok(worst < 0.12, `${worst}`);
});
test('people stay inside, whatever the shape', () => { for (const { shape } of Object.values(SHAPES)) { const room = { ...base, shape }; for (let x = -2; x < 13; x += 0.7) for (let y = -2; y < 11; y += 0.7) { const p = keepIn(room, { x, y }); assert.ok(inside(room, p.x, p.y), JSON.stringify([shape, x, y, p])); } } });
test('stages and rows lift the floor, and seats keep clear of the stage', () => {
  const room = { ...base, w: 16, d: 20, stage: { x: 0.2, y: 0.75, w: 0.6, d: 0.25, h: 1 }, seats: { x: 0.1, y: 0.05, w: 0.8, d: 0.6, rise: 0.2, full: 0 } }, s = seatsOf(room);
  near(groundAt(room, 8, 17.5), 1); near(groundAt(room, 0.5, 14.5), 0); assert.ok(s.length > 200); assert.ok(s.every(q => q.f === 0 && q.y < 14.7 && Math.abs(groundAt(room, q.x, q.y) - q.z) < 1e-6)); assert.ok(s.at(-1).row === 12 && s[0].y > s.at(-1).y);
  assert.ok(acoustics({ ...room, seats: { ...room.seats, full: 1 } }).rt[1] < acoustics(room).rt[1]);
});
test('speech is clearer close by, and in a room that soaks up sound', () => { const v = { x: 8, y: 18, z: 1.6 }, big = { ...base, w: 16, d: 20, h: 8 }; assert.ok(clarity(big, v, { x: 8, y: 16, z: 1.2 }) > clarity(big, v, { x: 8, y: 3, z: 1.2 }) + 2); assert.ok(clarity({ ...big, walls: 'curtain', ceiling: 'acoustic' }, v, { x: 8, y: 3, z: 1.2 }) > clarity(big, v, { x: 8, y: 3, z: 1.2 }) + 5); });
