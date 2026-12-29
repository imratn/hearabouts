import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../project.js';

test('captions show every word, in pieces that fit', () => {
  const long = 'Oh, do! dear Torben; please, please do! Then I will wrap it up in beautiful paper and hang it on the tree. Would that not be fun, and rather a surprise for everyone who comes to dinner this evening?', seen = [];
  for (let u = 0; u <= 1.0001; u += 0.005) { const c = M.captionAt(long, Math.min(1, u), 60); assert.ok(c.length <= 60, c); if (seen.at(-1) !== c) seen.push(c); }
  assert.equal(seen.join(' '), long); assert.equal(M.captionAt('Good.', 0.5), 'Good.'); assert.equal(M.captionAt('', 0.5), ''); assert.ok(M.captionAt('x'.repeat(300), 0.5, 60).length);
});
test('arriving and leaving one spot counts as one point', () => { const w = { keys: [[0, 1, 1], [2, 3, 3], [5, 3, 3], [7, 1, 2]].map(([t, x, y]) => ({ t, x, y, f: 0 })) }; assert.deepEqual(M.stopsOf(w).map(s => s.is), [[0], [1, 2], [3]]); });
test('two people who stop in the same place are moved apart', () => {
  const mk = keys => ({ x: 0, y: 0, z: 1.6, f: 0, keys: keys.map(([t, x, y]) => ({ t, x, y, f: 0 })) }), a = mk([[0, 1, 1], [2, 3, 3], [9, 3, 3], [11, 1, 1]]), b = mk([[0, 5, 5], [4, 3.1, 3], [8, 3.1, 3], [10, 5, 5]]);
  assert.ok(M.crowds([a, b]).length); assert.ok(M.moveApart([a, b])); assert.equal(M.crowds([a, b]).length, 0); const p = M.poseAt(a, 6), q = M.poseAt(b, 6); assert.ok(Math.hypot(p.x - q.x, p.y - q.y) > 0.6);
});
