// Spatial audio engine, Stage 1.
// Places mono voices in a room of any outline and renders them for headphones,
// using only the browser's own Web Audio nodes. Needs rooms.js beside it, and nothing else.
//
//   voice ─┬─ direct path ............ HRTF panner
//          ├─ 6 first wall bounces ... delay, wall loss, HRTF panner
//          ├─ 18 second bounces ...... delay, wall loss, plain stereo panner
//          └─ late reverb ............ convolver with a computed room tail
//
// Units are metres and degrees. x runs right, y runs up the map, z is height.
// A facing of 0 looks up the map; 90 looks right.

import { MAX_ROOMS, cellAt, clear, doorsOn, geo, route, seatsOf, settingsOf, sharesAt, wallsBetween } from './rooms.js';

export const SPEED = 343;

// Share of sound energy absorbed at 250 Hz, 1 kHz and 4 kHz.
// Typical textbook figures; real surfaces vary.
export const MATERIALS = {
  plaster:  { name: 'Painted plaster', a: [0.06, 0.04, 0.05] },
  brick:    { name: 'Bare brick', a: [0.03, 0.04, 0.07] },
  concrete: { name: 'Concrete', a: [0.01, 0.02, 0.03] },
  tile:     { name: 'Ceramic tile', a: [0.01, 0.01, 0.02] },
  glass:    { name: 'Glass', a: [0.25, 0.12, 0.04] },
  wood:     { name: 'Wood', a: [0.12, 0.08, 0.07] },
  carpet:   { name: 'Carpet', a: [0.06, 0.37, 0.65] },
  curtain:  { name: 'Heavy curtains', a: [0.35, 0.72, 0.65] },
  acoustic: { name: 'Acoustic panels', a: [0.5, 0.85, 0.8] },
  grass:    { name: 'Grass', a: [0.25, 0.65, 0.9] },
};

// Square metres of soaked-up sound per seat, same bands. Typical figures for lightly padded seats.
const SEAT_EMPTY = [0.1, 0.18, 0.22], SEAT_TAKEN = [0.3, 0.48, 0.5];
const AIR = [0.0003, 0.001, 0.006]; // energy lost to air per metre, same bands
const BASE = 0.5;                   // level of a voice heard from 1 m
const LONGEST = 8;                  // seconds of reverb kept, faded at the end
const NEAR = 0.3;                   // closer than this gets no louder

/** Every mirror image of the voice up to two bounces: 1 direct, 6 single, 18 double. */
const PATHS = (() => {
  const list = [];
  const r = [-1, 0, 1];
  for (const nx of r) for (const ny of r) for (const nz of r)
    for (let bits = 0; bits < 8; bits++) {
      const p = [bits & 1, (bits >> 1) & 1, (bits >> 2) & 1];
      const n = [nx, ny, nz];
      const hits = n.map((k, i) => [Math.abs(k - p[i]), Math.abs(k)]);
      const order = hits.flat().reduce((a, b) => a + b, 0);
      if (order <= 2) list.push({ n, p, hits, order });
    }
  return list.sort((a, b) => a.order - b.order);
})();

const DOOR = 2.1; // metres tall
/** Volume, surface, reverberation time per band and tail timing of a room, or of one of the rooms it is divided into. */
export function acoustics(whole, k = 0) {
  const g = geo(whole), many = g.cells.length > 1, cell = many ? g.cells.find(c => c.k === k) || g.cells[0] : g, room = many ? { ...whole, ...settingsOf(whole, cell.k) } : whole;
  const { h } = room, { area: floor, around } = cell, list = seatsOf(whole), seats = many ? list.filter(s => cellAt(whole, s.x, s.y) === cell.k).length : list.length, full = room.seats?.full || 0;
  const gone = many ? g.chords.reduce((n, c) => n + (c.sides.includes(cell.k) ? c.open * c.wide * Math.min(DOOR, h) : 0), 0) : 0; // what goes out of an open door does not come back
  const V = floor * h, walls = h * around, S = 2 * floor + walls;
  if (room.open) return { V, S, rt: [0, 0, 0], start: 0 };
  const rt = [0, 1, 2].map(b => {
    const soft = (room.furnish || 0) * 0.8 * floor * [0.3, 0.55, 0.6][b];
    const A = MATERIALS[room.walls].a[b] * walls + MATERIALS[room.floor].a[b] * floor
      + MATERIALS[room.ceiling].a[b] * floor + soft + gone + seats * (SEAT_EMPTY[b] * (1 - full) + SEAT_TAKEN[b] * full);
    const mean = Math.min(A / S, 0.95);
    return (0.161 * V) / (-S * Math.log(1 - mean) + 4 * AIR[b] * V); // Eyring
  });
  return { V, S, rt, start: (4 * V) / S / SPEED }; // start = mean time between bounces
}

