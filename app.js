import { MATERIALS, acoustics, bearing, clarity, createSpace, paths } from './engine.js';
import { MAX_ROOMS, SHAPES, cellAt, cellsOf, doorGoal, doorVoices, doorsMove, geo, goodShape, groundAt, keepIn, moveDoor, outline, patch, restRoom, roomAt, route, seatsOf, settingsOf, wallsOf } from './rooms.js';
import * as M from './project.js';
import * as X from './match.js';
import { durations, gather } from './files.js';
import { createView } from './view3d.js';
import { zip } from './zip.js';

const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
let sayTimer = 0;
/** Shows a hint. It fades after a while, unless something is waiting for the person to act. */
const say = t => { $('msg').textContent = $('scMsg').textContent = t; $('msg').classList.remove('old'); clearTimeout(sayTimer); const fade = () => { if (document.querySelector('#view.draw') || recording || recMove || editing) sayTimer = setTimeout(fade, 3000); else $('msg').classList.add('old'); }; sayTimer = setTimeout(fade, 9000 + t.length * 40); };
const COLORS = ['#c22f13', '#1f7a4d', '#7b3fb5', '#a35a00', '#0b7285', '#b0246b', '#4d5a10', '#5c4a42'];
const FLOOR = { plaster: '#e3dccf', brick: '#d08a70', concrete: '#b4b8ba', tile: '#a8d4dc', glass: '#c5e6ea', wood: '#d9a066', carpet: '#c39abb', curtain: '#b98292', acoustic: '#a19da8', grass: '#9cc574' };
const DARK = '#231629', BLUE = '#1b45c2';

// ---------- State ----------
let S = M.newStory(), cur = 0, openAt = 0;       // the whole story, and which scene is open
const P = {};                        // the open scene and the story's settings, read and written as one thing
for (const k of ['name', 'volume', 'detail']) Object.defineProperty(P, k, { get: () => S[k], set: v => { S[k] = v; } });
for (const k of ['room', 'preset', 'ear', 'tracks', 'script', 'places']) Object.defineProperty(P, k, { get: () => S.scenes[cur][k], set: v => { S.scenes[cur][k] = v; } });
const bank = new Map();              // sound id -> { name, buffer, peaks }, only for scenes near the open one
const lens = new Map();              // sound id -> seconds, for every sound in the story
const kept = new Set();              // sounds safely stored in the browser, so they can leave memory
let sel = { who: P.tracks[0].id, clip: null, key: null };
let tab = 'voice', pos = 0, pps = 40, history = [], future = [], last = '';
const track = id => P.tracks.find(t => t.id === id);
const whoOf = id => (id === 'ear' ? P.ear : track(id));
const clipOf = id => { for (const t of P.tracks) { const c = t.clips.find(x => x.id === id); if (c) return [t, c]; } return [null, null]; };
const selTrack = () => track(sel.who) || P.tracks[0];

function commit(note) {
  const now = JSON.stringify(S);
  if (now === last) return;
  if (last) { history.push({ s: last, at: openAt }); while (history.length > 200 || (history.length > 3 && history.length * last.length > 6e7)) history.shift(); }
  last = now; future = []; openAt = cur; autosave();
  if (note) say(note);
  refresh(true);
}
function restore(from, to) {
  if (!from.length) return;
  const h = from.pop(); to.push({ s: last, at: cur }); last = h.s; S = M.link(JSON.parse(last)); cur = openAt = clamp(h.at, 0, S.scenes.length - 1);
  pickWho(); autosave(); refresh(true); loadSounds();
}
function pickWho(id = sel.who) { sel = { who: whoOf(id) ? id : P.tracks[0]?.id || 'ear', clip: null, key: null }; }
const newPart = (person, x, y) => { const t = M.newPart(person.id, x, y); P.tracks.push(t); M.link(S); return t; };

/** Opens another scene. Its sounds are read in, and those of far-off scenes are let go. */
async function openScene(i, { quiet = false } = {}) {
  cueSel = null; if (aim) setAim(null);
  if (i < 0 || i >= S.scenes.length || recording) return;
  if (playing) halt(0);
  cur = openAt = i; pos = 0; pickWho(); at1 = 0; autosave(); $('tl').scrollTop = 0;
  await loadSounds(); syncAudio(); refresh(true); if (!quiet) say('');
}
async function loadSounds(...also) {
  const near = [cur - 1, cur, cur + 1, ...also], want = i => (S.scenes[i]?.tracks ?? []).flatMap(t => t.clips.map(c => c.sound));
  const keep = new Set(near.flatMap(want)); for (const id of bank.keys()) if (kept.has(id) && !keep.has(id)) bank.delete(id);
  const missing = [...new Set([cur, ...also].flatMap(want))].filter(id => !bank.has(id)); if (!missing.length) return;
  await Promise.all(missing.map(async id => { try { const s = await idb('readonly', t => t.objectStore('sound').get(id)); if (s) hold(id, s.name, soundOf(s)); } catch { /* shown as an empty clip */ } }));
  refresh(true);
}
const undo = () => restore(history, future), redo = () => restore(future, history);

// ---------- Autosave ----------
let db = null; // the database keeps its early name so that saved stories are not lost
const idb = (mode, run) => new Promise((ok, no) => { if (!db) return no(); const t = db.transaction(['doc', 'sound', 'info'], mode); const r = run(t); t.oncomplete = () => ok(r?.result); t.onerror = t.onabort = () => no(t.error); });
const openDb = () => new Promise(ok => {
  try {
    const r = indexedDB.open('voice-studio', 2);
    r.onupgradeneeded = () => { for (const n of ['doc', 'sound', 'info']) if (!r.result.objectStoreNames.contains(n)) r.result.createObjectStore(n); };
    r.onsuccess = () => { db = r.result; db.onversionchange = () => db.close(); ok(); }; r.onerror = r.onblocked = () => ok();
  } catch { ok(); }
});
let saveTimer; function autosave() { clearTimeout(saveTimer); saveTimer = setTimeout(() => idb('readwrite', t => { t.objectStore('doc').put(last, 'project'); t.objectStore('doc').put(cur, 'at'); }).catch(() => {}), 250); }
const soundOf = s => s.x || Float32Array.from(s.pcm, v => v / 32767); // early versions stored `x`
async function recall() {
  await openDb(); if (!db) return false;
  try {
    const text = await idb('readonly', t => t.objectStore('doc').get('project')); if (!text) return false;
    const all = f => idb('readonly', f), ids = await all(t => t.objectStore('sound').getAllKeys()), infoIds = await all(t => t.objectStore('info').getAllKeys()), infos = await all(t => t.objectStore('info').getAll());
    infoIds.forEach((id, i) => lens.set(id, infos[i].seconds));
    for (const id of ids) {
      if (!text.includes(id)) { idb('readwrite', t => { t.objectStore('sound').delete(id); t.objectStore('info').delete(id); }).catch(() => {}); continue; }
      kept.add(id);
      if (!lens.has(id)) { const s = await all(t => t.objectStore('sound').get(id)), seconds = (s.x || s.pcm).length / M.RATE; lens.set(id, seconds); idb('readwrite', t => t.objectStore('info').put({ seconds }, id)).catch(() => {}); }
    }
    S = M.clean(JSON.parse(text), lens); cur = clamp(await all(t => t.objectStore('doc').get('at')) || 0, 0, S.scenes.length - 1); return true;
  } catch { return false; }
}
function hold(id, name, x) {
  const buffer = new AudioBuffer({ length: x.length, numberOfChannels: 1, sampleRate: M.RATE }); buffer.copyToChannel(x, 0);
  bank.set(id, { name, buffer, peaks: M.peaksOf(x, Math.ceil(buffer.duration * 100)) }); lens.set(id, buffer.duration);
}
function addSound(name, x, id = M.uid(), near = true) {
  if (near || !db) hold(id, name, x); else lens.set(id, x.length / M.RATE);
  const pcm = Int16Array.from(x, v => clamp(v, -1, 1) * 32767);
  idb('readwrite', t => { t.objectStore('sound').put({ name, pcm }, id); t.objectStore('info').put({ seconds: x.length / M.RATE }, id); }).then(() => kept.add(id)).catch(() => {});
  return id;
}

// ---------- Playback ----------
let stopAt = null;                   // plays one take, then stops
let onward = false;                  // waiting to go on to the next scene
let ctx, out, space, strips = new Map(), nodes = [], t0 = 0, playing = false, recording = null;
const held = {};                     // things being dragged right now, overriding their movement
const poseIn = (r, w, t, over) => { const p = over || M.poseAt(w, t), q = keepIn(r, p), g = groundAt(r, q.x, q.y); return { ...q, g, z: clamp(w.z + g, 0.1, r.open ? 6 : r.h - 0.1), f: p.f }; };
const pose = (id, t) => poseIn(P.room, whoOf(id), t, held[id]);
/** The room at a moment: its doors swing as the scene plays. */
const roomNow = (t = now()) => roomAt(P.room, t);
const doorOf = id => doorVoices(P.room).find(k => k.id === id), voices = () => [...P.tracks, ...doorVoices(P.room)];
const sceneAt = (id, t) => { const e = pose('ear', t); return { room: roomNow(t), ear: e, facing: e.f, voice: id.startsWith('door:') ? doorOf(id) : pose(id, t) }; };
const audible = t => !t.mute && (t.solo || !S.cast.some(x => x.solo));
const FULL = matchMedia('(pointer:coarse)').matches ? 1 : 3; // voices a phone or a computer can play live with every bounce
const now = () => (playing || recording ? Math.max(0, ctx.currentTime - t0) : pos);

function audio() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
    out = ctx.createGain(); const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -3; limit.knee.value = 0; limit.ratio.value = 20; limit.attack.value = 0.002; limit.release.value = 0.1;
    out.connect(limit); limit.connect(ctx.destination);
  }
  ctx.resume(); syncAudio();
}
function syncAudio(roomToo = true) {
  if (!ctx) return;
  if (!space) space = createSpace(ctx, out);
  if (roomToo) { space.room(restRoom(P.room)); space.listen(hearing(now())); }
  for (const [id, s] of strips) if (!track(id) && !doorOf(id)) { s.g.disconnect(); s.v?.remove(); strips.delete(id); }
  for (const t of voices()) {
    if (!strips.has(t.id)) strips.set(t.id, { g: ctx.createGain(), v: null });
    const on = audible(t) && !(recording && recording.track === t.id);
    strips.get(t.id).g.gain.setTargetAtTime(on ? t.gain : 0, ctx.currentTime, 0.02);
  }
  out.gain.setTargetAtTime(P.volume, ctx.currentTime, 0.02); tend(); place();
}
const speaking = (t, a, b) => t.clips.some(c => c.start < b && M.clipEnd(c) > a);
/** Gives a place in the room only to people who are speaking, so a large cast costs no more than a small one. */
function tend() {
  const t = now();
  for (const k of voices()) {
    const s = strips.get(k.id); if (!s) continue; const want = playing && speaking(k, t - 0.6, t + 0.6);
    if (want && !s.v) {
      const busy = [...strips.values()].filter(x => x.v).length;
      s.v = space.voice({ detail: P.detail === 'auto' ? (busy < FULL ? 'full' : 'light') : P.detail }); s.v.place(sceneAt(k.id, t), true); s.g.connect(s.v.input);
    } else if (!want && s.v) { s.g.disconnect(); s.v.remove(); s.v = null; }
  }
}
const hearing = t => { const e = pose('ear', t); return { room: roomNow(t), ear: e, facing: e.f }; };
function place() { const t = now(); space?.listen(hearing(t)); for (const [id, s] of strips) if (s.v && (track(id) || doorOf(id))) s.v.place(sceneAt(id, t)); }

/** Starts one clip, with its fades, from project time `from`. `at` maps project time to context time. */
function startClip(c, clip, to, from, at, until = Infinity) {
  const end = M.clipEnd(clip), sound = clip.sound.startsWith('door:') ? doorSound(clip.sound) : bank.get(clip.sound)?.buffer; if (end <= from + 0.005 || clip.start >= until || !sound) return null;
  const s = c.createBufferSource(), g = c.createGain(), begin = Math.max(from, clip.start), len = M.clipLength(clip);
  s.buffer = sound; s.connect(g); g.connect(to);
  const level = t => clip.gain * M.fadeAt(clip, t - clip.start);
  g.gain.setValueAtTime(level(begin), at(begin));
  for (const p of [clip.start + clip.fadeIn, end - clip.fadeOut, end].sort((a, b) => a - b)) if (p > begin) g.gain.linearRampToValueAtTime(clip.gain * M.fadeAt({ ...clip }, Math.min(len, p - clip.start)), at(p));
  s.start(at(begin), clip.in + begin - clip.start, Math.min(end, until) - begin);
  return s;
}
function silence() { nodes.forEach(n => { try { n.stop(); } catch { /* ended */ } n.disconnect(); }); nodes = []; }
function begin(from, until = null) {
  stopAt = until;
  audio(); silence(); t0 = ctx.currentTime + 0.05 - from; playing = true; onward = false; pos = from; tend(); place();
  for (const t of voices()) for (const c of t.clips) { const n = startClip(ctx, c, strips.get(t.id).g, from, x => x + t0); if (n) nodes.push(n); }
  showPlay();
}
function halt(where = now()) { if (playing) pos = where; playing = false; onward = false; silence(); tend(); if (recMove) setRecMove(false); showPlay(); refresh(); }
function reschedule() { if (playing) begin(now(), stopAt); }
function toggle() { if (recording) return stopRecording(); if (playing) halt(); else begin(pos >= M.projectEnd(P) - 0.05 ? 0 : pos); }
function seek(t) { pos = Math.max(0, t); if (playing) begin(pos); else { place(); draw(); frameUi(); } }
function showPlay() { $('play').textContent = playing ? 'Pause' : 'Play'; }
setInterval(() => {
  if (!playing && !recording) return;
  tend(); place(); const t = now(), end = M.projectEnd(P); if (!playing || recMove) return;
  if (stopAt !== null) { if (t > stopAt) halt(); return; }
  const more = $('playOn').checked && cur < S.scenes.length - 1, ring = more ? Math.min(1.5, ringOf(restRoom(P.room))) : 0; // let the room die away before leaving it
  if (more && !onward && t > end - 10) { onward = true; loadSounds(cur + 1); }
  if (t > end + 0.3 + ring) { if (more) { const next = cur + 1; openScene(next, { quiet: true }).then(() => { if (cur === next) begin(0); }); } else halt(0); }
}, 25);

// ---------- Movement ----------
let recMove = false, drawing = false, take = null;
function setRecMove(on) {
  if (!on && take) endTake();
  recMove = on; $('recM').setAttribute('aria-pressed', on); $('recM').classList.toggle('on', on); $('recM').textContent = on ? 'Stop recording' : 'Record movement';
  if (on) { setDraw(false); if (!playing) begin(pos); say('Drag a voice or yourself now. The movement is recorded as the scene plays.'); }
}
function setDraw(on) { drawing = on; $('drawM').setAttribute('aria-pressed', on); $('view').classList.toggle('draw', on); if (on) { if (recMove) setRecMove(false); say(`Draw a line on the floor for ${sel.who === 'ear' ? 'you' : selTrack().name} to walk along.`); } }
function endTake() {
  const t = take; take = null; if (!t) return;
  const w = whoOf(t.id); delete held[t.id];
  if (t.keys.length > 1) { M.putPath(w, M.simplify(M.steady(t.keys))); commit('Movement recorded. Play it back to check.'); }
}
/** Moves something: sets its fixed place, or a movement point at the playhead if it already moves. */
function setPose(id, p) {
  const w = whoOf(id);
  if (w.keys.length) M.putPath(w, [{ t: Math.round(now() * 100) / 100, x: p.x, y: p.y, f: p.f }]);
  else Object.assign(w, { x: p.x, y: p.y, f: p.f });
}

