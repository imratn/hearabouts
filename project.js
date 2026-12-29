// The story document: a cast, and scenes that each have a room, movement and clips. No audio or page code here,
// so all of it can be tested in Node.
import { MAX_ROOMS, SHAPES, doorGoal, goodShape } from './rooms.js';
import { MATERIALS } from './engine.js';

export const RATE = 48000;
export const MAX_CAST = 200;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const uid = () => Math.random().toString(36).slice(2, 10);

export const PRESETS = {
  living:    { name: 'Living room', w: 7, d: 6, h: 2.7, walls: 'plaster', floor: 'wood', ceiling: 'plaster', furnish: 0.8 },
  bathroom:  { name: 'Bathroom', w: 3, d: 2.5, h: 2.4, walls: 'tile', floor: 'tile', ceiling: 'plaster', furnish: 0.5 },
  flat:      { name: 'L-shaped flat', w: 9, d: 8, h: 2.6, walls: 'plaster', floor: 'wood', ceiling: 'plaster', furnish: 0.6, shape: SHAPES.ell.shape },
  house:     { name: 'Small house', w: 11, d: 8, h: 2.6, walls: 'plaster', floor: 'wood', ceiling: 'plaster', furnish: 0.8, label: 'Living room', splits: [{ x: 0.6, y: 0.5, a: 90, at: 0.3, wide: 0.9, open: 1, name: 'Kitchen', walls: 'plaster', floor: 'tile', ceiling: 'plaster', furnish: 0.5 }, { x: 0.8, y: 0.6, a: 180, at: 0.7, wide: 0.8, open: 0.3, name: 'Bathroom', walls: 'tile', floor: 'tile', ceiling: 'plaster', furnish: 0.2 }] },
  theatre:   { name: 'Theatre', w: 22, d: 25, h: 9, walls: 'wood', floor: 'carpet', ceiling: 'acoustic', furnish: 0, shape: SHAPES.fan.shape, stage: { x: 0.27, y: 0.78, w: 0.46, d: 0.2, h: 0.9 }, seats: { x: 0.04, y: 0.06, w: 0.92, d: 0.64, rise: 0.18, full: 0.5 } },
  lecture:   { name: 'Lecture hall', w: 14, d: 15, h: 5, walls: 'wood', floor: 'carpet', ceiling: 'acoustic', furnish: 0, stage: { x: 0.2, y: 0.84, w: 0.6, d: 0.14, h: 0.3 }, seats: { x: 0.08, y: 0.05, w: 0.84, d: 0.68, rise: 0.25, full: 0.5 } },
  classroom: { name: 'Classroom', w: 9, d: 7, h: 3, walls: 'plaster', floor: 'concrete', ceiling: 'plaster', furnish: 0.6 },
  studio:    { name: 'Recording studio', w: 4, d: 3.5, h: 2.5, walls: 'acoustic', floor: 'carpet', ceiling: 'acoustic', furnish: 0.3 },
  hall:      { name: 'Hall', w: 22, d: 15, h: 8, walls: 'plaster', floor: 'wood', ceiling: 'plaster', furnish: 0.5 },
  church:    { name: 'Stone church', w: 36, d: 18, h: 14, walls: 'brick', floor: 'tile', ceiling: 'wood', furnish: 0.5 },
  outdoors:  { name: 'Open field', w: 24, d: 16, h: 3, walls: 'plaster', floor: 'grass', ceiling: 'plaster', furnish: 0, open: true },
};
export const roomOf = key => { const { name, ...r } = PRESETS[key]; return { open: false, shape: null, stage: null, seats: null, splits: null, label: '', ...r }; };

export const FORMATS = ['hearabouts', 'voice-studio']; // the second is the name used before the first release

/** Someone in the story. Their voice is the same person in every scene. */
export const newPerson = (i, name = `Voice ${i + 1}`) => ({ id: uid(), name, color: i % 8, gain: 1, mute: false, solo: false });
/**
 * What one person does in one scene. `id` is the person's id.
 * `stays` says which script lines they are in the room for; `here` holds times set by hand and wins.
 * With neither, they are there throughout.
 */
export const newPart = (id, x = 2, y = 2) => ({ id, x, y, z: 1.6, f: 0, keys: [], clips: [], stays: null, here: null });
export const newScene = (name = 'Scene 1', preset = 'living') => {
  const room = roomOf(preset);
  return { id: uid(), name, setting: '', preset, room, ear: { x: room.w / 2, y: room.d * 0.4, z: 1.6, f: 0, keys: [] }, tracks: [], script: null, places: [] };
};

/** Lets a part be asked for its person's name, colour and mixer settings, which are stored once, in the cast. */
export function link(story) {
  const people = new Map(story.cast.map(c => [c.id, c]));
  for (const scene of story.scenes) for (const part of scene.tracks) {
    const person = people.get(part.id);
    for (const k of ['name', 'color', 'gain', 'mute', 'solo']) Object.defineProperty(part, k, { get: () => person[k], set: v => { person[k] = v; }, configurable: true, enumerable: false });
  }
  return story;
}
export function newStory() {
  const who = newPerson(0), scene = newScene(); scene.tracks = [newPart(who.id, 5, 4)];
  return link({ format: 'hearabouts', version: 2, name: 'Untitled story', volume: 1.5, detail: 'auto', cast: [who], scenes: [scene] });
}
/** Drops people who no longer appear in any scene. */
export function tidyCast(story) { const used = new Set(story.scenes.flatMap(s => s.tracks.map(t => t.id))); story.cast = story.cast.filter(c => used.has(c.id)); }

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

const gapTo = (a, b) => Math.hypot(a.x - b.x, a.y - b.y), angleTo = (a, b) => Math.abs(((b.f - a.f + 540) % 360) - 180);
/**
 * Adds a stretch of movement, `path`, over whatever was there. People stand still until they have a reason to move:
 * they walk to the start of the path just in time, and afterwards stay where it left them until their next real walk.
 */