/** How much sound is lost bending round corners, as energy at 1 kHz and 4 kHz. `extra` is the detour in metres. */
const bend = extra => [1000, 4000].map(f => 1 / Math.min(400, 1 + (40 * Math.max(0, extra) * f) / SPEED));
/** The share of sound energy a door lets by when open by `open` (0 to 1), at 1 kHz and 4 kHz. A shut one still leaks. */
const leak = open => [open + (1 - open) * 0.01, open + (1 - open) * 0.0016];
/** What gets through a dividing wall itself: very little, and hardly any of the high notes. */
const THROUGH = [10 ** -3.2, 10 ** -4.4];
const soft = v => { const u = Math.min(1, Math.max(0, v)); return u * u * (3 - 2 * u); };
/**
 * Paths in a room that is not a box. Each wall is a mirror, and a bounce counts only if it lands on the wall
 * with nothing in the way. Near a wall's end it fades, so bounces come and go without a jump as people move.
 */
function shapedPaths({ room, voice, ear, facing }) {
  const g = geo(room), walls = [...g.walls, ...g.inner], many = g.cells.length > 1, here = many ? settingsOf(room, cellAt(room, voice.x, voice.y)) : room, t = (facing * Math.PI) / 180, cos = Math.cos(t), sin = Math.sin(t), out = [], H = room.h;
  const wallAt = hit => MATERIALS[many ? settingsOf(room, cellAt(room, hit.x, hit.y)).walls : room.walls].a, F = MATERIALS[here.floor].a, C = MATERIALS[here.ceiling].a; let d0 = 0;
  const through = (...pts) => { const out = [1, 1]; if (many) for (let i = 1; i < pts.length; i++) for (const h of doorsOn(room, pts[i - 1], pts[i])) { const l = leak(h.open); out[0] *= l[0]; out[1] *= l[1]; } return out; };
  const heights = [{ k: '', z: voice.z, a: [], o: 0 }, { k: 'f', z: -voice.z, a: [F], o: 1, at: 0 }, { k: 'c', z: 2 * H - voice.z, a: [C], o: 1, at: H }, { k: 'fc', z: 2 * H + voice.z, a: [F, C], o: 2 }, { k: 'cf', z: voice.z - 2 * H, a: [C, F], o: 2 }];
  const add = (id, order, vx, vy, z, losses, weight, lost, pts) => {
    const vz = z - ear.z, dist = Math.hypot(vx, vy, vz), len = dist || 1; if (!out.length) d0 = dist;
    let mid = weight * weight * lost[0], high = weight * weight * lost[1]; for (const a of losses) { mid *= 1 - a[1]; high *= 1 - a[2]; }
    out.push({ id, order, dist, pts, dir: dist ? [(vx * cos - vy * sin) / len, vz / len, -(vx * sin + vy * cos) / len] : [0, 0, -1], gain: (BASE * Math.sqrt(mid)) / Math.max(dist, NEAR), shelf: (mid ? 10 * Math.log10(high / mid) : 0) - 0.05 * dist, delay: Math.max(0, (dist - d0) / SPEED) });
  };
  // Straight there, or round the corners if walls are in the way.
  const way = route(room, ear, voice), legs = way.slice(1).map((p, i) => Math.hypot(p.x - way[i].x, p.y - way[i].y)), flat = legs.reduce((a, b) => a + b, 0), doors = through(...way), lost = (way.length > 2 ? bend(flat - Math.hypot(voice.x - ear.x, voice.y - ear.y)) : [1, 1]).map((v, i) => v * doors[i]);
  const ux = (way[1].x - ear.x) / (legs[0] || 1), uy = (way[1].y - ear.y) / (legs[0] || 1); let gone = 0; const along = way.map((p, i) => { gone += i ? legs[i - 1] : 0; return [p.x, p.y, ear.z + (voice.z - ear.z) * (flat ? gone / flat : 0)]; });
  for (const h of heights) {
    let pts = h.o ? null : along; if (h.o === 1 && way.length === 2) { const p = Math.abs(ear.z - h.at), q = Math.abs(voice.z - h.at), u = p / (p + q || 1); pts = [along[0], [ear.x + (voice.x - ear.x) * u, ear.y + (voice.y - ear.y) * u, h.at], along[1]]; }
    add(`d${h.k}`, h.o, ux * flat, uy * flat, h.z, h.a, 1, lost, pts);
  }
  if (many && way.length > 2) { const n = wallsBetween(room, ear, voice); if (n) { const d = through(ear, voice); add('t', 1, voice.x - ear.x, voice.y - ear.y, voice.z, [], 1, THROUGH.map((v, i) => v ** n * d[i]), null); } }
  const over = (s, x, y) => (x - s.a[0]) * s.n[0] + (y - s.a[1]) * s.n[1], flip = (s, p) => { const k = 2 * over(s, p.x, p.y); return { x: p.x - k * s.n[0], y: p.y - k * s.n[1] }; };
  /** Where the line from p to a mirror image meets the wall, and how fully it lands on it. */
  const land = (s, p, image) => { const a = over(s, p.x, p.y), b = over(s, image.x, image.y); if (a < 1e-6 || b > -1e-6) return null; const u = a / (a - b), x = p.x + (image.x - p.x) * u, y = p.y + (image.y - p.y) * u, k = (x - s.a[0]) * s.t[0] + (y - s.a[1]) * s.t[1], w = soft((Math.min(k, s.len - k) + 0.08) / 0.16); return w > 0.002 ? { x: x + s.n[0] * 1e-4, y: y + s.n[1] * 1e-4, w } : null; };
  walls.forEach((s, i) => {
    if (over(s, voice.x, voice.y) < 1e-6) return; const one = flip(s, voice), hit = land(s, ear, one);
    if (hit && clear(room, ear, hit) && clear(room, hit, voice)) {
      const p = Math.hypot(hit.x - ear.x, hit.y - ear.y), q = Math.hypot(voice.x - hit.x, voice.y - hit.y), pts = [along[0], [hit.x, hit.y, ear.z + ((voice.z - ear.z) * p) / (p + q || 1)], along.at(-1)];
      const by = through(ear, hit, voice), W = wallAt(hit); for (const h of heights) if (h.o < 2) add(`${i}${h.k}`, 1 + h.o, one.x - ear.x, one.y - ear.y, h.z, [W, ...h.a], hit.w, by, h.o ? null : pts);
    }
    walls.forEach((s2, j) => { // two walls
      if (j === i) return; const two = flip(s2, one), h2 = land(s2, ear, two); if (!h2) return; const h1 = land(s, h2, one); if (!h1) return;
      if (clear(room, ear, h2) && clear(room, h2, h1) && clear(room, h1, voice)) add(`${i},${j}`, 2, two.x - ear.x, two.y - ear.y, voice.z, [wallAt(h1), wallAt(h2)], h1.w * h2.w, through(ear, h2, h1, voice), null);
    });
  });
  out.shaped = true; return out;
}

