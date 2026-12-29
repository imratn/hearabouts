import test from 'node:test';
import assert from 'node:assert/strict';
import { SHAPES, cellAt, cellsOf, clear, geo, keepIn, route, sharesAt } from '../rooms.js';
import { acoustics, clarity, echoes, paths } from '../engine.js';

const mat = { walls: 'plaster', floor: 'wood', ceiling: 'plaster', furnish: 0.5 }, bath = { name: 'Bathroom', walls: 'tile', floor: 'tile', ceiling: 'plaster', furnish: 0.1 };
const house = (open = 1, more = {}) => ({ open: false, w: 10, d: 6, h: 2.6, ...mat, splits: [{ x: 0.6, y: 0.5, a: 90, at: 0.2, wide: 0.9, open, ...bath }], ...more }), ear = { x: 2, y: 4, z: 1.6 }, voice = { x: 8, y: 4, z: 1.6 }, at = (r, v = voice) => paths({ room: r, voice: v, ear, facing: 0 });
const total = l => 10 * Math.log10(l.reduce((n, p) => n + p.gain ** 2, 0));

test('a wall makes two rooms that fill the floor, each with its own echo', () => {
  const r = house(), c = cellsOf(r); assert.equal(c.length, 2); assert.ok(Math.abs(c[0].area + c[1].area - 60) < 1e-6); assert.equal(cellAt(r, 2, 3), 0); assert.equal(cellAt(r, 8, 3), 1); assert.ok(acoustics(house(0), 1).rt[1] > acoustics(house(0), 0).rt[1] * 1.5); assert.ok(acoustics(house(1), 1).rt[1] < acoustics(house(0), 1).rt[1]);
});
test('walls can meet other walls, in any shape, and never leave a gap', () => {
  for (const { shape } of Object.values(SHAPES)) for (let a = 0; a < 180; a += 17) { const r = house(1, { shape, splits: [{ x: 0.5, y: 0.5, a, at: 0.5, wide: 0.9, open: 1, ...bath }, { x: 0.3, y: 0.62, a: a + 80, at: 0.5, wide: 0.9, open: 1, ...bath }] }), g = geo(r), sum = g.cells.reduce((n, c) => n + c.area, 0); assert.ok(Math.abs(sum - g.area) < 1e-6); assert.ok(g.cells.length > 1, `${a}`); for (const c of g.cells) assert.equal(cellAt(r, ...c.mid), c.k); }
});
test('people go through the door, not the wall', () => {
  const r = house(), way = route(r, ear, voice, 0.45), door = geo(r).chords[0]; assert.equal(clear(r, ear, voice), false); assert.ok(way.length >= 3); way.slice(1).forEach((p, i) => assert.ok(clear(r, way[i], p))); assert.ok(way.some(p => Math.hypot(p.x - door.c[0], p.y - door.c[1]) < 0.5));
  const k = keepIn(r, { x: 6.02, y: 4 }, 0.3); assert.ok(Math.abs(k.x - 6) >= 0.299); assert.deepEqual(keepIn(r, { x: door.c[0], y: door.c[1] }, 0.2), { x: door.c[0], y: door.c[1] });
});
test('a voice next door is quieter, duller, and comes from the doorway', () => {
  const same = at({ ...house(), splits: null }), open = at(house(1)), shut = at(house(0)); assert.ok(total(open) < total(same) - 3); assert.ok(total(shut) < total(open) - 12); assert.ok(shut[0].shelf < open[0].shelf - 5); const door = geo(house()).chords[0]; assert.ok(Math.sign(open[0].dir[0]) === Math.sign(door.c[0] - ear.x)); assert.ok(-open[0].dir[2] < -0.3); // the door is lower on the plan than you
  assert.ok(clarity(house(), voice, { x: 7, y: 4, z: 1.6 }) > clarity(house(), voice, ear));
});
test('walking through the door is smooth', () => {
  const r = house(1), y = geo(r).chords[0].c[1]; let last = null; for (let x = 3; x < 9; x += 0.02) { const s = sharesAt(r, x, y); assert.ok(Math.abs(s.reduce((a, b) => a + b, 0) - 1) < 1e-9); const v = at(r, { x, y, z: 1.6 }), m = echoes({ room: r, ear: { x, y } }).map(e => Math.hypot(e.near, e.far)), now = [...s, v[0].gain * 5, ...m]; if (last) now.forEach((q, i) => assert.ok(Math.abs(q - last[i]) < 0.08, `${x.toFixed(2)} ${i} ${last[i]} ${q}`)); last = now; }
});
test('through two doors is quieter than through one', () => { const two = house(1, { splits: [...house().splits, { x: 0.8, y: 0.5, a: 90, at: 0.8, wide: 0.9, open: 1, ...mat, name: 'Shed' }] }); assert.equal(cellsOf(two).length, 3); const e = echoes({ room: two, ear }); assert.ok(e[1].far > e[2].far && e[2].far > 0); assert.ok(total(at(two, { x: 9, y: 2, z: 1.6 })) < total(at(two, { x: 7, y: 2, z: 1.6 }))); });
