// Spatial audio engine, Stage 1.
// Places mono voices in a box-shaped room and renders them for headphones,
// using only the browser's own Web Audio nodes. No dependencies.
//
//   voice ─┬─ direct path ............ HRTF panner
//          ├─ 6 first wall bounces ... delay, wall loss, HRTF panner
//          ├─ 18 second bounces ...... delay, wall loss, plain stereo panner
//          └─ late reverb ............ convolver with a computed room tail
//
// Units are metres and degrees. x runs right, y runs up the map, z is height.
// A facing of 0 looks up the map; 90 looks right.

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

/** Room volume, surface, reverberation time per band and tail timing. */
export function acoustics(room) {
  const { w, d, h } = room;
  const V = w * d * h, floor = w * d, walls = 2 * h * (w + d), S = 2 * floor + walls;
  if (room.open) return { V, S, rt: [0, 0, 0], start: 0 };
  const rt = [0, 1, 2].map(b => {
    const soft = (room.furnish || 0) * 0.8 * floor * [0.3, 0.55, 0.6][b];
    const A = MATERIALS[room.walls].a[b] * walls + MATERIALS[room.floor].a[b] * floor
      + MATERIALS[room.ceiling].a[b] * floor + soft;
    const mean = Math.min(A / S, 0.95);
    return (0.161 * V) / (-S * Math.log(1 - mean) + 4 * AIR[b] * V); // Eyring
  });
  return { V, S, rt, start: (4 * V) / S / SPEED }; // start = mean time between bounces
}

/** Direction, distance, delay and loss of every path from voice to listener. */
export function paths(scene) {
  const { room, voice, ear, facing } = scene;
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
export function tail(room, rate, random = Math.random) {
  const { V, rt, start } = acoustics(room);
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
  const hall = gain(1); // every voice feeds one shared reverb
  let conv = null, roomKey = '';

  function room(next) {
    const key = JSON.stringify(next);
    if (key === roomKey) return;
    roomKey = key;
    const [l, r] = tail(next, ctx.sampleRate, noise());
    const buffer = ctx.createBuffer(2, l.length, ctx.sampleRate);
    buffer.copyToChannel(l, 0); buffer.copyToChannel(r, 1);
    const node = ctx.createConvolver();
    node.normalize = false; node.buffer = buffer;
    const fade = gain(live && conv ? 0 : 1, destination);
    hall.connect(node); node.connect(fade);
    if (conv) {
      const old = conv;
      set(old.fade.gain, 0); set(fade.gain, 1);
      setTimeout(() => { hall.disconnect(old.node); old.node.disconnect(); old.fade.disconnect(); }, 400);
    }
    conv = { node, fade };
  }

  function voice({ detail: mine = detail } = {}) {
    const count = mine === 'light' ? 7 : PATHS.length;
    const input = ctx.createGain(), wet = gain(1, hall), body = gain(1, destination);
    input.connect(wet);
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
    controls.push(wet.gain);
    const values = (scene, rt) => {
      const list = paths(scene), out = [];
      taps.forEach((t, i) => {
        const p = list[i];
        out.push(p.gain, p.shelf, Math.min(p.delay, 1), ...(t.hrtf ? p.dir : [0.8 * p.dir[0]]));
      });
      out.push(rt ? Math.exp((-6.9 * list[0].dist) / SPEED / rt) : 0);
      return out;
    };
    return {
      input,
      /** Puts the voice where the scene says. Safe to call many times a second. */
      place(scene, atOnce = false) { values(scene, acoustics(scene.room).rt[1]).forEach((v, i) => { if (atOnce) controls[i].value = v; else set(controls[i], v); }); },
      /** For file rendering: scenes at even steps across `seconds`, starting at time 0. */
      automate(scenes, seconds) {
        const rt = acoustics(scenes[0].room).rt[1], rows = scenes.map(s => values(s, rt));
        controls.forEach((param, i) => {
          const curve = Float32Array.from(rows, r => r[i]);
          if (curve.length < 2 || curve.every(v => v === curve[0])) param.value = curve[0];
          else param.setValueCurveAtTime(curve, 0, seconds);
        });
      },
      remove() { input.disconnect(); wet.disconnect(); setTimeout(() => body.disconnect(), 100); },
    };
  }
  return { room, voice };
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
      voice.place(scene);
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