/**
 * How the echo of every room reaches the listener. In your own room it is all around you (`near`). From another
 * it comes out of the doorway (`far`), from the direction of the door, weaker the farther and the more closed it is.
 */
export function echoes({ room, ear, facing = 0 }) {
  const g = geo(room), mine = sharesAt(room, ear.x, ear.y), t = (facing * Math.PI) / 180, cos = Math.cos(t), sin = Math.sin(t); if (g.cells.length < 2) return [{ near: 1, far: 0, shelf: 0, dir: [0, 0, -1] }];
  const own = acoustics(room, mine.indexOf(Math.max(...mine))), soak = own.rt[1] ? (0.161 * own.V) / own.rt[1] : 1e3;
  return Array.from({ length: Math.max(...g.cells.map(c => c.k)) + 1 }, (_, k) => {
    const out = { near: Math.sqrt(mine[k]), far: 0, shelf: 0, dir: [0, 0, -1] }; if (mine[k] > 0.999 || !g.cells.some(c => c.k === k)) return out; let best = null;
    for (const h of g.chords) { const s = h.sides.indexOf(k); if (s < 0) continue; const o = s ? -0.05 : 0.05, to = { x: h.c[0] + h.n[0] * o, y: h.c[1] + h.n[1] * o }, way = route(room, ear, to), long = way.slice(1).reduce((n, p, i) => n + Math.hypot(p.x - way[i].x, p.y - way[i].y), 0); if (!best || long < best.long) best = { h, way, long }; }
    if (!best) return out; let mid = 1, high = 1; best.way.slice(1).forEach((p, i) => { for (const h of doorsOn(room, best.way[i], p)) { const l = leak(h.open); mid *= l[0]; high *= l[1]; } });
    const S = best.h.wide * Math.min(DOOR, room.h), power = Math.min(0.6, S / (8 * Math.PI * Math.max(0.5, best.long) ** 2) + S / soak), v = [best.way[1].x - ear.x, best.way[1].y - ear.y], l = Math.hypot(...v) || 1;
    out.far = Math.sqrt(power * mid * (1 - mine[k])); out.shelf = 10 * Math.log10(high / mid); out.dir = [(v[0] * cos - v[1] * sin) / l, 0, -(v[0] * sin + v[1] * cos) / l]; return out;
  });
}