export function putPath(who, path) {
  if (!path.length) return;
  const a = path[0].t, b = path.at(-1).t, end = path.at(-1), from = poseAt(who, a), before = who.keys.filter(k => k.t < a - 0.01), after = who.keys.filter(k => k.t > b + 0.01).map(k => ({ ...k }));
  const last = who.keys.filter(k => k.t <= b + 0.01).at(-1), far = gapTo(from, path[0]), lead = [];
  const spin = angleTo(from, path[0]) > 2 ? 0.6 : 0;
  if ((far > 0.05 || spin) && a > 0) { const t = Math.max(0, a - Math.max(far / 1.4, spin), (before.at(-1)?.t ?? -1) + 0.01); if (t < a) lead.push({ t, ...poseAt(who, t) }); }
  // Halfway through an old walk, the rest of it is called off: they were heading for its next point.
  const rest = last && after[0] && gapTo(last, after[0]) > 0.05 ? { ...after[0] } : poseAt(who, b);
  let facing = true; for (const k of after) { if (gapTo(k, rest) > 0.05) break; k.x = end.x; k.y = end.y; facing &&= angleTo(k, rest) < 2; if (facing) k.f = end.f; }
  who.keys = [...before, ...lead, ...path, ...after];
}
/** Points where someone slides slowly over a long gap, which older versions caused when a move was added. */
export const drifts = who => who.keys.filter((k, i) => { const p = who.keys[i - 1]; return p && k.t - p.t > 4 && gapTo(p, k) > 0.05 && gapTo(p, k) / (k.t - p.t) < 0.3; });
export function fixDrift(who) {
  for (const k of drifts(who)) { const i = who.keys.indexOf(k), p = who.keys[i - 1]; who.keys.splice(i, 0, { ...p, t: Math.max(p.t + 0.01, k.t - gapTo(p, k) / 1.2) }); }
}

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
const NUMBER = '(?:[ivxlc]+|\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|the \\w+|first|second|third|fourth|fifth|last)';
const BREAK = new RegExp(`^(?:(act|part)\\s+${NUMBER}|(prologue|epilogue)|(chapter)\\s+${NUMBER}|(scene)\\s+${NUMBER})\\b(?!\\s+[a-z])`, 'i');
const tidyText = t => t.replace(/[_*]/g, '').replace(/\s+/g, ' ').trim();
const nameCase = n => n.toLowerCase().replace(/(^|[\s.'’-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());

/** Pulls [directions] and (directions) out of a speech, leaving only the words to be spoken. */
export function splitDirections(text) {
  const notes = [];
  const spoken = text.replace(/\[([^\]]*)\]|\(([^)]*)\)/g, (_, a, b) => { notes.push(tidyText(a ?? b)); return ' '; });
  return { text: tidyText(spoken).replace(/^[.,;:]\s+/, '').replace(/\s+([.,;:!?])/g, '$1'), note: notes.filter(Boolean).join(' · ') };
}

/** A speech in order: words to say, and directions with the place in the words where each one falls. */
export function splitSpeech(raw) {
  let text = ''; const cues = [], parts = [];
  for (const m of raw.matchAll(/\[([^\]]*)\]|\(([^)]*)\)|([^[(]+|[[(])/g)) {
    if (m[3] === undefined) { const t = tidyText(m[1] ?? m[2]); if (t) { cues.push({ text: t, at: text.length }); parts.push({ do: t }); } continue; }
    let t = tidyText(m[3]).replace(/\s+([.,;:!?])/g, '$1'); if (!text) t = t.replace(/^[.,;:]\s*/, '');
    if (!/[\p{L}\p{N}]/u.test(t)) { if (text && /^[.,;:!?'"’”]+$/.test(t)) text += t; continue; }
    text += (text && !/^[.,;:!?]/.test(t) ? ' ' : '') + t; parts.push({ say: t });
  }
  return { text, cues, parts };
}

/**
 * Reads a script into scenes of spoken lines. Understands:
 *   NORA: Hello.          Nora: Hello.          NORA. Hello.
 *   NORA.                 (name on its own line, as Project Gutenberg prints plays)
 *   Hello.
 * Act, scene and chapter headings start a new scene. Directions in [brackets] or (brackets)
 * become cues for movement, and say who comes and goes. With `aloud`, a narrator reads them too.
 * Any other text goes to a narrator.
 */
export function parseScript(source, { narrator = true, aloud = false } = {}) {
  const names = new Map(), heads = ['', '', '']; let pending = [], scene = { name: '', setting: '', lines: [] }; const scenes = [scene];
  let text = String(source).replace(/\r\n?/g, '\n');
  text = text.replace(/^[\s\S]*?\*\*\* ?START OF TH[^\n]*\*\*\*/i, '').replace(/\*\*\* ?END OF TH[\s\S]*$/i, ''); // Project Gutenberg's own notices
  const cast = raw => { const n = tidyText(raw), key = n.toLowerCase().replace(/\./g, ''); if (!names.has(key)) names.set(key, raw === raw.toUpperCase() ? nameCase(n) : n); return names.get(key); };
  const note = t => { t = tidyText(t.replace(/[[\]]/g, ' ')); if (!t) return; if (!scene.lines.length && !scene.setting) scene.setting = t.replace(/^scene\W+/i, ''); pending.push(t); };
  const heading = (t, m) => {
    const level = m[1] || m[2] ? 0 : m[3] ? 1 : 2, t2 = tidyText(t).replace(/[.:]$/, '');
    heads[level] = t2 === t2.toUpperCase() ? t2.toLowerCase().replace(/(^|\s)(\p{L})/gu, (_, a, b) => a + b.toUpperCase()).replace(/\b[ivxlc]+\b/gi, x => x.toUpperCase()) : t2;
    for (let l = level + 1; l < 3; l++) heads[l] = '';
    if (scene.lines.length) { scene = { name: '', setting: '', lines: [], }; scenes.push(scene); }
    scene.name = heads.filter(Boolean).join(', '); scene.setting = ''; pending = [];
  };
  const speak = (who, raw, marked = true) => {
    const { text: said, cues, parts } = splitSpeech(raw), inside = cues.map(c => c.text).join(' · ');
    if (!said) { if (inside) pending.push(inside); return; }
    const name = cast(who), note = [...pending, inside].filter(Boolean).join(' · ');
    if (!aloud) scene.lines.push({ who: name, text: said, note, before: pending, inside, marked, cues: [...pending.map(t => ({ text: t, at: 0 })), ...cues.map(c => ({ ...c, by: name }))] });
    else {
      const read = (t, by) => scene.lines.push({ who: cast('Narrator'), text: t, note: '', before: [], inside: t, by, marked, cues: [{ text: t, at: 0, by, aloud: true }] });
      pending.forEach(t => read(t, null)); for (const x of parts) if (x.do) read(x.do, name); else scene.lines.push({ who: name, text: x.say, note: '', before: [], inside: '', marked, cues: [] });
    }
    pending = [];
  };
  const N = "\\p{L}[\\p{L}\\p{M}\\d.'’ -]{0,38}";
  const own = new RegExp(`^(${N}?)\\s*(?:\\(([^)]*)\\)|\\[([^\\]]*)\\])?\\s*[.:]?$`, 'u');
  const colon = new RegExp(`^(${N}?)\\s*(\\([^)]*\\)|\\[[^\\]]*\\])?\\s*:\\s*(\\S[\\s\\S]*)$`, 'u');
  const dot = /^(\p{Lu}[\p{Lu}\p{M}.'’ -]{1,30}?)\.\s+(\S[\s\S]*)$/u;
  const isName = n => n && n.trim().split(/\s+/).length <= 4 && !HEADING.test(n.trim());
  const loud = n => n === n.toUpperCase() && /\p{Lu}{2}/u.test(n);
  for (const block of text.replace(/_(?=\[)|(?<=\])_/g, '').split(/\n[ \t]*\n+/)) {
    const rest = block.split('\n').map(l => l.trim()).filter(Boolean); if (!rest.length) continue;
    const whole = rest.join(' ');
    if (/^\[[^\]]*\][.]?$/.test(whole) || /^\([^)]*\)[.]?$/.test(whole)) { note(whole.replace(/^\(|\)[.]?$/g, '')); continue; }
    let who = null, said = [], loose = [];
    const flush = () => { if (who) speak(who, said.join(' ')); else if (loose.length) { const t = loose.join(' '); if (narrator) speak('Narrator', t, false); else note(t); } who = null; said = []; loose = []; };
    rest.forEach((l, i) => {
      const plain = l.replace(/[_*]/g, ''), a = plain.match(own), c = plain.match(colon), d = plain.match(dot), b = plain.length < 60 && plain.match(BREAK);
      if (b && !who) { flush(); heading(plain, b); }
      else if (a && loud(a[1]) && isName(a[1]) && i + 1 < rest.length) { flush(); who = a[1].replace(/[.\s]+$/, ''); if (a[2] || a[3]) said.push(`(${a[2] || a[3]})`); }
      else if (c && isName(c[1]) && /^\p{Lu}/u.test(c[1])) { flush(); who = c[1]; said.push(c[2] || '', c[3]); }
      else if (d && isName(d[1]) && loud(d[1])) { flush(); who = d[1]; said.push(d[2]); }
      else if (HEADING.test(plain) && plain.length < 60 && !who) { flush(); note(plain); }
      else (who ? said : loose).push(l);
    });
    flush();
  }
  // Title pages, contents and cast lists: unmarked text before the first scene in which someone speaks.
  let found = scenes.filter(s => s.lines.length), skipped = 0; const first = found.findIndex(s => s.lines.some(l => l.marked));
  if (first > 0) { skipped = found.slice(0, first).reduce((n, s) => n + s.lines.length, 0); found = found.slice(first); }
  found.forEach((s, i) => { s.name ||= `Scene ${i + 1}`; });
  const lines = found.flatMap(s => s.lines);
  return { scenes: found, lines, cast: [...new Set(lines.map(l => l.who))], skipped };
}

const IN = /\b(re-?enters?|enters?|comes? (?:in|back)|appears?|ushers? in|shows? in|shown in|arrives?|returns?(?! (?:the|his|her|to)\b))\b/i;
const OUT = /\b(exits?|exeunt|goes? (?:out|into|off|away)|leaves? the (?:room|stage|house)|departs?|withdraws?|retires?)\b/i;
/** Who a direction brings in or sends out. `speaker` is meant when nobody is named. */
export function comings(direction, cast, speaker = null) {
  const out = { in: [], out: [] };
  for (const part of direction.split(/[.;!?·]+/).flatMap(x => (IN.test(x) && OUT.test(x) ? x.split(/\band\b|,/i) : [x]))) {
    const isIn = IN.test(part), isOut = OUT.test(part); if (!isIn && !isOut) continue;
    const plain = ` ${part.toLowerCase().replace(/[^\p{L}\p{N}' -]/gu, ' ')} `;
    let who = cast.filter(c => plain.includes(` ${c.toLowerCase().replace(/\./g, '')} `));
    if (!who.length) who = /exeunt/i.test(part) ? cast.slice() : speaker ? [speaker] : [];
    out[isIn ? 'in' : 'out'].push(...who);
  }
  return out;
}
/** For each character, the runs of lines [from, to] during which they are in the room. */
export function staysOf(lines, cast) {
  const all = new Map(cast.map(c => [c, []])), open = new Map(), last = new Map();
  const enter = (c, i) => { last.set(c, i); if (!open.has(c)) open.set(c, i); }, leave = (c, i) => { if (open.has(c)) { const a = open.get(c); open.delete(c); if (i >= a) all.get(c).push([a, i]); } };
  lines.forEach((l, i) => {
    const before = comings((l.before || []).join('. '), cast), inside = comings(l.inside || '', cast, l.by === undefined ? l.who : l.by);
    before.out.forEach(c => leave(c, i - 1)); before.in.forEach(c => enter(c, i)); inside.in.forEach(c => enter(c, i)); enter(l.who, i); inside.out.forEach(c => leave(c, i));
  });
  for (const [c, a] of open) all.get(c).push([a, last.get(c)]); // no exit given: gone after their last line or mention
  for (const [c, runs] of all) if (!runs.length) all.delete(c);
  return all;
}

const PLACES = [['living', /\b(living|drawing|sitting|dining|bed)-?\s?room|parlou?r|kitchen|study|office|bedroom|cottage|\b(a|the|his|her) room\b/i], ['bathroom', /bath-?room|washroom/i], ['classroom', /class-?room|school/i], ['church', /church|cathedral|chapel|temple|mosque/i],
  ['outdoors', /garden|street|field|forest|\bwoods\b|beach|\broad\b|\bpark\b|outside|outdoors|open air|\bhill|square|river|village|market/i], ['hall', /\bhall\b|theat|court|palace|ballroom|station/i]];
/** A first guess at the room from a scene's description. */
export const guessPlace = text => PLACES.find(([, re]) => re.test(text.split(/[.;]/)[0]))?.[0] || PLACES.find(([, re]) => re.test(text.slice(0, 80)))?.[0] || 'living';

/** Spreads people around the listener, letting those who are never together share a spot. */
function seat(scene, stays) {
  const { room, ear } = scene, seats = [], at = new Map(), clash = (a, b) => a.some(([x, y]) => b.some(([u, v]) => x <= v && u <= y));
  for (const [who, runs] of [...stays].sort((a, b) => a[1][0][0] - b[1][0][0])) {
    if (who === 'Narrator') continue;
    let k = seats.findIndex(taken => !taken.some(o => clash(o, runs))); if (k < 0) { k = seats.length; seats.push([]); }
    seats[k].push(runs); at.set(who, k);
  }
  const m = seats.length, wide = m > 6 ? 150 : 75, r = Math.min(room.w, room.d, 9) * 0.36;
  return who => {
    if (who === 'Narrator') return [ear.x, Math.min(room.d - 0.4, ear.y + 0.7)];
    const k = at.get(who) ?? 0, slot = k % 2 ? m - 1 - (k >> 1) : k >> 1, a = ((m > 1 ? -wide + (2 * wide * slot) / (m - 1) : 35) * Math.PI) / 180, far = r * (m > 6 && slot % 2 ? 1.3 : 1);
    return [clamp(ear.x + Math.sin(a) * far, 0.4, room.w - 0.4), clamp(ear.y + Math.cos(a) * far, 0.4, room.d - 0.4)];
  };
}

/** A new story from a script: one cast, one scene per heading, everyone placed and timed. */
export function storyFromScript(parsed, name = 'Untitled story') {
  const story = { ...newStory(), name, cast: parsed.cast.map((c, i) => newPerson(i, c.slice(0, 80))), scenes: [] }, idOf = c => story.cast[parsed.cast.indexOf(c)].id;
  for (const s of parsed.scenes) {
    const before = story.scenes.at(-1), same = before && /\bsame (scene|room|place)\b/i.test(s.setting), scene = newScene(s.name.slice(0, 80), same ? 'living' : guessPlace(s.setting));
    if (same) { scene.preset = before.preset; scene.room = { ...before.room }; scene.ear = { ...before.ear, keys: [] }; }
    scene.setting = s.setting.slice(0, 1000);
    const stays = staysOf(s.lines, parsed.cast), spot = seat(scene, stays), lines = s.lines.map(l => ({ id: uid(), track: idOf(l.who), text: l.text.slice(0, 4000), note: l.note.slice(0, 1000), clip: null }));
    scene.script = { lines, cues: s.lines.flatMap((l, i) => l.cues.flatMap(c => sentences(c.text).map(t => ({ id: uid(), line: lines[i].id, at: Math.min(c.at, lines[i].text.length), text: t.slice(0, 1000), by: c.by ? idOf(c.by) : null, aloud: !!c.aloud, done: false })))) };
    scene.tracks = [...stays].map(([c, runs]) => ({ ...newPart(idOf(c), ...spot(c)), stays: runs.map(([a, b]) => ({ from: lines[a].id, to: lines[b].id })) }));
    story.scenes.push(scene);
  }
  return story.scenes.length ? link(story) : newStory();
}

// ---------- Directions as movement ----------
const sentences = t => (t.length > 1000 ? t.slice(0, 1000) : t).split(/(?<=[.!?])\s+(?=[\p{Lu}])/u).map(x => x.trim()).filter(Boolean);
const MOVE = /\b(goes|going|go|moves?|moving|walks?|walking|runs?|running|crosse?s?|crossing|steps?|stepping|approach(?:es|ing)?|follow(?:s|ing)?|rush(?:es|ing)?|hurr(?:ies|ying)|draws? (?:near|closer)|sits?|sitting|jumps?|dances?|dancing|comes?|coming|returns?|returning|springs?|creeps?|wanders?|turns? to)\b/i;
// Places are not a fixed list. Whatever someone goes "to the ..." is a place, whether it is a stove or a spaceship.
const TOWARDS = /\b(?:over to|up to|to|towards?|into|onto|behind|beside|near|by|at|on)\s+(?:the|a|an|his|her|their|its|(?<owner>[\p{L}]+['’]s))\s+(?<rest>[\p{L}'’-]+(?:\s+[\p{L}'’-]+){0,3})/giu;
const ENDS = /^(?:and|or|but|with|then|as|while|when|where|who|that|which|for|from|to|towards?|in|into|on|at|by|near|behind|beside|over|under|until|again|once|he|she|they|it|him|them|her|his|the|a|an|is|are|out|up|down|away|off)$/i, SOUNDS_ING = /^(?:landing|building|railing|clearing|painting|crossing|opening|ceiling)$/i;
const NOWHERE = /^(?:own|others?|left|right|front|back|side|end|middle|stop|halt|music|song|tune|beat|rhythm|sound|same|way|time|moment|point|rescue|feet|foot|knees?|toes|hands?|head|face|arms?|shoulders?|hair|lap|chest|ears?|eyes?|nose|neck|waist|collar|sleeve|cheeks?|elbow|wrist|chin|mouth|lips|fingers?|legs?|heart|word|thought|idea|conclusion|name|man|woman|girl|boy|child|children)$/i;
/** The place a direction names after `from`, such as "stove" or "husband's door". */
function placeIn(text, from, cast) {
  const people = new Set(cast.map(c => c.toLowerCase())), found = [...text.matchAll(TOWARDS)].map(m => {
    const words = []; for (const w of m.groups.rest.split(/\s+/)) { if (ENDS.test(w) || (words.length && ((/ing$/i.test(w) && !SOUNDS_ING.test(w)) || /ly$/i.test(w)))) break; words.push(w); }
    if (words.length && /ly$/i.test(words[0])) words.shift(); const last = words.at(-1); if (!last || last.length < 2 || NOWHERE.test(last) || people.has(words.join(' ').toLowerCase()) || people.has(last.toLowerCase())) return null;
    const whose = m.groups.owner ? `${m.groups.owner} ` : /\s(his|her|their)\s+$/i.test(m[0].slice(0, m[0].length - m.groups.rest.length)) ? `${m[0].slice(0, m[0].length - m.groups.rest.length).trim().split(/\s+/).at(-1)} ` : ''; return { at: m.index, name: (whose + words.slice(-3).join(' ')).toLowerCase() };
  }).filter(Boolean);
  return (found.find(f => f.at >= from) || found[0])?.name;
}
/**
 * What a direction asks for: who moves, and towards whom or what.
 * kind is 'person', 'place', 'move' (somewhere unsaid), 'arrives', 'leaves', or 'note' for everything else.
 * `partner` is whoever they are talking to, for "goes up to her".
 */
export function readCue(text, cast, by = null, partner = null) {
  const r = readMove(text, cast, by, partner), door = readDoor(text); if (door !== null) { r.door = door; if (r.kind === 'note') r.kind = 'door'; } return r;
}
const GAP = "(?:\\s+(?!by\\b|at\\b|near\\b|behind\\b|to\\b|on\\b|in\\b|and\\b|beside\\b|towards?\\b)[\\p{L}'’-]+){0,4}?", OPENS = 'open(?:s|ing)?|unlock(?:s|ing)?', SHUTS = 'shut(?:s|ting)?|clos(?:es|ing|e)|slam(?:s|ming)?';
const DOORS = [new RegExp(`\\b(${OPENS}|${SHUTS})${GAP}\\s+doors?\\b`, 'iu'), new RegExp(`\\bdoors?\\b(?:\\s+(?:is|being|slowly|quietly|softly|gently|suddenly))*\\s+(${OPENS}|opened|${SHUTS}|closed|slammed)\\b`, 'iu'), new RegExp(`\\bdoors?\\b[^.;]*\\b(${OPENS}|${SHUTS})\\s+it\\b`, 'iu')];
/** How far open a direction leaves a door, from 0 (shut) to 1, or null if it moves none. */
export function readDoor(text) {
  const m = DOORS.map(r => text.match(r)).filter(Boolean).sort((x, y) => x.index - y.index)[0]; if (!m || /^(?:open|close)\s+doors?\b/i.test(m[0]) || /^open$/i.test(m[1]) && /\bdoors?\s+(?:is|are)\s+open\b/i.test(text)) return null;
  return /^(open|unlock)/i.test(m[1]) ? (/\b(ajar|a little|slightly|a crack|half)\b/i.test(text) ? 0.3 : 1) : 0;
}
function readMove(text, cast, by = null, partner = null) {
  const low = ` ${text.toLowerCase().replace(/[.,;:!?]/g, ' ')} `, seen = cast.map(c => ({ c, at: low.indexOf(` ${c.toLowerCase().replace(/\./g, '')} `) })).filter(x => x.at >= 0).sort((a, b) => a.at - b.at);
  const verb = text.search(MOVE), before = seen.filter(x => verb < 0 || x.at <= verb), who = before.length ? before.at(-1).c : by || seen[0]?.c || null, moved = comings(text, cast, who);
  const place = placeIn(text, Math.max(0, verb), cast);
  if (moved.out.includes(who)) return { who, kind: 'leaves', place }; if (moved.in.length && (!who || moved.in.includes(who))) return { who: who || moved.in[0], kind: 'arrives' };
  if (verb < 0) return { who, kind: 'note' };
  const after = seen.find(x => x.at > verb && x.c !== who), near = /\b(?:to|towards?|near|beside|closer to|after|following|follows|follow|approach\w*|behind|with)\s+(?:him|her|them)\b(?!\s+[\p{L}'’-]*\s*(?:own|head|hand|face|eyes?|arms?|feet|hair|room|work|chair|coat|purse|hat))/iu.test(text) && !/\b(?:to|towards?|near|into|on|at)\s+(?:her|his)\s+(?!(?:and|with|then|as|while|by|again|but|in|from|at|\w+ly)\b)[\p{L}]/iu.test(text);
  if (after && !place) return { who, kind: 'person', target: after.c };
  if (place) return { who, kind: 'place', place };
  if (near && partner && partner !== who) return { who, kind: 'person', target: partner };
  return { who, kind: 'move' };
}
/** Every cue in a scene, in order, with its time (null until its line has a recording) and what it asks for. */
export function cueList(scene) {
  const cues = scene.script?.cues; if (!cues?.length) return [];
  const names = new Map(scene.tracks.map(t => [t.id, t.name])), cast = [...names.values()].filter(n => n !== 'Narrator'), idOf = n => scene.tracks.find(t => t.name === n)?.id ?? null, lines = scene.script.lines, times = lineTimes(scene), index = new Map(lines.map((l, i) => [l.id, i]));
  let subject = null, key = '', nth = 0;
  return cues.filter(c => index.has(c.line)).map(c => {
    const i = index.get(c.line), l = lines[i], k = `${c.line}:${c.at}`; nth = k === key ? nth + 1 : 0; key = k;
    const by = names.get(c.by) || (/^(she|he|they)\b/i.test(c.text) ? subject : null);
    let partner = null; for (let d = 1; d < 12 && !partner; d++) for (const x of [lines[i - d], lines[i + d]]) { const n = x && names.get(x.track); if (n && n !== 'Narrator' && n !== by) { partner = n; break; } }
    const r = readCue(c.text, cast, by, partner); subject = r.who || subject;
    const t = times[i] && (c.at || c.aloud ? times[i][0] + (times[i][1] - times[i][0]) * Math.min(1, c.at / Math.max(1, l.text.length)) : Math.max(0, times[i - 1] && times[i][0] - times[i - 1][1] < 5 ? times[i - 1][1] : times[i][0] - 0.4));
    return { cue: c, t: t === null ? null : t + nth * 0.8, kind: r.kind, who: c.who ?? idOf(r.who), target: idOf(r.target), place: r.place || null, door: r.door ?? null };
  });
}
export const isMove = k => k === 'person' || k === 'place' || k === 'move';
/** Walks someone to a spot from time t, stepping round `ear` rather than through it. Returns the seconds it takes. */
export function walkTo(who, t, spot, { speed = 1.1, ear = null, way = null } = {}) {
  const from = poseAt(who, t), stops = [from]; if (gapTo(from, spot) < 0.05) return 0;
  const round = way ? way(from, spot).slice(1, -1) : []; stops.push(...round); // round any corners in the room
  if (!round.length && ear && gapTo(from, ear) > 0.6 && gapTo(spot, ear) > 0.6) {
    const dx = spot.x - from.x, dy = spot.y - from.y, u = clamp(((ear.x - from.x) * dx + (ear.y - from.y) * dy) / (dx * dx + dy * dy), 0, 1), near = { x: from.x + dx * u, y: from.y + dy * u }, d = gapTo(near, ear);
    if (d < 0.6) { const len = Math.hypot(dx, dy), side = d > 0.01 ? [(near.x - ear.x) / d, (near.y - ear.y) / d] : [-dy / len, dx / len]; stops.push({ x: ear.x + side[0] * 0.8, y: ear.y + side[1] * 0.8 }); }
  }
  stops.push(spot); const far = stops.slice(1).reduce((n, p, i) => n + gapTo(p, stops[i]), 0), secs = Math.max(0.6, far / speed); let gone = 0;
  putPath(who, stops.map((p, i) => { gone += i ? gapTo(p, stops[i - 1]) : 0; return { t: t + (gone / far) * secs, x: p.x, y: p.y, f: from.f }; })); return secs;
}
/** A place to stand within easy talking distance of someone, on the near side. */
export function beside(from, to, gap = 0.8) { const d = Math.hypot(from.x - to.x, from.y - to.y) || 1; return d <= gap ? { x: from.x, y: from.y } : { x: to.x + ((from.x - to.x) / d) * gap, y: to.y + ((from.y - to.y) / d) * gap }; }
/** Where to stop beside someone who may be walking too, clear of anyone listed by `others(time)`. */
export function meet(who, target, t, { others = () => [], gap = 0.8, speed = 1.1, inside = () => true } = {}) {
  const from = poseAt(who, t); let end = t + 1.5, goal = null, spot = from;
  for (let i = 0; i < 6; i++) { goal = target.keys ? poseAt(target, end) : target; spot = beside(from, goal, gap); end = t + Math.max(0.6, gapTo(from, spot) / speed); }
  const taken = others(end), free = p => inside(p) && taken.every(o => gapTo(o, p) > 0.6); if (free(spot)) return spot;
  const a0 = Math.atan2(spot.y - goal.y, spot.x - goal.x), r = Math.max(gap, 0.7);
  for (const turn2 of [40, -40, 80, -80, 120, -120, 180]) { const a = a0 + (turn2 * Math.PI) / 180, p = { x: goal.x + Math.cos(a) * r, y: goal.y + Math.sin(a) * r }; if (free(p)) return p; }
  return spot;
}

/** A path's points, with those that share a spot (arriving, then leaving) kept together: { x, y, t, is }. */
export function stopsOf(who) { const out = []; who.keys.forEach((k, i) => { const l = out.at(-1); if (l && gapTo(l, k) < 0.02) l.is.push(i); else out.push({ x: k.x, y: k.y, t: k.t, is: [i] }); }); return out; }
/** Places where someone stops inside somebody else: [{ who, stop, others }]. */
export function crowds(people, there = () => true) {
  return people.flatMap(who => stopsOf(who).filter(s => s.is.length > 1 || s.is[0] === who.keys.length - 1).flatMap(stop => { if (!there(who, stop.t)) return []; const others = people.filter(o => o !== who && there(o, stop.t)).map(o => poseAt(o, stop.t)); return others.some(o => gapTo(o, stop) < 0.4) ? [{ who, stop, others }] : []; }));
}
/** Moves people out of one another, a step to the side. Returns how many it moved. */
export function moveApart(people, there, inside = () => true) {
  let n = 0; for (let round = 0; round < 60; round++) {
    const c = crowds(people, there)[0]; if (!c) break; const { who, stop, others } = c; let spot = null;
    for (const r of [0.65, 0.9, 1.3]) { for (let k = 0; k < 12 && !spot; k++) { const a = (k * Math.PI) / 6, q = { x: stop.x + Math.cos(a) * r, y: stop.y + Math.sin(a) * r }; if (inside(q) && others.every(o => gapTo(o, q) > 0.6)) spot = q; } if (spot) break; }
    if (!spot) break; for (const i of stop.is) Object.assign(who.keys[i], spot); n++;
  }
  return n;
}
/** Splits a caption into pages, at sentences, then commas, then words. `fits` says whether a piece fits on one page. */
export function pagesOf(text, fits) {
  const parts = [], add = (t, seps) => { t = t.trim(); if (!t) return; if (fits(t) || !seps.length) { parts.push(t); return; } let line = ''; for (const w of t.split(seps[0])) { if (line && !fits((line + w).trim())) { add(line, seps.slice(1)); line = ''; } line += w; } add(line, seps.slice(1)); };
  add(text, [/(?<=[.!?…]["”’']?\s)/, /(?<=[,;:—–]\s?)/, /(?<=\s)/]); return parts;
}
/** The page to show at `u` (0 to 1) of the way through. Longer pages stay longer. */
export function pageAt(pages, u) { const all = pages.reduce((n, t) => n + t.length, 0); let gone = 0; for (const t of pages) { gone += t.length; if (u * all <= gone) return t; } return pages.at(-1) || ''; }
/**
 * Stage directions as captions: [{ t, end, text }] in order. Each shows from the moment it happens for as long as it
 * takes to read, or until the next one. Those said at the same moment are shown as one.
 */
export function directions(scene) {
  if (!scene.script) return []; const out = [], clips = new Map(scene.tracks.flatMap(t => t.clips.map(c => [c.id, c]))), had = new Set(); let key = '';
  for (const c of cueList(scene)) { had.add(c.cue.line); if (c.t === null || c.cue.aloud) continue; const k = `${c.cue.line}:${c.cue.at}`; if (k === key) out.at(-1).text += ` ${c.cue.text}`; else out.push({ t: c.t, text: c.cue.text }); key = k; }
  for (const l of scene.script.lines) if (l.note && !had.has(l.id) && clips.has(l.clip)) out.push({ t: clips.get(l.clip).start, text: l.note });
  out.sort((x, y) => x.t - y.t); out.forEach((d, i) => { d.text = d.text.replace(/\s+/g, ' ').trim(); d.end = Math.min(d.t + Math.max(3, d.text.length / 14), out[i + 1]?.t ?? Infinity); }); return out.filter(d => d.end > d.t);
}

// ---------- Who is in the room ----------
const lineTimes = scene => { const clips = new Map(scene.tracks.flatMap(t => t.clips.map(c => [c.id, c]))); return scene.script.lines.map(l => { const c = clips.get(l.clip); return c ? [c.start, clipEnd(c)] : null; }); };
/** Times each person is in the room: a Map of id to [{ a, b }], in seconds. `b` is Infinity when they stay to the end. */
export function presence(scene) {
  const out = new Map(), times = scene.script && lineTimes(scene), at = scene.script && new Map(scene.script.lines.map((l, i) => [l.id, i])), n = times?.length || 0, any = times?.some(Boolean);
  for (const t of scene.tracks) {
    if (t.here) { out.set(t.id, t.here.map(h => ({ a: h.a, b: h.b ?? Infinity }))); continue; }
    if (!times || !t.stays) { out.set(t.id, [{ a: 0, b: Infinity }]); continue; }
    const runs = [];
    for (const s of t.stays) {
      const i = at.get(s.from) ?? 0, j = at.get(s.to) ?? n - 1; let p = i, q = j;
      if (!any) { if (i === 0) runs.push({ a: 0, b: Infinity }); continue; } // nothing recorded yet: show who opens the scene
      while (p <= j && !times[p]) p++; while (q >= i && !times[q]) q--;
      if (p > j) continue;
      const a = i === 0 ? 0 : Math.max(0, times[p][0] - 0.4), b = j === n - 1 ? Infinity : times[q][1] + 0.4, prev = runs.at(-1);
      if (prev && a <= prev.b) prev.b = Math.max(prev.b, b); else runs.push({ a, b });
    }
    out.set(t.id, runs);
  }
  return out;
}
const pack = runs => runs.map(r => ({ a: r.a, b: r.b === Infinity ? null : r.b }));
/** Brings someone in at time t, or makes them arrive then if they are already there. */
export function arrive(scene, part, t) {
  const runs = presence(scene).get(part.id), k = runs.find(r => t >= r.a && t < r.b);
  if (k) k.a = t; else { const next = runs.filter(r => r.a > t).sort((a, b) => a.a - b.a)[0]; if (next) next.a = t; else runs.push({ a: t, b: Infinity }); }
  part.here = pack(runs.sort((a, b) => a.a - b.a));
}
/** Sends someone out at time t. Returns false if they were not there. */
export function depart(scene, part, t) {
  const runs = presence(scene).get(part.id), k = runs.find(r => t >= r.a && t < r.b); if (!k) return false;
  k.b = t; part.here = pack(runs.filter(r => r.b - r.a > 0.01)); return true;
}

// ---------- Splitting and joining scenes ----------
/** Ends scene i before script line `line`, or at time `t`; the rest becomes a new scene in the same room. */
export function splitScene(story, i, { t = null, line = null }) {
  const a = story.scenes[i], times = a.script ? lineTimes(a) : [];
  if (line === 0) return false;
  if (line !== null) { t = Infinity; for (let k = line; k < times.length; k++) if (times[k]) { t = Math.max(0, times[k][0] - 0.05); break; } }
  else { line = times.findIndex(x => x && x[0] >= t - 0.01); if (line < 0) line = times.length; }
  const later = c => c.start >= t - 0.01, anyLater = a.tracks.some(k => k.clips.some(c => later(c) || clipEnd(c) > t + 0.05)) || line < times.length;
  if (t <= 0 || !anyLater) return false;
  const b = { ...newScene(`${a.name}, continued`.slice(0, 80)), preset: a.preset, room: { ...a.room } }, index = a.script && new Map(a.script.lines.map((l, k) => [l.id, k])), here = presence(a);
  const cutKeys = w => { if (!w.keys.length || t === Infinity) return [w.keys, []]; const p = poseAt(w, t); return [w.keys.filter(k => k.t < t), w.keys.at(-1).t > t ? [{ t: 0, ...p }, ...w.keys.filter(k => k.t > t + 0.01).map(k => ({ ...k, t: k.t - t }))] : []]; };
  const half = w => { const p = poseAt(w, t === Infinity ? 1e9 : t), [x, y] = cutKeys(w); w.keys = x; if (!x.length && y.length) Object.assign(w, p); return { ...p, keys: y }; };
  if (a.room.splits && t !== Infinity) { b.room.splits = a.room.splits.map(s => ({ ...s, open: doorGoal(s, t), moves: (s.moves || []).filter(k => k.t > t).map(k => ({ ...k, t: k.t - t })) })); a.room.splits = a.room.splits.map(s => ({ ...s, moves: (s.moves || []).filter(k => k.t <= t) })); }
  b.ear = { ...a.ear, ...half(a.ear) };
  const said = a.script?.lines ?? [], tail = said.slice(line), speaks = new Set(tail.map(l => l.track));
  for (const p of a.tracks) {
    const q = { ...newPart(p.id), z: p.z, ...half(p) }, keep = [];
    for (const c of p.clips) { if (later(c)) q.clips.push({ ...c, start: Math.max(0, c.start - t) }); else { const two = splitClip(c, t); if (two) { keep.push(two[0]); q.clips.push({ ...two[1], start: 0 }); } else keep.push(c); } }
    p.clips = keep; let stays = false;
    if (p.here) { const runs = here.get(p.id); q.here = pack(runs.filter(r => r.b > t).map(r => ({ a: Math.max(0, r.a - t), b: r.b - t }))); p.here = pack(runs.filter(r => r.a < t).map(r => ({ a: r.a, b: r.b >= t ? Infinity : r.b }))); stays = q.here.length > 0; }
    if (p.stays) {
      const one = [], two = [];
      for (const s of p.stays) { const x = index.get(s.from) ?? 0, y = index.get(s.to) ?? said.length - 1; if (x < line) one.push({ from: s.from, to: y < line ? s.to : said[line - 1].id }); if (y >= line) two.push({ from: x >= line ? s.from : said[line].id, to: s.to }); }
      p.stays = one; q.stays = two; stays ||= two.length > 0;
    }
    if (stays || q.clips.length || speaks.has(p.id) || (!p.stays && !p.here)) b.tracks.push(q);
  }
  if (a.script) { const mine = new Set(said.slice(0, line).map(l => l.id)), cues = a.script.cues || []; a.script = { lines: said.slice(0, line), cues: cues.filter(c => mine.has(c.line)) }; if (tail.length) b.script = { lines: tail, cues: cues.filter(c => !mine.has(c.line)) }; }
  b.places = (a.places || []).map(x => ({ ...x }));
  a.tracks = a.tracks.filter(p => p.clips.length || !p.stays || p.stays.length);
  story.scenes.splice(i + 1, 0, b); link(story); return true;
}
/** Adds the next scene onto the end of scene i, keeping scene i's room. */
export function joinScene(story, i, gap = 0.6) {
  const a = story.scenes[i], b = story.scenes[i + 1]; if (!b) return false;
  const off = projectEnd(a) ? projectEnd(a) + gap : 0;
  if (a.room.splits && a.room.splits.length === b.room.splits?.length) a.room.splits = a.room.splits.map((s, k) => { const q = b.room.splits[k], more = (q.moves || []).map(x => ({ ...x, t: x.t + off })); return { ...s, moves: [...(s.moves || []), ...(Math.abs(doorGoal(s, Infinity) - q.open) > 0.02 ? [{ t: off, open: q.open }] : []), ...more] }; });
  const whenA = presence(a), whenB = presence(b);
  const fit = p => ({ x: clamp(p.x, 0.2, a.room.w - 0.2), y: clamp(p.y, 0.2, a.room.d - 0.2), f: p.f });
  const walk = (p, q) => {
    const from = poseAt(p, off), to = fit(poseAt(q, 0)), moved = Math.hypot(from.x - to.x, from.y - to.y) > 0.05 || Math.abs(from.f - to.f) > 1;
    if (!moved && !q.keys.length) return;
    if (!off) { Object.assign(p, to); p.keys = q.keys.map(k => ({ ...k, ...fit(k) })); return; }
    p.keys = [...p.keys.filter(k => k.t < off - 0.02), { t: off - 0.02, ...from }, ...(q.keys.length ? q.keys.map(k => ({ t: k.t + off, ...fit(k) })) : [{ t: off, ...to }])];
  };
  walk(a.ear, b.ear);
  for (const q of b.tracks) {
    const p = a.tracks.find(x => x.id === q.id), clips = q.clips.map(c => ({ ...c, start: c.start + off }));
    const runs = who => (who || []).map(r => ({ a: r.a + off, b: r.b + off }));
    if (!p) { a.tracks.push({ ...q, ...fit(q), clips, keys: q.keys.map(k => ({ t: k.t + off, ...fit(k) })), here: q.stays && a.script && !q.here ? null : pack(runs(whenB.get(q.id))) }); continue; }
    walk(p, q); p.clips.push(...clips);
    if (p.stays && q.stays && !p.here && !q.here) p.stays.push(...q.stays); else p.here = pack([...whenA.get(p.id).map(r => ({ a: r.a, b: Math.min(r.b, off) })), ...runs(whenB.get(q.id))]);
  }
  for (const p of a.tracks) if (!p.here && !p.stays && !b.tracks.some(q => q.id === p.id)) p.here = [{ a: 0, b: off }];
  if (b.script) a.script = { lines: [...(a.script?.lines ?? []), ...b.script.lines], cues: [...(a.script?.cues ?? []), ...(b.script.cues ?? [])] };
  story.scenes.splice(i + 1, 1); link(story); return true;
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
  if (Math.abs(by) > 1e-6) for (const t of p.tracks) for (const h of t.here || []) { if (h.a >= from) h.a = Math.max(0, h.a + by); if (h.b !== null && h.b >= from) h.b = Math.max(h.a, h.b + by); }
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

/** Projects saved before scenes existed become a story with one scene. */
function upgrade(raw) {
  if (Array.isArray(raw.scenes)) return raw;
  const { name, volume, detail, tracks, ...scene } = raw, list = tracks.filter(Boolean).map((t, i) => ({ ...t, id: typeof t.id === 'string' ? t.id : `old${i}` }));
  return { format: raw.format, name, volume, detail, cast: list.map(t => ({ id: t.id, name: t.name, color: t.color, gain: t.gain, mute: t.mute, solo: t.solo })), scenes: [{ ...scene, name: 'Scene 1', tracks: list }] };
}
/** Rebuilds a story from untrusted data, keeping only known fields within sane limits. */
export function clean(raw, lengths) {
  if (!FORMATS.includes(raw?.format) || !(Array.isArray(raw.tracks) || Array.isArray(raw.scenes))) throw new Error('not a project');
  raw = upgrade(raw);
  const num = (v, a, b, d) => (Number.isFinite(v) ? clamp(v, a, b) : d), text = (v, d, n = 80) => (typeof v === 'string' && v.trim() ? v.slice(0, n) : d), list = (v, n) => (Array.isArray(v) ? v.slice(0, n).filter(x => x && typeof x === 'object') : []);
  const splitsOf = l => { if (!Array.isArray(l)) return null; const out = l.slice(0, MAX_ROOMS - 1).filter(q => q && typeof q === 'object').map((q, i) => ({ x: num(q.x, 0, 1, 0.5), y: num(q.y, 0, 1, 0.5), a: num(q.a, -360, 360, 90), at: num(q.at, 0, 1, 0.5), wide: num(q.wide, 0.6, 6, 0.9), open: num(q.open, 0, 1, 1), quiet: !!q.quiet, moves: (Array.isArray(q.moves) ? q.moves : []).slice(0, 300).filter(k => k && Number.isFinite(Number(k.t))).map(k => ({ t: num(k.t, 0, 36000, 0), open: num(k.open, 0, 1, 1) })).sort((x, y) => x.t - y.t), name: text(q.name, `Room ${i + 2}`, 40), walls: mat(q.walls, base.walls), floor: mat(q.floor, base.floor), ceiling: mat(q.ceiling, base.ceiling), furnish: num(q.furnish, 0, 1, 0.5) })); return out.length ? out : null; };
  const patchOf = (q, more) => { if (!q || typeof q !== 'object') return null; const w = num(q.w, 0.05, 1, 0.5), d = num(q.d, 0.05, 1, 0.2); return { x: num(q.x, 0, 1 - w, 0), y: num(q.y, 0, 1 - d, 0), w, d, ...more(q) }; };
  const mat = (v, d) => (Object.hasOwn(MATERIALS, v) ? v : d), base = roomOf('living');
  const keys = v => list(v, 20000).filter(k => Number.isFinite(k.t) && k.t >= 0).map(k => ({ t: num(k.t, 0, 36000, 0), x: num(k.x, 0, 100, 1), y: num(k.y, 0, 100, 1), f: num(k.f, 0, 360, 0) })).sort((a, b) => a.t - b.t);
  const who = v => ({ x: num(v?.x, 0, 100, 2), y: num(v?.y, 0, 100, 2), z: num(v?.z, 0.1, 20, 1.6), f: num(v?.f, 0, 360, 0), keys: keys(v?.keys) });
  const people = new Map(), cast = list(raw.cast, MAX_CAST).map((c, i) => {
    const p = { id: uid(), name: text(c.name, `Voice ${i + 1}`), color: Math.floor(num(c.color, 0, 7, i % 8)), gain: num(c.gain, 0, 3, 1), mute: !!c.mute, solo: !!c.solo }; people.set(c.id, p.id); return p;
  });
  const scenes = list(raw.scenes, 1000).map((s, n) => {
    const r = s.room || {}, ids = new Map(), lineIds = new Map(), seen = new Set(), fresh = (map, old) => { const id = uid(); if (typeof old === 'string') map.set(old, id); return id; };
    const said = list(s.script?.lines, 20000).filter(l => people.has(l.track) && typeof l.text === 'string').map(l => ({ id: fresh(lineIds, l.id), track: people.get(l.track), text: l.text.slice(0, 4000), note: text(l.note, '', 1000), clip: l.clip }));
    const tracks = list(s.tracks, MAX_CAST).filter(t => people.has(t.id) && !seen.has(t.id) && seen.add(t.id)).map(t => ({
      id: people.get(t.id), ...who(t),
      stays: Array.isArray(t.stays) && said.length ? list(t.stays, 2000).filter(x => lineIds.has(x.from) && lineIds.has(x.to)).map(x => ({ from: lineIds.get(x.from), to: lineIds.get(x.to) })) : null,
      here: Array.isArray(t.here) ? list(t.here, 2000).filter(h => Number.isFinite(h.a)).map(h => ({ a: num(h.a, 0, 36000, 0), b: Number.isFinite(h.b) ? num(h.b, 0, 36000, 0) : null })) : null,
      clips: list(t.clips, 5000).filter(c => lengths.has(c.sound)).map(c => {
        const max = lengths.get(c.sound), a = num(c.in, 0, Math.max(0, max - 0.05), 0), b = num(c.out, a + 0.02, max, max);
        return { id: fresh(ids, c.id), sound: c.sound, start: num(c.start, 0, 36000, 0), in: a, out: b, gain: num(c.gain, 0, 3, 1), fadeIn: num(c.fadeIn, 0, b - a, 0), fadeOut: num(c.fadeOut, 0, b - a, 0) };
      }),
    }));
    const there = new Set(tracks.map(t => t.id)), lines = said.filter(l => there.has(l.track)).map(l => ({ ...l, clip: ids.get(l.clip) ?? null }));
    const kept = new Set(lines.map(l => l.id));
    // Scripts saved before cues existed had only a note on each line.
    const cues = Array.isArray(s.script?.cues) ? list(s.script.cues, 40000).filter(c => kept.has(lineIds.get(c.line)) && typeof c.text === 'string').map(c => ({ id: uid(), line: lineIds.get(c.line), at: num(c.at, 0, 4000, 0), text: c.text.slice(0, 1000), by: people.get(c.by) ?? null, ...(people.has(c.who) ? { who: people.get(c.who) } : {}), aloud: !!c.aloud, done: !!c.done }))
      : lines.flatMap(l => l.note.split(' · ').flatMap(sentences).map(t => ({ id: uid(), line: l.id, at: 0, text: t, by: l.track, aloud: false, done: false })));
    return {
      places: list(s.places, 100).filter(x => typeof x.name === 'string').map(x => ({ name: x.name.slice(0, 60), x: num(x.x, 0, 100, 1), y: num(x.y, 0, 100, 1) })),
      id: uid(), name: text(s.name, `Scene ${n + 1}`), setting: text(s.setting, '', 1000), preset: Object.hasOwn(PRESETS, s.preset) ? s.preset : 'custom',
      room: { open: !!r.open, shape: goodShape(r.shape), label: text(r.label, '', 40), splits: splitsOf(r.splits), stage: patchOf(r.stage, q => ({ h: num(q.h, 0.1, 3, 0.6) })), seats: patchOf(r.seats, q => ({ rise: num(q.rise, 0, 0.6, 0), full: num(q.full, 0, 1, 0) })), w: num(r.w, 2, 40, base.w), d: num(r.d, 2, 30, base.d), h: num(r.h, 2, 16, base.h),
        walls: mat(r.walls, 'plaster'), floor: mat(r.floor, 'wood'), ceiling: mat(r.ceiling, 'plaster'), furnish: num(r.furnish, 0, 1, 0.5) },
      ear: who(s.ear), tracks, script: lines.length ? { lines, cues } : null,
    };
  });
  return link({ format: 'hearabouts', version: 2, name: text(raw.name, 'Untitled story'), volume: num(raw.volume, 0, 3, 1.5), detail: ['auto', 'full', 'light'].includes(raw.detail) ? raw.detail : 'auto', cast, scenes: scenes.length ? scenes : [newScene()] });
}

/** The first 44 bytes of a 16-bit stereo WAV holding `bytes` of sound. */
export function wavHeader(bytes, rate = RATE) {
  const v = new DataView(new ArrayBuffer(44)), str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + bytes, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, bytes, true);
  return v.buffer;
}