// ---------- Floor plan ----------
let map = { s: 50, x: 0, y: 0 }, flat = { zoom: 1, x: 0, y: 0 }, drag = null, stroke = null;
const px = p => [map.x + p.x * map.s, map.y - p.y * map.s];
const at = e => { const r = $('stage').getBoundingClientRect(); return { x: (e.clientX - r.left - map.x) / map.s, y: (map.y - e.clientY + r.top) / map.s }; };
let when = new Map(); // who is in the room, and at what times
const present = (id, t) => (when.get(id) || []).some(r => t >= r.a && t < r.b) || !!track(id)?.clips.some(c => t >= c.start && t < M.clipEnd(c));
/** Redraws the room, in whichever view is open. */
function draw() { if (look === 'plan') drawPlan(); else drawSolid(); tellWhere(); }
const poly2 = l => `M${l.map(([x, y]) => px({ x, y }).map(n => n.toFixed(1)).join(' ')).join('L')}`;
/** The floors, walls and doors of a divided space. */
function planRooms() {
  const r = roomNow(), g = geo(r); if (g.cells.length < 2) return ''; const s = Math.max(4, 0.12 * map.s);
  return g.cells.map(c => `<path d="${poly2(c.poly)}Z" fill="${FLOOR[settingsOf(r, c.k).floor]}"/>`).join('') + g.solid.map(w => `<path d="${poly2([w.a, w.b])}" stroke="${DARK}" stroke-width="${s}" stroke-linecap="round"/>`).join('')
    + g.chords.map(c => { const u = (c.open * 95 * Math.PI) / 180, t = [c.t[0] * Math.cos(u) - c.t[1] * Math.sin(u), c.t[0] * Math.sin(u) + c.t[1] * Math.cos(u)]; return `<path d="${poly2([c.p, [c.p[0] + t[0] * c.wide, c.p[1] + t[1] * c.wide]])}" stroke="#8a4f1d" stroke-width="${Math.max(3, s * 0.55)}" stroke-linecap="round"/>`; }).join('')
    + g.cells.map(c => { const [x, y] = px({ x: c.mid[0], y: c.mid[1] }); return `<text x="${x}" y="${y}" text-anchor="middle" fill="${DARK}" fill-opacity=".55" style="font-weight:700">${esc(settingsOf(r, c.k).name)}</text>`; }).join('');
}
function drawPlan() {
  const svg = $('stage'), W = svg.clientWidth || 600, H = svg.clientHeight || 360, r = P.room, t = now();
  const fw = W * (1 - pad.l - pad.r), fh = H * (1 - pad.t - pad.b), s = Math.min((fw - 44) / r.w, (fh - 44) / r.d) * flat.zoom; map = { s, x: W * pad.l + (fw - r.w * s) / 2 + flat.x, y: H * pad.t + (fh + r.d * s) / 2 + flat.y };
  const x0 = map.x, y0 = map.y - r.d * s, step = Math.max(r.w, r.d) > 14 ? 5 : 1; let grid = '';
  for (let i = step; i < r.w; i += step) grid += `M${x0 + i * s} ${y0}V${map.y}`;
  for (let i = step; i < r.d; i += step) grid += `M${x0} ${map.y - i * s}H${x0 + r.w * s}`;
  const e = pose('ear', t), [ex, ey] = px(e);
  const line = w => `M${w.keys.map(k => px(k).map(n => n.toFixed(1)).join(' ')).join('L')}`;
  const edge = `M${outline(r).map(([x, y]) => px({ x, y }).map(n => n.toFixed(1)).join(' ')).join('L')}Z`, area = (q, style) => { const a = patch(r, q), [x, y] = px({ x: a.x, y: a.y + a.d }); return `<rect x="${x}" y="${y}" width="${a.w * s}" height="${a.d * s}" ${style}/>`; }, tint = r.seats && !r.open ? tintsNow() : null;
  let html = `<defs><clipPath id="planWalls"><path d="${edge}"/></clipPath></defs>${r.open ? `<rect width="${W}" height="${H}" fill="${FLOOR[r.floor]}"/>` : `<path d="${edge}" fill="${FLOOR[r.floor]}" stroke="${FLOOR[r.walls]}" stroke-width="16" stroke-linejoin="round" paint-order="stroke"/><path d="${edge}" fill="none" stroke="${DARK}" stroke-width="2"/>${planRooms()}`}<g clip-path="url(#planWalls)">${r.open || !r.stage ? '' : area(r.stage, `fill="#c98f5a" stroke="${DARK}" stroke-width="2"`)}${r.open ? '' : seatsOf(r).map((q, i) => { const [x, y] = px(q), k = Math.max(2, 0.46 * s); return `<rect x="${(x - k / 2).toFixed(1)}" y="${(y - k / 2).toFixed(1)}" width="${k.toFixed(1)}" height="${k.toFixed(1)}" rx="${(k / 4).toFixed(1)}" fill="${tint ? tint[i] : '#8c3a4b'}"/>`; }).join('')}</g><path d="${grid}" stroke="${DARK}" stroke-opacity=".13" clip-path="url(#planWalls)"/>${(P.places || []).map(q => { const [x, y] = px(q); return `<rect x="${x - 7}" y="${y - 7}" width="14" height="14" rx="3" fill="#fff" fill-opacity=".8" stroke="${DARK}" stroke-width="1.5"/><text x="${x}" y="${y + 22}" text-anchor="middle" fill="${DARK}" fill-opacity=".8">${esc(q.name)}</text>`; }).join('')}`;
  if (sel.who !== 'ear' && track(sel.who)) {
    const v = pose(sel.who, t), run = l => `M${l.map(p => px(p).map(n => n.toFixed(1)).join(' ')).join('L')}`, b = r.open ? '' : soundPaths(v, e).filter(l => l[1][2] > 0.01 && l[1][2] < r.h - 0.01).map(l => run(l.map(([x, y]) => ({ x, y })))).join('');
    html += `<path d="${b}" fill="none" stroke="${DARK}" stroke-opacity=".32" stroke-dasharray="3 6"/><path d="${run(route(r, v, e))}" fill="none" stroke="${COLORS[track(sel.who).color]}" stroke-width="3" stroke-linejoin="round"/>`;
  }
  for (const w of [P.ear, ...P.tracks.filter(k => k.id === sel.who || present(k.id, t))]) if (w.keys.length > 1) html += `<path d="${line(w)}" fill="none" stroke="#fff" stroke-width="6" stroke-opacity=".55" stroke-linejoin="round"/><path d="${line(w)}" fill="none" stroke="${w === P.ear ? BLUE : COLORS[w.color]}" stroke-width="2.5" stroke-linejoin="round"/>`;
  const label = (x, y, text) => `<text x="${x}" y="${y + (y > map.y - 46 ? -26 : 36)}" text-anchor="middle" fill="${DARK}" stroke="#fff" stroke-width="4" stroke-linejoin="round" paint-order="stroke">${esc(text)}</text>`;
  const ring = (x, y, id) => (sel.who === id ? `<circle cx="${x}" cy="${y}" r="24" fill="none" stroke="${DARK}" stroke-width="2.5"/>` : '');
  const a = (e.f * Math.PI) / 180, tx = ex + Math.sin(a) * 46, ty = ey - Math.cos(a) * 46;
  html += `<g class="grab" data-drag="ear" tabindex="0" role="button" aria-label="You, ${e.x.toFixed(1)} by ${e.y.toFixed(1)} metres"><circle cx="${ex}" cy="${ey}" r="28" fill="transparent"/>${ring(ex, ey, 'ear')}
    <g transform="translate(${ex} ${ey}) rotate(${e.f})"><path d="M-6 -15L0 -25L6 -15Z" fill="${BLUE}"/><circle r="16" fill="${BLUE}" stroke="#fff" stroke-width="2"/><path d="M-16 0A16 16 0 0 1 16 0" fill="none" stroke="${DARK}" stroke-width="4"/><rect x="-22" y="-8" width="9" height="16" rx="4" fill="${DARK}"/><rect x="13" y="-8" width="9" height="16" rx="4" fill="${DARK}"/></g>${label(ex, ey, 'You')}</g>
    <g class="grab" data-drag="turn"><circle cx="${tx}" cy="${ty}" r="18" fill="transparent"/><circle cx="${tx}" cy="${ty}" r="6" fill="#fff" stroke="${BLUE}" stroke-width="3"/></g>`;
  for (const k of P.tracks.filter(x => x.id === sel.who || held[x.id] || present(x.id, t)).sort((x, y) => (x.id === sel.who) - (y.id === sel.who))) {
    const v = pose(k.id, t), [x, y] = px(v), talk = audible(k) && k.clips.some(c => t >= c.start && t < M.clipEnd(c)) && (playing || recording);
    html += `<g class="grab" ${present(k.id, t) ? '' : 'opacity=".45"'} data-drag="${k.id}" tabindex="0" role="button" aria-label="${esc(k.name)}, ${v.x.toFixed(1)} by ${v.y.toFixed(1)} metres"><circle cx="${x}" cy="${y}" r="${talk ? 27 : 26}" fill="${talk ? COLORS[k.color] : 'transparent'}" fill-opacity=".3"/>${ring(x, y, k.id)}
      <circle cx="${x}" cy="${y}" r="15" fill="${COLORS[k.color]}" stroke="#fff" stroke-width="2" ${audible(k) ? '' : 'fill-opacity=".45"'}/><path d="M${x - 5} ${y - 3}v6M${x} ${y - 6}v12M${x + 5} ${y - 3}v6" stroke="#fff" stroke-width="3" stroke-linecap="round"/>${label(x, y, present(k.id, t) ? k.name : `${k.name} (offstage)`)}</g>`;
  }
  if (stroke) html += `<path d="M${stroke.map(p => px(p).join(' ')).join('L')}" fill="none" stroke="${DARK}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`;
  html += mapNodes().map(n => { const [x, y] = px(n); return `<g class="grab" data-node="${n.id}:${n.is.join()}" tabindex="0" role="button" aria-label="${nodeName(n)}"><circle cx="${x}" cy="${y}" r="13" fill="transparent"/><circle cx="${x}" cy="${y}" r="${n.on ? 8 : 5.5}" fill="${n.on ? n.c : '#fff'}" stroke="${n.on ? '#fff' : n.c}" stroke-width="2.5"/></g>`; }).join('');
  if (editing && !r.open) html += handles();
  const focus = document.activeElement?.dataset?.drag, held2 = document.activeElement?.dataset?.edit, held3 = svg.contains(document.activeElement) && document.activeElement.dataset?.node;
  svg.innerHTML = html;
  if (focus) svg.querySelector(`[data-drag="${focus}"]`)?.focus({ preventScroll: true }); else if (held3) svg.querySelector(`[data-node="${held3}"]`)?.focus({ preventScroll: true }); else if (held2) svg.querySelector(`[data-edit="${held2}"]`)?.focus({ preventScroll: true });
}
function tellWhere() {
  const t = now(), id = sel.who !== 'ear' && track(sel.who) ? sel.who : P.tracks[0]?.id;
  if (id) {
    const sc = sceneAt(id, t), way = route(P.room, sc.ear, sc.voice), m = Math.hypot(sc.voice.x - sc.ear.x, sc.voice.y - sc.ear.y, sc.voice.z - sc.ear.z), b = Math.round(bearing(sc)), q = Math.abs(b);
    $('where').textContent = !present(id, t) ? `${track(id).name} is offstage now` : `${track(id).name} is ${m.toFixed(1)} m away, ${m < 0.1 ? 'on top of you' : q < 8 ? 'straight ahead' : q > 172 ? 'directly behind you' : `${q}° to your ${b > 0 ? 'right' : 'left'}${q > 100 ? ', behind you' : ''}`}${cellsOf(P.room).length > 1 && cellAt(P.room, sc.voice.x, sc.voice.y) !== cellAt(P.room, sc.ear.x, sc.ear.y) ? `, in the next room (${settingsOf(P.room, cellAt(P.room, sc.voice.x, sc.voice.y)).name})` : way.length > 2 ? ', round the corner' : ''}`;
  } else $('where').textContent = 'Add a voice to begin.';
}
// ---------- 3D and seat views ----------
let look = 'plan', solid = null; const tags = new Map(), fingers = new Map();
const HOUSE = [0.165, 0.063, 0.153], PALE = '#f6eef7';
function setLook(to, quietly = false) {
  if (to !== 'plan' && !solid) { try { solid = createView($('solid')); } catch { if (!quietly) say('This browser cannot show 3D. The plan still does everything.'); quietly = true; to = 'plan'; } }
  look = to; coast = null; if (!quietly) keep('view', to);
  $('stage').style.display = to === 'plan' ? '' : 'none'; $('solid').hidden = $('tags').hidden = to === 'plan'; $('view').dataset.look = to;
  document.querySelectorAll('[data-look-to]').forEach(b => b.setAttribute('aria-pressed', b.dataset.lookTo === to));
  $('solid').setAttribute('aria-label', to === 'seat' ? 'The view from your seat. Left and right arrows turn your head, up and down step forwards and back.' : 'The room in 3D. Arrow keys turn it, plus and minus zoom. Use the name tags to move people.');
  flat = { zoom: 1, x: 0, y: 0 }; draw(); if (quietly) return; if (to === 'plan') say(''); else if (to === 'orbit') say('Drag the room to turn it, or with Shift to slide it. Scroll or pinch to zoom. Drag the ↕ beside a name to raise someone.'); else if (to === 'seat') say('This is what you see from where you sit. Drag to turn your head.');
}
const shownPeople = t => P.tracks.filter(x => x.id === sel.who || held[x.id] || present(x.id, t));
const speakingNow = (k, t) => audible(k) && (playing || recording) && k.clips.some(c => t >= c.start && t < M.clipEnd(c));
/** The direct path and the first bounce off each surface, as in the engine. */
function soundPaths(v, e) {
  const r = roomNow(); if ((r.shape || r.splits) && !r.open) return paths({ room: r, voice: v, ear: e, facing: 0 }).filter(p => p.order === 1 && p.pts && p.gain > 1e-3 && !(p.id === 'df' && r.seats)).map(p => p.pts); const out = [], faces = r.open ? [['z', 0]] : [['x', 0], ['x', r.w], ['y', 0], ['y', r.d], ['z', 0], ['z', r.h]];
  for (const [ax, wall] of faces) { const p = Math.abs(v[ax] - wall), q = Math.abs(e[ax] - wall), u = p + q ? p / (p + q) : 0.5, hit = {}; for (const k of 'xyz') hit[k] = k === ax ? wall : v[k] + (e[k] - v[k]) * u; out.push([[v.x, v.y, v.z], [hit.x, hit.y, hit.z], [e.x, e.y, e.z]]); }
  return out;
}
function drawSolid() {
  const t = now(), r = roomNow(t), seat = look === 'seat', e = pose('ear', t), ground = w => w.keys.flatMap((k, i) => { const n = w.keys[i + 1], m = n && (r.stage || r.seats) ? Math.ceil(Math.hypot(n.x - k.x, n.y - k.y) / 0.4) : 1; return Array.from({ length: m || 1 }, (_, u) => { const x = n ? k.x + ((n.x - k.x) * u) / m : k.x, y = n ? k.y + ((n.y - k.y) * u) / m : k.y; return [x, y, groundAt(r, x, y) + 0.03]; }); }), lines = [], people = shownPeople(t).map(k => ({ id: k.id, ...pose(k.id, t), color: COLORS[k.color], alpha: present(k.id, t) ? 1 : 0.35, selected: sel.who === k.id, talking: speakingNow(k, t) }));
  if (!seat) for (const w of [P.ear, ...shownPeople(t)]) if (w.keys.length > 1) lines.push({ points: ground(w), color: w === P.ear ? BLUE : COLORS[w.color], width: 1.1 });
  if (stroke) lines.push({ points: stroke.map(p => [p.x, p.y, groundAt(r, p.x, p.y) + 0.04]), color: DARK, width: 2.6 });
  const s = people.find(p => p.selected); if (s && !seat) { for (const points of soundPaths(s, e)) lines.push({ points, color: PALE, alpha: 0.55, width: 0.45 }); const way = route(r, s, e); lines.push({ points: way.map((p, i) => [p.x, p.y, s.z + ((e.z - s.z) * i) / (way.length - 1)]), color: s.color, width: 1 }); }
  solid.pad = pad; solid.draw({ room: r, tone: FLOOR, floor: FLOOR[r.floor], sky: r.open ? (matchMedia('(prefers-color-scheme:dark)').matches ? [0.1, 0.13, 0.2] : [0.78, 0.88, 0.94]) : seat ? [0.1, 0.08, 0.11] : HOUSE, ink: PALE, seat, people, ear: { ...e, color: BLUE, selected: sel.who === 'ear' }, lines, places: (P.places || []).map(q => ({ ...q, g: groundAt(r, q.x, q.y) })), tints: r.seats && !r.open ? tintsNow() : null });
  drawTags(people, e, seat);
}
const tagWide = text => text.length * 8.2 + 26;
/** Name tags are real buttons over the picture, so people can be found and moved without a mouse. */
function drawTags(people, e, seat) {
  const { W, H } = solid.size(), seen = new Set(), taken = [], edge = { left: 0, right: 0 };
  const want = [...people.map(p => ({ id: p.id, p: [p.x, p.y, p.z + 0.24], text: p.alpha < 1 ? `${track(p.id).name} (offstage)` : track(p.id).name, on: p.selected, c: p.color, talk: p.talking })), ...(seat ? [] : [{ id: 'ear', p: [e.x, e.y, e.z + 0.26], text: 'You', on: sel.who === 'ear', c: BLUE }]), ...(P.places || []).map(q => ({ id: `place:${q.name}`, p: [q.x, q.y, groundAt(P.room, q.x, q.y) + 0.36], text: q.name, place: true }))];
  for (const w of want) w.s = solid.screen(w.p);
  want.sort((a, b) => !!b.on - !!a.on || a.s.depth - b.s.depth); const who = want.find(w => w.on); if (who && !seat && !who.s.behind) want.splice(1, 0, { id: 'raise', p: who.p, s: who.s, text: '↕', c: who.c });
  for (const w of want) {
    seen.add(w.id); let b = tags.get(w.id); if (!b) { b = document.createElement(w.place ? 'span' : 'button'); if (!w.place) b.dataset.drag = w.id; if (w.id === 'raise') { b.tabIndex = -1; b.title = 'Drag up or down to change the height'; b.setAttribute('aria-hidden', 'true'); } $('tags').append(b); tags.set(w.id, b); }
    const s = w.s; let x = s.x, y = s.y, text = w.text, cls = ''; const out = s.behind || x < 0 || x > W, side = seat && !w.place && out ? (Math.sin(((Math.atan2(w.p[0] - e.x, w.p[1] - e.y) * 180) / Math.PI - e.f) * Math.PI / 180) >= 0 ? 'right' : 'left') : '';
    if (side) { x = side === 'right' ? W * (1 - pad.r) - 8 : 8; y = H / 2 + edge[side]++ * 34; text = side === 'right' ? `${w.text} ›` : `‹ ${w.text}`; cls = side; }
    else if (!out) { // Tags climb over one another rather than overlap.
      const wide = tagWide(text) / 2; x = Math.max(wide, Math.min(W - wide, x)); y = Math.min(H - 6, y); if (w.id === 'raise') { x = s.x + tagWide(who.text) / 2 + 20; y = who.y; }
      for (let k = 0; k < 12; k++) { const hit = taken.find(q => Math.abs(q.x - x) < q.wide + wide && Math.abs(q.y - y) < 28); if (!hit || w.id === 'raise') break; y = hit.y - 29; } y = Math.max(28 + pad.t * H, y); taken.push({ x, y, wide }); w.y = y;
    }
    b.className = cls; b.hidden = out && !side; if (b.textContent !== text) b.textContent = text; b.classList.toggle('on', !!w.on); b.classList.toggle('talk', !!w.talk); b.style.setProperty('--c', w.c || DARK); b.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }
  if (!seat) for (const n of mapNodes()) {
    const id = `node:${n.id}:${n.is.join()}`, s = solid.screen([n.x, n.y, groundAt(P.room, n.x, n.y) + 0.03]); seen.add(id); let b = tags.get(id); if (!b) { b = document.createElement('button'); b.dataset.node = id.slice(5); b.innerHTML = ''; b.setAttribute('aria-label', nodeName(n)); $('tags').append(b); tags.set(id, b); }
    b.className = `node${n.on ? ' on' : ''}`; b.hidden = s.behind; b.style.setProperty('--c', n.c); b.style.transform = `translate(${Math.round(s.x)}px, ${Math.round(s.y)}px)`;
  }
  for (const [id, b] of tags) if (!seen.has(id)) { b.remove(); tags.delete(id); }
}
const inView = e => { const r = $('view').getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
/** The spot under the pointer, on the floor or at height z. Null when it points past the horizon. */
const spotAt = (e, z = 0) => (look === 'plan' ? at(e) : solid.level(...inView(e), z));
/** What the pointer is on: a person, 'turn' (which way you face), 'raise' (the handle by a name), or nothing. */
function grabbed(e) {
  const tag = e.target.closest('[data-drag]'); if (tag) return tag.dataset.drag; if (look === 'plan') return null;
  const [x, y] = inView(e), t = now(), near = (p, r) => { const s = solid.screen(p); return !s.behind && Math.hypot(s.x - x, s.y - y) < r ? s.depth : Infinity; }, ear = pose('ear', t), seat = look === 'seat';
  if (!seat) {
    const f = (ear.f * Math.PI) / 180; if (near([ear.x + Math.sin(f) * 0.7, ear.y + Math.cos(f) * 0.7, ear.z], 18) < Infinity) return 'turn';
  }
  let best = null, close = Infinity;
  for (const [id, p] of [...shownPeople(t).map(k => [k.id, pose(k.id, t)]), ...(seat ? [] : [['ear', ear]])]) {
    const a = solid.screen([p.x, p.y, p.z + 0.1]), b = solid.screen([p.x, p.y, p.z - p.g > 1.95 ? p.z - 1.55 : p.g]); if (a.behind || b.behind) continue;
    const dx = b.x - a.x, dy = b.y - a.y, u = clamp(((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1), wide = Math.max(14, 0.24 / solid.scale([p.x, p.y, p.z])); if (Math.hypot(a.x + dx * u - x, a.y + dy * u - y) < wide && a.depth < close) { close = a.depth; best = id; }
  }
  return best;
}
const inRoom = p => keepIn(P.room, p), topOf = id => (P.room.open ? 6 : Math.min(12, P.room.h - 0.1));

$('view').addEventListener('pointerdown', e => {
  if (narrow.matches && !$('side').hidden) { openSide(false); return; }
  if (e.button && !(e.button === 2 && look === 'orbit')) return; coast = null; const p = spotAt(e); fingers.set(e.pointerId, inView(e));
  if (fingers.size === 2) { if (drag?.id) delete held[drag.id]; drag = null; stroke = null; return; }
  if (aim) {
    e.preventDefault(); if (!p) return say('Click on the floor.'); const { cue: c, place: named } = aim, spot = inRoom(p);
    if (named) { P.places = [...P.places.filter(q => q.name !== named), { name: named, ...spot }]; act(c, spotFor(c) || spot, `The ${named} is on the map now, and ${track(c.who).name} walks to it.`); } else act(c, spot);
    nextCueSoon(); return;
  }
  if (drawing) { e.preventDefault(); if (!p) return; stroke = [inRoom(p)]; $('view').setPointerCapture(e.pointerId); return; }
  const grip2 = editing && e.target.closest('[data-edit]'); if (grip2) { e.preventDefault(); $('view').setPointerCapture(e.pointerId); return startEdit(grip2.dataset.edit, p); }
  const nd = !e.button && e.target.closest('[data-node]'); if (nd) { // points of a path
    e.preventDefault(); $('view').setPointerCapture(e.pointerId); const [id, is] = nd.dataset.node.split(':'), list = is.split(',').map(Number); pickNodes(id, list, e); const k = whoOf(id).keys[list[0]], z = groundAt(P.room, k.x, k.y);
    drag = { what: 'node', id: null, z, from: spotAt(e, z), nodes: grabNodes(), one: e.ctrlKey || e.metaKey || e.shiftKey ? null : [id, list], moved: false }; return;
  }
  const what = e.button ? null : grabbed(e); e.preventDefault(); $('view').setPointerCapture(e.pointerId);
  if (!what) { drag = { what: 'camera', last: inView(e), slide: look === 'orbit' && (e.shiftKey || e.button === 2), v: [0, 0], tap: e.button ? null : inView(e), at: e.timeStamp }; if (look !== 'plan') $('solid').focus({ preventScroll: true }); return; }
  const id = what === 'turn' ? 'ear' : what === 'raise' ? sel.who : what, w = pose(id, now()), z = look === 'plan' ? 0 : w.g + (w.z - w.g) * 0.6, q = spotAt(e, z) || w;
  if (what !== 'raise' && what !== 'turn') select(id); drag = { what, id, z, dx: w.x - q.x, dy: w.y - q.y, z0: whoOf(id).z, y0: e.clientY, unit: look === 'plan' ? 0 : solid.scale([w.x, w.y, w.z]), moved: false };
});
$('view').addEventListener('pointermove', e => {
  const here2 = inView(e);
  if (fingers.has(e.pointerId)) { if (fingers.size === 2 && look !== 'seat') { const [f, g] = [...fingers.values()], was = Math.hypot(f[0] - g[0], f[1] - g[1]); fingers.set(e.pointerId, here2); const [m, n] = [...fingers.values()], is = Math.hypot(m[0] - n[0], m[1] - n[1]), mid = [(m[0] + n[0]) / 2, (m[1] + n[1]) / 2]; slideBy([(f[0] + g[0]) / 2, (f[1] + g[1]) / 2], mid); if (was > 10) zoomAt(is / was, ...mid); return; } fingers.set(e.pointerId, here2); }
  if (stroke) { const p = spotAt(e); if (!p) return; const q = inRoom(p), l = stroke.at(-1); if (Math.hypot(q.x - l.x, q.y - l.y) > 0.05) { stroke.push(q); draw(); } return; }
  if (!drag) return;
  if (drag.what === 'node') { const q = spotAt(e, drag.z); if (q && drag.from && (drag.moved || Math.hypot(q.x - drag.from.x, q.y - drag.from.y) > 0.04)) { drag.moved = true; shiftSpots(drag.nodes, q.x - drag.from.x, q.y - drag.from.y); draw(); } return; }
  if (drag.what === 'edit') return moveEdit(drag, spotAt(e));
  if (drag.what === 'camera') {
    const dx = here2[0] - drag.last[0], dy = here2[1] - drag.last[1]; drag.last = here2; if (!dx && !dy) return; if (drag.tap && Math.hypot(here2[0] - drag.tap[0], here2[1] - drag.tap[1]) > 5) drag.tap = null;
    if (look === 'plan' || drag.slide) return slideBy([here2[0] - dx, here2[1] - dy], here2);
    if (look === 'orbit') { solid.spin(dx, dy); const dt = Math.max(1, e.timeStamp - drag.at); drag.at = e.timeStamp; drag.v = [drag.v[0] * 0.5 + (dx / dt) * 8, drag.v[1] * 0.5 + (dy / dt) * 8]; } else { solid.tilt(dy); const w = pose('ear', now()); drag.id = 'ear'; drag.moved = true; held.ear = { ...w, f: (w.f - dx * 0.25 + 360) % 360 }; if (recMove && playing && !take) take = { id: 'ear', keys: [] }; if (!playing) place(); }
    draw(); return;
  }
  const w = pose(drag.id, now()); drag.moved = true;
  if (drag.what === 'raise') { whoOf(drag.id).z = clamp(Math.round((drag.z0 + (drag.y0 - e.clientY) * drag.unit) * 20) / 20, 0.2, topOf(drag.id)); if (!playing) place(); refresh(); say(`${drag.id === 'ear' ? 'Your ears are' : `${whoOf(drag.id).name}’s mouth is`} ${whoOf(drag.id).z.toFixed(2)} m above the floor.`); return; }
  const p = spotAt(e, drag.what === 'turn' ? w.z : drag.z); if (!p) return;
  held[drag.id] = drag.what === 'turn' ? { ...w, f: ((Math.atan2(p.x - w.x, p.y - w.y) * 180) / Math.PI + 360) % 360 } : { ...w, ...inRoom({ x: p.x + drag.dx, y: p.y + drag.dy }) };
  if (recMove && playing && !take) take = { id: drag.id, keys: [] };
  if (!playing) { place(); draw(); }
});
function drop() {
  if (stroke) {
    const pts = stroke; stroke = null; const id = sel.who, w = whoOf(id);
    let len = 0; pts.forEach((p, i) => { if (i) len += Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y); });
    if (len > 0.3) {
      const secs = Math.max(1, len / 1.2), f = pose(id, now()).f; // a relaxed walk
      M.putPath(w, M.pathToKeys(pts, now(), secs, f)); setDraw(false);
      commit(`${id === 'ear' ? 'You' : w.name} will walk this path in ${secs.toFixed(1)} seconds. Drag the diamonds on the timeline to change the speed.`);
    } else draw();
    return;
  }
  if (!drag) return;
  const { id, moved, what, v: v0, at: since, tap, one, nodes } = drag; drag = null;
  if (what === 'node') { if (moved) { commit(nodes.length > 1 ? 'Points moved together.' : ''); reschedule(); } else if (one && picked().length > one[1].length) { sel.nodes = null; pickNodes(...one); } return; }
  if (what === 'edit') { commit(); syncAudio(); return; }
  if (tap && sitAt(tap)) return;
  if (take) return endTake();
  if (what === 'raise') { commit(); return; }
  if (what === 'camera' && !id) { if (v0 && !calm.matches && Math.hypot(...v0) > 1.5 && performance.now() - since < 60) coast = v0; return; }
  if (moved && held[id]) { const p = held[id], had = whoOf(id).keys.length; delete held[id]; setPose(id, p); commit(had ? `${id === 'ear' ? 'You' : whoOf(id).name} will be here by ${clock(now())}.` : ''); }
  delete held[id]; refresh();
}
for (const n of ['pointerup', 'pointercancel']) $('view').addEventListener(n, e => { fingers.delete(e.pointerId); drop(); });
/** Zooms about a point on screen, so what is under the pointer stays there. */
function zoomAt(k, x, y) {
  if (look === 'seat') return;
  if (look === 'plan') { const z = clamp(flat.zoom * k, 0.5, 20), f = z / flat.zoom, before = [(x - map.x) / map.s, (map.y - y) / map.s]; flat.zoom = z; drawPlan(); flat.x += x - (map.x + before[0] * map.s); flat.y += y - (map.y - before[1] * map.s); if (f !== 1) draw(); }
  else { const a = solid.level(x, y); solid.zoom(k); draw(); const b = solid.level(x, y); if (a && b && Math.hypot(a.x - b.x, a.y - b.y) < 60) { solid.pan(a.x - b.x, a.y - b.y); draw(); } }
  fitUi();
}
function slideBy(a, b) {
  if (look === 'plan') { flat.x += b[0] - a[0]; flat.y += b[1] - a[1]; } else { const p = solid.level(...a), q = solid.level(...b); if (!p || !q) return; const d = [p.x - q.x, p.y - q.y]; if (Math.hypot(...d) < 40) solid.pan(...d); }
  draw(); fitUi();
}
function fitView() { flat = { zoom: 1, x: 0, y: 0 }; if (solid) { const { yaw, pitch } = solid.cam; solid.home(); if (look === 'orbit') Object.assign(solid.cam, { yaw, pitch }); } draw(); fitUi(); }
const fitUi = () => { $('fit').hidden = look === 'seat' || (look === 'plan' ? flat.zoom === 1 && !flat.x && !flat.y : solid.cam.zoom === 1 && !solid.cam.at[0] && !solid.cam.at[1]); };
$('fit').onclick = fitView;
$('view').addEventListener('wheel', e => { if (look === 'seat') return; e.preventDefault(); zoomAt(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)), ...inView(e)); }, { passive: false });
$('view').addEventListener('contextmenu', e => { if (look === 'orbit') e.preventDefault(); });
$('view').addEventListener('dblclick', e => { const c = e.target.closest('[data-edit]')?.dataset.edit; if (c) { if (/^c/.test(c)) dropCorner(+c.slice(1)); return; } if (!e.target.closest('[data-drag]')) { if (look === 'orbit') solid.home(); fitView(); } });

