// The scene document: voices, clips, movement and room. No audio or page code here,
// so all of it can be tested in Node.
import { MATERIALS } from './engine.js';

export const RATE = 48000;
export const MAX_TRACKS = 16;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const uid = () => Math.random().toString(36).slice(2, 10);

export const PRESETS = {
  living:    { name: 'Living room', w: 7, d: 6, h: 2.7, walls: 'plaster', floor: 'wood', ceiling: 'plaster', furnish: 0.8 },
  bathroom:  { name: 'Bathroom', w: 3, d: 2.5, h: 2.4, walls: 'tile', floor: 'tile', ceiling: 'plaster', furnish: 0.5 },
  classroom: { name: 'Classroom', w: 9, d: 7, h: 3, walls: 'plaster', floor: 'concrete', ceiling: 'plaster', furnish: 0.6 },
  studio:    { name: 'Recording studio', w: 4, d: 3.5, h: 2.5, walls: 'acoustic', floor: 'carpet', ceiling: 'acoustic', furnish: 0.3 },
  hall:      { name: 'Hall', w: 22, d: 15, h: 8, walls: 'plaster', floor: 'wood', ceiling: 'plaster', furnish: 0.5 },
  church:    { name: 'Stone church', w: 36, d: 18, h: 14, walls: 'brick', floor: 'tile', ceiling: 'wood', furnish: 0.5 },
  outdoors:  { name: 'Open field', w: 24, d: 16, h: 3, walls: 'plaster', floor: 'grass', ceiling: 'plaster', furnish: 0, open: true },
};
export const roomOf = key => { const { name, ...r } = PRESETS[key]; return { open: false, ...r }; };

export const newTrack = (i, x = 2, y = 2) => ({
  id: uid(), name: `Voice ${i + 1}`, color: i % 8, gain: 1, mute: false, solo: false, x, y, z: 1.6, f: 0, keys: [], clips: [],
});
export const FORMATS = ['hearabouts', 'voice-studio']; // the second is the name used before the first release
export const newProject = () => ({
  format: 'hearabouts', version: 1, name: 'Untitled scene', preset: 'living', room: roomOf('living'), volume: 1.5, detail: 'auto',
  ear: { x: 3.5, y: 2.4, z: 1.6, f: 0, keys: [] }, tracks: [newTrack(0, 5, 4)], script: null,
});

// ---------- Movement ----------
const turn = (a, b, k) => { const d = ((((b - a) % 360) + 540) % 360) - 180; return (((a + d * k) % 360) + 360) % 360; };

/** Where something is at time t. Holds still before its first point and after its last. */
export function poseAt(who, t) {
  const k = who.keys;
  if (!k.length) return { x: who.x, y: who.y, f: who.f };
  if (t <= k[0].t) return { x: k[0].x, y: k[0].y, f: k[0].f };
  let lo = 0, hi = k.length - 1;
  if (t >= k[hi].t) return { x: k[hi].x, y: k[hi].y, f: k[hi].f };
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (k[m].t <= t) lo = m; else hi = m; }
  const a = k[lo], b = k[hi], u = (t - a.t) / (b.t - a.t || 1);
  return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, f: turn(a.f, b.f, u) };
}