/**
 * How clearly speech carries from a voice to a listener: C50, in decibels. It weighs the sound that arrives
 * within 50 ms, which helps the words, against the echo after it, which blurs them. Above about 3 is easy to follow.
 */
export function clarity(room, voice, ear) {
  let early = 0, late = 0; const list = paths({ room, voice, ear, facing: 0 }); for (const p of list) if (p.delay <= 0.05) early += p.gain ** 2; else late += p.gain ** 2;
  const from2 = sharesAt(room, voice.x, voice.y), mix = echoes({ room, ear });
  mix.forEach((m, i) => { if (!from2[i]) return; const { V, rt, start } = acoustics(room, i), heard = from2[i] * (m.near ** 2 + m.far ** 2); if (!rt[1] || !heard) return; const k = 13.8 / rt[1], all = ((BASE * Math.exp((-6.9 * list[0].dist) / SPEED / rt[1])) ** 2 * 312 * rt[1] * heard) / V, from = 2 * start, rest = all * Math.exp(-k * Math.max(0.05, from)); late += rest; early += Math.max(0, all * Math.exp(-k * from) - rest); });
  return Math.min(40, 10 * Math.log10(early / Math.max(late, 1e-9)));
}

/** Direction, distance, delay and loss of every path from voice to listener. The first is the direct one. */
export function paths(scene) {
  const { room, voice, ear, facing } = scene;
  if ((room.shape || room.splits?.length) && !room.open) return shapedPaths(scene);
  const size = [room.w, room.d, room.h];
  const src = [voice.x, voice.y, voice.z], me = [ear.x, ear.y, ear.z];
  const t = (facing * Math.PI) / 180, cos = Math.cos(t), sin = Math.sin(t);
  const lossOf = (axis, side) => {
    const m = axis < 2 ? room.walls : side ? room.ceiling : room.floor;
    if (room.open && !(axis === 2 && side === 0)) return null; // outdoors: only the ground reflects
    return MATERIALS[m].a;
  };
  let d0 = 0;
  return PATHS.map((path, i) => {
    const v = src.map((s, k) => (1 - 2 * path.p[k]) * s + 2 * path.n[k] * size[k] - me[k]);
    const dist = Math.hypot(...v);
    if (!i) d0 = dist;
    let mid = 1, high = 1;
    path.hits.forEach((pair, axis) => pair.forEach((count, side) => {
      if (!count) return;
      const a = lossOf(axis, side);
      mid *= a ? (1 - a[1]) ** count : 0;
      high *= a ? (1 - a[2]) ** count : 0;
    }));
    const right = v[0] * cos - v[1] * sin, front = v[0] * sin + v[1] * cos;
    const len = dist || 1;
    return {
      order: path.order, dist,
      dir: dist ? [right / len, v[2] / len, -front / len] : [0, 0, -1], // Web Audio looks down -z
      gain: (BASE * Math.sqrt(mid)) / Math.max(dist, NEAR),
      shelf: (mid ? 10 * Math.log10(high / mid) : 0) - 0.05 * dist,
      delay: Math.max(0, (dist - d0) / SPEED),
    };
  });
}