// ---------- Shape, stage and seats ----------
let editing = false, tintKey = '', tintAt = 0, tints = null;
const CLEAR = [['#2f9e8f', 'Clear', 3], ['#e9b44c', 'Takes effort', 0], ['#d1495b', 'Blurred', -Infinity]];
const speaker = () => track(sel.who) || P.tracks[0];
/** A colour for every seat, by how clearly it hears the selected voice. Null when the map is off. */
function tintsNow() {
  const k = speaker(); if (!$('clear').checked || !k) { tintKey = ''; tints = null; return null; }
  const v = pose(k.id, now()), key = JSON.stringify([roomNow(), Math.round(v.x * 4), Math.round(v.y * 4), Math.round(v.z * 10), k.id]); if (key === tintKey || (playing && tints && performance.now() - tintAt < 500)) return tints;
  tintKey = key; tintAt = performance.now(); const tally = [0, 0, 0]; tints = seatsOf(P.room).map(s => { const c = clarity(roomNow(), v, { x: s.x, y: s.y, z: s.z + 1.2 }), i = CLEAR.findIndex(x => c >= x[2]); tally[i]++; return CLEAR[i][0]; });
  $('legend').innerHTML = CLEAR.map(([c, name], i) => `<li style="--c:${c}">${name}<b>${tally[i]}</b></li>`).join(''); $('legendT').textContent = `How clearly each seat hears ${k.name}`; return tints;
}
/** Sits the listener in the seat under a tap, looking at the stage. */
function sitAt([x, y]) {
  if (look === 'seat' || editing || P.room.open || !P.room.seats) return false; let best = null, close = look === 'plan' ? Math.max(10, 0.4 * map.s) : 22;
  for (const s of seatsOf(P.room)) { const q = look === 'plan' ? { x: px(s)[0], y: px(s)[1] } : solid.screen([s.x, s.y, s.z + 0.5]); if (q.behind) continue; const d = Math.hypot(q.x - x, q.y - y); if (d < close) { close = d; best = s; } }
  if (!best) return false; P.ear.z = 1.2; setPose('ear', { ...best, f: faceStage(best) }); const k = speaker(), c = k && clarity(roomNow(), pose(k.id, now()), pose('ear', now())); commit(`You are in row ${best.row}, seat ${best.n}.${k ? ` ${k.name} is ${CLEAR.find(q => c >= q[2])[1].toLowerCase().replace('takes effort', 'an effort to follow')} here.` : ''} Choose My seat to look.`); return true;
}
const faceStage = s => { if (!P.room.stage) return s.f; const a = patch(P.room, P.room.stage); return ((Math.atan2(a.x + a.w / 2 - s.x, a.y + a.d / 2 - s.y) * 180) / Math.PI + 360) % 360; };
const onStage = i => { const a = patch(P.room, P.room.stage), n = Math.max(2, P.tracks.length), u = ((i % 6) + 0.5) / Math.min(6, n); return keepIn(P.room, { x: a.x + a.w * (0.2 + 0.6 * Math.min(1, u)), y: a.y + a.d * (0.45 + 0.18 * (i % 2)) }, 0.3); };
/** Voices on the stage, and you in a good seat. */
function takePlaces(quietly) {
  if (P.room.stage) P.tracks.forEach((k, i) => { Object.assign(k, onStage(i), { keys: [] }); });
  const l = seatsOf(P.room), mid = l.length && l.reduce((a, s) => (Math.hypot(s.x - P.room.w / 2, (s.row - Math.max(...[l.at(-1).row]) * 0.45) * 0.95) < Math.hypot(a.x - P.room.w / 2, (a.row - l.at(-1).row * 0.45) * 0.95) ? s : a), l[0]);
  if (mid) Object.assign(P.ear, { x: mid.x, y: mid.y, z: 1.2, f: faceStage(mid), keys: [] }); if (!quietly) commit(P.room.stage ? 'Voices are on the stage and you are in the audience. Undo puts everyone back.' : 'You are in the audience. Undo puts you back.');
}
function newRoom(more, note) { Object.assign(P.room, more); P.preset = 'custom'; commit(note); syncAudio(); }
$('shape').innerHTML = `${Object.entries(SHAPES).map(([k, s]) => `<option value="${k}">${s.name}</option>`).join('')}<option value="own" hidden>My own shape</option>`;
$('shape').onchange = e => newRoom({ shape: SHAPES[e.target.value].shape });
$('hasStage').onchange = e => newRoom({ stage: e.target.checked ? { x: 0.2, y: 0.76, w: 0.6, d: 0.2, h: 0.6 } : null });
$('hasSeats').onchange = e => { const top = P.room.stage && P.room.stage.y > 0.3 ? P.room.stage.y - 0.06 : 0.94; newRoom({ seats: e.target.checked ? { x: 0.1, y: 0.05, w: 0.8, d: top - 0.05, rise: P.room.d > 9 ? 0.15 : 0, full: 0.5 } : null }, e.target.checked ? 'Tap a seat to listen from it.' : ''); };
$('takePlaces').onclick = () => takePlaces(); $('clear').onchange = () => { tintKey = ''; $('legendBox').hidden = !$('clear').checked; refresh(); };
$('editRoom').onclick = () => setEdit(!editing);
function setEdit(on) {
  editing = on && !P.room.open; $('editRoom').setAttribute('aria-pressed', editing); $('editRoom').textContent = editing ? 'Done' : 'Edit the layout'; if (editing) { if (look !== 'plan') setLook('plan', true); say('Drag a corner, the stage or the seats. A small dot adds a corner, and a double-click removes one.'); } else if (on) say('Open air has no walls to edit.'); else say(''); draw();
}
function handles() {
  const r = P.room, dot = (id, p, k, name) => { const [x, y] = px({ x: p[0], y: p[1] }); return `<g data-edit="${id}" tabindex="0" role="button" aria-label="${name}"><circle cx="${x}" cy="${y}" r="18" fill="transparent"/><circle cx="${x}" cy="${y}" r="${k}" fill="#fff" stroke="${DARK}" stroke-width="2.5"/></g>`; };
  const box = (id, name) => { if (!r[id]) return ''; const a = patch(r, r[id]), [x, y] = px({ x: a.x, y: a.y + a.d }), w = a.w * map.s, d = a.d * map.s; return `<g data-edit="${id}" tabindex="0" role="button" aria-label="Move the ${name}"><rect x="${x}" y="${y}" width="${w}" height="${d}" rx="4" fill="#fff" fill-opacity=".16" stroke="#fff" stroke-width="3"/><text x="${x + w / 2}" y="${y + 22}" text-anchor="middle" fill="${DARK}" stroke="#fff" stroke-width="4" paint-order="stroke">${name}</text></g><g data-edit="${id}:size" tabindex="0" role="button" aria-label="Resize the ${name}"><rect x="${x + w - 18}" y="${y + d - 18}" width="36" height="36" fill="transparent"/><rect x="${x + w - 8}" y="${y + d - 8}" width="16" height="16" rx="3" fill="#fff" stroke="${DARK}" stroke-width="2.5"/></g>`; };
  const doors = geo(r).chords.map(c => { const u = c.at2 = Math.hypot(c.p[0] - c.a[0], c.p[1] - c.a[1]) > Math.hypot(c.b[0] - c.q[0], c.b[1] - c.q[1]), m = u ? [(c.a[0] + c.p[0]) / 2, (c.a[1] + c.p[1]) / 2] : [(c.b[0] + c.q[0]) / 2, (c.b[1] + c.q[1]) / 2], name = settingsOf(r, c.i + 1).name, e2 = [c.b[0] - c.t[0] * 0.25, c.b[1] - c.t[1] * 0.25]; return `${dot(`w${c.i}`, m, 9, `Move the wall of ${esc(name)}`)}${dot(`t${c.i}`, e2, 6, `Turn the wall of ${esc(name)}`)}<g class="door">${dot(`o${c.i}`, c.c, 8, `Slide the door of ${esc(name)}`)}</g>`; }).join('');
  return `<g class="edit">${box('seats', 'seats')}${box('stage', 'stage')}${wallsOf(r).map((s, i) => (wallsOf(r).length < 16 ? dot(`m${i}`, [(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2], 5, `Add a corner on wall ${i + 1}`) : '')).join('')}${outline(r).map((c, i) => dot(`c${i}`, c, 9, `Corner ${i + 1}`)).join('')}${doors}</g>`;
}
const cornersNow = () => P.room.shape || [[0, 0], [1, 0], [1, 1], [0, 1]];
function startEdit(id, p) {
  if (/^m/.test(id)) { const i = +id.slice(1), c = cornersNow(), a = c[i], b = c[(i + 1) % c.length]; P.room.shape = [...c.slice(0, i + 1), [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], ...c.slice(i + 1)]; id = `c${i + 1}`; }
  drag = { what: 'edit', part: id, from: p, was: /^c/.test(id) ? cornersNow() : /^[wto]\d/.test(id) ? { ...P.room.splits[+id.slice(1)] } : { ...P.room[id.split(':')[0]] }, chord: /^[wto]\d/.test(id) ? geo(P.room).chords.find(c => c.i === +id.slice(1)) : null }; draw();
}
/** Moves a corner, the stage or the seats to follow the pointer. Snaps to 10 cm. */
function moveEdit(d, p) {
  const r = P.room, snap2 = (v, size) => Math.round(v * size * 10) / 10 / size; P.preset = 'custom';
  if (d.chord) {
    const i = +d.part.slice(1), c = d.chord, s = { ...d.was }, dx = p.x - d.from.x, dy = p.y - d.from.y, at0 = [d.was.x * r.w, d.was.y * r.d];
    if (d.part[0] === 'w') { const off = dx * c.n[0] + dy * c.n[1], mid = [(c.a[0] + c.b[0]) / 2, (c.a[1] + c.b[1]) / 2]; Object.assign(s, { x: snap2((mid[0] + c.n[0] * off) / r.w, r.w), y: snap2((mid[1] + c.n[1] * off) / r.d, r.d) }); }
    else if (d.part[0] === 't') { const m = [(c.a[0] + c.b[0]) / 2, (c.a[1] + c.b[1]) / 2], raw = (Math.atan2(p.y - m[1], p.x - m[0]) * 180) / Math.PI, near = Math.round(raw / 45) * 45; Object.assign(s, { x: m[0] / r.w, y: m[1] / r.d, a: Math.abs(raw - near) < 5 ? near : Math.round(raw) }); }
    else { const u = (p.x - c.a[0]) * c.t[0] + (p.y - c.a[1]) * c.t[1]; s.at = clamp((u - c.wide / 2 - 0.1) / Math.max(0.01, c.len - c.wide - 0.2), 0, 1); }
    const old = r.splits, n = geo(r).cells.length; r.splits = old.map((q, k) => (k === i ? s : q)); if (geo(r).cells.length < n) r.splits = old; refresh(); return;
  }
  if (/^c/.test(d.part)) { const i = +d.part.slice(1), next = d.was.map(c => [...c]); next[i] = [clamp(snap2(p.x / r.w, r.w), 0, 1), clamp(snap2(p.y / r.d, r.d), 0, 1)]; if (goodShape(next)) r.shape = next; }
  else { const [k, size] = d.part.split(':'), dx = (p.x - d.from.x) / r.w, dy = (p.y - d.from.y) / r.d, a = d.was; if (size) { const w = clamp(snap2(a.w + dx, r.w), 0.05, 1 - a.x), h2 = clamp(snap2(a.d - dy, r.d), 0.05, a.y + a.d); r[k] = { ...a, w, d: h2, y: a.y + a.d - h2 }; } else r[k] = { ...a, x: clamp(snap2(a.x + dx, r.w), 0, 1 - a.w), y: clamp(snap2(a.y + dy, r.d), 0, 1 - a.d) }; }
  refresh();
}
// Rooms made by dividing walls. `cell` is the one whose walls, floor and name the settings show.
let cell = 0;
const setCell = more => { if (cell) P.room.splits = P.room.splits.map((s, i) => (i === cell - 1 ? { ...s, ...more } : s)); else { const { name, ...rest } = more; Object.assign(P.room, rest, name === undefined ? {} : { label: name }); } P.preset = 'custom'; };
function addWall() {
  const r = P.room, g = geo(r), big = g.cells.reduce((a, c) => (c.area > a.area ? c : a)), xs = big.poly.map(p => p[0]), ys = big.poly.map(p => p[1]), tallWall = Math.max(...xs) - Math.min(...xs) >= Math.max(...ys) - Math.min(...ys), old = r.splits || [];
  if (old.length >= MAX_ROOMS - 1) return say(`A scene can hold ${MAX_ROOMS} rooms.`);
  const { name, ...same } = settingsOf(r, big.k); r.splits = [...old, { x: big.mid[0] / r.w, y: big.mid[1] / r.d, a: tallWall ? 90 : 0, at: 0.5, wide: 0.9, open: 1, name: `Room ${old.length + 2}`, ...same }];
  if (geo(r).cells.length <= g.cells.length) { r.splits = old.length ? old : null; return say('That room is too small to divide.'); }
  cell = old.length + 1; P.preset = 'custom'; if (!editing) setEdit(true); commit('A new room. Drag the wall by its large dot, turn it by the small one, and slide the door by the orange one.'); syncAudio();
}
function dropWall() { const s = P.room.splits.filter((_, i) => i !== cell - 1); cell = 0; newRoom({ splits: s.length ? s : null }, 'Wall removed. The two rooms are one again.'); }
$('doNow').onclick = () => { const s = P.room.splits[cell - 1], t = now(); swing(cell - 1, t, doorGoal(s, t) > 0.5 ? 0 : 1); }; $('doS').onchange = e => { setCell({ quiet: !e.target.checked }); commit(); syncAudio(); reschedule(); };
$('addWall').onclick = addWall; $('dropWall').onclick = dropWall; $('rooms').onclick = e => { const b = e.target.closest('[data-cell]'); if (b) { cell = +b.dataset.cell; refresh(); $('rooms').querySelector(`[data-cell="${cell}"]`)?.focus(); } }; $('rName').onchange = e => { setCell({ name: e.target.value.trim().slice(0, 40) }); commit(); };
/** Says what the door button would do at the playhead. */
function doorButton() { if (!cell || $('doorBox').hidden || !P.room.splits?.[cell - 1]) return; const t = now(); put2('doNow', `${doorGoal(P.room.splits[cell - 1], t) > 0.5 ? 'Shut' : 'Open'} it at ${clock(t)}`); }
function showRooms() {
  const r = P.room, l = r.open ? [] : cellsOf(r); if (!l.some(c => c.k === cell)) cell = 0; const many = l.length > 1; $('rooms').hidden = $('rNameBox').hidden = !many; $('doorBox').hidden = !many || !cell; $('addWall').disabled = l.length >= MAX_ROOMS;
  if (many && cell) { $('doS').checked = !r.splits[cell - 1].quiet; doorButton(); }
  $('rooms').innerHTML = l.map(c => `<button data-cell="${c.k}" aria-pressed="${c.k === cell}"><i style="background:${FLOOR[settingsOf(r, c.k).floor]}"></i>${esc(settingsOf(r, c.k).name)}</button>`).join(''); if (many && document.activeElement !== $('rName')) $('rName').value = settingsOf(r, cell).name; $('matT').hidden = !many; $('matT').textContent = many ? `${settingsOf(r, cell).name} is made of` : '';
}
function dropCorner(i) { const c = cornersNow().filter((_, k) => k !== i); if (goodShape(c)) newRoom({ shape: c }, 'Corner removed.'); else say('A room needs at least three corners.'); }