/** Drops points that a straight, steady walk between their neighbours already covers. */
export function simplify(keys, metres = 0.08, degrees = 4) {
  if (keys.length < 3) return keys.slice();
  const keep = new Set([0, keys.length - 1]), stack = [[0, keys.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop(), a = keys[i], b = keys[j]; let worst = 1, at = -1;
    for (let m = i + 1; m < j; m++) {
      const u = (keys[m].t - a.t) / (b.t - a.t || 1), turnBy = Math.abs(((turn(a.f, b.f, u) - keys[m].f + 540) % 360) - 180);
      const off = Math.max(Math.hypot(a.x + (b.x - a.x) * u - keys[m].x, a.y + (b.y - a.y) * u - keys[m].y) / metres, turnBy / degrees);
      if (off > worst) { worst = off; at = m; }
    }
    if (at > 0) { keep.add(at); stack.push([i, at], [at, j]); }
  }
  return keys.filter((_, i) => keep.has(i));
}

/** Evens out a shaky hand, leaving the first and last points alone. */
export function steady(keys, reach = 4) {
  return keys.map((k, i) => {
    const n = Math.min(reach, i, keys.length - 1 - i); let x = 0, y = 0;
    for (let j = i - n; j <= i + n; j++) { x += keys[j].x; y += keys[j].y; }
    return { ...k, x: x / (2 * n + 1), y: y / (2 * n + 1) };
  });
}

/** Replaces whatever movement existed over the span of a new take. */
export function mergeTake(keys, take) {
  if (!take.length) return keys;
  const a = take[0].t, b = take.at(-1).t;
  return [...keys.filter(k => k.t < a - 0.001), ...simplify(take), ...keys.filter(k => k.t > b + 0.001)];
}
export const setKey = (keys, key) => [...keys.filter(k => Math.abs(k.t - key.t) > 0.05), key].sort((a, b) => a.t - b.t);

/** Turns a drawn line into movement at an even walking speed. */
export function pathToKeys(points, start, seconds, f = 0) {
  const at = [0];
  for (let i = 1; i < points.length; i++) at.push(at[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
  const total = at.at(-1) || 1;
  return simplify(points.map((p, i) => ({ t: start + (at[i] / total) * seconds, x: p.x, y: p.y, f })));
}

// ---------- Clips ----------
export const clipLength = c => c.out - c.in;
export const clipEnd = c => c.start + clipLength(c);
export const projectEnd = p => Math.max(0, ...p.tracks.flatMap(t => t.clips.map(clipEnd)));

/** Loudness of a clip's fades at `t` seconds from its start. */
export function fadeAt(c, t) {
  const n = clipLength(c);
  return clamp(Math.min(c.fadeIn ? t / c.fadeIn : 1, c.fadeOut ? (n - t) / c.fadeOut : 1), 0, 1);
}
export function splitClip(c, t) {
  const at = t - c.start;
  if (at < 0.05 || at > clipLength(c) - 0.05) return null;
  return [
    { ...c, out: c.in + at, fadeIn: Math.min(c.fadeIn, at), fadeOut: 0 },
    { ...c, id: uid(), start: t, in: c.in + at, fadeIn: 0, fadeOut: Math.min(c.fadeOut, clipLength(c) - at) },
  ];
}
/** Moves one end of a clip to project time t, inside the sound it was cut from. */
export function trimClip(c, side, t, soundLength) {
  const next = { ...c };
  if (side === 'start') {
    const by = clamp(t - c.start, Math.max(-c.in, -c.start), clipLength(c) - 0.05);
    next.start += by; next.in += by;
  } else next.out = clamp(c.in + t - c.start, c.in + 0.05, soundLength);
  const n = clipLength(next);
  next.fadeIn = Math.min(next.fadeIn, n / 2); next.fadeOut = Math.min(next.fadeOut, n / 2);
  return next;
}

// ---------- Listening to a recording for problems ----------
/** Finds clipping, noise, echo and low level in raw samples, and where the sound begins and ends. */
export function analyse(x, rate = RATE) {
  let peak = 0, run = 0, clipped = 0;
  for (const v of x) { const a = Math.abs(v); if (a > peak) peak = a; if (a > 0.985) { if (++run === 3) clipped++; } else run = 0; }
  const hop = Math.round(rate / 100), n = Math.floor(x.length / hop), db = new Float32Array(n);
  for (let i = 0; i < n; i++) { let e = 0; for (let j = i * hop; j < (i + 1) * hop; j++) e += x[j] * x[j]; db[i] = 10 * Math.log10(e / hop + 1e-10); }
  const sorted = Float32Array.from(db).sort(), q = p => sorted[Math.min(n - 1, Math.floor(p * n))] ?? -100;
  const floor = q(0.05), speech = q(0.9), snr = speech - floor;
  // Echo: a voice cannot die away faster than the room lets it, so the steepest falls reveal the room.
  const W = 12, falls = []; // 120 ms windows
  for (let i = 0; i + W <= n; i++) {
    if (db[i] < speech - 25 || db[i + W - 1] < floor + 4) continue;
    let sx = 0, sy = 0, sxy = 0, sxx = 0;
    for (let k = 0; k < W; k++) { sx += k; sy += db[i + k]; sxy += k * db[i + k]; sxx += k * k; }
    falls.push((W * sxy - sx * sy) / (W * sxx - sx * sx)); // dB per 10 ms
  }
  falls.sort((a, b) => a - b);
  const steep = falls.length > 40 ? falls[Math.floor(falls.length * 0.03)] : 0;
  const echo = steep < 0 ? -0.6 / steep : null;
  const gate = Math.max(floor + 8, speech - 30);
  let a = 0, b = n - 1; while (a < b && db[a] < gate) a++; while (b > a && db[b] < gate) b--;
  const problems = [];
  if (peak < 0.001) problems.push('silent');
  else {
    if (clipped > 2) problems.push('clipping');
    if (peak < 0.05) problems.push('quiet');
    if (snr < 25) problems.push('noise');
    if (echo > 0.5) problems.push('echo');
  }
  return { peak, clipped, speech, snr, echo, problems, from: Math.max(0, (a * hop) / rate - 0.08), to: Math.min(x.length / rate, ((b + 1) * hop) / rate + 0.2) };
}
export const ADVICE = {
  silent: 'Nothing was heard. Check the microphone.',
  clipping: 'The voice was too loud in places and will crackle. Move back a little or lower the input level.',
  quiet: 'The voice was very quiet. Move closer to the microphone.',
  noise: 'There is background noise. Turn off fans, or move closer to the microphone.',
  echo: 'The real room can be heard in this take. Try somewhere with curtains, a bed or a full wardrobe.',
};

export function peaksOf(x, count) {
  const out = new Float32Array(count), step = x.length / count;
  for (let i = 0; i < count; i++) { let p = 0; for (let j = Math.floor(i * step); j < Math.floor((i + 1) * step); j++) { const a = Math.abs(x[j]); if (a > p) p = a; } out[i] = p; }
  return out;
}

// ---------- Scripts ----------
const HEADING = /^(act|scene|chapter|part|prologue|epilogue|curtain|the end|dramatis personae|contents|characters|cast|setting|time|place|note|notes|title|author|translator)\b/i;
const tidyText = t => t.replace(/[_*]/g, '').replace(/\s+/g, ' ').trim();
const nameCase = n => n.toLowerCase().replace(/(^|[\s.'’-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());

/** Pulls [directions] and (directions) out of a speech, leaving only the words to be spoken. */
export function splitDirections(text) {
  const notes = [];
  const spoken = text.replace(/\[([^\]]*)\]|\(([^)]*)\)/g, (_, a, b) => { notes.push(tidyText(a ?? b)); return ' '; });
  return { text: tidyText(spoken).replace(/^[.,;:]\s+/, '').replace(/\s+([.,;:!?])/g, '$1'), note: notes.filter(Boolean).join(' · ') };
}

/**
 * Reads a script into spoken lines. Understands:
 *   NORA: Hello.          Nora: Hello.          NORA. Hello.
 *   NORA.                 (name on its own line, as Project Gutenberg prints plays)
 *   Hello.
 * Directions in [brackets] or (brackets) become notes. Any other text goes to a narrator.
 */
export function parseScript(source, { narrator = true } = {}) {
  const lines = [], names = new Map(); let pending = [];
  const cast = raw => { const key = tidyText(raw).toLowerCase(); if (!names.has(key)) names.set(key, raw === raw.toUpperCase() ? nameCase(tidyText(raw)) : tidyText(raw)); return names.get(key); };
  const note = t => { t = tidyText(t.replace(/[[\]]/g, ' ')); if (t) pending.push(t); };
  const speak = (who, raw) => {
    const { text, note: inside } = splitDirections(raw);
    if (!/[\p{L}\p{N}]/u.test(text)) { if (inside) pending.push(inside); return; }
    lines.push({ who: cast(who), text, note: [...pending, inside].filter(Boolean).join(' · ') }); pending = [];
  };
  const N = "\\p{L}[\\p{L}\\p{M}\\d.'’ -]{0,38}";
  const own = new RegExp(`^(${N}?)\\s*(?:\\(([^)]*)\\)|\\[([^\\]]*)\\])?\\s*[.:]?$`, 'u');
  const colon = new RegExp(`^(${N}?)\\s*(\\([^)]*\\)|\\[[^\\]]*\\])?\\s*:\\s*(\\S[\\s\\S]*)$`, 'u');
  const dot = /^(\p{Lu}[\p{Lu}\p{M}.'’ -]{1,30}?)\.\s+(\S[\s\S]*)$/u;
  const isName = n => n && n.trim().split(/\s+/).length <= 4 && !HEADING.test(n.trim());
  const loud = n => n === n.toUpperCase() && /\p{Lu}{2}/u.test(n);
  for (const block of String(source).replace(/\r\n?/g, '\n').replace(/_(?=\[)|(?<=\])_/g, '').split(/\n[ \t]*\n+/)) {
    let rest = block.split('\n').map(l => l.trim()).filter(Boolean); if (!rest.length) continue;
    const whole = rest.join(' ');
    if (/^\[[^\]]*\][.]?$/.test(whole) || /^\([^)]*\)[.]?$/.test(whole)) { note(whole.replace(/^\(|\)[.]?$/g, '')); continue; }
    let who = null, said = [], loose = [];
    const flush = () => { if (who) speak(who, said.join(' ')); else if (loose.length) { const t = loose.join(' '); if (narrator) speak('Narrator', t); else note(t); } who = null; said = []; loose = []; };
    rest.forEach((l, i) => {
      const plain = l.replace(/[_*]/g, ''), a = plain.match(own), c = plain.match(colon), d = plain.match(dot);
      if (a && loud(a[1]) && isName(a[1]) && i + 1 < rest.length) { flush(); who = a[1].replace(/[.\s]+$/, ''); if (a[2] || a[3]) said.push(`(${a[2] || a[3]})`); }
      else if (c && isName(c[1]) && /^\p{Lu}/u.test(c[1])) { flush(); who = c[1]; said.push(c[2] || '', c[3]); }
      else if (d && isName(d[1]) && loud(d[1])) { flush(); who = d[1]; said.push(d[2]); }
      else if (HEADING.test(plain) && plain.length < 60 && !who) { flush(); note(plain); }
      else (who ? said : loose).push(l);
    });
    flush();
  }
  return { lines, cast: [...new Set(lines.map(l => l.who))], after: pending.join(' · ') };
}

/** A new scene with one voice per character, spread in an arc in front of the listener. */
export function sceneFromScript(parsed, name = 'Untitled scene') {
  const p = newProject(), n = parsed.cast.length, actors = parsed.cast.filter(c => c !== 'Narrator').length; let k = 0;
  p.name = name;
  p.tracks = parsed.cast.map((who, i) => {
    const near = who === 'Narrator', a = near ? 0 : actors > 1 ? (-75 + (150 * k++) / (actors - 1)) * (Math.PI / 180) : 0.6, r = near ? 0.7 : 1.9 + (k % 2) * 0.5;
    return { ...newTrack(i, clamp(p.ear.x + Math.sin(a) * r, 0.4, p.room.w - 0.4), clamp(p.ear.y + Math.cos(a) * r, 0.4, p.room.d - 0.4)), name: who.slice(0, 80) };
  });
  p.script = { lines: parsed.lines.map(l => ({ id: uid(), track: p.tracks[parsed.cast.indexOf(l.who)].id, text: l.text.slice(0, 4000), note: l.note.slice(0, 1000), clip: null })) };
  if (!n) p.tracks = [newTrack(0, 5, 4)];
  return p;
}

const findClip = (p, id) => { for (const t of p.tracks) { const c = t.clips.find(x => x.id === id); if (c) return c; } return null; };

/**
 * Puts a new take of a script line where the script says it belongs. Everything later on the
 * timeline, movement included, shifts to keep the pauses as they were.
 */
export function placeLine(p, index, clip, gap = 0.45) {
  const lines = p.script.lines, line = lines[index], old = line.clip && findClip(p, line.clip), len = clipLength(clip);
  const near = (from, step) => { for (let i = from; i >= 0 && i < lines.length; i += step) { const c = lines[i].clip && findClip(p, lines[i].clip); if (c) return c; } return null; };
  let from, by;
  if (old) { clip.start = old.start; from = clipEnd(old) - 0.001; by = len - clipLength(old); }
  else {
    const prev = near(index - 1, -1), next = near(index + 1, 1);
    clip.start = prev ? clipEnd(prev) + gap : next ? next.start : 0.3;
    from = next ? next.start - 0.001 : Infinity; by = next ? clip.start + len + gap - next.start : 0;
  }
  for (const t of p.tracks) { t.clips = t.clips.filter(c => c !== old); for (const c of t.clips) if (c.start >= from) c.start = Math.max(0, c.start + by); }
  if (Math.abs(by) > 1e-6) for (const w of [p.ear, ...p.tracks]) { let last = -1; for (const k of w.keys) { if (k.t >= from) k.t += by; k.t = Math.max(k.t, last + 0.01); last = k.t; } }
  p.tracks.find(t => t.id === line.track).clips.push(clip); line.clip = clip.id;
}
export const lineDone = (p, l) => !!(l.clip && findClip(p, l.clip));

// ---------- Files ----------
export function toBase64(x) {
  const b = new Uint8Array(x.length * 2), v = new DataView(b.buffer);
  for (let i = 0; i < x.length; i++) v.setInt16(i * 2, clamp(x[i], -1, 1) * 32767, true);
  let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768));
  return btoa(s);
}
export function fromBase64(text) {
  const s = atob(text), v = new DataView(new ArrayBuffer(s.length & ~1));
  for (let i = 0; i < v.byteLength; i++) v.setUint8(i, s.charCodeAt(i));
  return Float32Array.from({ length: v.byteLength / 2 }, (_, i) => v.getInt16(i * 2, true) / 32767);
}

/** Rebuilds a project from untrusted data, keeping only known fields within sane limits. */
export function clean(raw, lengths) {
  if (!FORMATS.includes(raw?.format) || !Array.isArray(raw.tracks)) throw new Error('not a project');
  const num = (v, a, b, d) => (Number.isFinite(v) ? clamp(v, a, b) : d), text = (v, d) => (typeof v === 'string' && v.trim() ? v.slice(0, 80) : d);
  const mat = (v, d) => (Object.hasOwn(MATERIALS, v) ? v : d), r = raw.room || {}, base = roomOf('living');
  const keys = v => (Array.isArray(v) ? v : []).slice(0, 20000).filter(k => Number.isFinite(k?.t) && k.t >= 0)
    .map(k => ({ t: num(k.t, 0, 36000, 0), x: num(k.x, 0, 100, 1), y: num(k.y, 0, 100, 1), f: num(k.f, 0, 360, 0) })).sort((a, b) => a.t - b.t);
  const who = v => ({ x: num(v?.x, 0, 100, 2), y: num(v?.y, 0, 100, 2), z: num(v?.z, 0.1, 20, 1.6), f: num(v?.f, 0, 360, 0), keys: keys(v?.keys) });
  const ids = new Map(); // old id -> new id, so script lines still point at their voice and take
  const fresh = old => { const id = uid(); if (typeof old === 'string') ids.set(old, id); return id; };
  const p = {
    format: 'hearabouts', version: 1, name: text(raw.name, 'Untitled scene'),
    preset: Object.hasOwn(PRESETS, raw.preset) ? raw.preset : 'custom',
    volume: num(raw.volume, 0, 3, 1.5), detail: ['auto', 'full', 'light'].includes(raw.detail) ? raw.detail : 'auto',
    room: { open: !!r.open, w: num(r.w, 2, 40, base.w), d: num(r.d, 2, 30, base.d), h: num(r.h, 2, 16, base.h),
      walls: mat(r.walls, 'plaster'), floor: mat(r.floor, 'wood'), ceiling: mat(r.ceiling, 'plaster'), furnish: num(r.furnish, 0, 1, 0.5) },
    ear: who(raw.ear),
    tracks: raw.tracks.slice(0, MAX_TRACKS).map((t, i) => ({
      id: fresh(t?.id), name: text(t?.name, `Voice ${i + 1}`), color: Math.floor(num(t?.color, 0, 7, i % 8)), gain: num(t?.gain, 0, 3, 1),
      mute: !!t?.mute, solo: !!t?.solo, ...who(t),
      clips: (Array.isArray(t?.clips) ? t.clips : []).slice(0, 500).filter(c => lengths.has(c?.sound)).map(c => {
        const max = lengths.get(c.sound), a = num(c.in, 0, Math.max(0, max - 0.05), 0), b = num(c.out, a + 0.02, max, max);
        return { id: fresh(c.id), sound: c.sound, start: num(c.start, 0, 36000, 0), in: a, out: b, gain: num(c.gain, 0, 3, 1), fadeIn: num(c.fadeIn, 0, b - a, 0), fadeOut: num(c.fadeOut, 0, b - a, 0) };
      }),
    })), script: null,
  };
  const tracks = new Set(p.tracks.map(t => t.id)), said = Array.isArray(raw.script?.lines) ? raw.script.lines.slice(0, 5000) : [];
  const lines = said.filter(l => tracks.has(ids.get(l?.track)) && typeof l.text === 'string')
    .map(l => ({ id: uid(), track: ids.get(l.track), text: l.text.slice(0, 4000), note: typeof l.note === 'string' ? l.note.slice(0, 1000) : '', clip: ids.get(l.clip) ?? null }));
  if (lines.length) p.script = { lines };
  return p;
}