/** Angle of the voice from where the listener faces: -180 to 180, right is positive. */
export function bearing(scene) {
  const { voice, ear, facing } = scene;
  const a = (Math.atan2(voice.x - ear.x, voice.y - ear.y) * 180) / Math.PI - facing;
  return ((((a + 180) % 360) + 360) % 360) - 180;
}

/** Repeatable noise, so a room sounds the same every time it is built. */
export function noise(seed = 1) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** The late reverb as two channels of shaped noise with physically set level and decay. */
export function tail(room, rate, random = Math.random, which = 0) {
  const { V, rt, start } = acoustics(room, which);
  const seconds = Math.min(LONGEST, Math.max(0.05, Math.max(...rt)));
  const n = Math.ceil(seconds * rate);
  const out = [new Float32Array(n), new Float32Array(n)];
  if (room.open) return out;
  const level = BASE * Math.sqrt((312 * 13.8) / V / rate); // diffuse-field energy density
  const k = rt.map(t => 6.9 / t / rate);
  const lo = 1 - Math.exp((-2 * Math.PI * 500) / rate);
  const hi = 1 - Math.exp((-2 * Math.PI * 2000) / rate);
  const st = [[0, 0], [0, 0]];
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const rise = Math.min(1, Math.max(0, (t - start) / (2 * start)), ((n - i) / n) * 8); // hand over from the bounces
    const env = k.map(x => Math.exp(-x * i));
    const shared = (random() + random() + random() - 1.5) * 2;
    for (let c = 0; c < 2; c++) {
      const own = (random() + random() + random() - 1.5) * 2;
      // Low notes reach both ears almost alike; high notes do not.
      st[c][0] += lo * (0.9 * shared + 0.436 * own - st[c][0]);
      const rest = own - (st[c].own = (st[c].own || 0) + lo * (own - (st[c].own || 0)));
      st[c][1] += hi * (rest - st[c][1]);
      out[c][i] = level * rise * (st[c][0] * env[0] + st[c][1] * env[1] + (rest - st[c][1]) * env[2]);
    }
  }
  return out;
}

/**
 * A room that any number of voices can share.
 *   const space = createSpace(ctx); space.room(room);
 *   const v = space.voice(); source.connect(v.input); v.place(scene);
 * `detail: 'light'` keeps the direct voice at full quality but simplifies the bounces.
 */
