import test from 'node:test';
import assert from 'node:assert/strict';
import { doorAt, doorVoices, moveDoor, restRoom, roomAt } from '../rooms.js';
import { paths } from '../engine.js';
import * as M from '../project.js';

const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`), house = () => M.roomOf('house');
test('a door swings when it is told to, and never jumps', () => {
  const s = { open: 1, moves: [{ t: 5, open: 0 }, { t: 5.3, open: 1 }, { t: 9, open: 0.3 }] }; near(doorAt(s, 0), 1); near(doorAt(s, 20), 0.3); let last = 1; for (let t = 4; t < 11; t += 0.01) { const v = doorAt(s, t); assert.ok(Math.abs(v - last) < 0.03, `${t}`); last = v; } assert.ok(doorAt(s, 5.3) < 0.8);
});
test('shutting a door quietens the next room, a little at a time', () => {
  const r = moveDoor(house(), 0, 3, 0), at = t => paths({ room: roomAt(r, t), voice: { x: 9, y: 2.5, z: 1.6 }, ear: { x: 3, y: 3, z: 1.6 }, facing: 0 }), loud = t => 10 * Math.log10(at(t).reduce((n, p) => n + p.gain ** 2, 0)); assert.ok(loud(1) - loud(5) > 12); assert.equal(at(1)[0].dist, at(5)[0].dist);
  assert.equal(roomAt(r, 1), roomAt(r, 2)); assert.equal(restRoom(house()).splits.length, 2); const plain = M.roomOf('living'); assert.equal(roomAt(plain, 4), plain); const [d] = doorVoices(r); assert.deepEqual(d.clips.map(c => [c.sound, c.start]), [['door:shut', 3]]);
});
test('directions about doors', () => {
  for (const [t, want] of [['NORA shuts the door', 0], ['She closes the door softly', 0], ['slams the kitchen door', 0], ['opens the door of the study', 1], ['opens the door a little', 0.3], ['The door opens', 1], ['The door is slowly closed', 0], ['goes to the window and opens the door', 1], ['goes to the door and shuts it', 0], ['opens the parcel by the door', null], ['stands at the door', null], ['The door is open', null], ['listens at her husband’s door', null], ['shuts her eyes', null], ['walks through the open door', null]]) assert.equal(M.readDoor(t), want, t);
  assert.equal(M.readCue('shuts the door', ['Ada'], 'Ada').kind, 'door'); const r = M.readCue('Goes to the door and shuts it', ['Ada'], 'Ada'); assert.deepEqual([r.kind, r.place, r.door], ['place', 'door', 0]);
});
test('door moves survive saving, splitting and joining', () => {
  const st = M.newStory(), sc = st.scenes[0]; sc.room = moveDoor(moveDoor(house(), 0, 3, 0), 0, 8, 1); sc.tracks[0].clips = [0, 6].map(start => ({ id: M.uid(), sound: 's', start, in: 0, out: 4, gain: 1, fadeIn: 0, fadeOut: 0 }));
  const back = M.clean(JSON.parse(JSON.stringify(st)), new Map([['s', 4]])); assert.deepEqual(back.scenes[0].room.splits[0].moves, [{ t: 3, open: 0 }, { t: 8, open: 1 }]);
  assert.ok(M.splitScene(st, 0, { t: 5 })); const [a, b] = st.scenes; assert.deepEqual(a.room.splits[0].moves, [{ t: 3, open: 0 }]); assert.equal(b.room.splits[0].open, 0); assert.deepEqual(b.room.splits[0].moves, [{ t: 3, open: 1 }]); M.joinScene(st, 0, 0.6); assert.equal(st.scenes[0].room.splits[0].moves.length, 2);
});