// ---------- Panels that float over the room ----------
const calm = matchMedia('(prefers-reduced-motion:reduce)'), narrow = matchMedia('(max-width:860px)');
let pad = { l: 0, r: 0, t: 0, b: 0 }, goal = pad, coast = null;
/** How much of the window the panels cover. The room settles into what is left. */
function measure() {
  const W = innerWidth, H = innerHeight, side = $('side'), on = !side.hidden && !narrow.matches;
  goal = { l: 0, r: on ? (W - side.getBoundingClientRect().left) / W : 0, t: document.querySelector('header').getBoundingClientRect().bottom / H, b: (H - $('dock').getBoundingClientRect().top + (narrow.matches ? 96 : $('off').hidden ? 0 : 36)) / H };
}
/** One step of any gliding: panels opening, or a room still turning. True while something moves. */
function glide() {
  let go = false;
  if (coast) { solid.spin(...coast); coast = coast.map(v => v * 0.93); if (Math.hypot(...coast) < 0.15 || look !== 'orbit') coast = null; go = true; }
  if (Object.keys(goal).some(k => Math.abs(goal[k] - pad[k]) > 0.0005)) { const k = calm.matches ? 1 : 0.22; pad = Object.fromEntries(Object.entries(pad).map(([n, v]) => [n, Math.abs(goal[n] - v) < 0.002 ? goal[n] : v + (goal[n] - v) * k])); go = true; }
  return go;
}
const keep = (k, v) => { try { localStorage.setItem(`hearabouts.${k}`, v); } catch { /* not kept */ } }, kept2 = k => { try { return localStorage.getItem(`hearabouts.${k}`); } catch { return null; } };
function openSide(on, remember = true) { $('side').hidden = !on; $('more').setAttribute('aria-pressed', on); if (remember && !narrow.matches) keep('side', on ? 1 : 0); measure(); }
$('more').onclick = () => openSide($('side').hidden); $('sideX').onclick = () => { openSide(false); $('more').focus(); };
function setDock(h, remember = true) { const shut = h < 50; $('dock').classList.toggle('shut', shut); $('tlShow').setAttribute('aria-expanded', !shut); if (!shut) $('dock').style.setProperty('--tlh', `${Math.round(clamp(h, 60, innerHeight * 0.6))}px`); if (remember) keep('dock', shut ? 0 : Math.round(h)); measure(); }
const tlH = () => ($('dock').classList.contains('shut') ? 0 : $('tl').offsetHeight); let tall = 190;
$('tlShow').onclick = () => { if (tlH()) { tall = tlH(); setDock(0); } else { setDock(tall); rows(); } };
$('grip').addEventListener('pointerdown', e => {
  e.preventDefault(); const y = e.clientY, h = tlH(), g = $('grip'), move = v => setDock(h + y - v.clientY); g.setPointerCapture(e.pointerId); g.addEventListener('pointermove', move);
  const end = () => { g.removeEventListener('pointermove', move); g.removeEventListener('pointerup', end); g.removeEventListener('pointercancel', end); rows(); frameUi(); }; g.addEventListener('pointerup', end); g.addEventListener('pointercancel', end);
});
$('grip').addEventListener('dblclick', () => $('tlShow').click());
$('grip').addEventListener('keydown', e => { const k = { ArrowUp: 24, ArrowDown: -24 }[e.key]; if (k) { e.preventDefault(); setDock(Math.max(tlH(), k > 0 ? 40 : 0) + k); } });
$('recQ').onclick = () => { if (sel.who === 'ear' && P.tracks[0]) select(P.tracks[0].id); $('rec').click(); };
document.addEventListener('pointerdown', e => { if (!e.target.closest('#menu')) $('menu').open = false; }); $('menu').querySelector('.pop').addEventListener('click', e => { if (e.target.closest('button')) $('menu').open = false; }); $('menu').addEventListener('keydown', e => { if (e.key === 'Escape') { $('menu').open = false; $('menu').querySelector('summary').focus(); } });
document.querySelectorAll('[data-look-to]').forEach(b => { b.onclick = () => setLook(b.dataset.lookTo); });
setInterval(() => { if (take && playing && drag) { const p = held[take.id]; take.keys.push({ t: now(), x: p.x, y: p.y, f: p.f }); } }, 33);
$('solid').addEventListener('keydown', e => {
  const k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
  if (look === 'orbit') { if (k) solid.spin(k[0] * 20, -k[1] * 14); else if (e.key === '+' || e.key === '=') solid.zoom(1.15); else if (e.key === '-') solid.zoom(1 / 1.15); else return; e.preventDefault(); draw(); fitUi(); return; }
  if (!k) return; e.preventDefault(); const p = pose('ear', now()), f = (p.f * Math.PI) / 180; sel = { who: 'ear', clip: null, key: null };
  setPose('ear', k[0] ? { ...p, f: (p.f + k[0] * 10 + 360) % 360 } : { ...p, ...inRoom({ x: p.x + Math.sin(f) * 0.25 * k[1], y: p.y + Math.cos(f) * 0.25 * k[1] }) }); commit();
});
$('view').addEventListener('keydown', e => {
  const ed = e.target.dataset?.edit, way2 = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
  const nk = e.target.dataset?.node; if (nk && (way2 || e.key === 'Enter' || e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); e.stopPropagation(); const [id, is] = nk.split(':'), l = is.split(',').map(Number); if (!way2 && e.key !== 'Enter') { if (!l.every(i => isPicked(id, i))) pickNodes(id, l); remove(); return; } if (!way2 || !l.every(i => isPicked(id, i))) pickNodes(id, l, e); if (way2) { const by = e.shiftKey ? 1 : 0.1; shiftSpots(grabNodes(), way2[0] * by, way2[1] * by); commit(); } return; }
  if (ed) { if (/^c/.test(ed) && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); e.stopPropagation(); dropCorner(+ed.slice(1)); } else if (way2) { e.preventDefault(); const by = e.shiftKey ? 1 : 0.1, n = /^m/.test(ed) ? `c${+ed.slice(1) + 1}` : ed, i = /^c/.test(n) ? +n.slice(1) : -1; startEdit(ed, { x: 0, y: 0 }); const d = drag; drag = null; if (d.chord) { const c = d.chord, o = ed[0] === 'o' ? c.c : [c.b[0] - c.t[0] * 0.25, c.b[1] - c.t[1] * 0.25], k = ed[0] === 't' ? by * 4 : by; d.from = { x: o[0], y: o[1] }; moveEdit(d, { x: o[0] + way2[0] * k, y: o[1] + way2[1] * k }); } else moveEdit(d, i >= 0 ? { x: d.was[i][0] * P.room.w + way2[0] * by, y: d.was[i][1] * P.room.d + way2[1] * by } : { x: way2[0] * by, y: way2[1] * by }); commit(); syncAudio(); $('stage').querySelector(`[data-edit="${n}"]`)?.focus({ preventScroll: true }); } return; }
  const id = e.target.dataset?.drag, k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key]; if (!id || id === 'turn') return;
  if (e.key === 'Enter') return select(id);
  if (e.key === 'PageUp' || e.key === 'PageDown') { e.preventDefault(); select(id); const w = whoOf(id); w.z = clamp(w.z + (e.key === 'PageUp' ? 0.1 : -0.1), 0.2, topOf(id)); commit(); return; }
  if (!k) return; e.preventDefault(); select(id); const p = pose(id, now()), by = e.shiftKey ? 1 : 0.25;
  setPose(id, { ...p, ...inRoom({ x: p.x + k[0] * by, y: p.y + k[1] * by }) }); commit();
});

// ---------- Timeline ----------
const span = () => Math.max(M.projectEnd(P) + 10, 30, pos + 5);
const headW = () => parseInt(getComputedStyle($('tl')).getPropertyValue('--head'), 10) || 178;
function rows() {
  const T = span(), w = T * pps, step = [1, 2, 5, 10, 20, 30, 60].find(s => s * pps >= 56) || 60; let ticks = '';
  for (let t = 0; t < T; t += step) ticks += `<i style="left:${t * pps}px">${t >= 60 ? `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}` : `${t} s`}</i>`;
  const keys = (w2, id, c) => w2.keys.map((k, i) => `<button class="ky ${isPicked(id, i) ? 'sel' : ''}" data-key="${i}" data-of="${id}" style="left:${k.t * pps}px;--c:${c}" aria-label="Movement point at ${k.t.toFixed(1)} seconds"></button>`).join('');
  $('rows').innerHTML = `<div class="tr rule"><div class="hd" style="cursor:default"></div><div class="ln" id="ruler" style="width:${w}px;flex:none">${ticks}${M.cueList(S.scenes[cur]).filter(c => wants(c) && c.t !== null).map(c => `<button class="qm ${c.cue.done ? 'done' : ''}" data-cue="${c.cue.id}" style="left:${c.t * pps}px" aria-label="Movement: ${esc(c.cue.text)}"></button>`).join('')}</div></div>`
    + P.tracks.map(t => `<div class="tr"><div class="hd ${sel.who === t.id ? 'sel' : ''}" data-who="${t.id}" style="border-left-color:${COLORS[t.color]}"><b>${esc(t.name)}</b><span><button data-mute="${t.id}" aria-pressed="${t.mute}">Mute</button><button data-solo="${t.id}" aria-pressed="${t.solo}">Solo</button></span></div>
      <div class="ln" data-lane="${t.id}" style="width:${w}px;flex:none">${(when.get(t.id) || []).map((h, i) => `<div class="st" data-stay="${i}" data-of="${t.id}" style="left:${h.a * pps}px;width:${(Math.min(h.b, T) - h.a) * pps}px;--c:${COLORS[t.color]}"><s data-side="a"></s><s data-side="b"></s></div>`).join('')}${t.clips.map(c => `<div class="cl ${sel.clip === c.id ? 'sel' : ''}" role="button" tabindex="0" data-clip="${c.id}" aria-label="${esc(bank.get(c.sound)?.name || 'Clip')}, starts at ${c.start.toFixed(1)} seconds" style="left:${c.start * pps}px;width:${Math.max(6, M.clipLength(c) * pps)}px;background:${COLORS[t.color]}"><canvas></canvas><u data-edge="start"></u><u data-edge="end"></u></div>`).join('')}${keys(t, t.id, COLORS[t.color])}</div></div>`).join('')
    + doorRows(T, w)
    + `<div class="tr you"><div class="hd ${sel.who === 'ear' ? 'sel' : ''}" data-who="ear" style="border-left-color:${BLUE}"><b>You</b></div><div class="ln" style="width:${w}px;flex:none">${keys(P.ear, 'ear', 'var(--ear)')}</div></div>`;
  $('in').style.width = `${headW() + w}px`;
  document.querySelectorAll('[data-clip]').forEach(el => wave(el, clipOf(el.dataset.clip)[1]));
}
function wave(el, c) {
  const cv = el.querySelector('canvas'), W = Math.min(4000, Math.ceil(M.clipLength(c) * pps)), H = 42, g = cv.getContext('2d'), s = bank.get(c.sound);
  cv.width = W; cv.height = H; if (!s) return; g.fillStyle = 'rgba(255,255,255,.85)';
  const n = M.clipLength(c);
  for (let x = 0; x < W; x += 2) {
    const a = Math.floor((c.in + (x / W) * n) * 100), b = Math.max(a + 1, Math.floor((c.in + ((x + 2) / W) * n) * 100)); let p = 0;
    for (let i = a; i < b; i++) p = Math.max(p, s.peaks[i] || 0);
    const h = Math.max(1, p * c.gain * M.fadeAt(c, (x / W) * n) * 38); g.fillRect(x, (H - Math.min(H, h)) / 2, 1.4, Math.min(H, h));
  }
}
const doorName = i => `Door to ${settingsOf(P.room, i + 1).name}`, doorWord = v => (v < 0.03 ? 'shut' : v > 0.97 ? 'open' : `${Math.round(v * 100)}% open`);
/** A row for every door that moves: shaded while open, with a point for each time it opens or shuts. */
function doorRows(T, w) {
  if (P.room.open) return ''; return geo(P.room).chords.map(c => { const s = P.room.splits[c.i], l = s.moves || []; if (!l.length) return ''; const runs = [{ t: 0, open: s.open }, ...l];
    return `<div class="tr you door"><div class="hd" data-doorhd="${c.i}"><b>${esc(doorName(c.i))}</b></div><div class="ln" style="width:${w}px;flex:none">${runs.map((k, j) => `<div class="op" style="left:${k.t * pps}px;width:${Math.max(0, (runs[j + 1]?.t ?? T) - k.t) * pps}px;opacity:${k.open}"></div>`).join('')}${l.map((k, j) => `<button class="ky ${sel.door?.i === c.i && sel.door.j === j ? 'sel' : ''}" data-door="${c.i}" data-at="${j}" style="left:${k.t * pps}px;--c:light-dark(#8a4f1d,#e0a062)" title="${doorWord(k.open)}" aria-label="${esc(doorName(c.i))}: ${doorWord(k.open)} at ${k.t.toFixed(1)} seconds"></button>`).join('')}</div></div>`; }).join('');
}
const setMoves = (i, moves) => { P.room.splits = P.room.splits.map((s, k) => (k === i ? { ...s, moves } : s)); };
/** Opens or shuts a door at time t, and says so. */
function swing(i, t, open, note) { Object.assign(P.room, moveDoor(P.room, i, t, open)); const j = P.room.splits[i].moves.findIndex(k => Math.abs(k.t - Math.max(0, t)) < 1e-6); sel = { who: sel.who, clip: null, key: null, door: { i, j } }; commit(note || `${doorName(i)} is ${doorWord(open)} from ${clock(t)}. Drag its point on the timeline to change when.`); syncAudio(); reschedule(); }
function dragDoor(i, j, t) { const l = P.room.splits[i].moves, k = clamp(t, j ? l[j - 1].t + 0.1 : 0, l[j + 1] ? l[j + 1].t - 0.1 : 1e5); setMoves(i, l.map((q, n) => (n === j ? { ...q, t: k } : q))); return k; }
let td = null;
const tAt = e => (e.clientX - $('in').getBoundingClientRect().left - headW()) / pps;
$('tl').addEventListener('pointerdown', e => {
  const q = s => e.target.closest(s); if (e.button) return;
  if (q('[data-cue]')) { e.preventDefault(); return pickCue(q('[data-cue]').dataset.cue); }
  if (q('#ruler')) { td = { kind: 'seek' }; seek(tAt(e)); }
  else if (q('[data-side]')) { const b = q('[data-stay]'), id = b.dataset.of; if (sel.who !== id) select(id); td = { kind: 'stay', id, i: +b.dataset.stay, side: q('[data-side]').dataset.side, runs: when.get(id).map(h => ({ ...h })) }; }
  else if (q('[data-door]')) { const b = q('[data-door]'), i = +b.dataset.door, j = +b.dataset.at; sel = { who: sel.who, clip: null, key: null, door: { i, j } }; refresh(true); td = { kind: 'door', i, j, off: tAt(e) - P.room.splits[i].moves[j].t }; document.querySelector(`[data-door="${i}"][data-at="${j}"]`)?.focus({ preventScroll: true }); }
  else if (q('[data-doorhd]')) { cell = +q('[data-doorhd]').dataset.doorhd + 1; showTab('room'); openSide(true); refresh(); $('doorBox').scrollIntoView({ block: 'center' }); return; }
  else if (q('[data-key]')) { const b = q('[data-key]'), id = b.dataset.of, i = +b.dataset.key; pickNodes(id, [i], e); td = { kind: 'key', id, i, from: tAt(e), nodes: grabNodes(), one: !(e.ctrlKey || e.metaKey || e.shiftKey) }; document.querySelector(`.ky[data-of="${id}"][data-key="${i}"]`)?.focus({ preventScroll: true }); }
  else if (q('[data-clip]')) { const id = q('[data-clip]').dataset.clip, [t, c] = clipOf(id); pickClip(id); td = { kind: q('[data-edge]')?.dataset.edge || 'move', id, from: tAt(e), orig: { ...c }, track: t.id }; }
  else if (q('[data-who]') && !q('button')) return select(q('[data-who]').dataset.who);
  else if (q('[data-lane]')) { select(q('[data-lane]').dataset.lane); if (e.pointerType === 'mouse') seek(tAt(e)); return; }
  else return;
  e.preventDefault(); $('tl').setPointerCapture(e.pointerId);
});
const snap = (t, id) => { if (pps <= 0) return t; const near = [0, pos, ...P.tracks.flatMap(k => k.clips.filter(c => c.id !== id).flatMap(c => [c.start, M.clipEnd(c)]))]; const b = near.reduce((a, x) => (Math.abs(x - t) < Math.abs(a - t) ? x : a), 1e9); return Math.abs(b - t) * pps < 7 ? b : t; };
$('tl').addEventListener('pointermove', e => {
  if (!td) return; const t = tAt(e);
  if (td.kind === 'seek') return seek(t);
  td.moved = true;
  if (td.kind === 'key') { shiftTimes(td.nodes, t - td.from); for (const n of td.nodes) document.querySelector(`.ky[data-of="${n.id}"][data-key="${n.i}"]`).style.left = `${whoOf(n.id).keys[n.i].t * pps}px`; draw(); return; }
  if (td.kind === 'door') { dragDoor(td.i, td.j, t - td.off); rows(); document.querySelector(`[data-door="${td.i}"][data-at="${td.j}"]`)?.focus({ preventScroll: true }); draw(); return; }
  if (td.kind === 'stay') {
    const h = td.runs[td.i], g = clamp(snap(t, null), td.i && td.side === 'a' ? td.runs[td.i - 1].b : 0, td.side === 'b' ? td.runs[td.i + 1]?.a ?? 36000 : 36000);
    if (td.side === 'a') h.a = Math.min(g, h.b - 0.1); else h.b = Math.max(g, h.a + 0.1);
    track(td.id).here = td.runs.map(x => ({ a: x.a, b: x.b === Infinity ? null : x.b })); when.set(td.id, td.runs);
    const el = document.querySelector(`[data-of="${td.id}"][data-stay="${td.i}"]`); el.style.left = `${h.a * pps}px`; el.style.width = `${(Math.min(h.b, span()) - h.a) * pps}px`; draw(); return;
  }
  const [tr, c] = clipOf(td.id), o = td.orig;
  if (td.kind === 'move') {
    let s = o.start + t - td.from; const a = snap(s, c.id), b = snap(s + M.clipLength(o), c.id) - M.clipLength(o); s = Math.abs(a - s) > 1e-9 ? a : b; c.start = Math.max(0, s);
    const lane = document.elementsFromPoint(e.clientX, e.clientY).map(x => x.closest?.('[data-lane]')).find(Boolean);
    if (lane && lane.dataset.lane !== tr.id) { tr.clips = tr.clips.filter(x => x !== c); track(lane.dataset.lane).clips.push(c); sel.who = lane.dataset.lane; rows(); return; }
  } else Object.assign(c, M.trimClip(o, td.kind, snap(t, c.id), lens.get(c.sound) ?? c.out));
  const el = document.querySelector(`[data-clip="${c.id}"]`); el.style.left = `${c.start * pps}px`; el.style.width = `${M.clipLength(c) * pps}px`; if (td.kind !== 'move') wave(el, c);
});
for (const n of ['pointerup', 'pointercancel']) $('tl').addEventListener(n, () => { if (!td) return; const m = td.moved, dr = td.kind === 'door' && td, one = td.kind === 'key' && td.one && !td.moved && td; td = null; if (one && picked().length > 1) { sel.nodes = null; pickNodes(one.id, [one.i]); } if (m) { commit(); syncAudio(); reschedule(); if (dr) document.querySelector(`[data-door="${dr.i}"][data-at="${dr.j}"]`)?.focus({ preventScroll: true }); } });
$('tl').addEventListener('click', e => {
  const b = e.target.closest('[data-mute],[data-solo]'); if (!b) return;
  const t = track(b.dataset.mute || b.dataset.solo), k = b.dataset.mute ? 'mute' : 'solo'; t[k] = !t[k]; commit();
});
$('tl').addEventListener('keydown', e => { const b = e.target.closest('.ky'), k = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (!b || (!k && e.key !== 'Enter')) return; e.preventDefault(); e.stopPropagation(); if (b.dataset.door) { const i = +b.dataset.door, j = +b.dataset.at; sel = { who: sel.who, clip: null, key: null, door: { i, j } }; if (k) dragDoor(i, j, P.room.splits[i].moves[j].t + k * (e.shiftKey ? 1 : 0.1)); commit(); syncAudio(); document.querySelector(`[data-door="${i}"][data-at="${j}"]`)?.focus({ preventScroll: true }); return; } const id = b.dataset.of, i = +b.dataset.key; if (!k || !isPicked(id, i)) pickNodes(id, [i], e); if (k) { shiftTimes(grabNodes(), k * (e.shiftKey ? 1 : 0.1)); commit(); } document.querySelector(`.ky[data-of="${id}"][data-key="${i}"]`)?.focus({ preventScroll: true }); });
$('tl').addEventListener('focusin', e => { const c = e.target.closest('[data-clip]'); if (c && !td && sel.clip !== c.dataset.clip && e.target.matches(':focus-visible')) { pickClip(c.dataset.clip); document.querySelector(`[data-clip="${c.dataset.clip}"]`)?.focus(); } });
// ---------- Movement points, one or many ----------
/** Every selected point: { id, i }. Ctrl or Cmd with a click adds more, and Shift takes all between. */
const picked = () => (sel.nodes || (sel.key ? [sel.key] : [])).filter(n => whoOf(n.id)?.keys[n.i]);
const isPicked = (id, i) => picked().some(n => n.id === id && n.i === i);
function pickNodes(id, is, e = {}) {
  const old = picked(), all = is.every(i => isPicked(id, i)), mine = is.map(i => ({ id, i })), many = e.ctrlKey || e.metaKey;
  if (many && all) { const rest = old.filter(n => !(n.id === id && is.includes(n.i))); sel = { who: id, clip: null, key: rest.at(-1) || null, nodes: rest }; }
  else if (many) sel = { who: id, clip: null, key: mine[0], nodes: [...old.filter(n => !(n.id === id && is.includes(n.i))), ...mine] };
  else if (e.shiftKey && sel.key?.id === id) { const a = Math.min(sel.key.i, ...is), b = Math.max(sel.key.i, ...is); sel = { who: id, clip: null, key: sel.key, nodes: Array.from({ length: b - a + 1 }, (_, k) => ({ id, i: a + k })) }; }
  else if (!all || old.length <= is.length) sel = { who: id, clip: null, key: mine[0], nodes: mine };
  const n = picked().length; refresh(true); say(n > is.length ? `${n} points selected. Drag one and they all move together.` : 'Hold Ctrl and click to select more points, or Shift for all between.');
}
/** Moves the points in time, stopping before any that are not selected. */
function shiftTimes(nodes, by) {
  let lo = -Infinity, hi = Infinity; const has = new Set(nodes.map(n => `${n.id}:${n.i}`));
  for (const n of nodes) { const k = whoOf(n.id).keys; if (!n.i) lo = Math.max(lo, -n.t); else if (!has.has(`${n.id}:${n.i - 1}`)) lo = Math.max(lo, k[n.i - 1].t + 0.05 - n.t); if (k[n.i + 1] && !has.has(`${n.id}:${n.i + 1}`)) hi = Math.min(hi, k[n.i + 1].t - 0.05 - n.t); }
  const d = Math.max(lo, Math.min(hi, by)); for (const n of nodes) whoOf(n.id).keys[n.i].t = n.t + d; return d;
}
const grabNodes = () => picked().map(n => ({ ...n, ...(({ t, x, y }) => ({ t, x, y }))(whoOf(n.id).keys[n.i]) }));
const shiftSpots = (nodes, dx, dy) => { for (const n of nodes) Object.assign(whoOf(n.id).keys[n.i], keepIn(P.room, { x: n.x + dx, y: n.y + dy })); };
/** The points worth showing on the map: the chosen person's, near this moment, and any that are selected. */
function mapNodes() {
  const t = now(); return [P.ear, ...P.tracks].flatMap(w => { const id = w === P.ear ? 'ear' : w.id; if (sel.who !== id && !picked().some(n => n.id === id)) return []; return M.stopsOf(w).map(s => ({ ...s, id, on: s.is.some(i => isPicked(id, i)), c: w === P.ear ? BLUE : COLORS[w.color] })).filter(s => s.on || (sel.who === id && w.keys.length > 1 && (w.keys.length < 30 || Math.abs(s.t - t) < 20))); }).slice(0, 80);
}
const nodeName = s => `${s.id === 'ear' ? 'Your' : `${esc(track(s.id).name)}’s`} point at ${clock(s.t)}`;
function select(id) { if (sel.who === id && !sel.clip && !sel.key) { if (!narrow.matches && $('side').hidden && look !== 'seat') openSide(true); if (id === 'ear' ? tab !== 'ear' : tab !== 'voice') showTab(id === 'ear' ? 'ear' : 'voice'); return; } sel = { who: id, clip: null, key: null }; showTab(id === 'ear' ? 'ear' : 'voice'); refresh(true); }
function pickClip(id) { sel = { who: clipOf(id)[0].id, clip: id, key: null }; showTab('clip'); refresh(true); }