export function createSpace(ctx, destination = ctx.destination, { detail = 'full' } = {}) {
  const live = !(typeof OfflineAudioContext !== 'undefined' && ctx instanceof OfflineAudioContext);
  const set = (param, value, slow = 0.04) => {
    if (live) param.setTargetAtTime(value, ctx.currentTime, slow);
    else param.value = value;
  };
  const gain = (value, to) => { const g = ctx.createGain(); g.gain.value = value; if (to) g.connect(to); return g; };
  const steady = param => { try { param.automationRate = 'k-rate'; } catch { /* fixed in some browsers */ } return param; };
  // Every voice feeds the shared reverb of whichever room it is in. Each reverb is then heard all around (near),
  // or out of a doorway (far).
  const halls = Array.from({ length: MAX_ROOMS }, () => ({ input: gain(1), key: '', conv: null, mix: null })); let roomKey = '';

  function room(next) {
    const key = JSON.stringify(next); if (key === roomKey) return; roomKey = key; const cells = geo(next).cells;
    halls.forEach((h, k) => {
      const cell = cells.some(c => c.k === k); if (!cell && !h.conv) return;
      if (!h.mix) { const input2 = gain(1), near = gain(k ? 0 : 1, destination); input2.connect(near); h.mix = { input: input2, near }; }
      if (cells.length > 1 && !h.mix.far) { const shelf = ctx.createBiquadFilter(), far = gain(0), pan = ctx.createPanner(); shelf.type = 'highshelf'; shelf.frequency.value = 3000; pan.panningModel = 'HRTF'; pan.rolloffFactor = 0; for (const p of [shelf.gain, pan.positionX, pan.positionY, pan.positionZ]) steady(p); pan.positionZ.value = -1; h.mix.input.connect(shelf); shelf.connect(far); far.connect(pan); pan.connect(destination); Object.assign(h.mix, { shelf, far, pan }); }
      if (cells.length < 2) { set(h.mix.near.gain, k ? 0 : 1); if (h.mix.far) set(h.mix.far.gain, 0); }
      const { V, rt, start } = acoustics(next, k), mine = cell ? JSON.stringify([V, rt, start, next.open]) : 'none'; if (mine === h.key) return; h.key = mine; let node = null, fade = null;
      if (cell) {
        const random = noise(); for (let i = 0; i < k * 997; i++) random(); const [l, r] = tail(next, ctx.sampleRate, random, k), buffer = ctx.createBuffer(2, l.length, ctx.sampleRate); buffer.copyToChannel(l, 0); buffer.copyToChannel(r, 1);
        node = ctx.createConvolver(); node.normalize = false; node.buffer = buffer; fade = gain(live && h.conv ? 0 : 1, h.mix.input); h.input.connect(node); node.connect(fade);
      }
      if (h.conv) { const old = h.conv; set(old.fade.gain, 0); if (fade) set(fade.gain, 1); setTimeout(() => { h.input.disconnect(old.node); old.node.disconnect(); old.fade.disconnect(); }, 400); }
      h.conv = node && { node, fade };
    });
  }
  const earParams = () => halls.flatMap(h => (h.mix?.far ? [h.mix.near.gain, h.mix.far.gain, h.mix.shelf.gain, h.mix.pan.positionX, h.mix.pan.positionY, h.mix.pan.positionZ] : []));
  const earValues = scene => { const list = echoes(scene); return halls.flatMap((h, k) => { if (!h.mix?.far) return []; const m = list[k] || { near: 0, far: 0, shelf: 0, dir: [0, 0, -1] }; return [m.near, m.far, m.shelf, ...m.dir]; }); };
  /** Where the listener is. Only matters in a space with several rooms. */
  function listen(scene, atOnce = false) { const p = earParams(); if (p.length) earValues(scene).forEach((v, i) => { if (atOnce) p[i].value = v; else set(p[i], v); }); }
  const curves = (params, rows, seconds) => params.forEach((param, i) => { const curve = Float32Array.from(rows, r => r[i]); if (curve.length < 2 || curve.every(v => v === curve[0])) param.value = curve[0]; else param.setValueCurveAtTime(curve, 0, seconds); });
  /** For file rendering: the listener at even steps across `seconds`. */
  function listenAlong(scenes, seconds) { const p = earParams(); if (p.length) curves(p, scenes.map(earValues), seconds); }

  function voice({ detail: mine = detail } = {}) {
    const count = mine === 'light' ? 7 : PATHS.length;
    const input = ctx.createGain(), wets = halls.map((h, k) => gain(k ? 0 : 1, h.input)), body = gain(1, destination);
    for (const w of wets) input.connect(w);
    const taps = PATHS.slice(0, count).map(path => {
      const delay = ctx.createDelay(1), shelf = ctx.createBiquadFilter(), g = ctx.createGain();
      shelf.type = 'highshelf'; shelf.frequency.value = 3000; g.gain.value = 0;
      steady(shelf.gain); steady(delay.delayTime);
      const hrtf = path.order === 0 || (path.order === 1 && mine === 'full');
      const pan = hrtf ? ctx.createPanner() : ctx.createStereoPanner();
      if (hrtf) {
        pan.panningModel = 'HRTF'; pan.rolloffFactor = 0; // distance is handled by our own gain
        steady(pan.positionX); steady(pan.positionY); steady(pan.positionZ);
      } else steady(pan.pan);
      input.connect(delay); delay.connect(shelf); shelf.connect(g); g.connect(pan); pan.connect(body);
      return { delay, shelf, g, pan, hrtf };
    });
    // Every value this voice needs at one moment, paired with the control it drives.
    const controls = taps.flatMap(t => [t.g.gain, t.shelf.gain, t.delay.delayTime,
      ...(t.hrtf ? [t.pan.positionX, t.pan.positionY, t.pan.positionZ] : [t.pan.pan])]);
    controls.push(...wets.map(w => w.gain));
    const sends = (scene, dist) => sharesAt(scene.room, scene.voice.x, scene.voice.y).map((s, k) => { if (!s) return 0; const rt = acoustics(scene.room, k).rt[1]; return rt ? Math.sqrt(s) * Math.exp((-6.9 * dist) / SPEED / rt) : 0; });
    // In a shaped room the bounces come and go. Each keeps its own place among the taps while it lasts, and a
    // tap is silent while it changes hands. The six strongest get full direction.
    let slots = null;
    const hand = (list, wait) => {
      if (!slots) slots = Array(count).fill(null); const have = new Map(slots.map((s, i) => [s?.id, i])), rest = list.slice(1).filter(p => p.gain > 1e-5), turned = [];
      const best = (a, b, from) => { const strong = p => { const i = have.get(p.id); return p.gain * (i >= a && i < b ? 1.5 : 1); }, top = from.sort((p, q) => strong(q) - strong(p)).splice(0, b - a), ids = new Set(top.map(p => p.id)), fresh = top.filter(p => { const i = have.get(p.id); return !(i >= a && i < b); }); for (let i = a; i < b; i++) if (!ids.has(slots[i]?.id)) { const p = fresh.shift(), was = slots[i]; if (p) { slots[i] = { id: p.id, wait }; turned.push(i); } else if (was) was.wait = 0; } };
      best(1, Math.min(7, count), rest); if (count > 7) best(7, count, rest); return turned;
    };
    let kept = null; // the last value of every control, for taps whose bounce has gone
    const shaped = (list, scene, wait = 0) => {
      const turned = hand(list, wait), by = new Map(list.map(p => [p.id, p])), out = [], last = kept; let n = 0;
      taps.forEach((t, i) => {
        const p = i ? by.get(slots[i]?.id) : list[0], size = 3 + (t.hrtf ? 3 : 1), quiet = i && slots[i]?.wait > 0; if (quiet) slots[i].wait--;
        if (p && !quiet) out.push(p.gain, p.shelf, Math.min(p.delay, 1), ...(t.hrtf ? p.dir : [0.8 * p.dir[0]])); else out.push(0, ...(last ? last.slice(n + 1, n + size) : [0, 0, ...(t.hrtf ? [0, 0, -1] : [0])]));
        n += size;
      });
      out.push(...sends(scene, list[0].dist)); kept = out; out.turned = turned; return out;
    };
    const values = (scene, wait) => {
      const list = paths(scene), out = [];
      if (list.shaped) return shaped(list, scene, wait);
      taps.forEach((t, i) => {
        const p = list[i];
        out.push(p.gain, p.shelf, Math.min(p.delay, 1), ...(t.hrtf ? p.dir : [0.8 * p.dir[0]]));
      });
      out.push(...sends(scene, list[0].dist));
      return out;
    };
    return {
      input,
      /** Puts the voice where the scene says. Safe to call many times a second. */
      place(scene, atOnce = false) { values(scene, atOnce ? 0 : 4).forEach((v, i) => { if (atOnce) controls[i].value = v; else set(controls[i], v); }); },
      /** For file rendering: scenes at even steps across `seconds`, starting at time 0. */
      automate(scenes, seconds) {
        const rows = scenes.map(s => values(s));
        const col = taps.reduce((a, t) => [...a, a.at(-1) + 3 + (t.hrtf ? 3 : 1)], [0]); rows.forEach((row, k) => { if (k) for (const i of row.turned || []) rows[k - 1][col[i]] = row[col[i]] = 0; });
        curves(controls, rows, seconds);
      },
      remove() { input.disconnect(); for (const w of wets) w.disconnect(); setTimeout(() => body.disconnect(), 100); },
    };
  }
  return { room, voice, listen, listenAlong };
}

