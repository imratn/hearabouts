import test from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../project.js';
import * as X from '../match.js';

const SCRIPT = `ACT I

[A small shop. Enter ADA, carrying a lamp.]

ADA.
Good morning to you all. [To the CLERK.] Is it open?

CLERK.
It is, madam.

MRS ADAMS.
[calls from the stairs]. Who is there?

ADA.
Only me. [Goes up to MRS ADAMS and takes her hand.] How cold you are!

MRS ADAMS.
Yes.

ADA.
[moving towards the stove] Come and sit by the fire, then.

CLERK.
Yes.

ADA.
We shall stay until the evening.`;
const story = o => P.storyFromScript(P.parseScript(SCRIPT, o));
const text = (s, m) => s.scenes.flatMap(x => x.script.lines).map(l => (m.lines.get(l.id)?.files || []).map(p => p.split('/').pop().replace('.mp3', '')).join('+'));
const go = (files, o = {}, opt) => { const s = story(opt); return [s, X.matchFiles(files.map(f => `${f}.mp3`), s.scenes, o)]; };

test('numbered turns named after the character', () => {
  const [s, m] = go(['turns/turn_1_ada', 'turns/turn_2_clerk', 'turns/turn_3_mrs_adams', 'turns/turn_4_ada', 'turns/turn_5_mrs_adams', 'turns/turn_6_ada', 'turns/turn_7_clerk', 'turns/turn_8_ada']);
  assert.deepEqual(text(s, m), ['turn_1_ada', 'turn_2_clerk', 'turn_3_mrs_adams', 'turn_4_ada', 'turn_5_mrs_adams', 'turn_6_ada', 'turn_7_clerk', 'turn_8_ada']); assert.equal(m.unused.length, 0);
});
test('a missing recording leaves its own line empty, not the rest', () => {
  const [s, m] = go(['1_ada', '3_mrs_adams', '4_ada', '5_mrs_adams', '6_ada', '7_clerk', '8_ada']);
  assert.deepEqual(text(s, m), ['1_ada', '', '3_mrs_adams', '4_ada', '5_mrs_adams', '6_ada', '7_clerk', '8_ada']);
});
test('cut clips named by their words, with names and directions among them', () => {
  const [s, m] = go(['001__A_small_shop__Enter_ADA', '002__ADA_', '003__Good_morning_to_you_al', '004____To_the_CLERK___', '005__Is_it_open_', '006__CLERK_', '007__It_is__madam_', '008__MRS_ADAMS_', '009____calls_from_the_stair', '010__Who_is_there_', '011__ADA_ (1)', '012__Only_me_', '013____Goes_up_to_MRS_ADAMS', '014__How_cold_you_are_', '015__MRS_ADAMS_ (1)', '016__Yes_', '017__ADA_ (2)', '018____moving_towards_the_st', '019__Come_and_sit_by_the_fir', '020__CLERK_ (1)', '021__Yes_ (1)']);
  assert.deepEqual(text(s, m), ['003__Good_morning_to_you_al+005__Is_it_open_', '007__It_is__madam_', '010__Who_is_there_', '012__Only_me_+014__How_cold_you_are_', '016__Yes_', '019__Come_and_sit_by_the_fir', '021__Yes_ (1)', '']);
  assert.equal(m.unused.filter(u => u.why === 'direction').length, 5);
});
test('a folder per character, each numbered from one', () => {
  const [s, m] = go(['Ada/1', 'Ada/2', 'Ada/3', 'Ada/4', 'Clerk/1', 'Clerk/2', 'Mrs Adams/1', 'Mrs Adams/2'].map(f => `play/${f}`));
  assert.ok(m.apart); assert.deepEqual(text(s, m), ['1', '1', '1', '2', '2', '3', '2', '4']);
});
test('nothing but numbers follows the order', () => {
  const [s, m] = go(['01', '02', '03', '04', '05', '06', '07', '08'], { seconds: new Map(Array.from({ length: 8 }, (_, i) => [`0${i + 1}.mp3`, 2 + (i % 3)])) });
  assert.deepEqual(text(s, m), ['01', '02', '03', '04', '05', '06', '07', '08']);
});
test('fixing one match moves the others around it', () => {
  const files = ['01', '02', '03'], s = story(), ids = s.scenes[0].script.lines.map(l => l.id);
  const m = X.matchFiles(files.map(f => `${f}.mp3`), s.scenes, { pins: new Map([['02.mp3', ids[4]]]) }); assert.deepEqual(text(s, m).slice(4, 6), ['02', '03']);
  const n = X.matchFiles(files.map(f => `${f}.mp3`), s.scenes, { pins: new Map([['01.mp3', null]]) }); assert.deepEqual(text(s, n).slice(0, 2), ['02', '03']);
});
test('manifests in CSV and JSON name the speaker, the words and the role', () => {
  const csv = '\uFEFFfile,speaker_name,text\n"audio/a.mp3",Mrs Adams,"Who is there?"\naudio/b.mp3,Ada,"Come and sit by the ""fire"", then"\n', json = JSON.stringify({ clips: [{ path: 'x/c.mp3', content_role: 'title_or_heading' }] });
  const files = ['z/a.mp3', 'z/b.mp3', 'z/c.mp3'], facts = X.readManifests([...X.tablesIn('m.csv', csv), ...X.tablesIn('m.json', json)], files); assert.equal(facts.size, 3);
  const s = story(), m = X.matchFiles(files, s.scenes, { facts }); assert.deepEqual(text(s, m), ['', '', 'a', '', '', 'b', '', '']); assert.equal(m.unused[0].why, 'heading');
  assert.deepEqual(X.tablesIn('m.json', '{broken'), []);
});
test('Mrs Adams is not mistaken for Adams, nor Ada for Mrs Adams', () => {
  assert.ok(X.sameName('Torvald Helmer', 'Helmer')); assert.ok(!X.sameName('Ada', 'Mrs Adams')); assert.ok(!X.sameName('Mrs Grey', 'Grey')); assert.ok(X.sameName('mrs_grey', 'Mrs. Grey'));
});
test('directions read aloud become narrator lines that take the direction clips', () => {
  const s = story({ aloud: true }), lines = s.scenes[0].script.lines, who = id => s.cast.find(c => c.id === id).name;
  assert.deepEqual(lines.slice(0, 4).map(l => [who(l.track), l.text]), [['Narrator', 'A small shop. Enter ADA, carrying a lamp.'], ['Ada', 'Good morning to you all.'], ['Narrator', 'To the CLERK.'], ['Ada', 'Is it open?']]);
  const files = ['1__A_small_shop__Enter_A.mp3', '2__Good_morning_to_you.mp3', '3__To_the_CLERK.mp3', '4__Is_it_open.mp3'], facts = new Map([[files[0], { role: 'stage_direction' }], [files[2], { role: 'stage_direction', who: 'Ada' }]]);
  assert.deepEqual(text(s, X.matchFiles(files, s.scenes, { facts })).slice(0, 4), files.map(f => f.replace('.mp3', '')));
});
test('directions become movement: who, and towards whom or what', () => {
  const cast = ['Ada', 'Clerk', 'Mrs Adams'], q = (t, by, partner) => { const { who, kind, target, place } = P.readCue(t, cast, by, partner); return [who, kind, target || place || '']; };
  assert.deepEqual(q('moves closer to CLERK', 'Ada'), ['Ada', 'person', 'Clerk']);
  assert.deepEqual(q('Goes up to her and takes her playfully by the ear.', 'Clerk', 'Ada'), ['Clerk', 'person', 'Ada']);
  assert.deepEqual(q('following her', 'Clerk', 'Ada'), ['Clerk', 'person', 'Ada']);
  assert.deepEqual(q('moving towards the stove', 'Ada'), ['Ada', 'place', 'stove']);
  assert.deepEqual(q("goes cautiously to her husband's door and listens", 'Ada', 'Clerk').slice(0, 2), ['Ada', 'place']);
  assert.deepEqual(q('CLERK goes out', 'Ada'), ['Clerk', 'leaves', '']); assert.equal(q('Enter ADA', null)[1], 'arrives');
  for (const t of ['smiling', 'takes out her purse', 'in a gentle voice', 'wagging his finger at her']) assert.equal(q(t, 'Ada', 'Clerk')[1], 'note', t);
});
test('cues have a time once their line has a recording, even mid-speech', () => {
  const s = story(), a = s.scenes[0]; assert.ok(P.cueList(a).every(c => c.t === null));
  a.script.lines.forEach((_, i) => P.placeLine(a, i, { id: P.uid(), sound: 's', start: 0, in: 0, out: 4, gain: 1, fadeIn: 0, fadeOut: 0 }, 0.5));
  const c = P.cueList(a).find(x => /^Goes up/.test(x.cue.text)), start = 0.3 + 3 * 4.5; assert.ok(c.t > start && c.t < start + 4); assert.equal(c.kind, 'person');
});
test('walking somewhere, then adding an earlier walk, keeps both', () => {
  const w = { x: 0, y: 0, f: 0, keys: [] }; P.walkTo(w, 10, { x: 5, y: 0 }); P.walkTo(w, 2, { x: 0, y: 3 });
  assert.deepEqual([P.poseAt(w, 1).y, P.poseAt(w, 9).y, P.poseAt(w, 9).x, P.poseAt(w, 30).x], [0, 3, 0, 5]);
});
test('new recordings for a story that was made from recordings alone', () => {
  const said = X.linesFromFiles(['1_ada.mp3', '2_ben.mp3', '3_ada.mp3']), s = P.storyFromScript({ cast: ['Ada', 'Ben'], scenes: [{ name: 'S', setting: '', lines: said.map(l => ({ ...l, note: '', before: [], inside: '', cues: [] })) }] });
  const m = X.matchFiles(['new/1_ada_Good_morning.mp3', 'new/2_ben_Who_is_it.mp3', 'new/3_ada_Only_me.mp3'], s.scenes); assert.equal(m.lines.size, 3);
});
test('no script at all: the files say who speaks', () => {
  const l = X.linesFromFiles(['t/turn_2_ben.mp3', 't/turn_1_ada.mp3', 't/turn_3_ada.mp3', 't/turn_4_ben.mp3']); assert.deepEqual(l.map(x => x.who), ['Ada', 'Ben', 'Ada', 'Ben']);
  assert.deepEqual(X.linesFromFiles(['a/host/1.mp3', 'a/guest/2.mp3']).map(x => x.who), ['Host', 'Guest']); assert.deepEqual(X.linesFromFiles(['01_Welcome_back.mp3', '02_Today_we_talk.mp3']).map(x => [x.who, x.text]), [['Voice 1', 'Welcome back'], ['Voice 1', 'Today we talk']]);
});
test('cues survive saving, splitting and joining, and old scripts gain them', () => {
  const s = story(), n = s.scenes[0].script.cues.length, q = P.clean(JSON.parse(JSON.stringify(s)), new Map()); assert.equal(q.scenes[0].script.cues.length, n);
  P.splitScene(q, 0, { line: 4 }); assert.equal(q.scenes[0].script.cues.length + q.scenes[1].script.cues.length, n); P.joinScene(q, 0); assert.equal(q.scenes[0].script.cues.length, n);
  const old = JSON.parse(JSON.stringify(s)); delete old.scenes[0].script.cues; assert.ok(P.clean(old, new Map()).scenes[0].script.cues.length >= n - 1);
});
test('a place is whatever the direction names, not one of a list', () => {
  const cast = ['Ada', 'Clerk', 'Mrs Adams'], place = t => { const r = P.readCue(t, cast, 'Ada', 'Clerk'); return r.kind === 'place' ? r.place : r.kind; };
  for (const [t, want] of [['walks to the reactor', 'reactor'], ['goes over to the vending machine and kicks it', 'vending machine'], ['runs to the captain’s chair', 'captain’s chair'], ['creeps towards the mango tree slowly', 'mango tree'], ['goes to the airlock, humming', 'airlock'], ['walks to the landing', 'landing'], ['dances to the music', 'move'], ['jumps to her feet', 'move'], ['goes to the clerk', 'person'], ['laughs', 'note']]) assert.equal(place(t), want, t);
});