function splitHere() {
  const t = now(); let [tr, c] = clipOf(sel.clip); if (!c) { tr = selTrack(); c = tr?.clips.find(x => t > x.start && t < M.clipEnd(x)); }
  const two = c && M.splitClip(c, t); if (!two) return say('Move the playhead inside a clip, then split.');
  tr.clips.splice(tr.clips.indexOf(c), 1, ...two); sel.clip = two[1].id; commit('Clip split.'); reschedule();
}
function duplicate() { const [t, c] = clipOf(sel.clip); if (!c) return say('Select a clip first.'); const n = { ...c, id: M.uid(), start: M.clipEnd(c) }; t.clips.push(n); sel.clip = n.id; commit(); reschedule(); }
function remove() {
  if (sel.door) { const { i, j } = sel.door; sel.door = null; setMoves(i, (P.room.splits[i]?.moves || []).filter((_, k) => k !== j)); commit('The door no longer moves there.'); syncAudio(); reschedule(); return; }
  const pts = picked(); if (pts.length) { for (const n of [...pts].sort((x, y) => y.i - x.i)) whoOf(n.id).keys.splice(n.i, 1); sel.key = sel.nodes = null; commit(pts.length > 1 ? `${pts.length} movement points deleted.` : 'Movement point deleted.'); return; }
  const [t, c] = clipOf(sel.clip); if (!c) return say('Select a clip or a movement point first.');
  t.clips = t.clips.filter(x => x !== c); sel.clip = null; commit('Clip deleted. Undo brings it back.'); reschedule();
}
function addTrack(person = null) {
  if (!person && S.cast.length >= M.MAX_CAST) return say(`A story can hold ${M.MAX_CAST} voices.`);
  const n = P.tracks.length, a = ((n * 100 + 60) * Math.PI) / 180, e = pose('ear', now()), r = Math.min(P.room.w, P.room.d) * 0.33;
  if (!person) { person = M.newPerson(S.cast.length); const used = S.cast.map(k => k.color); person.color = [0, 1, 2, 3, 4, 5, 6, 7].find(c => !used.includes(c)) ?? S.cast.length % 8; S.cast.push(person); }
  const spot = P.room.stage ? onStage(n) : keepIn(P.room, { x: e.x + Math.sin(a) * r, y: e.y + Math.cos(a) * r }, 0.4), t = newPart(person, spot.x, spot.y);
  sel = { who: t.id, clip: null, key: null }; showTab('voice'); commit(); return t;
}

// ---------- Recording and importing ----------
async function decode(blob) {
  const b = await new OfflineAudioContext(1, 1, M.RATE).decodeAudioData(await blob.arrayBuffer()), x = new Float32Array(b.length);
  for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = 0; i < x.length; i++) x[i] += d[i] / b.numberOfChannels; }
  return x;
}
async function resample(x, rate) {
  if (rate === M.RATE) return x;
  const c = new OfflineAudioContext(1, Math.ceil((x.length * M.RATE) / rate), M.RATE), b = c.createBuffer(1, x.length, rate), s = c.createBufferSource();
  b.copyToChannel(x, 0); s.buffer = b; s.connect(c.destination); s.start(); return (await c.startRendering()).getChannelData(0).slice();
}
/** Levels a sound, stores it and drops it on a voice. Silence is trimmed but can be pulled back out. */
function drop1(name, x, t, start, exact, check = true) {
  const a = M.analyse(x); if (a.problems.includes('silent')) { warn(['silent']); return null; }
  for (let i = 0; i < x.length; i++) x[i] *= 0.8 / a.peak;
  const id = addSound(name, x), c = { id: M.uid(), sound: id, start: exact ? Math.max(0, start + a.from) : start, in: a.from, out: Math.max(a.from + 0.05, a.to), gain: 1, fadeIn: 0.01, fadeOut: 0.03 };
  if (exact && start + a.from < 0) c.in -= start + a.from;
  t.clips.push(c); sel = { who: t.id, clip: c.id, key: null }; if (check) warn(a.problems); return c;
}
function warn(list) { $('warn').hidden = !list.length; $('warn').innerHTML = list.map(p => `<li>${M.ADVICE[p]}</li>`).join(''); }

function recordingUi(on) {
  for (const id of ['level', 'scLevel']) $(id).hidden = !on;
  $('rec').textContent = on ? 'Stop recording' : 'Record this voice'; $('recQ').textContent = on ? 'Stop recording' : 'Record voice'; for (const id of ['rec', 'recQ']) $(id).classList.toggle('on', on);
  $('scRec').textContent = on ? 'Stop' : 'Record'; $('scRec').classList.toggle('on', on);
}
/** `line` is a script line to record; leave it out for a free take on the selected voice. */
async function startRecording(line = null) {
  if (!navigator.mediaDevices?.getUserMedia) return say('This browser cannot record here. Upload a recording instead.');
  const t = line ? track(line.track) : selTrack() || addTrack(); let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); }
  catch (e) { return say(e.name === 'NotFoundError' ? 'No microphone was found. Connect one, or upload a recording.' : 'The microphone is not available. If you just allowed it, press Record again. Otherwise open this page in a web browser, or upload a recording.'); }
  if (playing) halt(); audio(); warn([]);
  try { if (!startRecording.ready) { await ctx.audioWorklet.addModule('capture.js'); startRecording.ready = true; } }
  catch { return recordSimply(t, stream, line); }
  const mic = ctx.createMediaStreamSource(stream), node = new AudioWorkletNode(ctx, 'capture'), mute = ctx.createGain(); mute.gain.value = 0;
  recording = { track: t.id, stream, mic, node, parts: [], first: null, from: pos, over: !line && $('overdub').checked, line: line?.id };
  if (recording.over) { begin(pos); } else t0 = ctx.currentTime - pos;
  const my = recording; let hot = 0;
  node.port.onmessage = ({ data }) => {
    if (recording !== my) return; my.first ??= data.t; my.parts.push(data.x);
    let p = 0; for (const v of data.x) p = Math.max(p, Math.abs(v)); my.level = Math.max(p, (my.level || 0) * 0.97); if (p > 0.985) hot = ctx.currentTime;
    if (my.parts.length % 8 === 0) { for (const id of ['level', 'scLevel']) { $(id).firstElementChild.style.width = `${clamp((20 * Math.log10(my.level + 1e-5) + 54) * 1.9, 0, 100)}%`; $(id).classList.toggle('hot', ctx.currentTime - hot < 0.6 && hot > 0); } }
    if (my.parts.length * 128 > ctx.sampleRate * 600) stopRecording();
  };
  mic.connect(node); node.connect(mute); mute.connect(ctx.destination); syncAudio(false);
  recordingUi(true); say(`Recording ${t.name}. The bar turns red if you are too loud.`);
}
/** Fallback where the audio-thread recorder is blocked: slightly compressed, and timing is less exact. */
function recordSimply(t, stream, line) {
  let rec; try { rec = new MediaRecorder(stream, { audioBitsPerSecond: 192000 }); } catch { stream.getTracks().forEach(k => k.stop()); return say('Recording could not start in this browser. Upload a recording instead.'); }
  const blobs = []; rec.ondataavailable = e => blobs.push(e.data);
  recording = { track: t.id, stream, from: pos, over: !line && $('overdub').checked, line: line?.id };
  if (recording.over) begin(pos); else t0 = ctx.currentTime - pos;
  recording.first = ctx.currentTime; rec.start(); syncAudio(false);
  recording.end = () => new Promise(ok => { rec.onstop = () => ok(new Blob(blobs, { type: rec.mimeType })); rec.stop(); });
  recordingUi(true); say(`Recording ${t.name}.`);
}
async function stopRecording() {
  const r = recording; if (!r) return; const lag = r.over ? ctx.outputLatency || ctx.baseLatency || 0 : 0, start = (r.first ?? t0) - t0 - lag;
  recording = null; if (playing) halt(r.from); const blob = r.end && await r.end(); r.stream.getTracks().forEach(t => t.stop()); if (r.node) { r.mic.disconnect(); r.node.disconnect(); r.node.port.onmessage = null; }
  recordingUi(false);
  let x;
  if (blob) { try { x = await decode(blob); } catch { return say('That recording could not be read. Try again.'); } }
  else { x = new Float32Array(r.parts.reduce((s, p) => s + p.length, 0)); let o = 0; for (const p of r.parts) { x.set(p, o); o += p.length; } x = x.length ? await resample(x, ctx.sampleRate) : x; }
  if (!x.length) return say('Nothing was recorded. Try again.');
  if (r.line) return keepLine(r.line, x);
  const t = track(r.track); if (!t) return; const take2 = t.clips.length + 1;
  const c = drop1(`${t.name}, take ${take2}`, x, t, r.over ? start : r.from, r.over);
  if (c) { pos = r.over ? r.from : M.clipEnd(c); commit(`Recorded ${M.clipLength(c).toFixed(1)} seconds.`); }
  showTab('voice'); syncAudio(false); refresh(true);
}
/** The sounds a door makes: a latch and a creak as it opens, a creak and a thud as it shuts. */
const doorBuffers = new Map();
function doorSound(id) { if (!doorBuffers.has(id)) { const x = synth(id), b = new AudioBuffer({ length: x.length, numberOfChannels: 1, sampleRate: M.RATE }); b.copyToChannel(x, 0); doorBuffers.set(id, b); } return doorBuffers.get(id); }
function synth(kind) {
  const x = new Float32Array(M.RATE * (kind === 'steps' ? 4.2 : 2.4)), N = () => Math.random() * 2 - 1;
  const hit = (s, f, len = 0.25) => { const o = Math.floor(s * M.RATE); for (let i = 0; i < len * M.RATE && o + i < x.length; i++) x[o + i] += f(i / M.RATE); };
  if (kind === 'knock') for (const t of [0.05, 0.27, 0.49, 1.25, 1.47]) hit(t, s => Math.exp(-s * 60) * (Math.sin(s * 1194) + 0.6 * Math.sin(s * 2702)) * 0.6 + Math.exp(-s * 500) * N() * 0.5);
  else if (kind.startsWith('door:')) {
    const latch = (t, g) => { hit(t, s => g * (Math.exp(-s * 420) * N() * 0.5 + Math.exp(-s * 150) * Math.sin(s * 15400) * 0.22 + Math.exp(-s * 210) * Math.sin(s * 9100) * 0.25), 0.08); hit(t + 0.045, s => g * 0.7 * (Math.exp(-s * 380) * N() * 0.5 + Math.exp(-s * 170) * Math.sin(s * 11800) * 0.2), 0.08); };
    const creak = (t, len, g, lo, hi) => { let ph = 0, y1 = 0, y2 = 0; hit(t, s => { const u = s / len, f = lo + (hi - lo) * u + 6 * Math.sin(s * 23); ph += f / M.RATE; let e = 0; if (ph >= 1) { ph -= 1; e = 0.7 + Math.random() * 0.6; } const r = 0.985, w = 2 * Math.PI * (640 + 260 * u) / M.RATE, y = e + 2 * r * Math.cos(w) * y1 - r * r * y2; y2 = y1; y1 = y; return g * y * Math.sin(Math.PI * Math.min(1, u)) ** 0.7 * 0.16; }, len); };
    if (kind === 'door:open') { latch(0.02, 0.9); creak(0.14, 0.62, 0.5, 38, 74); } else if (kind === 'door:shut') { creak(0.02, 0.5, 0.35, 66, 40); let lp = 0; hit(0.66, s => { lp += 0.09 * (N() - lp); return Math.exp(-s * 26) * Math.sin(s * 2 * Math.PI * 82) * 0.62 + Math.exp(-s * 45) * Math.sin(s * 2 * Math.PI * 171) * 0.3 + Math.exp(-s * 60) * lp * 1.6; }, 0.35); latch(0.68, 0.75); } else creak(0.02, 0.62, 0.45, 40, 62);
  } else if (kind === 'clap') for (const t of [0.05, 0.85, 1.65]) hit(t, s => (Math.exp(-s * 160) + (s > 0.006 ? 0.5 * Math.exp(-(s - 0.006) * 220) : 0)) * N() * 0.8);
  else for (let i = 0; i < 7; i++) { let lp = 0; const g = 0.8 + Math.random() * 0.3; for (const [d, a] of [[0, 1], [0.09, 0.5]]) hit(0.05 + i * 0.58 + d, s => { lp += 0.12 * (N() - lp); return g * a * (Math.exp(-s * 45) * lp * 2.4 + Math.exp(-s * 70) * Math.sin(s * 560) * 0.5); }, 0.15); }
  return x;
}
$('rec').onclick = () => (recording ? stopRecording() : startRecording());
$('file').onchange = async e => {
  const files = [...e.target.files]; e.target.value = ''; const t = selTrack() || addTrack(); let at2 = pos, ok = 0;
  for (const f of files) try { const c = drop1(f.name, await decode(f), t, at2, false); if (c) { at2 = M.clipEnd(c); ok++; } } catch { say(`${f.name} could not be read as audio. Try WAV or MP3.`); }
  if (ok) { pos = at2; commit(`Added ${ok === 1 ? 'the recording' : `${ok} recordings`}.`); showTab('voice'); reschedule(); }
};
$('fx').onchange = e => { const k = e.target.value, n = e.target.selectedOptions[0].textContent; e.target.value = ''; if (!k) return; const t = selTrack() || addTrack(), c = drop1(n, synth(k), t, pos, false, false); commit(`${n} added at ${c.start.toFixed(1)} seconds.`); reschedule(); };