/** One voice with comparison modes, used by the listening test. */
export function createEngine(ctx, destination = ctx.destination) {
  const live = !(typeof OfflineAudioContext !== 'undefined' && ctx instanceof OfflineAudioContext);
  const set = (param, value, slow = 0.04) => { if (live) param.setTargetAtTime(value, ctx.currentTime, slow); else param.value = value; };
  const gain = (value, to) => { const g = ctx.createGain(); g.gain.value = value; g.connect(to); return g; };
  const input = ctx.createGain();
  const bus = { spatial: gain(1, destination), pan: gain(0, destination), dry: gain(0, destination) };
  const space = createSpace(ctx, bus.spatial), voice = space.voice();
  input.connect(voice.input);
  const simplePan = ctx.createStereoPanner(), simpleGain = gain(0, simplePan);
  input.connect(simpleGain); simplePan.connect(bus.pan);
  input.connect(gain(BASE, bus.dry));
  return {
    input,
    /** @param tailToo pass false while dragging a room control, to rebuild the reverb only at the end */
    update(scene, tailToo = true) {
      if (tailToo) space.room(scene.room);
      voice.place(scene); space.listen(scene);
      const list = paths(scene), { V, rt, start } = acoustics(scene.room);
      let energy = list.reduce((e, p) => e + p.gain ** 2, 0);
      if (rt[1]) {
        const late = Math.exp((-6.9 * list[0].dist) / SPEED / rt[1]);
        energy += (((BASE * late) ** 2 * 312 * rt[1]) / V) * Math.exp((-13.8 * 2 * start) / rt[1]);
      }
      set(simpleGain.gain, Math.sqrt(2 * energy)); // matched loudness, so comparisons are fair
      set(simplePan.pan, list[0].dir[0]);
    },
    /** 'spatial', 'pan' (ordinary left-right panning) or 'dry' (the untouched voice). */
    mode(name) { for (const k in bus) set(bus[k].gain, k === name ? 1 : 0, 0.015); },
  };
}

