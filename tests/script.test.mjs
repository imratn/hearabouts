import test from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../project.js';

const brief = s => s.lines.map(l => [l.who, l.text, l.note]);

test('names with colons, directions and narration', () => {
  const s = P.parseScript(`SCENE ONE\n\nThe door opens.\n\nAda: You're early. (looks up) I said eight.\nBen (softly): I know.\n\n[Ben walks to the piano.]\n\nADA: Don't touch it!`);
  assert.deepEqual(brief(s), [
    ['Narrator', 'The door opens.', ''], ['Ada', "You're early. I said eight.", 'looks up'],
    ['Ben', 'I know.', 'softly'], ['Ada', "Don't touch it!", 'Ben walks to the piano.']]);
});
test('names on their own line, as Project Gutenberg prints plays', () => {
  const s = P.parseScript(`ACT I\n\n_[A plain room. A bell\nrings.]_\n\nMAID.\n_[To her mistress, softly.]_ A guest, ma'am,\nand the doctor too.\n\nMRS. GREY.\nShow them in. _[Exit MAID.]_ Quickly!\n\n_[A door shuts.]_\n\nMAID.\nYes.`);
  assert.deepEqual(brief(s), [
    ['Maid', "A guest, ma'am, and the doctor too.", 'A plain room. A bell rings. · To her mistress, softly.'],
    ['Mrs. Grey', 'Show them in. Quickly!', 'Exit MAID.'], ['Maid', 'Yes.', 'A door shuts.']]);
  assert.deepEqual(s.cast, ['Maid', 'Mrs. Grey']);
});
test('names followed by a full stop on the same line', () => {
  assert.deepEqual(brief(P.parseScript('NORA. Come here.\nHELMER. Not now. I am busy.')), [['Nora', 'Come here.', ''], ['Helmer', 'Not now. I am busy.', '']]);
});
test('ordinary prose is not mistaken for a character', () => {
  const s = P.parseScript('He stopped. One thing was clear: she had gone.\n\nNo. It was over.');
  assert.deepEqual(s.cast, ['Narrator']); assert.equal(s.lines.length, 2);
  assert.equal(P.parseScript('Just prose.', { narrator: false }).lines.length, 0);
});
test('works outside English', () => {
  assert.deepEqual(P.parseScript('ÉMILE : Où es-tu ?\nНина: Здесь.\nMama: Karibu.').cast, ['Émile', 'Нина', 'Mama']);
});

const take = (p, i, len) => { const c = { id: P.uid(), sound: 's', start: 0, in: 0, out: len, gain: 1, fadeIn: 0, fadeOut: 0 }; P.placeLine(p, i, c, 0.5); return c; };
const starts = p => p.script.lines.map(l => { const c = p.tracks.flatMap(t => t.clips).find(x => x.id === l.clip); return c ? +c.start.toFixed(2) : null; });
const four = () => P.storyFromScript(P.parseScript('A: one\nB: two\nA: three\nB: four')).scenes[0];

test('takes land in script order however they are recorded', () => {
  const p = four(); take(p, 0, 2); take(p, 2, 2); assert.deepEqual(starts(p), [0.3, null, 2.8, null]);
  take(p, 1, 3); assert.deepEqual(starts(p), [0.3, 2.8, 6.3, null]);
  take(p, 3, 1); assert.deepEqual(starts(p), [0.3, 2.8, 6.3, 8.8]);
});
test('a line recorded before everything pushes the rest along', () => {
  const p = four(); take(p, 1, 2); take(p, 0, 1); assert.deepEqual(starts(p), [0.3, 1.8, null, null]);
});
test('re-recording replaces the take and moves later lines and movement', () => {
  const p = four(); [2, 2, 2, 2].forEach((n, i) => take(p, i, n));
  p.tracks[0].keys = [{ t: 1, x: 1, y: 1, f: 0 }, { t: 6, x: 2, y: 2, f: 0 }];
  take(p, 1, 3);
  assert.deepEqual(starts(p), [0.3, 2.8, 6.3, 8.8]); assert.deepEqual(p.tracks[0].keys.map(k => k.t), [1, 7]);
  assert.equal(p.tracks.flatMap(t => t.clips).length, 4);
});
test('a script survives saving and reopening', () => {
  const story = P.storyFromScript(P.parseScript('A: one\nB: two\nA: three\nB: four')); take(story.scenes[0], 1, 2); const q = P.clean(JSON.parse(JSON.stringify(story)), new Map([['s', 9]])).scenes[0];
  assert.equal(q.script.lines.length, 4); assert.deepEqual(starts(q), [null, 0.3, null, null]);
  assert.equal(q.tracks.find(t => t.id === q.script.lines[1].track).name, 'B');
});
