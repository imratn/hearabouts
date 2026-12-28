import test from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../project.js';

// Laid out as Project Gutenberg prints plays, with a contents list and a cast list first.
const PLAY = `*** START OF THE PROJECT GUTENBERG EBOOK A PLAY ***

A Play

Contents

ACT I.
ACT II.

DRAMATIS PERSONAE

Grey, a lawyer.
Mrs Grey, his wife.

ACT I

_[SCENE.--A room furnished simply. A door leads to the hall.]_

MRS GREY.
Hide it well. _[To the PORTER.]_ How much?

PORTER.
Sixpence.

MRS GREY.
Keep the change. _[The PORTER thanks her, and goes out.]_

GREY.
_[calls out from his room]_. Is that you?

MRS GREY.
Come here.

_[Enter MAID.]_

MAID.
A lady to see you.

_[GREY goes into his room. The MAID ushers in MRS LAKE.]_

MRS LAKE.
How do you do?

MRS GREY.
Well!

ACT II

_[THE SAME SCENE.--The next day.]_

MAID.
Nobody yet.

ACT III

_[A garden at night.]_

GREY.
Quiet.

*** END OF THE PROJECT GUTENBERG EBOOK A PLAY ***
Licence text.`;
const story = () => P.storyFromScript(P.parseScript(PLAY));
const take = (scene, i, len = 2) => { const c = { id: P.uid(), sound: 's', start: 0, in: 0, out: len, gain: 1, fadeIn: 0, fadeOut: 0 }; P.placeLine(scene, i, c, 0.5); return c; };
const inside = (s, scene, t) => { const when = P.presence(scene); return scene.tracks.filter(p => when.get(p.id).some(r => t >= r.a && t < r.b)).map(p => p.name).sort(); };