/** Renders a mono buffer through a scene and returns a stereo AudioBuffer. */
export async function render(buffer, scene, mode = 'spatial', rate = 48000) {
  const ring = Math.min(LONGEST, Math.max(...acoustics(scene.room).rt)) + 0.1;
  const ctx = new OfflineAudioContext(2, Math.ceil((buffer.duration + ring) * rate), rate);
  const engine = createEngine(ctx);
  engine.update(scene); engine.mode(mode);
  const src = ctx.createBufferSource();
  src.buffer = buffer; src.connect(engine.input); src.start();
  return ctx.startRendering();
}

/** 16-bit stereo WAV. Turned down only if it would clip. */
export function wav(buffer) {
  const L = buffer.getChannelData(0), R = buffer.getChannelData(1), n = L.length;
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  const k = 32767 * (peak > 0.98 ? 0.98 / peak : 1);
  const v = new DataView(new ArrayBuffer(44 + n * 4));
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 4, true); str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, buffer.sampleRate, true); v.setUint32(28, buffer.sampleRate * 4, true);
  v.setUint16(32, 4, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 4, true);
  for (let i = 0; i < n; i++) { v.setInt16(44 + i * 4, L[i] * k, true); v.setInt16(46 + i * 4, R[i] * k, true); }
  return new Blob([v], { type: 'audio/wav' });
}