// ---------- Settings ----------
const m1 = v => `${(+v).toFixed(1)} m`, m2 = v => `${(+v).toFixed(2)} m`, pc = v => `${Math.round(v * 100)}%`, sec = v => `${(+v).toFixed(2)} s`;
const clipNow = () => clipOf(sel.clip)[1];
const SL = {
  tGain: [() => selTrack()?.gain, v => { selTrack().gain = v; }, pc], tZ: [() => selTrack()?.z, v => { selTrack().z = v; }, m2],
  cGain: [() => clipNow()?.gain, v => { clipNow().gain = v; }, pc, 1], cIn: [() => clipNow()?.fadeIn, v => { const c = clipNow(); c.fadeIn = Math.min(v, M.clipLength(c) - c.fadeOut); }, sec, 1], cOut: [() => clipNow()?.fadeOut, v => { const c = clipNow(); c.fadeOut = Math.min(v, M.clipLength(c) - c.fadeIn); }, sec, 1],
  eF: [() => pose('ear', now()).f, v => setPose('ear', { ...pose('ear', now()), f: v }), v => `${Math.round(v)}°`], eZ: [() => P.ear.z, v => { P.ear.z = v; }, m2], vol: [() => P.volume, v => { P.volume = v; }, pc],
  stH: [() => P.room.stage?.h, v => { P.room.stage = { ...P.room.stage, h: v }; P.preset = 'custom'; }, m2], seR: [() => P.room.seats?.rise, v => { P.room.seats = { ...P.room.seats, rise: v }; P.preset = 'custom'; }, v => `${Math.round(v * 100)} cm`], seF: [() => P.room.seats?.full, v => { P.room.seats = { ...P.room.seats, full: v }; P.preset = 'custom'; }, pc],
  w: [() => P.room.w, v => rm('w', v), m1], d: [() => P.room.d, v => rm('d', v), m1], h: [() => P.room.h, v => rm('h', v), m1], doO: [() => P.room.splits?.[cell - 1]?.open, v => setCell({ open: v }), v => (v < 0.03 ? 'shut' : v > 0.97 ? 'wide open' : pc(v))], doW: [() => P.room.splits?.[cell - 1]?.wide, v => setCell({ wide: v }), m1], furnish: [() => settingsOf(P.room, cell).furnish, v => setCell({ furnish: v }), pc],
};
const rm = (k, v) => { P.room[k] = v; P.preset = 'custom'; };
for (const [id, [, put, , again]] of Object.entries(SL)) {
  $(id).addEventListener('input', e => { put(+e.target.value); if (again) { const el = document.querySelector(`[data-clip="${sel.clip}"]`); if (el) wave(el, clipNow()); } syncAudio(false); refresh(); });
  $(id).addEventListener('change', () => { commit(); syncAudio(); if (again) reschedule(); });
}
const opts = o => Object.entries(o).map(([k, v]) => `<option value="${k}">${v.name}</option>`).join('');
$('preset').innerHTML = `${opts(M.PRESETS)}<option value="custom" hidden>Custom room</option>`;
for (const id of ['walls', 'floor', 'ceiling']) { $(id).innerHTML = opts(MATERIALS); $(id).onchange = e => { setCell({ [id]: e.target.value }); commit(); syncAudio(); }; }
function useRoom(r, preset) {
  if (editing && r.open) setEdit(false);
  const old = P.room, k = Math.min(r.w / old.w, r.d / old.d, 1); // keep distances unless the new room is too small
  for (const w of [P.ear, ...P.tracks]) { const f = p => { p.x = r.w / 2 + (p.x - old.w / 2) * k; p.y = r.d / 2 + (p.y - old.d / 2) * k; }; f(w); w.keys.forEach(f); }
  P.room = r; P.preset = preset; const still = ![P.ear, ...P.tracks].some(w => w.keys.length), show = (r.stage || r.seats) && !r.open; if (show && still) takePlaces(true); commit(show ? (still ? 'Voices are on the stage. Tap any seat to listen from there.' : 'Tap any seat to listen from there. “Take your places” puts the voices on stage, and clears their movement.') : ''); syncAudio();
}
$('preset').onchange = e => useRoom(M.roomOf(e.target.value), e.target.value);
$('detail').onchange = e => { P.detail = e.target.value; commit(); syncAudio(); };
$('tName').onchange = e => { selTrack().name = e.target.value.trim() || 'Voice'; commit(); };
$('name').onchange = e => { P.name = e.target.value.trim() || 'Untitled scene'; commit(); };
$('colors').innerHTML = COLORS.map((c, i) => `<button data-c="${i}" style="background:${c}" aria-label="Colour ${i + 1}"></button>`).join('');
$('colors').onclick = e => { const c = e.target.dataset.c; if (c) { selTrack().color = +c; commit(); } };
$('cTrack').onchange = e => { const [t, c] = clipOf(sel.clip); t.clips = t.clips.filter(x => x !== c); track(e.target.value).clips.push(c); sel.who = e.target.value; commit(); reschedule(); };
$('tDel').onclick = () => {
  const t = selTrack(), name = t.name; P.tracks = P.tracks.filter(x => x !== t); if (P.script) { P.script.lines = P.script.lines.filter(l => l.track !== t.id); const left = new Set(P.script.lines.map(l => l.id)); P.script.cues = (P.script.cues || []).filter(c => left.has(c.line) && c.who !== t.id); if (!P.script.lines.length) P.script = null; }
  M.tidyCast(S); sel = { who: P.tracks[0]?.id || 'ear', clip: null, key: null }; showTab(P.tracks.length ? 'voice' : 'ear'); commit(`${name} removed from this scene. Undo brings them back.`); reschedule();
};
// Coming and going
$('arrive').onclick = () => { const t = selTrack(); M.arrive(S.scenes[cur], t, now()); commit(`${t.name} arrives at ${now().toFixed(1)} seconds.`); };
$('depart').onclick = () => { const t = selTrack(); if (M.depart(S.scenes[cur], t, now())) commit(`${t.name} leaves at ${now().toFixed(1)} seconds.`); else say(`${t.name} is not in the room at this moment.`); };
$('always').onclick = () => { const t = selTrack(); t.here = [{ a: 0, b: null }]; commit(`${t.name} is there for the whole scene.`); };
$('follow').onclick = () => { selTrack().here = null; commit('Following the script again.'); };
// Scenes
const scenesDo = (i, note) => { cur = clamp(i, 0, S.scenes.length - 1); pos = 0; at1 = 0; pickWho(); commit(note); loadSounds(); syncAudio(); };
$('scenePick').onchange = e => openScene(+e.target.value); $('sceneBack').onclick = () => openScene(cur - 1); $('sceneOn').onclick = () => openScene(cur + 1);
$('sceneAdd').onclick = () => { if (playing) halt(0); const s = M.newScene(`Scene ${S.scenes.length + 1}`); S.scenes.splice(cur + 1, 0, s); M.link(S); scenesDo(cur + 1, 'New scene. Choose its room, then bring people in.'); showTab('room'); openSide(true); };
$('sName').onchange = e => { S.scenes[cur].name = e.target.value.trim() || `Scene ${cur + 1}`; commit(); };
$('sceneSplit').onclick = () => { if (playing) halt(); if (M.splitScene(S, cur, { t: pos })) scenesDo(cur + 1, 'Scene split. This is the second half.'); else say('Move the playhead to where the next scene should begin, then split.'); };
$('sceneJoin').onclick = async () => { if (playing) halt(0); await loadSounds(cur + 1); if (M.joinScene(S, cur)) scenesDo(cur, 'Scenes joined, in this scene’s room.'); };
$('sceneDel').onclick = () => { if (S.scenes.length < 2) return; if (playing) halt(0); const n = S.scenes[cur].name; S.scenes.splice(cur, 1); M.tidyCast(S); scenesDo(cur, `${n} deleted. Undo brings it back.`); };
$('sameRoom').onchange = e => { const from = S.scenes[+e.target.value]; e.target.value = ''; if (!from) return; useRoom({ ...from.room }, from.preset); say(`Using the room from ${from.name}.`); };
function showTab(t) { tab = t; document.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === t)); document.querySelectorAll('[data-panel]').forEach(p => { p.hidden = p.dataset.panel !== t; }); }
$('tabs').onclick = e => { const t = e.target.dataset.tab; if (!t) return; showTab(t); if (t === 'ear' && sel.who !== 'ear') { sel = { who: 'ear', clip: null, key: null }; refresh(true); } else if (t === 'moves') refresh(true); else if (t === 'voice' && sel.who === 'ear' && P.tracks[0]) { sel.who = P.tracks[0].id; refresh(true); } };