test('acts become scenes, and front matter is left out', () => {
  const p = P.parseScript(PLAY);
  assert.deepEqual(p.scenes.map(s => [s.name, s.lines.length]), [['Act I', 8], ['Act II', 1], ['Act III', 1]]);
  assert.deepEqual(p.cast, ['Mrs Grey', 'Porter', 'Grey', 'Maid', 'Mrs Lake']); assert.ok(p.skipped > 0);
});
test('scenes inside acts keep both names', () => {
  const p = P.parseScript('ACT ONE\nSCENE 1\n\nA: hi\n\nSCENE 2\n\nB: ho\n\nACT TWO\nSCENE 1\n\nA: hey');
  assert.deepEqual(p.scenes.map(s => s.name), ['Act One, Scene 1', 'Act One, Scene 2', 'Act Two, Scene 1']);
});
test('prose that starts with a heading word does not break a scene', () => {
  assert.equal(P.parseScript('A: hi\n\nPart of me wanted to stay.\n\nScene stealing was his habit.').scenes.length, 1);
});
test('rooms follow the description, and the same scene keeps its room', () => {
  assert.deepEqual(story().scenes.map(s => s.preset), ['living', 'living', 'outdoors']);
});
test('directions say who comes and goes', () => {
  const cast = ['Nora', 'Helmer', 'Maid', 'Mrs Linde'];
  assert.deepEqual(P.comings('Enter NORA, humming a tune', cast), { in: ['Nora'], out: [] });
  assert.deepEqual(P.comings('HELMER goes into his room. The MAID ushers in Mrs Linde', cast), { in: ['Maid', 'Mrs Linde'], out: ['Helmer'] });
  assert.deepEqual(P.comings('shuts the door and goes out', cast, 'Nora'), { in: [], out: ['Nora'] });
  assert.deepEqual(P.comings('NORA leaves the letter on the table', cast), { in: [], out: [] });
});
test('only the people a scene needs are in the room', () => {
  const s = story(), a = s.scenes[0];
  assert.deepEqual(inside(s, a, 0), ['Mrs Grey', ], 'before recording, whoever opens the scene');
  for (let i = 0; i < 8; i++) take(a, i); // each line lasts 2 s with a 0.5 s pause, from 0.3 s
  assert.deepEqual(inside(s, a, 3.5), ['Mrs Grey', 'Porter']);
  assert.deepEqual(inside(s, a, 8.5), ['Grey', 'Mrs Grey']);
  assert.deepEqual(inside(s, a, 13.5), ['Maid', 'Mrs Grey', ].concat([]).concat(['Grey']).sort());
  assert.deepEqual(inside(s, a, 16), ['Maid', 'Mrs Grey', 'Mrs Lake']);
  assert.ok(!inside(s, a, 16).includes('Porter'));
});
test('people who meet do not share a spot', () => {
  const cast = Array.from({ length: 11 }, (_, i) => `P${String.fromCharCode(65 + i)}Q`), s = P.storyFromScript(P.parseScript([...cast, ...cast].map(c => `${c}: hi`).join('\n'))).scenes[0];
  for (const a of s.tracks) for (const b of s.tracks) if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 0.9, `${a.name} and ${b.name}`);
});
test('a cast far beyond sixteen works', () => {
  const s = P.storyFromScript(P.parseScript(Array.from({ length: 60 }, (_, i) => `GUEST ${i + 1}: hi`).join('\n')));
  assert.equal(s.cast.length, 60); assert.equal(s.scenes[0].tracks.length, 60);
});
test('arrivals and departures can be set by hand and move with later takes', () => {
  const s = story(), a = s.scenes[0], lake = a.tracks.find(t => t.name === 'Mrs Lake'); for (let i = 0; i < 8; i++) take(a, i);
  P.arrive(a, lake, 4); assert.ok(inside(s, a, 4.1).includes('Mrs Lake')); assert.ok(P.depart(a, lake, 6)); assert.ok(!inside(s, a, 7).includes('Mrs Lake'));
  assert.equal(P.depart(a, lake, 9), false); take(a, 0, 5); assert.equal(+lake.here[0].a.toFixed(2), 7);
});
test('renaming someone renames them in every scene, and files store the name once', () => {
  const s = story(); s.scenes[0].tracks.find(t => t.name === 'Maid').name = 'Helene';
  assert.ok(s.scenes[1].tracks.some(t => t.name === 'Helene')); assert.equal(JSON.stringify(s).split('Helene').length, 2);
});
test('splitting and joining returns the same scene', () => {
  const s = story(), a = s.scenes[0]; for (let i = 0; i < 8; i++) take(a, i);
  const starts = () => s.scenes[0].tracks.flatMap(t => t.clips.map(c => +c.start.toFixed(1))).sort((x, y) => x - y), was = starts(), who = [3.5, 8.5, 16].map(t => inside(s, a, t));
  assert.ok(P.splitScene(s, 0, { line: 3 })); assert.equal(s.scenes.length, 4);
  assert.equal(s.scenes[0].script.lines.length, 3); assert.equal(s.scenes[1].script.lines.length, 5); assert.ok(!s.scenes[1].tracks.some(t => t.name === 'Porter'));
  assert.ok(P.joinScene(s, 0, 0.45)); assert.deepEqual(starts(), was); assert.deepEqual([3.5, 8.5, 16].map(t => inside(s, s.scenes[0], t)), who);
});
test('splitting before anything is recorded goes by lines', () => {
  const s = story(); assert.ok(P.splitScene(s, 0, { line: 2 })); assert.deepEqual(s.scenes.slice(0, 2).map(x => x.script.lines.length), [2, 6]); assert.equal(P.splitScene(s, 0, { line: 0 }), false);
});
test('splitting mid-clip and mid-walk keeps both halves', () => {
  const s = P.newStory(), a = s.scenes[0], p = a.tracks[0]; p.clips.push({ id: 'c', sound: 's', start: 1, in: 0, out: 6, gain: 1, fadeIn: 0, fadeOut: 0 }); p.keys = [{ t: 0, x: 1, y: 1, f: 0 }, { t: 8, x: 5, y: 1, f: 0 }];
  assert.ok(P.splitScene(s, 0, { t: 4 })); const q = s.scenes[1].tracks[0];
  assert.equal(P.clipLength(p.clips[0]) + P.clipLength(q.clips[0]), 6); assert.equal(q.clips[0].start, 0); assert.equal(P.poseAt(q, 0).x, 3); assert.equal(P.poseAt(q, 2).x, 4);
});
test('a story survives saving, and older projects open as one scene', () => {
  const s = story(); for (let i = 0; i < 8; i++) take(s.scenes[0], i); const q = P.clean(JSON.parse(JSON.stringify(s)), new Map([['s', 9]]));
  assert.deepEqual(q.scenes.map(x => x.name), ['Act I', 'Act II', 'Act III']); assert.deepEqual(inside(q, q.scenes[0], 16), inside(s, s.scenes[0], 16));
  const old = P.clean({ format: 'voice-studio', name: 'Old', tracks: [{ id: 'a', name: 'Ada', color: 3, clips: [{ id: 'c', sound: 's', start: 1, in: 0, out: 2 }] }], room: { w: 9 }, script: { lines: [{ id: 'l', track: 'a', text: 'Hi', clip: 'c' }] } }, new Map([['s', 9]]));
  assert.equal(old.scenes.length, 1); assert.equal(old.scenes[0].tracks[0].name, 'Ada'); assert.equal(old.scenes[0].room.w, 9); assert.ok(P.lineDone(old.scenes[0], old.scenes[0].script.lines[0]));
  assert.equal(P.presence(old.scenes[0]).get(old.cast[0].id)[0].b, Infinity);
});
