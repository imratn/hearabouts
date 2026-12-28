import test from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../project.js';

const clip = { id: 'a', sound: 's', start: 2, in: 1, out: 5, gain: 1, fadeIn: 0.5, fadeOut: 0.5 };

test('movement holds at the ends and moves evenly between', () => {
  const w = { x: 0, y: 0, f: 0, keys: [{ t: 1, x: 0, y: 0, f: 350 }, { t: 3, x: 4, y: 2, f: 10 }] };
  assert.equal(P.poseAt(w, 0).x, 0); assert.equal(P.poseAt(w, 9).x, 4);
  const m = P.poseAt(w, 2); assert.equal(m.x, 2); assert.equal(m.y, 1); assert.equal(m.f, 0); // turns the short way
});
test('a steady straight walk simplifies to two points', () => {
  const walk = Array.from({ length: 50 }, (_, i) => ({ t: i / 10, x: i / 10, y: 0, f: 0 }));
  assert.equal(P.simplify(walk).length, 2);
});
test('a pause in a straight walk is kept', () => {
  const walk = Array.from({ length: 60 }, (_, i) => ({ t: i / 10, x: Math.min(i, 20) / 10 + Math.max(0, i - 40) / 10, y: 0, f: 0 }));
  const s = P.simplify(walk), w = { keys: s };
  for (const k of walk) assert.ok(Math.abs(P.poseAt(w, k.t).x - k.x) < 0.09);
  assert.ok(s.length <= 6);
});
test('a new take replaces only its own time span', () => {
  const old = [0, 1, 2, 3, 4].map(t => ({ t, x: 0, y: 0, f: 0 }));
  const out = P.mergeTake(old, [{ t: 1.5, x: 5, y: 5, f: 0 }, { t: 3.2, x: 6, y: 5, f: 0 }]);
  assert.deepEqual(out.map(k => k.t), [0, 1, 1.5, 3.2, 4]);
});
test('splitting then joining lengths loses nothing', () => {
  const [a, b] = P.splitClip(clip, 3.5);
  assert.equal(P.clipEnd(a), b.start); assert.equal(P.clipLength(a) + P.clipLength(b), 4); assert.equal(a.out, b.in);
  assert.equal(P.splitClip(clip, 1), null);
});
test('trimming stays inside the sound', () => {
  assert.equal(P.trimClip(clip, 'start', 0, 6).in, 0);
  assert.equal(P.trimClip(clip, 'end', 99, 6).out, 6);
  assert.ok(P.clipLength(P.trimClip(clip, 'start', 99, 6)) > 0);
});
test('audio survives a save and reopen', () => {
  const x = Float32Array.from({ length: 1000 }, (_, i) => Math.sin(i / 9) * 0.7), y = P.fromBase64(P.toBase64(x));
  assert.ok(x.every((v, i) => Math.abs(v - y[i]) < 1e-4));
});
test('hostile project files are cleaned', () => {
  const bad = { format: 'hearabouts', name: 5, room: { w: 1e9, walls: 'constructor' }, ear: null, tracks: [{ name: '<img>', color: 'x"', clips: [{ sound: 's', in: -5, out: 1e9 }, { sound: 'nope' }], keys: [{ t: NaN }, { t: 1, x: 'a' }] }] };
  const p = P.clean(bad, new Map([['s', 3]]));
  const [s] = p.scenes;
  assert.equal(s.room.w, 40); assert.equal(s.room.walls, 'plaster'); assert.equal(s.tracks[0].color, 0);
  assert.equal(s.tracks[0].clips.length, 1); assert.equal(s.tracks[0].clips[0].out, 3); assert.equal(s.tracks[0].keys.length, 1);
  assert.doesNotThrow(() => P.clean({ format: 'hearabouts', cast: [null, { id: {} }], scenes: [null, { tracks: [{ id: 'x' }, 5], script: { lines: [{}] }, room: 3 }] }, new Map()));
  assert.throws(() => P.clean({}, new Map()));
  assert.equal(P.clean({ format: 'voice-studio', tracks: [] }, new Map()).format, 'hearabouts');
});

test('recording problems are told apart', () => {
  const speech = decay => { // bursts of noise that die away at a given rate
    const x = new Float32Array(48000 * 4); let s = 1;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647) * 2 - 1;
    for (let i = 0; i < x.length; i++) { const t = (i / 48000) % 0.8; x[i] = rnd() * 0.5 * (t < 0.3 ? 1 : 10 ** ((-3 * (t - 0.3)) / decay)); }
    return x;
  };
  assert.deepEqual(P.analyse(speech(0.15)).problems, []);
  assert.ok(P.analyse(speech(1)).problems.includes('echo'));
  assert.ok(P.analyse(speech(0.15).map(v => Math.max(-1, Math.min(1, v * 5)))).problems.includes('clipping'));
  assert.ok(P.analyse(speech(0.15).map(v => v * 0.01)).problems.includes('quiet'));
  assert.ok(P.analyse(new Float32Array(48000)).problems.includes('silent'));
});