function refresh(full = false) {
  if (full) {
    when = M.presence(S.scenes[cur]); shownOff = null;
    $('scenePick').innerHTML = S.scenes.map((s, i) => `<option value="${i}">${esc(s.name)}</option>`).join(''); $('scenePick').value = cur;
    $('sceneBack').disabled = !cur; $('sceneOn').disabled = $('sceneJoin').disabled = cur >= S.scenes.length - 1; $('sceneDel').disabled = S.scenes.length < 2;
    $('sameRoom').innerHTML = `<option value="">Use the room from another scene</option>${S.scenes.map((s, i) => (i === cur ? '' : `<option value="${i}">${esc(s.name)}</option>`)).join('')}`; $('sameRoom').disabled = S.scenes.length < 2;
    $('bring').innerHTML = `<option value="">Bring someone in</option>${S.cast.filter(c => !track(c.id)).map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}`; $('bring').hidden = S.cast.every(c => track(c.id));
    $('setting').textContent = S.scenes[cur].setting; $('setting').hidden = !S.scenes[cur].setting;
  }
  if (document.activeElement !== $('sName')) $('sName').value = S.scenes[cur].name;
  for (const [id, [get, , show]] of Object.entries(SL)) { const v = get(); if (v !== undefined) { $(id).value = v; $(`${id}O`).textContent = show(v); } }
  const t = selTrack(), c = clipNow();
  if (t) { if (document.activeElement !== $('tName')) $('tName').value = t.name; document.querySelectorAll('[data-c]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.c === t.color)); }
  if (document.activeElement !== $('name')) $('name').value = P.name;
  for (const id of ['tName', 'tGain', 'tZ', 'tDel', 'arrive', 'depart', 'always']) $(id).disabled = !t;
  $('follow').hidden = !(t?.here && t.stays);
  const runs = (t && when.get(t.id)) || [], f1 = v => `${v.toFixed(1)} s`;
  $('stays').textContent = !t ? '' : !runs.length ? 'Not in the room yet. Record a line, or bring them in at the playhead.' : runs.length === 1 && !runs[0].a && runs[0].b === Infinity ? 'In the room for the whole scene.' : `In the room ${runs.slice(0, 4).map(r => (r.b === Infinity ? `from ${f1(r.a)} to the end` : `${f1(r.a)} to ${f1(r.b)}`)).join(', ')}${runs.length > 4 ? ` and ${runs.length - 4} more times` : ''}.`;
  $('noClip').hidden = !!c; $('clipBox').hidden = !c; $('clipBox').style.display = c ? 'grid' : 'none';
  if (c) { $('cInfo').textContent = `${bank.get(c.sound)?.name || 'Clip'}. Starts at ${c.start.toFixed(1)} s and lasts ${M.clipLength(c).toFixed(1)} s.`; $('cTrack').innerHTML = P.tracks.map(k => `<option value="${k.id}">${esc(k.name)}</option>`).join(''); $('cTrack').value = clipOf(c.id)[0].id; }
  showRooms(); for (const id of ['walls', 'floor', 'ceiling']) $(id).value = settingsOf(P.room, cell)[id];
  for (const id of ['h', 'walls', 'ceiling', 'furnish']) $(id).disabled = P.room.open;
  { const r = P.room, own = r.shape ? Object.entries(SHAPES).find(([, s]) => JSON.stringify(s.shape) === JSON.stringify(r.shape))?.[0] || 'own' : 'box', n = seatsOf(r).length; $('shape').value = own; $('hasStage').checked = !!r.stage; $('hasSeats').checked = !!r.seats; $('stBox').hidden = !r.stage; $('seBox').hidden = !r.seats; $('takePlaces').hidden = !r.stage && !n; $('seN').textContent = n ? `${n} seats. Tap one to listen from it.` : 'No room for seats here. Make their area larger, or move it.'; $('legendBox').hidden = !$('clear').checked || !r.seats || r.open; $('indoor').hidden = r.open; }
  $('preset').value = P.preset; $('detail').value = P.detail;
  const rt = acoustics(restRoom(P.room), cell).rt[1]; $('echo').textContent = P.room.open ? 'No walls, so only the ground reflects sound.' : `Sound in this room takes ${rt.toFixed(rt < 1 ? 2 : 1)} seconds to die away.`;
  $('undo').disabled = !history.length; $('redo').disabled = !future.length;
  $('dup').hidden = !c; if (sel.door && !P.room.splits?.[sel.door.i]?.moves?.[sel.door.j]) sel.door = null; $('del').hidden = !c && !sel.key && !sel.door; $('clearM').hidden = !whoOf(sel.who)?.keys.length;
  if (full) { rows(); syncAudio(false); goals(); findCues(); drawMoves(); $('mvPlaces').innerHTML = P.places?.length ? `<span class="quiet">On the map:</span>${P.places.map(p => `<button data-place="${esc(p.name)}" aria-label="Remove ${esc(p.name)} from the map">${esc(p.name)} ×</button>`).join('')}` : ''; }
  draw(); frameUi();
}
/** Brings a moment into view on the timeline. */
function showTime(t) { const tl = $('tl'), x = t * pps; if (x < tl.scrollLeft || x > tl.scrollLeft + tl.clientWidth - headW() - 60) tl.scrollLeft = Math.max(0, x - (tl.clientWidth - headW()) / 3); }
let capOn = true, acts = [], ruler2 = null; const booked = new Map();
const put2 = (id, text) => { if ($(id).textContent === text) return false; $(id).textContent = text; return true; };
/** A caption cut into pages that really fit the strip, measured in the font on screen. */
function pages(id, text) {
  const el = $(id), wide = $('cap').clientWidth - 32 - (id === 'cue' ? 14 + $('cueWho').offsetWidth : 0), key = `${id}|${wide}|${text}`; if (booked.has(key)) return booked.get(key); if (booked.size > 200) booked.clear();
  const css = getComputedStyle(el), lines = Math.max(1, Math.round(el.clientHeight / parseFloat(css.lineHeight))), room = Math.min(wide, parseFloat(css.maxWidth) || wide) * (lines > 1 ? lines * 0.88 : 0.97); ruler2 ||= document.createElement('canvas').getContext('2d'); ruler2.font = `${css.fontStyle} ${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
  const out = M.pagesOf(text, t => ruler2.measureText(t).width <= room); booked.set(key, out); return out;
}
document.fonts?.addEventListener?.('loadingdone', () => booked.clear());
/** Captions sit in their own strip, so they never cover the scene. */
function showCaps() { const any = cues.length > 0; $('capOn').hidden = !any; $('capOn').setAttribute('aria-pressed', capOn); $('cap').hidden = !any || !capOn; $('cap').classList.toggle('acts', acts.length > 0); booked.clear(); measure(); }
let shown = -1, shownOff = null, cues = [];
function findCues() { const all = new Map(P.tracks.flatMap(t => t.clips.map(c => [c.id, c]))); cues = P.script ? P.script.lines.filter(l => all.has(l.clip)).map(l => [l, all.get(l.clip)]) : []; acts = M.directions(S.scenes[cur]); showCaps(); }
function frameUi() {
  doorButton();
  if (capOn && cues.length) {
    const t2 = now(), cue = cues.find(([, c]) => t2 >= c.start - 0.2 && t2 < M.clipEnd(c)), who = cue && track(cue[0].track), d = acts.find(x => t2 >= x.t && t2 < x.end);
    if (put2('cueWho', who?.name || '') && who) $('cap').style.setProperty('--c', `light-dark(${COLORS[who.color]},color-mix(in srgb,${COLORS[who.color]} 45%,#fff))`);
    put2('cue', cue ? M.pageAt(pages('cue', cue[0].text), clamp((t2 - cue[1].start) / M.clipLength(cue[1]), 0, 1)) : ''); put2('cueDo', d ? M.pageAt(pages('cueDo', d.text), (t2 - d.t) / (d.end - d.t)) : '');
  }
  const off = P.tracks.filter(k => !present(k.id, now())), key = off.map(k => k.id).join();
  if (key !== shownOff) { shownOff = key; $('off').hidden = !off.length; measure(); $('off').innerHTML = `<span>Offstage</span>${off.map(k => `<button data-off="${k.id}" style="--c:${COLORS[k.color]}">${esc(k.name)}</button>`).join('')}`; }
  const t = now(), h = headW(), x = h + t * pps, tl = $('tl');
  $('ph').style.transform = `translateX(${x}px)`; const e = M.projectEnd(P), f = s => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`; $('time').textContent = `${f(t)} / ${f(e)}`;
  if (playing && Math.abs(t - shown) > 0.03 && (x > tl.scrollLeft + tl.clientWidth - 30 || x < tl.scrollLeft + h)) tl.scrollLeft = x - h - 40;
  shown = t;
}
let was = false;
function loop() { const on = playing || recording; if (glide() && !(on || was)) draw(); if (on || was) { draw(); frameUi(); if ((playing || recording) && now() > span() - 5 && !td) { pos = Math.max(pos, now()); rows(); } } was = on; if (clockFrom) tick(); requestAnimationFrame(loop); }

$('play').onclick = toggle; $('start').onclick = () => { seek(0); $('tl').scrollLeft = 0; };
$('capOn').onclick = () => { capOn = !capOn; keep('captions', capOn ? 1 : 0); showCaps(); frameUi(); };
$('recM').onclick = () => { if (recMove) { setRecMove(false); halt(); } else setRecMove(true); };
$('drawM').onclick = () => setDraw(!drawing);
$('clearM').onclick = () => { const w = whoOf(sel.who), p = M.poseAt(w, now()); Object.assign(w, p, { keys: [] }); sel.key = null; commit('Movement cleared.'); };
$('split').onclick = splitHere; $('dup').onclick = duplicate; $('del').onclick = remove; for (const [id, f] of [['undo', undo], ['redo', redo]]) $(id).onclick = () => { if (recording) return; const was = cur; if (playing) halt(); f(); if (cur !== was) pos = 0; syncAudio(); frameUi(); };
$('off').onclick = e => { const id = e.target.dataset.off; if (id) select(id); };
$('addT').onclick = () => addTrack(); $('bring').onchange = e => { const c = S.cast.find(x => x.id === e.target.value); e.target.value = ''; if (c) addTrack(c); }; $('zoom').value = pps; $('zoom').oninput = e => { pps = +e.target.value; rows(); frameUi(); };
addEventListener('keydown', e => {
  if ($('sc').open) return scriptKeys(e);
  if (e.key === 'Escape' && aim) { setAim(null); return say(''); }
  if (e.target.matches('input[type=text],select')) return; const cmd = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (cmd && k === 'z') { e.preventDefault(); $(e.shiftKey ? 'redo' : 'undo').click(); } else if (cmd && k === 'y') { e.preventDefault(); $('redo').click(); } else if (cmd) return;
  else if (k === ' ' && !e.target.matches('button:not(.ky),input[type=checkbox]')) { e.preventDefault(); toggle(); } else if (k === 's') splitHere(); else if (k === 'delete' || k === 'backspace') { e.preventDefault(); remove(); }
  else if ((k === 'arrowleft' || k === 'arrowright') && e.target.closest('[data-clip]')) { e.preventDefault(); const id = e.target.dataset.clip, c = clipOf(id)[1]; c.start = Math.max(0, c.start + (k === 'arrowleft' ? -1 : 1) * (e.shiftKey ? 1 : 0.1)); commit(); reschedule(); document.querySelector(`[data-clip="${id}"]`)?.focus(); }
});

// ---------- Export, save, open ----------
const STEP = 60; // seconds rendered at a time, so an hour-long scene never has to fit in memory at once
const ringOf = room => Math.min(8, Math.max(...cellsOf(room).flatMap(c => acoustics(room, c.k ?? 0).rt))) + 0.1;
/** Renders one scene as a run of [left, right] pieces. Each piece's echoes are carried into the next. */
async function* renderScene(i, size = STEP) {
  const scene = S.scenes[i], { room } = scene, rest = restRoom(room), end = M.projectEnd(scene), tailN = Math.ceil(ringOf(rest) * M.RATE); let carry = [new Float32Array(tailN), new Float32Array(tailN)];
  await loadSounds(i);
  for (let a = 0; a < end; a += size) {
    const b = Math.min(end, a + size), n = Math.round((b - a) * M.RATE), c = new OfflineAudioContext(2, n + tailN, M.RATE), master = c.createGain(); master.gain.value = S.volume; master.connect(c.destination);
    const sp = createSpace(c, master, { detail: 'full' }); sp.room(rest); const swing = doorsMove(room, a, b); { const n = scene.ear.keys.length || swing ? Math.ceil((b - a) * 40) + 1 : 1; sp.listenAlong(Array.from({ length: n }, (_, k) => { const at = n > 1 ? a + (k / (n - 1)) * (b - a) : a, e = poseIn(room, scene.ear, at); return { room: roomAt(room, at), ear: e, facing: e.f }; }), b - a); }
    for (const t of [...scene.tracks, ...doorVoices(room)]) {
      if (!audible(t) || !speaking(t, a, b)) continue;
      const v = sp.voice(), g = c.createGain(); g.gain.value = t.gain; g.connect(v.input);
      const steps = t.keys.length || scene.ear.keys.length || swing ? Math.ceil((b - a) * 40) + 1 : 1;
      v.automate(Array.from({ length: steps }, (_, k) => { const at = steps > 1 ? a + (k / (steps - 1)) * (b - a) : a, e = poseIn(room, scene.ear, at); return { room: roomAt(room, at), ear: e, facing: e.f, voice: t.id.startsWith('door:') ? t : poseIn(room, t, at) }; }), b - a);
      for (const k of t.clips) startClip(c, k, g, a, x => x - a, b);
    }
    const buf = await c.startRendering(), out2 = [0, 1].map(ch => { const d = buf.getChannelData(ch); for (let k = 0; k < tailN; k++) d[k] += carry[ch][k]; return d; });
    yield out2.map(d => d.subarray(0, n)); carry = out2.map(d => d.slice(n));
  }
  yield carry;
}
/** Renders scenes to 16-bit sound. All share one level, so quiet scenes stay quiet beside loud ones. */
async function renderFiles(groups, tell = () => {}) {
  const total = groups.flat().reduce((n, i) => n + M.projectEnd(S.scenes[i]), 0) || 1; let done = 0, peak = 0; const out3 = [];
  for (const g of groups) {
    const pieces = []; out3.push(pieces);
    for (const i of g) for await (const [L, R] of renderScene(i)) {
      let m = 1; for (let k = 0; k < L.length; k++) m = Math.max(m, Math.abs(L[k]), Math.abs(R[k])); peak = Math.max(peak, m);
      const d = new Int16Array(L.length * 2); for (let k = 0; k < L.length; k++) { d[2 * k] = (L[k] / m) * 32767; d[2 * k + 1] = (R[k] / m) * 32767; }
      pieces.push({ m, blob: new Blob([d]) }); done += Math.min(STEP, L.length / M.RATE); tell(Math.min(99, Math.round((100 * done) / total)));
    }
  }
  const top = peak > 1 ? 0.98 / peak : 1;
  return Promise.all(out3.map(async pieces => {
    const parts = [];
    for (const p of pieces) { const k = p.m * top; if (k > 0.9999) parts.push(p.blob); else { const d = new Int16Array(await p.blob.arrayBuffer()); for (let j = 0; j < d.length; j++) d[j] *= k; parts.push(new Blob([d])); } }
    return new Blob([M.wavHeader(parts.reduce((n, b) => n + b.size, 0)), ...parts], { type: 'audio/wav' });
  }));
}
const host = window.claude?.use ? window.claude.use('downloads').catch(() => null) : null;
async function give(filename, blob, zipIt) {
  if (host) { const d = await host; if (!d) throw new Error('none'); await d.save(zipIt ? { filename: filename.replace(/\.wav$/, '.zip'), data: await zip(filename, blob) } : { filename, data: blob }); return; } // this host refuses .wav
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
const slug = (name = P.name) => name.replace(/[^\p{L}\p{N} _-]/gu, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'scene';
let exported = false;
const ready = i => M.projectEnd(S.scenes[i]) > 0;
async function exportAs(kind) {
  const all = S.scenes.map((_, i) => i).filter(ready), list = kind === 'scene' ? [cur].filter(ready) : all; $('ex').close();
  if (!list.length) return say('Add a recording before exporting.');
  if (playing) halt(); $('export').disabled = true; const tell = p => say(`Rendering: ${p}% done. You can keep this open and wait.`); tell(0);
  try {
    if (kind === 'parts') { const files = await renderFiles(list.map(i => [i]), tell); await give(`${slug()}.zip`, await zip(files.map((f, k) => [`${String(k + 1).padStart(2, '0')}-${slug(S.scenes[list[k]].name)}.wav`, f]))); }
    else { const [f] = await renderFiles([list], tell); await give(`${kind === 'scene' && S.scenes.length > 1 ? `${slug()}-${slug(S.scenes[cur].name)}` : slug()}.wav`, f, true); }
    exported = true; goals(); say('Exported. Listen on headphones.');
  } catch (e) { say(e?.code === 'declined' ? 'Export cancelled.' : 'The file was not saved. Try again, or open this page in a web browser.'); }
  $('export').disabled = false; loadSounds();
}
$('export').onclick = () => { if (recording) return; if (S.scenes.filter((_, i) => ready(i)).length > 1) { $('exScene').disabled = !ready(cur); $('ex').showModal(); } else exportAs('all'); };
$('exScene').onclick = () => exportAs('scene'); $('exAll').onclick = () => exportAs('all'); $('exParts').onclick = () => exportAs('parts'); $('exNo').onclick = () => $('ex').close();
$('saveP').onclick = async () => {
  const used = [...new Set(S.scenes.flatMap(s => s.tracks.flatMap(t => t.clips.map(c => c.sound))))], parts = [`${JSON.stringify(S).slice(0, -1)},"sounds":{`]; let n = 0; say('Gathering the recordings.');
  try {
    for (const [i, id] of used.entries()) {
      const s = bank.has(id) ? { name: bank.get(id).name, x: bank.get(id).buffer.getChannelData(0) } : await idb('readonly', t => t.objectStore('sound').get(id)); if (!s) continue;
      parts.push(`${n++ ? ',' : ''}${JSON.stringify(id)}:${JSON.stringify({ name: s.name, rate: M.RATE, pcm16: M.toBase64(soundOf(s)) })}`); if (i % 20 === 19) parts.push(new Blob(parts.splice(0)));
    }
    await give(`${slug()}.json`, new Blob([...parts, '}}'], { type: 'application/json' })); say('Project saved. Open it here again to carry on.');
  } catch (e) { say(e?.code === 'declined' ? 'Save cancelled.' : 'The project was not saved. Try again, or open this page in a web browser.'); }
};
$('open').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const raw = JSON.parse(await f.text()), ids = new Map();
    if (!M.FORMATS.includes(raw?.format)) throw new Error();
    for (const [id, s] of Object.entries(raw.sounds || {}).slice(0, 1000)) { const x = M.fromBase64(s.pcm16); if (x.length) ids.set(id, addSound(String(s.name || 'Sound').slice(0, 80), x)); }
    for (const s of raw.scenes || [raw]) for (const t of s?.tracks || []) for (const c of t?.clips || []) if (c) c.sound = ids.get(c.sound);
    const next = M.clean(raw, lens); if (playing) halt(); S = next; cur = 0; at1 = 0; pos = 0; sel = { who: P.tracks[0]?.id || 'ear', clip: null, key: null }; commit('Project opened.'); syncAudio(); loadSounds();
  } catch { say('That file is not a Hearabouts project.'); }
};
function blank(note) { if (playing) halt(0); S = M.newStory(); cur = 0; at1 = 0; pos = 0; sel = { who: P.tracks[0].id, clip: null, key: null }; showTab('voice'); warn([]); commit(note); syncAudio(); }
$('new').onclick = () => blank('New story. Undo brings the last one back.');

// ---------- Moves: acting out the directions ----------
let cueAll = [], cueSel = null, aim = null; // aim: the next click on the map says where someone goes
const clock = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`, inDoors = () => !P.room.open && geo(P.room).chords.length > 0, doorOnly = c => c.door !== null && !M.isMove(c.kind), wants = c => M.isMove(c.kind) || (doorOnly(c) && inDoors());
/** Which door a direction means: one it names, or the nearest to whoever moves it. */
function doorFor(c) {
  const l = P.room.open ? [] : geo(P.room).chords, low = c.cue.text.toLowerCase(); if (!l.length || c.t === null) return null;
  const named = l.find(h => h.sides.some(k => k && low.includes(settingsOf(P.room, k).name.toLowerCase()))); if (named) return named; const w = track(c.who) || P.ear, q = M.poseAt(w, c.t); return l.reduce((x, h) => (Math.hypot(h.c[0] - q.x, h.c[1] - q.y) < Math.hypot(x.c[0] - q.x, x.c[1] - q.y) ? h : x));
}
/** Moves the door a direction speaks of, or adds only its sound where there is no door in the scene. */
function doDoor(c, t = c.t, quietly = false) {
  const h = doorFor(c); if (h && Math.abs(doorGoal(P.room.splits[h.i], t) - c.door) < 0.02) { if (!quietly) say(`${doorName(h.i)} is already ${doorWord(c.door)}.`); return; }
  if (h) { Object.assign(P.room, moveDoor(P.room, h.i, t, c.door)); if (!quietly) say(`${doorName(h.i)} is ${doorWord(c.door)} from ${clock(t)}.`); return; }
  const w = track(c.who) || P.tracks[0]; if (!w) return; const was = sel; drop1(c.door ? 'Door opening' : 'Door shutting', synth(c.door ? 'door:open' : 'door:shut'), w, t, false, false); sel = was; if (!quietly) say(`Added the sound of a door ${c.door ? 'opening' : 'shutting'}, where ${w.name} is.`);
}
const placeNamed = n => {
  const p = P.places.find(q => q.name === n); if (p) return p; const l = P.room.open ? [] : cellsOf(P.room); if (l.length < 2) return undefined;
  const plain = s => s.toLowerCase().replace(/^(his|her|their|the)\s+/, ''), c = l.find(q => plain(settingsOf(P.room, q.k).name) === plain(n)); return c && { name: n, x: c.mid[0], y: c.mid[1] }; // a room of that name
};
/** Where a cue says to go, if that is already clear. */
function spotFor(c) {
  if (c.t === null || !track(c.who)) return null;
  const others = t => [M.poseAt(P.ear, t), ...P.tracks.filter(k => k.id !== c.who && present(k.id, t)).map(k => M.poseAt(k, t))], inside = p => { const q = keepIn(P.room, p, 0.3); return Math.hypot(q.x - p.x, q.y - p.y) < 0.01; };
  if (c.kind === 'person' && track(c.target)) return M.meet(track(c.who), track(c.target), c.t, { others, inside });
  const p = c.kind === 'place' && placeNamed(c.place); return p ? M.meet(track(c.who), p, c.t, { others, inside, gap: 0.4 }) : null;
}
function setAim(a) { aim = a; $('view').classList.toggle('draw', !!a); if (a) { if (drawing) setDraw(false); if (recMove) setRecMove(false); say(a.place ? `Click where the ${a.place} is.` : `Click where ${track(a.cue.who).name} goes.`); } }
function act(c, spot, note) {
  const w = track(c.who), secs = M.walkTo(w, c.t, keepIn(P.room, spot, 0.3), { ear: M.poseAt(P.ear, c.t), way: (p, q) => route(P.room, p, q, 0.45) }); c.cue.done = true;
  if (c.door !== null && inDoors()) { doDoor(c, c.t + secs, true); syncAudio(); }
  setAim(null); commit(note || (secs ? `${w.name} walks there in ${secs.toFixed(1)} seconds, from ${clock(c.t)}.` : `${w.name} is already there.`));
}
function pickCue(id, move = true) {
  const c = cueAll.find(x => x.cue.id === id); if (!c) return; if (playing) halt(); setAim(null); cueSel = id; if (track(c.who)) sel = { who: c.who, clip: null, key: null }; if (c.t !== null && move) { pos = c.t; place(); } showTab('moves'); refresh(true);
  document.querySelector('#moves .open')?.scrollIntoView({ block: 'nearest' }); if (c.t !== null && move) showTime(c.t);
}
function nextCue() { const l = cueAll.filter(wants), i = l.findIndex(c => c.cue.id === cueSel), n = [...l.slice(i + 1), ...l.slice(0, i + 1)].find(c => !c.cue.done && c.t !== null); if (n) pickCue(n.cue.id); else { cueSel = null; refresh(true); say('Every movement in this scene is done.'); } }
function drawMoves() {
  cueAll = M.cueList(S.scenes[cur]); const todo = cueAll.filter(c => wants(c) && !c.cue.done), ready2 = todo.filter(c => c.t !== null), easy = ready2.filter(c => doorOnly(c) || spotFor(c));
  $('mvSum').textContent = !cueAll.length ? 'No directions here. Paste a script with directions in brackets, such as [moves closer to Ben], and each one becomes a move you can act out.' : todo.length ? `${count(todo.length, 'movement')} to act out in this scene.${ready2.length < todo.length ? ' Those without a time still need a recording.' : ''}` : 'Every movement in this scene is done.';
  const slide = [P.ear, ...P.tracks].reduce((n, w) => n + M.drifts(w).length, 0); $('mvDrift').hidden = !slide; $('mvDrift').textContent = `Fix ${count(slide, 'slow slide')}`;
  const tight = M.crowds(P.tracks, (w, t) => present(w.id, t)).length; $('mvApart').hidden = !tight; $('mvApart').textContent = `Separate people in ${count(tight, 'spot')}`;
  $('mvEasy').hidden = !easy.length; $('mvEasy').textContent = `Do the ${easy.length} clear ${easy.length === 1 ? 'one' : 'ones'} for me`; $('mvNext').hidden = !ready2.length; $('mvAllBox').hidden = !cueAll.length;
  const shown2 = cueAll.filter(c => $('mvAll').checked || c.kind !== 'note' || c.cue.id === cueSel), name = id => esc(track(id)?.name || 'Someone');
  $('moves').innerHTML = shown2.map(c => {
    const open = c.cue.id === cueSel, spot = spotFor(c), fixed = c.kind === 'arrives' || c.kind === 'leaves', state = c.cue.done || (fixed && !wants(c)) ? 'done' : wants(c) ? 'todo' : 'note';
    const dh = c.door === null ? null : doorFor(c), doorB = c.door === null ? '' : `<button ${doorOnly(c) && !c.cue.done ? 'class="main"' : ''} data-do="door">${dh ? `${c.door ? 'Open' : 'Shut'} the ${esc(doorName(dh.i).toLowerCase().replace(settingsOf(P.room, dh.i + 1).name.toLowerCase(), settingsOf(P.room, dh.i + 1).name))}` : `Add the sound of a door ${c.door ? 'opening' : 'shutting'}`}</button>`;
    const does = c.kind === 'person' ? `Walk to ${name(c.target)}` : c.kind === 'place' ? `Walk to the ${esc(c.place)}` : '';
    return `<li class="${state} ${open ? 'open' : ''}"><button data-cue="${c.cue.id}" aria-expanded="${open}"><i>${c.t === null ? '–' : clock(c.t)}</i><span>${name(c.who)}: ${esc(c.cue.text)}</span></button>${open ? `<div>${c.t === null ? '<p class="quiet">Add a recording for this line first, so the move has a time.</p>'
      : fixed ? `<p class="quiet">Already set: ${name(c.who)} ${c.kind === 'arrives' ? 'comes in' : 'goes out'} here. Drag the shaded band on the timeline to change it.</p>${doorB ? `<div class="row">${doorB}</div>` : ''}`
      : c.kind === 'door' ? `<div class="row">${doorB}<button data-do="play">Play from here</button><button data-do="skip">${c.cue.done ? 'Not done' : 'Skip'}</button></div>`
        : `<label class="f">Who moves<select data-mover>${P.tracks.map(t => `<option value="${t.id}" ${t.id === c.who ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label><div class="row">${spot ? `<button class="main" data-do="go">${does}</button>` : c.kind === 'place' ? `<button class="main" data-do="where">Show where the ${esc(c.place)} is</button>` : ''}<button ${spot || c.kind === 'place' ? '' : 'class="main"'} data-do="spot">Choose a spot</button>${doorB}<button data-do="play">Play from here</button><button data-do="skip">${c.cue.done ? 'Not done' : 'Skip'}</button></div>`}</div>` : ''}</li>`;
  }).join('');
}
$('moves').onclick = e => {
  const b = e.target.closest('[data-cue]'); if (b) { if (b.dataset.cue === cueSel) { cueSel = null; setAim(null); refresh(true); } else pickCue(b.dataset.cue); return; }
  const d = e.target.dataset.do, c = cueAll.find(x => x.cue.id === cueSel); if (!d || !c) return;
  if (d === 'door') { doDoor(c); if (doorOnly(c)) c.cue.done = true; commit($('msg').textContent); syncAudio(); reschedule(); if (doorOnly(c)) nextCueSoon(); } else if (d === 'go') { act(c, spotFor(c)); nextCueSoon(); } else if (d === 'where') setAim({ cue: c, place: c.place }); else if (d === 'spot') setAim({ cue: c }); else if (d === 'play') begin(Math.max(0, c.t - 1)); else { c.cue.done = !c.cue.done; commit(); if (c.cue.done) nextCue(); }
};
const nextCueSoon = () => { const note = $('msg').textContent; nextCue(); if (cueSel) say(note); };
$('moves').onchange = e => { const c = cueAll.find(x => x.cue.id === cueSel); if (c && 'mover' in e.target.dataset) { c.cue.who = e.target.value; sel.who = e.target.value; commit(); } };
$('mvAll').onchange = drawMoves; $('mvNext').onclick = nextCue;
$('mvEasy').onclick = () => { let n = 0; for (const c of cueAll) { if (!wants(c) || c.cue.done || c.t === null) continue; if (doorOnly(c)) { doDoor(c, c.t, true); c.cue.done = true; n++; continue; } const s = spotFor(c); if (!s) continue; const secs = M.walkTo(track(c.who), c.t, s, { ear: M.poseAt(P.ear, c.t), way: (p, q) => route(P.room, p, q, 0.45) }); if (c.door !== null && inDoors()) doDoor(c, c.t + secs, true); c.cue.done = true; n++; } commit(`${count(n, 'movement')} added. Undo takes them all back.`); };
$('mvDrift').onclick = () => { [P.ear, ...P.tracks].forEach(M.fixDrift); commit('Fixed. People now stand still until it is time to move.'); };
$('mvApart').onclick = () => { const n = M.moveApart(P.tracks, (w, t) => present(w.id, t), p => { const q = keepIn(P.room, p, 0.3); return Math.hypot(q.x - p.x, q.y - p.y) < 0.01; }); commit(n ? 'Fixed. Nobody stops inside anybody else now.' : 'There is no space beside them. Drag them apart instead.'); reschedule(); };
$('mvPlaces').onclick = e => { const n = e.target.dataset.place; if (n === undefined) return; P.places = P.places.filter(p => p.name !== n); commit(`${n} removed from the map.`); };

// ---------- Script ----------
let at1 = 0, only = '', parsed = null;
const SAMPLE = `SCENE 1

[A quiet living room, late evening. There is a knock.]

ADA: You're early. I said eight o'clock.
BEN: (from the door) I know. I couldn't sleep. Mind if I look around?
ADA: Be my guest. Just don't touch the piano.

[Ben walks behind the listener.]

BEN: This piano? The one right behind whoever is listening?
ADA: (whispering) They can hear you.
BEN: Good. [goes out]

SCENE 2

[The garden, a moment later.]

CLEO: Did you find it?
BEN: Not yet. She is watching the piano.`;
const mineToo = l => !only || l.track === only;
const step = (from, by) => { for (let i = from + by; i >= 0 && i < P.script.lines.length; i += by) if (mineToo(P.script.lines[i])) return i; return -1; };
function openScript() { if (recording) return; if (playing) halt(); $('scMsg').textContent = ''; showScript(!P.script); $('sc').showModal(); if (P.script) { list(); go(clamp(at1, 0, P.script.lines.length - 1)); } else preview(); }
function showScript(paste, match = false) { $('scPaste').hidden = !paste; $('scMatch').hidden = !match; $('scRead').hidden = paste || match; $('scScene').hidden = $('scNew').hidden = $('scWho').hidden = $('scCount').hidden = $('scAdd').hidden = paste || match; $('scBack').hidden = !paste || !P.script; }
function preview() {
  parsed = M.parseScript($('scText').value, { narrator: $('scNarr').checked, aloud: $('scDir').value === 'aloud' });
  const n = parsed.lines.length, c = parsed.cast.length, k = parsed.scenes.length, fits = c <= M.MAX_CAST && n <= 20000, many = (x, w) => `${x} ${w}${x === 1 ? '' : 's'}`;
  $('scFound').textContent = !n ? 'Paste a script to see who speaks in it.'
    : !fits ? `This has ${c} characters and ${n} lines. A story can hold ${M.MAX_CAST} characters and 20,000 lines, so paste a shorter part.`
      : `${many(k, 'scene')}, ${many(n, 'line')}, ${many(c, 'voice')}: ${parsed.cast.join(', ')}.${parsed.skipped ? ` Left out ${many(parsed.skipped, 'line')} of title and cast list before the first scene.` : ''}`;
  $('scMake').disabled = !n || !fits;
}
function list() {
  $('scWho').innerHTML = `<option value="">Everyone</option>${S.cast.filter(t => S.scenes.some(s => s.script?.lines.some(l => l.track === t.id))).map(t => `<option value="${t.id}">${esc(t.name)} only</option>`).join('')}`;
  if (!S.cast.some(c => c.id === only)) only = '';
  $('scScene').innerHTML = S.scenes.map((s, i) => (s.script ? `<option value="${i}">${esc(s.name)}</option>` : '')).join(''); $('scScene').value = cur; $('scScene').hidden = S.scenes.filter(s => s.script).length < 2;
  $('scWho').value = only;
  $('scList').innerHTML = P.script.lines.map((l, i) => (mineToo(l) ? `<li><button data-line="${i}"><b style="background:${COLORS[track(l.track).color]}"></b><span>${esc(track(l.track).name)}: ${esc(l.text.slice(0, 90))}</span></button></li>` : '')).join('');
}
/** The next scene, in either direction, with lines for whoever is recording. */
const sceneWith = by => { for (let i = cur + by; S.scenes[i]; i += by) if (S.scenes[i].script?.lines.some(mineToo)) return i; return -1; };
async function moveOn(by) {
  const i = step(at1, by); if (i >= 0) return go(i);
  const s = sceneWith(by); if (s < 0) return; await openScene(s, { quiet: true }); list(); go(by > 0 ? step(-1, 1) : step(P.script.lines.length, -1)); say(S.scenes[cur].name);
}
function go(i) {
  if (i < 0 || !P.script) return;
  at1 = i;
  const all = P.script.lines, l = all[i], t = track(l.track), mine = all.filter(mineToo), lineOf = x => (x ? `${track(x.track).name}: ${x.text}` : '');
  $('scPrev').textContent = lineOf(all[i - 1]); $('scAfter').textContent = lineOf(all[i + 1]);
  $('scName').textContent = t.name; $('scName').style.setProperty('--c', COLORS[t.color]);
  $('scNote').textContent = l.note; $('scLine').textContent = l.text; $('scLine').classList.toggle('long', l.text.length > 220);
  const have = new Set(P.tracks.flatMap(k => k.clips.map(c => c.id))), done = x => have.has(x.clip);
  $('scCount').textContent = `${mine.filter(done).length} of ${mine.length} recorded`; $('scHear').disabled = !done(l);
  document.querySelectorAll('[data-line]').forEach(b => {
    const n = +b.dataset.line; b.classList.toggle('done', done(all[n])); b.setAttribute('aria-description', done(all[n]) ? 'Recorded' : 'Not recorded');
    if (n === i) { b.setAttribute('aria-current', 'true'); b.scrollIntoView({ block: 'nearest' }); } else b.removeAttribute('aria-current');
  });
  $('scBackL').disabled = step(i, -1) < 0 && sceneWith(-1) < 0; $('scNextL').disabled = step(i, 1) < 0 && sceneWith(1) < 0; $('scCut').disabled = i === 0;
}
function keepLine(id, x) {
  const i = P.script ? P.script.lines.findIndex(l => l.id === id) : -1; if (i < 0) return;
  const a = M.analyse(x), l = P.script.lines[i]; if (a.problems.includes('silent')) { say(M.ADVICE.silent); return; }
  const k = Math.min(0.95 / a.peak, 10 ** ((-18 - a.speech) / 20)); // even loudness from line to line
  for (let j = 0; j < x.length; j++) x[j] *= k;
  const c = { id: M.uid(), sound: addSound(l.text.slice(0, 40), x), start: 0, in: a.from, out: Math.max(a.from + 0.05, a.to), gain: 1, fadeIn: 0.01, fadeOut: 0.03 };
  M.placeLine(S.scenes[cur], i, c); commit();
  const next = step(i, 1), bad = a.problems.map(p => M.ADVICE[p]).join(' '), all = P.script.lines.filter(mineToo).every(q => M.lineDone(P, q));
  go(!bad && $('scAuto').checked && next >= 0 ? next : i);
  say(bad ? `Kept, but listen back. ${bad}` : all ? (sceneWith(1) >= 0 ? 'Every line in this scene is recorded. Press Next for the next scene.' : 'Every line here is recorded. Close this to place and move the voices.') : `Line kept, ${M.clipLength(c).toFixed(1)} seconds.`);
}
function scriptKeys(e) {
  if ($('scRead').hidden || e.target.matches('textarea,select,input') || e.ctrlKey || e.metaKey) return;
  if (e.key === ' ') { e.preventDefault(); if (!e.repeat) $('scRec').click(); return; }
  const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (by) { e.preventDefault(); if (!recording) moveOn(by); }
}
// Space records whichever button has focus, so stop it from also pressing that button.
addEventListener('keyup', e => { if (e.key === ' ' && $('sc').open && !$('scRead').hidden && e.target.matches('button')) e.preventDefault(); });
$('script').onclick = openScript; $('scText').oninput = $('scNarr').onchange = $('scDir').onchange = preview;
$('scSample').onclick = () => { $('scText').value = SAMPLE; preview(); };
$('scMake').onclick = () => { makeStory(); go(0); $('scRec').focus(); say('Press Record and read the line aloud, or use a recording you already have.'); };
function makeStory() {
  if (playing) halt(0);
  S = M.storyFromScript(parsed); cur = 0; pos = 0; at1 = 0; only = ''; sel = { who: P.tracks[0].id, clip: null, key: null };
  commit(); syncAudio(); showScript(false); list();
}
$('scNew').onclick = () => { if (recording) return; showScript(true); preview(); }; $('scBack').onclick = () => { showScript(false); go(at1); };
$('scWho').onchange = e => { only = e.target.value; list(); if (P.script.lines.some(mineToo)) go(mineToo(P.script.lines[at1]) ? at1 : step(-1, 1)); else { at1 = P.script.lines.length; moveOn(sceneWith(1) >= 0 ? 1 : -1); } };
$('scList').onclick = e => { const b = e.target.closest('[data-line]'); if (b && !recording) go(+b.dataset.line); };
$('scBackL').onclick = () => { if (!recording) moveOn(-1); }; $('scNextL').onclick = () => { if (!recording) moveOn(1); };
$('scScene').onchange = async e => { if (recording) { e.target.value = cur; return; } await openScene(+e.target.value, { quiet: true }); if (!P.script.lines.some(mineToo)) only = ''; list(); go(step(-1, 1)); };
$('scCut').onclick = () => { if (recording) return; if (playing) halt(); if (M.splitScene(S, cur, { line: at1 })) { scenesDo(cur + 1); list(); go(0); say('New scene started here. Name it and choose its room in the Room tab.'); } };
$('scHear').onclick = () => { if (recording) return; if (playing) return halt(); const c = clipOf(P.script.lines[at1].clip)[1]; if (c) begin(c.start, M.clipEnd(c) + 0.8); };
$('scRec').onclick = () => { if (recording) stopRecording(); else if (P.script) startRecording(P.script.lines[at1]); };
$('scUse').onchange = async e => {
  const f = e.target.files[0], l = P.script?.lines[at1]; e.target.value = ''; if (!f || !l || recording) return; if (playing) halt();
  try { keepLine(l.id, await decode(f)); } catch { say(`${f.name} could not be read as audio. Try WAV or MP3.`); }
};

// ---------- Recordings you already have ----------
let got = null; // { entries, facts, sets, set, seconds, pins, result }
const nameOf = p => p.split('/').pop(), count = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
function openMatch() { if (recording) return; if (playing) halt(); if (!$('scPaste').hidden && parsed?.lines.length && !$('scMake').disabled) makeStory(); showScript(false, true); drawMatch(); say(''); }
$('scAdd').onclick = $('scHave').onclick = openMatch; $('maBack').onclick = () => { stopTry(); got = null; showScript(!P.script); if (P.script) { list(); go(clamp(at1, 0, P.script.lines.length - 1)); } else preview(); };
const allLines = () => S.scenes.flatMap((s, k) => (s.script?.lines ?? []).map((l, i) => ({ l, i, k, who: s.tracks.find(t => t.id === l.track) })));
async function takeFiles(source) {
  if (recording || busy) return; say('Looking through your files.'); stopTry();
  try {
    const entries = await gather(source), audio2 = entries.filter(e => X.isAudio(e.path)); if (!audio2.length) return say('No audio was found there. MP3, WAV, M4A, OGG and FLAC all work.');
    const paths2 = audio2.map(e => e.path), tables = [];
    for (const e of entries.filter(x => /\.(csv|tsv|json)$/i.test(x.path)).slice(0, 40)) { const b = await e.blob(); if (b.size < 2e7) tables.push(...X.tablesIn(e.path, await b.text())); }
    got = { entries: new Map(audio2.map(e => [e.path, e])), facts: X.readManifests(tables, paths2), sets: X.audioFolders(paths2), seconds: new Map(), pins: new Map(), notes: tables.length > 0 };
    if (!S.scenes.some(s => s.script)) return fromFilesAlone();
    // Try every folder and start with the one that fits the script best.
    const worth = set => { const m = X.matchFiles(set.paths, S.scenes, got); return m.lines.size - 0.01 * m.unused.filter(u => !u.why).length - 0.001 * set.count; };
    got.set = got.sets.map((s, i) => [worth(s), i]).sort((x, y) => y[0] - x[0])[0][1]; await matchNow();
  } catch (e) { got = null; drawMatch(); say(/zip/.test(e?.message) ? 'That zip could not be opened.' : 'Those files could not be read.'); }
}
async function matchNow() {
  const set = got.sets[got.set], bare = set.paths.filter(p => !got.seconds.has(p)), first = X.matchFiles(set.paths, S.scenes, got);
  if (bare.length && [...first.lines.values()].some(l => !l.sure)) { say('Checking how long each recording is.'); for (const [k, v] of await durations(bare.map(p => got.entries.get(p)))) got.seconds.set(k, v); }
  got.result = X.matchFiles(set.paths, S.scenes, got); drawMatch(); say('');
}
/** No script: each recording becomes a line, spoken by whoever the names or folders say. */
function fromFilesAlone() {
  const best = got.sets[0], said = X.linesFromFiles(best.paths, got.facts), cast = [...new Set(said.map(l => l.who))]; if (cast.length > M.MAX_CAST) return say('Those files name too many different speakers.');
  got.set = 0; S = M.storyFromScript({ cast, scenes: [{ name: 'Scene 1', setting: '', lines: said.map(l => ({ who: l.who, text: l.text, note: '', before: [], inside: '', cues: [] })) }] }); cur = 0; pos = 0; at1 = 0; only = ''; pickWho(); commit(); syncAudio();
  const lines = S.scenes[0].script.lines; got.alone = true; got.result = { lines: new Map(lines.map((l, i) => [l.id, { files: [said[i].path], sure: true }])), unused: [] }; said.forEach((x, i) => got.pins.set(x.path, lines[i].id)); drawMatch(); say('');
}
function drawMatch() {
  const r = got?.result; $('maSet').hidden = !(got?.sets.length > 1) || got?.alone; $('maFoot').hidden = $('maList').hidden = $('maTools').hidden = !r; $('maDrop').classList.toggle('small', !!r);
  if (!r) { $('maSum').textContent = ''; $('maUnused').hidden = true; return; }
  $('maSet').innerHTML = got.sets.map((s, i) => `<option value="${i}">${esc(s.path || 'All files')} (${s.count})</option>`).join(''); $('maSet').value = got.set;
  const rows2 = allLines(), hit = rows2.map((x, i) => (r.lines.has(x.l.id) ? i : -1)).filter(i => i >= 0), from = rows2.findIndex(x => x.k === rows2[hit[0]]?.k), to = hit.length ? hit.at(-1) + 5 : -1, span2 = rows2.slice(Math.max(0, from), to + 1), doubt = rows2.slice(Math.max(0, from), (hit.at(-1) ?? -1) + 1).filter(x => !r.lines.get(x.l.id)?.sure).length, files = [...r.lines.values()].reduce((n, l) => n + l.files.length, 0);
  const why = w => r.unused.filter(u => u.why === w).length, odd = r.unused.length - why('direction') - why('name') - why('heading');
  $('maSum').textContent = !hit.length ? 'None of these recordings fit the script. Check that this is the right script or folder.' : `${count(files, 'recording')} matched to ${count(hit.length, 'line')}.${doubt ? ` ${count(doubt, 'line')} to check.` : ' Every match looks certain.'}${why('direction') + why('name') + why('heading') ? ` Left out: ${[[why('name'), 'spoken name'], [why('direction'), 'spoken direction'], [why('heading'), 'title']].filter(x => x[0]).map(x => count(...x)).join(', ')}.` : ''}`;
  const few = $('maDoubt').checked && doubt; let scene = -1;
  $('maList').innerHTML = span2.map(x => {
    const m = r.lines.get(x.l.id), state = !m ? 'none' : m.sure ? 'sure' : 'doubt'; if (few && state === 'sure') return ''; const head = x.k !== scene ? `<li class="hd2">${esc(S.scenes[x.k].name)}</li>` : ''; scene = x.k;
    return `${head}<li class="${state}"><button data-try="${x.l.id}" ${m ? '' : 'disabled'} aria-label="Play this recording">Play</button><p><b style="--c:${COLORS[x.who.color]}">${esc(x.who.name)}</b> ${esc(x.l.text)}</p><select data-file="${x.l.id}" aria-label="Recording for this line"><option>${m ? (m.files.length > 1 ? `${m.files.length} recordings joined` : esc(nameOf(m.files[0]))) : 'No recording'}</option></select></li>`;
  }).join('');
  $('maUnused').hidden = !r.unused.length; $('maUnused').innerHTML = `<summary>${count(r.unused.length, 'file')} not used</summary><p>${r.unused.map(u => `${esc(nameOf(u.path))}${u.why ? ` (${{ direction: 'a direction', name: 'a spoken name', heading: 'a title' }[u.why]})` : ''}`).join('<br>')}</p>`;
  $('maGo').disabled = !hit.length; $('maGo').textContent = `Add ${count(hit.length, 'line')}`; if (odd > 0 && hit.length) $('maSum').textContent += ` ${count(odd, 'file')} did not fit anywhere.`;
}
// The full list of files goes into a menu only when it is opened, since there can be hundreds of each.
const fillFiles = e => {
  const s = e.target.closest('[data-file]'); if (!s || s.dataset.full) return; s.dataset.full = 1; const m = got.result.lines.get(s.dataset.file), mine = m?.files ?? [];
  s.innerHTML = `${mine.length > 1 ? `<option value="=">${mine.length} recordings joined</option>` : ''}<option value="">No recording</option>${got.sets[got.set].paths.slice().sort(X.natural).map(p => `<option value="${esc(p)}">${esc(nameOf(p))}</option>`).join('')}`; s.value = mine.length > 1 ? '=' : mine[0] ?? '';
};
$('maList').addEventListener('pointerdown', fillFiles); $('maList').addEventListener('focusin', fillFiles);
$('maList').addEventListener('change', async e => {
  const id = e.target.dataset.file, v = e.target.value; if (!id || v === '=') return; const top = $('maList').scrollTop;
  for (const p of got.result.lines.get(id)?.files ?? []) if (p !== v) got.pins.delete(p);
  if (v) got.pins.set(v, id); else for (const p of got.result.lines.get(id)?.files ?? []) got.pins.set(p, null);
  if (got.alone) { for (const [k, l] of got.result.lines) if (k !== id && l.files.includes(v)) got.result.lines.delete(k); if (v) got.result.lines.set(id, { files: [v], sure: true }); else got.result.lines.delete(id); drawMatch(); } else { got.result = X.matchFiles(got.sets[got.set].paths, S.scenes, got); drawMatch(); say(v ? 'Changed. The matches around it were checked again.' : 'Left empty.'); }
  $('maList').scrollTop = top;
});
let trial = null; function stopTry() { trial?.pause(); trial = null; document.querySelectorAll('[data-try].on').forEach(b => { b.classList.remove('on'); b.textContent = 'Play'; }); }
$('maList').addEventListener('click', async e => {
  const b = e.target.closest('[data-try]'); if (!b) return; const was = b.classList.contains('on'); stopTry(); if (was) return; b.classList.add('on'); b.textContent = 'Stop';
  const a = trial = new Audio(), files = got.result.lines.get(b.dataset.try).files;
  try { for (const p of files) { if (trial !== a) return; const url = URL.createObjectURL(await got.entries.get(p).blob()); a.src = url; await a.play(); await new Promise(ok => { a.onended = a.onpause = a.onerror = ok; }); URL.revokeObjectURL(url); } } catch { if (trial === a) say('That recording could not be played.'); }
  if (trial === a) stopTry();
});
$('maSet').onchange = e => { stopTry(); got.set = +e.target.value; got.pins.clear(); matchNow(); }; $('maDoubt').onchange = drawMatch;
$('maFolder').onchange = $('maFiles').onchange = async e => { const f = [...e.target.files]; await takeFiles(f); e.target.value = ''; };
if (!('webkitdirectory' in document.createElement('input')) || matchMedia('(pointer:coarse)').matches) $('maFolder').closest('label').hidden = true;
$('sc').addEventListener('dragover', e => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
$('sc').addEventListener('drop', e => { if (!e.dataTransfer?.files.length) return; e.preventDefault(); const p = takeFiles(e.dataTransfer); if ($('scMatch').hidden) { openMatch(); } return p; });
$('maGap').oninput = e => { $('maGapO').textContent = `${(+e.target.value).toFixed(2)} s`; };

let busy = false;
/** Reads every matched file, joins those that share a line, and lays the lines out in script order. */
async function addMatched() {
  if (busy) return; busy = true; stopTry(); $('maGo').disabled = true; const again = $('maAgain').checked, gap = +$('maGap').value, todo = allLines().filter(x => got.result.lines.has(x.l.id) && (again || !M.lineDone(S.scenes[x.k], x.l))), levels = new Map(), made = [], faults = {}; let failed = 0;
  try {
    for (const [n, x] of todo.entries()) {
      say(`Adding line ${n + 1} of ${todo.length}.`);
      try {
        const parts = []; for (const p of got.result.lines.get(x.l.id).files) parts.push(await decode(await got.entries.get(p).blob()));
        const all = new Float32Array(parts.reduce((s, p) => s + p.length, 0)); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
        const an = M.analyse(all); if (an.problems.includes('silent')) { failed++; continue; }
        for (const f of an.problems) faults[f] = (faults[f] || 0) + 1;
        const clip = { id: M.uid(), sound: addSound(x.l.text.slice(0, 40), all, undefined, Math.abs(x.k - cur) < 2), start: 0, in: an.from, out: Math.max(an.from + 0.05, an.to), gain: 1, fadeIn: 0.01, fadeOut: 0.03 };
        M.placeLine(S.scenes[x.k], x.i, clip, gap); made.push([clip, x.who.id]); levels.set(x.who.id, [...(levels.get(x.who.id) || []), an.speech]);
      } catch { failed++; }
    }
    // One level per person, so nobody is louder than the rest but a whisper stays a whisper.
    const mid = l => l.sort((p, q) => p - q)[l.length >> 1]; for (const [clip, who] of made) clip.gain = clamp(10 ** ((-20 - mid(levels.get(who))) / 20), 0.1, 3);
    const moves = S.scenes.reduce((n, s) => n + M.cueList(s).filter(c => M.isMove(c.kind) && c.t !== null).length, 0), start2 = todo.find(x => made.length && x.k >= 0);
    got = null; if (start2 && start2.k !== cur) { cur = openAt = start2.k; pos = 0; pickWho(); } at1 = start2?.i ?? 0; commit(); await loadSounds(); syncAudio(); showScript(false); list(); go(at1);
    say(`${count(made.length, 'line')} added.${failed ? ` ${count(failed, 'recording')} could not be used.` : ''}${faults.noise || faults.echo || faults.clipping ? ` Worth a listen: ${[['noise', 'noisy'], ['echo', 'echoey'], ['clipping', 'too loud']].filter(f => faults[f[0]]).map(f => `${faults[f[0]]} ${f[1]}`).join(', ')}.` : ''}${moves ? ` The script has ${count(moves, 'movement')} to act out. Close this and open the Moves tab.` : ' Close this to hear the scene.'}`);
    if (moves) showTab('moves');
  } finally { busy = false; $('maGo').disabled = false; }
}
$('maGo').onclick = addMatched;

$('scClose').onclick = () => { if (!busy) $('sc').close(); };
$('sc').addEventListener('close', () => { stopTry(); got = null; if (recording) stopRecording(); if (playing) halt(); refresh(true); });
$('sc').addEventListener('cancel', e => { if (busy) e.preventDefault(); else if (recording) { e.preventDefault(); stopRecording(); } });

// ---------- First scene challenge ----------
let clockFrom = 0; const GOALS = [['Two voices with something to say', () => P.tracks.filter(t => t.clips.length).length >= 2], ['The voices in different places', () => { const v = P.tracks.filter(t => t.clips.length).map(t => pose(t.id, 0)); return v.length >= 2 && Math.hypot(v[0].x - v[1].x, v[0].y - v[1].y) > 1; }], ['Something that moves', () => [P.ear, ...P.tracks].some(w => w.keys.length > 1)], ['The finished scene exported', () => exported]];
$('chal').onclick = () => { exported = false; blank('The clock is running.'); clockFrom = Date.now(); $('goals').hidden = $('clock').hidden = false; showTab('ear'); sel.who = 'ear'; refresh(true); };
const mins = () => { const s = Math.floor((Date.now() - clockFrom) / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
function tick() { const t = `Time so far: ${mins()}`; if ($('clock').textContent !== t) $('clock').textContent = t; }
function goals() {
  if (!clockFrom) return; const done = GOALS.map(g => g[1]());
  $('goals').innerHTML = GOALS.map((g, i) => `<li class="${done[i] ? 'done' : ''}">${g[0]}</li>`).join('');
  if (done.every(Boolean)) { const t = mins(), ok = Date.now() - clockFrom <= 600000; clockFrom = 0; $('clock').textContent = `Finished in ${t}. ${ok ? 'That passes the 10-minute goal.' : 'The goal was 10 minutes.'}`; showTab('ear'); }
}

// ---------- Demo scene ----------
async function demo() {
  const names = ['a1', 'b1', 'a2', 'b2', 'a3', 'b3'], text = ['You’re early', 'I know', 'Be my guest', 'This piano?', 'They can hear you', 'Good'];
  const x = await Promise.all(names.map(async n => { const r = await fetch(`demo/${n}.mp3`); if (!r.ok) throw new Error(); return decode(await r.blob()); }));
  S = M.newStory(); cur = 0; S.name = 'The early guest'; const ben = M.newPerson(1, 'Ben'); S.cast.push(ben);
  const a = P.tracks[0], b = newPart(ben, 1, 5.4); a.name = 'Ada'; a.x = 5.2; a.y = 4;
  drop1('Knocking', synth('knock'), b, 0.3, false, false); let t = 2.6;
  x.forEach((s, i) => { const c = drop1(text[i], s, i % 2 ? b : a, t, false, false); t = M.clipEnd(c) + (i === 4 ? 0.7 : 0.4); });
  const s = b.clips.map(c => c.start), e = M.clipEnd(b.clips[2]);
  b.keys = [[0, 0.6, 5.4], [s[1], 0.6, 5.4], [M.clipEnd(b.clips[1]), 1.4, 3.6], [s[2] - 0.4, 1.8, 1.6], [e, 3.7, 1.2], [s[3], 4, 1.7]].map(([k, px2, py]) => ({ t: k, x: px2, y: py, f: 0 }));
  sel = { who: b.id, clip: null, key: null };
}

const resize = new ResizeObserver(() => { measure(); pad = goal; draw(); frameUi(); }); resize.observe($('view')); const panels = new ResizeObserver(measure); for (const id of ['side', 'dock']) panels.observe($(id)); panels.observe(document.querySelector('header'));
(async () => {
  const back = await recall(); let note = 'Your last scene is back.';
  if (!back) { try { await demo(); note = 'This is a sample scene with computer-made voices. Put on headphones and press Play, or start your own from the menu.'; } catch { S = M.newStory(); cur = 0; sel.who = P.tracks[0].id; note = 'Record or upload a voice to begin.'; } }
  if (!whoOf(sel.who)) sel.who = P.tracks[0]?.id || 'ear';
  openSide(!narrow.matches && kept2('side') !== '0' && innerWidth > 1000, false); capOn = kept2('captions') !== '0'; if (kept2('dock') !== null) setDock(+kept2('dock'), false); measure(); pad = goal; setLook(['plan', 'orbit', 'seat'].includes(kept2('view')) ? kept2('view') : 'orbit', true);
  showTab(sel.who === 'ear' ? 'ear' : 'voice'); last = ''; commit(note); loadSounds();
})();
requestAnimationFrame(loop);
window.studio = { get story() { return S; }, get project() { return P; }, get at() { return cur; }, renderFiles, renderScene, bank, seek, strips, setLook, get solid() { return solid; } }; // handy in the console and for tests
