import { MATERIALS, acoustics, bearing, createSpace, paths, wav } from './engine.js';
import * as M from './project.js';
import { zip } from './zip.js';

const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const say = t => { $('msg').textContent = $('scMsg').textContent = t; };
const COLORS = ['#c22f13', '#1f7a4d', '#7b3fb5', '#a35a00', '#0b7285', '#b0246b', '#4d5a10', '#5c4a42'];
const FLOOR = { plaster: '#e3dccf', brick: '#d08a70', concrete: '#b4b8ba', tile: '#a8d4dc', glass: '#c5e6ea', wood: '#d9a066', carpet: '#c39abb', curtain: '#b98292', acoustic: '#a19da8', grass: '#9cc574' };
const DARK = '#231629', BLUE = '#1b45c2';

// ---------- State ----------
let P = M.newProject();
const bank = new Map();              // sound id -> { name, buffer, peaks }
let sel = { who: P.tracks[0].id, clip: null, key: null };
let tab = 'voice', pos = 0, pps = 40, history = [], future = [], last = '';
const track = id => P.tracks.find(t => t.id === id);
const whoOf = id => (id === 'ear' ? P.ear : track(id));
const clipOf = id => { for (const t of P.tracks) { const c = t.clips.find(x => x.id === id); if (c) return [t, c]; } return [null, null]; };
const selTrack = () => track(sel.who) || P.tracks[0];

function commit(note) {
  const now = JSON.stringify(P);
  if (now === last) return;
  if (last) { history.push(last); while (history.length > 200 || (history.length > 1 && history.length * last.length > 3e7)) history.shift(); }
  last = now; future = []; autosave();
  if (note) say(note);
  refresh(true);
}
function restore(from, to) {
  if (!from.length) return;
  to.push(last); last = from.pop(); P = JSON.parse(last);
  if (!whoOf(sel.who)) sel.who = P.tracks[0]?.id || 'ear';
  sel.clip = sel.key = null; autosave(); refresh(true);
}
const undo = () => restore(history, future), redo = () => restore(future, history);

// ---------- Autosave ----------
let db = null; // the database keeps its early name so that saved scenes are not lost
const idb = (mode, run) => new Promise((ok, no) => { if (!db) return no(); const t = db.transaction(['doc', 'sound'], mode); const r = run(t); t.oncomplete = () => ok(r?.result); t.onerror = t.onabort = () => no(t.error); });
const openDb = () => new Promise(ok => { try { const r = indexedDB.open('voice-studio', 1); r.onupgradeneeded = () => { r.result.createObjectStore('doc'); r.result.createObjectStore('sound'); }; r.onsuccess = () => { db = r.result; ok(); }; r.onerror = r.onblocked = () => ok(); } catch { ok(); } });
let saveTimer; function autosave() { clearTimeout(saveTimer); saveTimer = setTimeout(() => idb('readwrite', t => t.objectStore('doc').put(last, 'project')).catch(() => {}), 250); }
async function recall() {
  await openDb(); if (!db) return false;
  try {
    const text = await idb('readonly', t => t.objectStore('doc').get('project')); if (!text) return false;
    const ids = await idb('readonly', t => t.objectStore('sound').getAllKeys()), all = await idb('readonly', t => t.objectStore('sound').getAll());
    ids.forEach((id, i) => { if (text.includes(id)) addSound(all[i].name, all[i].x, id, false); else idb('readwrite', t => t.objectStore('sound').delete(id)).catch(() => {}); });
    P = M.clean(JSON.parse(text), lengths()); return true;
  } catch { return false; }
}
const lengths = () => new Map([...bank].map(([k, s]) => [k, s.buffer.duration]));
function addSound(name, x, id = M.uid(), keep = true) {
  const buffer = new AudioBuffer({ length: x.length, numberOfChannels: 1, sampleRate: M.RATE }); buffer.copyToChannel(x, 0);
  bank.set(id, { name, buffer, peaks: M.peaksOf(x, Math.ceil(buffer.duration * 100)) });
  if (keep) idb('readwrite', t => t.objectStore('sound').put({ name, x }, id)).catch(() => {});
  return id;
}

// ---------- Playback ----------
let stopAt = null;                   // plays one take, then stops
let ctx, out, space, spaceDetail, strips = new Map(), nodes = [], t0 = 0, playing = false, recording = null;
const held = {};                     // things being dragged right now, overriding their movement
const pose = (id, t) => { const w = whoOf(id), p = held[id] || M.poseAt(w, t), r = P.room; return { x: clamp(p.x, 0.2, r.w - 0.2), y: clamp(p.y, 0.2, r.d - 0.2), z: clamp(w.z, 0.1, r.open ? 6 : r.h - 0.1), f: p.f }; };
const sceneAt = (id, t) => { const e = pose('ear', t); return { room: P.room, ear: e, facing: e.f, voice: pose(id, t) }; };
const audible = t => !t.mute && (t.solo || !P.tracks.some(x => x.solo));
const FULL = matchMedia('(pointer:coarse)').matches ? 1 : 3; // voices a phone or a computer can play live with every bounce
const detail = () => (P.detail === 'auto' ? (P.tracks.length > FULL ? 'light' : 'full') : P.detail);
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
  if (spaceDetail !== detail()) { strips.forEach(s => s.v.remove()); strips.clear(); spaceDetail = detail(); space = createSpace(ctx, out, { detail: spaceDetail }); space.room(P.room); if (playing) queueMicrotask(reschedule); }
  if (roomToo) space.room(P.room);
  for (const [id, s] of strips) if (!track(id)) { s.g.disconnect(); s.v.remove(); strips.delete(id); }
  for (const t of P.tracks) {
    if (!strips.has(t.id)) { const v = space.voice(), g = ctx.createGain(); g.connect(v.input); strips.set(t.id, { v, g }); }
    const on = audible(t) && !(recording && recording.track === t.id);
    strips.get(t.id).g.gain.setTargetAtTime(on ? t.gain : 0, ctx.currentTime, 0.02);
  }
  out.gain.setTargetAtTime(P.volume, ctx.currentTime, 0.02); place();
}
function place() { const t = now(); for (const [id, s] of strips) if (track(id)) s.v.place(sceneAt(id, t)); }

/** Starts one clip, with its fades, from project time `from`. `at` maps project time to context time. */
function startClip(c, clip, to, from, at) {
  const end = M.clipEnd(clip); if (end <= from + 0.005 || !bank.has(clip.sound)) return null;
  const s = c.createBufferSource(), g = c.createGain(), begin = Math.max(from, clip.start), len = M.clipLength(clip);
  s.buffer = bank.get(clip.sound).buffer; s.connect(g); g.connect(to);
  const level = t => clip.gain * M.fadeAt(clip, t - clip.start);
  g.gain.setValueAtTime(level(begin), at(begin));
  for (const p of [clip.start + clip.fadeIn, end - clip.fadeOut, end].sort((a, b) => a - b)) if (p > begin) g.gain.linearRampToValueAtTime(clip.gain * M.fadeAt({ ...clip }, Math.min(len, p - clip.start)), at(p));
  s.start(at(begin), clip.in + begin - clip.start, end - begin);
  return s;
}
function silence() { nodes.forEach(n => { try { n.stop(); } catch { /* ended */ } n.disconnect(); }); nodes = []; }
function begin(from, until = null) {
  stopAt = until;
  audio(); silence(); t0 = ctx.currentTime + 0.05 - from; playing = true; pos = from; place();
  for (const t of P.tracks) for (const c of t.clips) { const n = startClip(ctx, c, strips.get(t.id).g, from, x => x + t0); if (n) nodes.push(n); }
  showPlay();
}
function halt(where = now()) { if (playing) pos = where; playing = false; silence(); if (recMove) setRecMove(false); showPlay(); refresh(); }
function reschedule() { if (playing) begin(now(), stopAt); }
function toggle() { if (recording) return stopRecording(); if (playing) halt(); else begin(pos >= M.projectEnd(P) - 0.05 ? 0 : pos); }
function seek(t) { pos = Math.max(0, t); if (playing) begin(pos); else { place(); frameUi(); } }
function showPlay() { $('play').textContent = playing ? 'Pause' : 'Play'; }
setInterval(() => { if (!playing && !recording) return; place(); const t = now(); if (playing && stopAt !== null && t > stopAt) halt(); else if (playing && !recMove && t > M.projectEnd(P) + 0.3) halt(0); }, 25);

// ---------- Movement ----------
let recMove = false, drawing = false, take = null;
function setRecMove(on) {
  if (!on && take) endTake();
  recMove = on; $('recM').setAttribute('aria-pressed', on); $('recM').classList.toggle('on', on); $('recM').textContent = on ? 'Stop recording' : 'Record movement';
  if (on) { setDraw(false); if (!playing) begin(pos); say('Drag a voice or yourself now. The movement is recorded as the scene plays.'); }
}
function setDraw(on) { drawing = on; $('drawM').setAttribute('aria-pressed', on); $('stage').classList.toggle('draw', on); if (on) { if (recMove) setRecMove(false); say(`Draw a line on the floor for ${sel.who === 'ear' ? 'you' : selTrack().name} to walk along.`); } }
function endTake() {
  const t = take; take = null; if (!t) return;
  const w = whoOf(t.id); delete held[t.id];
  if (t.keys.length > 1) { w.keys = M.mergeTake(w.keys, M.steady(t.keys)); commit('Movement recorded. Play it back to check.'); }
}
/** Moves something: sets its fixed place, or a movement point at the playhead if it already moves. */
function setPose(id, p) {
  const w = whoOf(id);
  if (w.keys.length) w.keys = M.setKey(w.keys, { t: Math.round(now() * 100) / 100, x: p.x, y: p.y, f: p.f });
  else Object.assign(w, { x: p.x, y: p.y, f: p.f });
}

// ---------- Floor plan ----------
let map = { s: 50, x: 0, y: 0 }, drag = null, stroke = null;
const px = p => [map.x + p.x * map.s, map.y - p.y * map.s];
const at = e => { const r = $('stage').getBoundingClientRect(); return { x: (e.clientX - r.left - map.x) / map.s, y: (map.y - e.clientY + r.top) / map.s }; };
function draw() {
  const svg = $('stage'), W = svg.clientWidth || 600, H = svg.clientHeight || 360, r = P.room, t = now();
  const s = Math.min((W - 28) / r.w, (H - 28) / r.d); map = { s, x: (W - r.w * s) / 2, y: (H + r.d * s) / 2 };
  const x0 = map.x, y0 = map.y - r.d * s, step = Math.max(r.w, r.d) > 14 ? 5 : 1; let grid = '';
  for (let i = step; i < r.w; i += step) grid += `M${x0 + i * s} ${y0}V${map.y}`;
  for (let i = step; i < r.d; i += step) grid += `M${x0} ${map.y - i * s}H${x0 + r.w * s}`;
  const e = pose('ear', t), [ex, ey] = px(e);
  const line = w => `M${w.keys.map(k => px(k).map(n => n.toFixed(1)).join(' ')).join('L')}`;
  let html = `<rect x="${x0}" y="${y0}" width="${r.w * s}" height="${r.d * s}" fill="${FLOOR[r.floor]}" stroke="${r.open ? 'none' : FLOOR[r.walls]}" stroke-width="16" paint-order="stroke"/>
    ${r.open ? '' : `<rect x="${x0}" y="${y0}" width="${r.w * s}" height="${r.d * s}" fill="none" stroke="${DARK}" stroke-width="2"/>`}<path d="${grid}" stroke="${DARK}" stroke-opacity=".13"/>`;
  if (sel.who !== 'ear' && track(sel.who)) {
    const v = pose(sel.who, t), [vx, vy] = px(v); let b = '';
    if (!r.open) for (const [ax, w] of [['x', 0], ['x', r.w], ['y', 0], ['y', r.d]]) {
      const o = ax === 'x' ? 'y' : 'x', a = Math.abs(v[ax] - w), c = Math.abs(e[ax] - w), h = px({ [ax]: w, [o]: v[o] + (e[o] - v[o]) * (a + c ? a / (a + c) : 0.5) });
      b += `M${vx} ${vy}L${h[0]} ${h[1]}L${ex} ${ey}`;
    }
    html += `<path d="${b}" fill="none" stroke="${DARK}" stroke-opacity=".32" stroke-dasharray="3 6"/><path d="M${vx} ${vy}L${ex} ${ey}" stroke="${COLORS[track(sel.who).color]}" stroke-width="3"/>`;
  }
  for (const w of [P.ear, ...P.tracks]) if (w.keys.length > 1) html += `<path d="${line(w)}" fill="none" stroke="#fff" stroke-width="6" stroke-opacity=".55" stroke-linejoin="round"/><path d="${line(w)}" fill="none" stroke="${w === P.ear ? BLUE : COLORS[w.color]}" stroke-width="2.5" stroke-linejoin="round"/>`;
  const label = (x, y, text) => `<text x="${x}" y="${y + (y > map.y - 46 ? -26 : 36)}" text-anchor="middle" fill="${DARK}" stroke="#fff" stroke-width="4" stroke-linejoin="round" paint-order="stroke">${esc(text)}</text>`;
  const ring = (x, y, id) => (sel.who === id ? `<circle cx="${x}" cy="${y}" r="24" fill="none" stroke="${DARK}" stroke-width="2.5"/>` : '');
  const a = (e.f * Math.PI) / 180, tx = ex + Math.sin(a) * 46, ty = ey - Math.cos(a) * 46;
  html += `<g class="grab" data-drag="ear" tabindex="0" role="button" aria-label="You, ${e.x.toFixed(1)} by ${e.y.toFixed(1)} metres"><circle cx="${ex}" cy="${ey}" r="28" fill="transparent"/>${ring(ex, ey, 'ear')}
    <g transform="translate(${ex} ${ey}) rotate(${e.f})"><path d="M-6 -15L0 -25L6 -15Z" fill="${BLUE}"/><circle r="16" fill="${BLUE}" stroke="#fff" stroke-width="2"/><path d="M-16 0A16 16 0 0 1 16 0" fill="none" stroke="${DARK}" stroke-width="4"/><rect x="-22" y="-8" width="9" height="16" rx="4" fill="${DARK}"/><rect x="13" y="-8" width="9" height="16" rx="4" fill="${DARK}"/></g>${label(ex, ey, 'You')}</g>
    <g class="grab" data-drag="turn"><circle cx="${tx}" cy="${ty}" r="18" fill="transparent"/><circle cx="${tx}" cy="${ty}" r="6" fill="#fff" stroke="${BLUE}" stroke-width="3"/></g>`;
  for (const k of [...P.tracks].sort((x, y) => (x.id === sel.who) - (y.id === sel.who))) {
    const v = pose(k.id, t), [x, y] = px(v), talk = audible(k) && k.clips.some(c => t >= c.start && t < M.clipEnd(c)) && (playing || recording);
    html += `<g class="grab" data-drag="${k.id}" tabindex="0" role="button" aria-label="${esc(k.name)}, ${v.x.toFixed(1)} by ${v.y.toFixed(1)} metres"><circle cx="${x}" cy="${y}" r="${talk ? 27 : 26}" fill="${talk ? COLORS[k.color] : 'transparent'}" fill-opacity=".3"/>${ring(x, y, k.id)}
      <circle cx="${x}" cy="${y}" r="15" fill="${COLORS[k.color]}" stroke="#fff" stroke-width="2" ${audible(k) ? '' : 'fill-opacity=".45"'}/><path d="M${x - 5} ${y - 3}v6M${x} ${y - 6}v12M${x + 5} ${y - 3}v6" stroke="#fff" stroke-width="3" stroke-linecap="round"/>${label(x, y, k.name)}</g>`;
  }
  if (stroke) html += `<path d="M${stroke.map(p => px(p).join(' ')).join('L')}" fill="none" stroke="${DARK}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`;
  const focus = document.activeElement?.dataset?.drag;
  svg.innerHTML = html;
  if (focus) svg.querySelector(`[data-drag="${focus}"]`)?.focus({ preventScroll: true });
  const id = sel.who !== 'ear' && track(sel.who) ? sel.who : P.tracks[0]?.id;
  if (id) {
    const sc = sceneAt(id, t), m = paths(sc)[0].dist, b = Math.round(bearing(sc)), q = Math.abs(b);
    $('where').textContent = `${track(id).name} is ${m.toFixed(1)} m away, ${m < 0.1 ? 'on top of you' : q < 8 ? 'straight ahead' : q > 172 ? 'directly behind you' : `${q}° to your ${b > 0 ? 'right' : 'left'}${q > 100 ? ', behind you' : ''}`}`;
  } else $('where').textContent = 'Add a voice to begin.';
}
$('stage').addEventListener('pointerdown', e => {
  const p = at(e);
  if (drawing) { stroke = [{ x: clamp(p.x, 0.2, P.room.w - 0.2), y: clamp(p.y, 0.2, P.room.d - 0.2) }]; $('stage').setPointerCapture(e.pointerId); e.preventDefault(); return; }
  const g = e.target.closest('[data-drag]'); if (!g) return;
  const what = g.dataset.drag, id = what === 'turn' ? 'ear' : what, w = pose(id, now());
  select(id); drag = { what, id, dx: w.x - p.x, dy: w.y - p.y, moved: false };
  $('stage').setPointerCapture(e.pointerId); e.preventDefault();
});
$('stage').addEventListener('pointermove', e => {
  if (stroke) { const p = at(e), q = { x: clamp(p.x, 0.2, P.room.w - 0.2), y: clamp(p.y, 0.2, P.room.d - 0.2) }, l = stroke.at(-1); if (Math.hypot(q.x - l.x, q.y - l.y) > 0.05) { stroke.push(q); draw(); } return; }
  if (!drag) return;
  const p = at(e), w = pose(drag.id, now()); drag.moved = true;
  held[drag.id] = drag.what === 'turn' ? { ...w, f: ((Math.atan2(p.x - w.x, p.y - w.y) * 180) / Math.PI + 360) % 360 }
    : { ...w, x: clamp(p.x + drag.dx, 0.2, P.room.w - 0.2), y: clamp(p.y + drag.dy, 0.2, P.room.d - 0.2) };
  if (recMove && playing && !take) take = { id: drag.id, keys: [] };
  if (!playing) { place(); draw(); }
});
function drop() {
  if (stroke) {
    const pts = stroke; stroke = null; const id = sel.who, w = whoOf(id);
    let len = 0; pts.forEach((p, i) => { if (i) len += Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y); });
    if (len > 0.3) {
      const secs = Math.max(1, len / 1.2), f = pose(id, now()).f; // a relaxed walk
      w.keys = M.mergeTake(w.keys, M.pathToKeys(pts, now(), secs, f)); setDraw(false);
      commit(`${id === 'ear' ? 'You' : w.name} will walk this path in ${secs.toFixed(1)} seconds. Drag the diamonds on the timeline to change the speed.`);
    } else draw();
    return;
  }
  if (!drag) return;
  const { id, moved } = drag; drag = null;
  if (take) return endTake();
  if (moved && held[id]) { const p = held[id], had = whoOf(id).keys.length; delete held[id]; setPose(id, p); commit(had ? `Added a movement point at ${now().toFixed(1)} seconds.` : ''); }
  delete held[id]; refresh();
}
$('stage').addEventListener('pointerup', drop); $('stage').addEventListener('pointercancel', drop);
setInterval(() => { if (take && playing && drag) { const p = held[take.id]; take.keys.push({ t: now(), x: p.x, y: p.y, f: p.f }); } }, 33);
$('stage').addEventListener('keydown', e => {
  const id = e.target.dataset?.drag, k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key]; if (!id || id === 'turn') return;
  if (e.key === 'Enter') return select(id);
  if (!k) return; e.preventDefault(); select(id); const p = pose(id, now()), by = e.shiftKey ? 1 : 0.25;
  setPose(id, { ...p, x: clamp(p.x + k[0] * by, 0.2, P.room.w - 0.2), y: clamp(p.y + k[1] * by, 0.2, P.room.d - 0.2) }); commit();
});

// ---------- Timeline ----------
const span = () => Math.max(M.projectEnd(P) + 10, 30, pos + 5);
const headW = () => parseInt(getComputedStyle($('tl')).getPropertyValue('--head'), 10) || 178;
function rows() {
  const T = span(), w = T * pps, step = [1, 2, 5, 10, 20, 30, 60].find(s => s * pps >= 56) || 60; let ticks = '';
  for (let t = 0; t < T; t += step) ticks += `<i style="left:${t * pps}px">${t >= 60 ? `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}` : `${t} s`}</i>`;
  const keys = (w2, id, c) => w2.keys.map((k, i) => `<button class="ky ${sel.key && sel.key.id === id && sel.key.i === i ? 'sel' : ''}" data-key="${i}" data-of="${id}" style="left:${k.t * pps}px;--c:${c}" aria-label="Movement point at ${k.t.toFixed(1)} seconds"></button>`).join('');
  $('rows').innerHTML = `<div class="tr rule"><div class="hd" style="cursor:default"></div><div class="ln" id="ruler" style="width:${w}px;flex:none">${ticks}</div></div>`
    + P.tracks.map(t => `<div class="tr"><div class="hd ${sel.who === t.id ? 'sel' : ''}" data-who="${t.id}" style="border-left-color:${COLORS[t.color]}"><b>${esc(t.name)}</b><span><button data-mute="${t.id}" aria-pressed="${t.mute}">Mute</button><button data-solo="${t.id}" aria-pressed="${t.solo}">Solo</button></span></div>
      <div class="ln" data-lane="${t.id}" style="width:${w}px;flex:none">${t.clips.map(c => `<div class="cl ${sel.clip === c.id ? 'sel' : ''}" role="button" tabindex="0" data-clip="${c.id}" aria-label="${esc(bank.get(c.sound)?.name || 'Clip')}, starts at ${c.start.toFixed(1)} seconds" style="left:${c.start * pps}px;width:${Math.max(6, M.clipLength(c) * pps)}px;background:${COLORS[t.color]}"><canvas></canvas><u data-edge="start"></u><u data-edge="end"></u></div>`).join('')}${keys(t, t.id, COLORS[t.color])}</div></div>`).join('')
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
let td = null;
const tAt = e => (e.clientX - $('in').getBoundingClientRect().left - headW()) / pps;
$('tl').addEventListener('pointerdown', e => {
  const q = s => e.target.closest(s); if (e.button) return;
  if (q('#ruler')) { td = { kind: 'seek' }; seek(tAt(e)); }
  else if (q('[data-key]')) { const b = q('[data-key]'), id = b.dataset.of, i = +b.dataset.key; select(id); sel.key = { id, i }; sel.clip = null; td = { kind: 'key', id, i, el: b }; rows(); td.el = document.querySelector(`[data-of="${id}"][data-key="${i}"]`); }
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
  if (td.kind === 'key') { const k = whoOf(td.id).keys, i = td.i; k[i].t = clamp(t, i ? k[i - 1].t + 0.05 : 0, k[i + 1] ? k[i + 1].t - 0.05 : 1e5); document.querySelector(`[data-of="${td.id}"][data-key="${i}"]`).style.left = `${k[i].t * pps}px`; return; }
  const [tr, c] = clipOf(td.id), o = td.orig;
  if (td.kind === 'move') {
    let s = o.start + t - td.from; const a = snap(s, c.id), b = snap(s + M.clipLength(o), c.id) - M.clipLength(o); s = Math.abs(a - s) > 1e-9 ? a : b; c.start = Math.max(0, s);
    const lane = document.elementsFromPoint(e.clientX, e.clientY).map(x => x.closest?.('[data-lane]')).find(Boolean);
    if (lane && lane.dataset.lane !== tr.id) { tr.clips = tr.clips.filter(x => x !== c); track(lane.dataset.lane).clips.push(c); sel.who = lane.dataset.lane; rows(); return; }
  } else Object.assign(c, M.trimClip(o, td.kind, snap(t, c.id), bank.get(c.sound).buffer.duration));
  const el = document.querySelector(`[data-clip="${c.id}"]`); el.style.left = `${c.start * pps}px`; el.style.width = `${M.clipLength(c) * pps}px`; if (td.kind !== 'move') wave(el, c);
});
for (const n of ['pointerup', 'pointercancel']) $('tl').addEventListener(n, () => { if (!td) return; const m = td.moved; td = null; if (m) { commit(); reschedule(); } });
$('tl').addEventListener('click', e => {
  const b = e.target.closest('[data-mute],[data-solo]'); if (!b) return;
  const t = track(b.dataset.mute || b.dataset.solo), k = b.dataset.mute ? 'mute' : 'solo'; t[k] = !t[k]; commit();
});
$('tl').addEventListener('focusin', e => { const c = e.target.closest('[data-clip]'); if (c && !td && sel.clip !== c.dataset.clip && e.target.matches(':focus-visible')) { pickClip(c.dataset.clip); document.querySelector(`[data-clip="${c.dataset.clip}"]`)?.focus(); } });
function select(id) { if (sel.who === id && !sel.clip && !sel.key) { if (id === 'ear' ? tab !== 'ear' : tab !== 'voice') showTab(id === 'ear' ? 'ear' : 'voice'); return; } sel = { who: id, clip: null, key: null }; showTab(id === 'ear' ? 'ear' : 'voice'); refresh(true); }
function pickClip(id) { sel = { who: clipOf(id)[0].id, clip: id, key: null }; showTab('clip'); refresh(true); }

function splitHere() {
  const t = now(); let [tr, c] = clipOf(sel.clip); if (!c) { tr = selTrack(); c = tr?.clips.find(x => t > x.start && t < M.clipEnd(x)); }
  const two = c && M.splitClip(c, t); if (!two) return say('Move the playhead inside a clip, then split.');
  tr.clips.splice(tr.clips.indexOf(c), 1, ...two); sel.clip = two[1].id; commit('Clip split.'); reschedule();
}
function duplicate() { const [t, c] = clipOf(sel.clip); if (!c) return say('Select a clip first.'); const n = { ...c, id: M.uid(), start: M.clipEnd(c) }; t.clips.push(n); sel.clip = n.id; commit(); reschedule(); }
function remove() {
  if (sel.key) { whoOf(sel.key.id).keys.splice(sel.key.i, 1); sel.key = null; commit('Movement point deleted.'); return; }
  const [t, c] = clipOf(sel.clip); if (!c) return say('Select a clip or a movement point first.');
  t.clips = t.clips.filter(x => x !== c); sel.clip = null; commit('Clip deleted. Undo brings it back.'); reschedule();
}
function addTrack() {
  if (P.tracks.length >= M.MAX_TRACKS) return say(`A scene can hold ${M.MAX_TRACKS} voices.`);
  const n = P.tracks.length, a = ((n * 100 + 60) * Math.PI) / 180, e = pose('ear', now()), r = Math.min(P.room.w, P.room.d) * 0.33;
  const t = M.newTrack(n, clamp(e.x + Math.sin(a) * r, 0.4, P.room.w - 0.4), clamp(e.y + Math.cos(a) * r, 0.4, P.room.d - 0.4));
  const used = P.tracks.map(k => k.color); t.color = [0, 1, 2, 3, 4, 5, 6, 7].find(c => !used.includes(c)) ?? n % 8;
  P.tracks.push(t); sel = { who: t.id, clip: null, key: null }; showTab('voice'); commit(); return t;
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
  $('rec').textContent = on ? 'Stop recording' : 'Record this voice'; $('rec').classList.toggle('on', on);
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
function synth(kind) {
  const x = new Float32Array(M.RATE * (kind === 'steps' ? 4.2 : 2.4)), N = () => Math.random() * 2 - 1;
  const hit = (s, f, len = 0.25) => { const o = Math.floor(s * M.RATE); for (let i = 0; i < len * M.RATE && o + i < x.length; i++) x[o + i] += f(i / M.RATE); };
  if (kind === 'knock') for (const t of [0.05, 0.27, 0.49, 1.25, 1.47]) hit(t, s => Math.exp(-s * 60) * (Math.sin(s * 1194) + 0.6 * Math.sin(s * 2702)) * 0.6 + Math.exp(-s * 500) * N() * 0.5);
  else if (kind === 'clap') for (const t of [0.05, 0.85, 1.65]) hit(t, s => (Math.exp(-s * 160) + (s > 0.006 ? 0.5 * Math.exp(-(s - 0.006) * 220) : 0)) * N() * 0.8);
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
const cur = () => clipOf(sel.clip)[1];
const SL = {
  tGain: [() => selTrack()?.gain, v => { selTrack().gain = v; }, pc], tZ: [() => selTrack()?.z, v => { selTrack().z = v; }, m2],
  cGain: [() => cur()?.gain, v => { cur().gain = v; }, pc, 1], cIn: [() => cur()?.fadeIn, v => { const c = cur(); c.fadeIn = Math.min(v, M.clipLength(c) - c.fadeOut); }, sec, 1], cOut: [() => cur()?.fadeOut, v => { const c = cur(); c.fadeOut = Math.min(v, M.clipLength(c) - c.fadeIn); }, sec, 1],
  eF: [() => pose('ear', now()).f, v => setPose('ear', { ...pose('ear', now()), f: v }), v => `${Math.round(v)}°`], eZ: [() => P.ear.z, v => { P.ear.z = v; }, m2], vol: [() => P.volume, v => { P.volume = v; }, pc],
  w: [() => P.room.w, v => rm('w', v), m1], d: [() => P.room.d, v => rm('d', v), m1], h: [() => P.room.h, v => rm('h', v), m1], furnish: [() => P.room.furnish, v => rm('furnish', v), pc],
};
const rm = (k, v) => { P.room[k] = v; P.preset = 'custom'; };
for (const [id, [, put, , again]] of Object.entries(SL)) {
  $(id).addEventListener('input', e => { put(+e.target.value); if (again) { const el = document.querySelector(`[data-clip="${sel.clip}"]`); if (el) wave(el, cur()); } syncAudio(false); refresh(); });
  $(id).addEventListener('change', () => { commit(); syncAudio(); if (again) reschedule(); });
}
const opts = o => Object.entries(o).map(([k, v]) => `<option value="${k}">${v.name}</option>`).join('');
$('preset').innerHTML = `${opts(M.PRESETS)}<option value="custom" hidden>Custom room</option>`;
for (const id of ['walls', 'floor', 'ceiling']) { $(id).innerHTML = opts(MATERIALS); $(id).onchange = e => { rm(id, e.target.value); commit(); syncAudio(); }; }
$('preset').onchange = e => {
  const old = P.room, r = M.roomOf(e.target.value), k = Math.min(r.w / old.w, r.d / old.d, 1); // keep distances unless the new room is too small
  for (const w of [P.ear, ...P.tracks]) { const f = p => { p.x = r.w / 2 + (p.x - old.w / 2) * k; p.y = r.d / 2 + (p.y - old.d / 2) * k; }; f(w); w.keys.forEach(f); }
  P.room = r; P.preset = e.target.value; commit(); syncAudio();
};
$('detail').onchange = e => { P.detail = e.target.value; commit(); syncAudio(); };
$('tName').onchange = e => { selTrack().name = e.target.value.trim() || 'Voice'; commit(); };
$('name').onchange = e => { P.name = e.target.value.trim() || 'Untitled scene'; commit(); };
$('colors').innerHTML = COLORS.map((c, i) => `<button data-c="${i}" style="background:${c}" aria-label="Colour ${i + 1}"></button>`).join('');
$('colors').onclick = e => { const c = e.target.dataset.c; if (c) { selTrack().color = +c; commit(); } };
$('cTrack').onchange = e => { const [t, c] = clipOf(sel.clip); t.clips = t.clips.filter(x => x !== c); track(e.target.value).clips.push(c); sel.who = e.target.value; commit(); reschedule(); };
$('tDel').onclick = () => { const t = selTrack(); P.tracks = P.tracks.filter(x => x !== t); if (P.script) { P.script.lines = P.script.lines.filter(l => l.track !== t.id); if (!P.script.lines.length) P.script = null; } sel = { who: P.tracks[0]?.id || 'ear', clip: null, key: null }; showTab(P.tracks.length ? 'voice' : 'ear'); commit(`${t.name} removed. Undo brings it back.`); reschedule(); };
function showTab(t) { tab = t; document.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === t)); document.querySelectorAll('[data-panel]').forEach(p => { p.hidden = p.dataset.panel !== t; }); }
$('tabs').onclick = e => { const t = e.target.dataset.tab; if (!t) return; showTab(t); if (t === 'ear' && sel.who !== 'ear') { sel = { who: 'ear', clip: null, key: null }; refresh(true); } else if (t === 'voice' && sel.who === 'ear' && P.tracks[0]) { sel.who = P.tracks[0].id; refresh(true); } };

function refresh(full = false) {
  for (const [id, [get, , show]] of Object.entries(SL)) { const v = get(); if (v !== undefined) { $(id).value = v; $(`${id}O`).textContent = show(v); } }
  const t = selTrack(), c = cur();
  if (t) { if (document.activeElement !== $('tName')) $('tName').value = t.name; document.querySelectorAll('[data-c]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.c === t.color)); }
  if (document.activeElement !== $('name')) $('name').value = P.name;
  for (const id of ['tName', 'tGain', 'tZ', 'tDel']) $(id).disabled = !t;
  $('noClip').hidden = !!c; $('clipBox').hidden = !c; $('clipBox').style.display = c ? 'grid' : 'none';
  if (c) { $('cInfo').textContent = `${bank.get(c.sound)?.name || 'Clip'}. Starts at ${c.start.toFixed(1)} s and lasts ${M.clipLength(c).toFixed(1)} s.`; $('cTrack').innerHTML = P.tracks.map(k => `<option value="${k.id}">${esc(k.name)}</option>`).join(''); $('cTrack').value = clipOf(c.id)[0].id; }
  for (const id of ['walls', 'floor', 'ceiling']) $(id).value = P.room[id];
  for (const id of ['h', 'walls', 'ceiling', 'furnish']) $(id).disabled = P.room.open;
  $('preset').value = P.preset; $('detail').value = P.detail;
  const rt = acoustics(P.room).rt[1]; $('echo').textContent = P.room.open ? 'No walls, so only the ground reflects sound.' : `Sound in this room takes ${rt.toFixed(rt < 1 ? 2 : 1)} seconds to die away.`;
  $('undo').disabled = !history.length; $('redo').disabled = !future.length;
  $('split').disabled = $('dup').disabled = false; $('dup').disabled = !c; $('del').disabled = !c && !sel.key; $('clearM').disabled = !whoOf(sel.who)?.keys.length;
  if (full) { rows(); syncAudio(false); goals(); findCues(); }
  draw(); frameUi();
}
let shown = -1, cues = [];
function findCues() { const all = new Map(P.tracks.flatMap(t => t.clips.map(c => [c.id, c]))); cues = P.script ? P.script.lines.filter(l => all.has(l.clip)).map(l => [l, all.get(l.clip)]) : []; }
function frameUi() {
  const cue = cues.find(([, c]) => now() >= c.start - 0.2 && now() < M.clipEnd(c));
  $('cue').textContent = cue ? `${track(cue[0].track)?.name}: ${cue[0].text}${cue[0].note ? ` [${cue[0].note}]` : ''}` : '';
  const t = now(), h = headW(), x = h + t * pps, tl = $('tl');
  $('ph').style.transform = `translateX(${x}px)`; const e = M.projectEnd(P), f = s => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`; $('time').textContent = `${f(t)} / ${f(e)}`;
  if (playing && Math.abs(t - shown) > 0.03 && (x > tl.scrollLeft + tl.clientWidth - 30 || x < tl.scrollLeft + h)) tl.scrollLeft = x - h - 40;
  shown = t;
}
let was = false;
function loop() { const on = playing || recording; if (on || was) { draw(); frameUi(); if ((playing || recording) && now() > span() - 5 && !td) { pos = Math.max(pos, now()); rows(); } } was = on; if (clockFrom) tick(); requestAnimationFrame(loop); }

$('play').onclick = toggle; $('start').onclick = () => { seek(0); $('tl').scrollLeft = 0; };
$('recM').onclick = () => { if (recMove) { setRecMove(false); halt(); } else setRecMove(true); };
$('drawM').onclick = () => setDraw(!drawing);
$('clearM').onclick = () => { const w = whoOf(sel.who), p = M.poseAt(w, now()); Object.assign(w, p, { keys: [] }); sel.key = null; commit('Movement cleared.'); };
$('split').onclick = splitHere; $('dup').onclick = duplicate; $('del').onclick = remove; $('undo').onclick = () => { undo(); reschedule(); syncAudio(); }; $('redo').onclick = () => { redo(); reschedule(); syncAudio(); };
$('addT').onclick = addTrack; $('zoom').value = pps; $('zoom').oninput = e => { pps = +e.target.value; rows(); frameUi(); };
addEventListener('keydown', e => {
  if ($('sc').open) return scriptKeys(e);
  if (e.target.matches('input[type=text],select')) return; const cmd = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (cmd && k === 'z') { e.preventDefault(); $(e.shiftKey ? 'redo' : 'undo').click(); } else if (cmd && k === 'y') { e.preventDefault(); $('redo').click(); } else if (cmd) return;
  else if (k === ' ' && !e.target.matches('button:not(.ky),input[type=checkbox]')) { e.preventDefault(); toggle(); } else if (k === 's') splitHere(); else if (k === 'delete' || k === 'backspace') { e.preventDefault(); remove(); }
  else if ((k === 'arrowleft' || k === 'arrowright') && e.target.closest('[data-clip]')) { e.preventDefault(); const id = e.target.dataset.clip, c = clipOf(id)[1]; c.start = Math.max(0, c.start + (k === 'arrowleft' ? -1 : 1) * (e.shiftKey ? 1 : 0.1)); commit(); reschedule(); document.querySelector(`[data-clip="${id}"]`)?.focus(); }
});

// ---------- Export, save, open ----------
async function renderAll() {
  const end = M.projectEnd(P), room = P.room, ring = Math.min(8, Math.max(...acoustics(room).rt)) + 0.1, secs = end + ring;
  const c = new OfflineAudioContext(2, Math.ceil(secs * M.RATE), M.RATE), master = c.createGain(); master.gain.value = P.volume; master.connect(c.destination);
  const sp = createSpace(c, master, { detail: 'full' }); sp.room(room);
  for (const t of P.tracks) {
    if (!audible(t) || !t.clips.length) continue;
    const v = sp.voice(), g = c.createGain(); g.gain.value = t.gain; g.connect(v.input);
    const n = t.keys.length || P.ear.keys.length ? Math.ceil(end * 40) + 1 : 1;
    v.automate(Array.from({ length: n }, (_, i) => sceneAt(t.id, n > 1 ? (i / (n - 1)) * end : 0)), end);
    for (const k of t.clips) startClip(c, k, g, 0, x => x);
  }
  return c.startRendering();
}
const host = window.claude?.use ? window.claude.use('downloads').catch(() => null) : null;
async function give(filename, blob, zipIt) {
  if (host) { const d = await host; if (!d) throw new Error('none'); await d.save(zipIt ? { filename: filename.replace(/\.wav$/, '.zip'), data: await zip(filename, blob) } : { filename, data: blob }); return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
const slug = () => P.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'scene';
let exported = false;
$('export').onclick = async () => {
  if (!M.projectEnd(P)) return say('Add a recording before exporting.');
  if (playing) halt(); $('export').disabled = true; say('Rendering your scene. Long scenes take a little while.');
  try { await give(`${slug()}.wav`, wav(await renderAll()), true); exported = true; goals(); say('Exported. Listen on headphones.'); } catch (e) { say(e?.code === 'declined' ? 'Export cancelled.' : 'The file was not saved. Try again, or open this page in a web browser.'); }
  $('export').disabled = false;
};
$('saveP').onclick = async () => {
  const used = new Set(P.tracks.flatMap(t => t.clips.map(c => c.sound))), sounds = {};
  for (const id of used) if (bank.has(id)) sounds[id] = { name: bank.get(id).name, rate: M.RATE, pcm16: M.toBase64(bank.get(id).buffer.getChannelData(0)) };
  try { await give(`${slug()}.json`, new Blob([JSON.stringify({ ...P, sounds })], { type: 'application/json' })); say('Project saved. Open it here again to carry on.'); } catch (e) { say(e?.code === 'declined' ? 'Save cancelled.' : 'The project was not saved. Try again, or open this page in a web browser.'); }
};
$('open').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const raw = JSON.parse(await f.text()), ids = new Map();
    if (!M.FORMATS.includes(raw?.format)) throw new Error();
    for (const [id, s] of Object.entries(raw.sounds || {}).slice(0, 1000)) { const x = M.fromBase64(s.pcm16); if (x.length) ids.set(id, addSound(String(s.name || 'Sound').slice(0, 80), x)); }
    for (const t of raw.tracks || []) for (const c of t?.clips || []) if (c) c.sound = ids.get(c.sound);
    if (playing) halt(); P = M.clean(raw, lengths()); pos = 0; sel = { who: P.tracks[0]?.id || 'ear', clip: null, key: null }; commit('Project opened.'); syncAudio();
  } catch { say('That file is not a Hearabouts project.'); }
};
function blank(note) { if (playing) halt(0); P = M.newProject(); pos = 0; sel = { who: P.tracks[0].id, clip: null, key: null }; showTab('voice'); warn([]); commit(note); syncAudio(); }
$('new').onclick = () => blank('New scene. Undo brings the last one back.');

// ---------- Script ----------
let at1 = 0, only = '', parsed = null;
const SAMPLE = `[A quiet living room, late evening. There is a knock.]

ADA: You're early. I said eight o'clock.
BEN: (from the door) I know. I couldn't sleep. Mind if I look around?
ADA: Be my guest. Just don't touch the piano.

[Ben walks behind the listener.]

BEN: This piano? The one right behind whoever is listening?
ADA: (whispering) They can hear you.
BEN: Good.`;
const mineToo = l => !only || l.track === only;
const step = (from, by) => { for (let i = from + by; i >= 0 && i < P.script.lines.length; i += by) if (mineToo(P.script.lines[i])) return i; return -1; };
function openScript() { if (recording) return; if (playing) halt(); $('scMsg').textContent = ''; showScript(!P.script); $('sc').showModal(); if (P.script) { list(); go(clamp(at1, 0, P.script.lines.length - 1)); } else preview(); }
function showScript(paste) { $('scPaste').hidden = !paste; $('scRead').hidden = $('scNew').hidden = $('scWho').hidden = $('scCount').hidden = paste; $('scBack').hidden = !paste || !P.script; }
function preview() {
  parsed = M.parseScript($('scText').value, { narrator: $('scNarr').checked });
  const n = parsed.lines.length, c = parsed.cast.length, fits = c <= M.MAX_TRACKS && n <= 5000;
  $('scFound').textContent = !n ? 'Paste a script to see who speaks in it.'
    : !fits ? `This has ${c} characters and ${n} lines. A scene can hold ${M.MAX_TRACKS} characters and 5000 lines, so paste a shorter part.`
      : `${n} ${n === 1 ? 'line' : 'lines'} for ${c} ${c === 1 ? 'voice' : 'voices'}: ${parsed.cast.join(', ')}`;
  $('scMake').disabled = !n || !fits;
}
function list() {
  $('scWho').innerHTML = `<option value="">Everyone</option>${P.tracks.filter(t => P.script.lines.some(l => l.track === t.id)).map(t => `<option value="${t.id}">${esc(t.name)} only</option>`).join('')}`;
  if (!track(only)) only = '';
  $('scWho').value = only;
  $('scList').innerHTML = P.script.lines.map((l, i) => (mineToo(l) ? `<li><button data-line="${i}"><b style="background:${COLORS[track(l.track).color]}"></b><span>${esc(track(l.track).name)}: ${esc(l.text.slice(0, 90))}</span></button></li>` : '')).join('');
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
  $('scBackL').disabled = step(i, -1) < 0; $('scNextL').disabled = step(i, 1) < 0;
}
function keepLine(id, x) {
  const i = P.script ? P.script.lines.findIndex(l => l.id === id) : -1; if (i < 0) return;
  const a = M.analyse(x), l = P.script.lines[i]; if (a.problems.includes('silent')) { say(M.ADVICE.silent); return; }
  const k = Math.min(0.95 / a.peak, 10 ** ((-18 - a.speech) / 20)); // even loudness from line to line
  for (let j = 0; j < x.length; j++) x[j] *= k;
  const c = { id: M.uid(), sound: addSound(l.text.slice(0, 40), x), start: 0, in: a.from, out: Math.max(a.from + 0.05, a.to), gain: 1, fadeIn: 0.01, fadeOut: 0.03 };
  M.placeLine(P, i, c); commit();
  const next = step(i, 1), bad = a.problems.map(p => M.ADVICE[p]).join(' '), all = P.script.lines.filter(mineToo).every(q => M.lineDone(P, q));
  go(!bad && $('scAuto').checked && next >= 0 ? next : i);
  say(bad ? `Kept, but listen back. ${bad}` : all ? 'Every line here is recorded. Close this to place and move the voices.' : `Line kept, ${M.clipLength(c).toFixed(1)} seconds.`);
}
function scriptKeys(e) {
  if ($('scRead').hidden || e.target.matches('textarea,select,input') || e.ctrlKey || e.metaKey) return;
  if (e.key === ' ') { e.preventDefault(); if (!e.repeat) $('scRec').click(); return; }
  const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (by) { e.preventDefault(); if (!recording) go(step(at1, by)); }
}
// Space records whichever button has focus, so stop it from also pressing that button.
addEventListener('keyup', e => { if (e.key === ' ' && $('sc').open && !$('scRead').hidden && e.target.matches('button')) e.preventDefault(); });
$('script').onclick = openScript; $('scText').oninput = $('scNarr').onchange = preview;
$('scSample').onclick = () => { $('scText').value = SAMPLE; preview(); };
$('scMake').onclick = () => {
  if (playing) halt(0);
  P = M.sceneFromScript(parsed); pos = 0; at1 = 0; only = ''; sel = { who: P.tracks[0].id, clip: null, key: null };
  commit(); syncAudio(); showScript(false); list(); go(0); $('scRec').focus(); say('Press Record, read the line aloud, then press Stop.');
};
$('scNew').onclick = () => { if (recording) return; showScript(true); preview(); }; $('scBack').onclick = () => { showScript(false); go(at1); };
$('scWho').onchange = e => { only = e.target.value; list(); go(mineToo(P.script.lines[at1]) ? at1 : step(-1, 1)); };
$('scList').onclick = e => { const b = e.target.closest('[data-line]'); if (b && !recording) go(+b.dataset.line); };
$('scBackL').onclick = () => { if (!recording) go(step(at1, -1)); }; $('scNextL').onclick = () => { if (!recording) go(step(at1, 1)); };
$('scHear').onclick = () => { if (recording) return; if (playing) return halt(); const c = clipOf(P.script.lines[at1].clip)[1]; if (c) begin(c.start, M.clipEnd(c) + 0.8); };
$('scRec').onclick = () => { if (recording) stopRecording(); else if (P.script) startRecording(P.script.lines[at1]); };
$('scClose').onclick = () => $('sc').close();
$('sc').addEventListener('close', () => { if (recording) stopRecording(); if (playing) halt(); refresh(true); });
$('sc').addEventListener('cancel', e => { if (recording) { e.preventDefault(); stopRecording(); } });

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
  P = M.newProject(); P.name = 'The early guest';
  const a = P.tracks[0], b = M.newTrack(1, 1, 5.4); a.name = 'Ada'; b.name = 'Ben'; b.color = 1; a.x = 5.2; a.y = 4; P.tracks.push(b);
  drop1('Knocking', synth('knock'), b, 0.3, false, false); let t = 2.6;
  x.forEach((s, i) => { const c = drop1(text[i], s, i % 2 ? b : a, t, false, false); t = M.clipEnd(c) + (i === 4 ? 0.7 : 0.4); });
  const s = b.clips.map(c => c.start), e = M.clipEnd(b.clips[2]);
  b.keys = [[0, 0.6, 5.4], [s[1], 0.6, 5.4], [M.clipEnd(b.clips[1]), 1.4, 3.6], [s[2] - 0.4, 1.8, 1.6], [e, 3.7, 1.2], [s[3], 4, 1.7]].map(([k, px2, py]) => ({ t: k, x: px2, y: py, f: 0 }));
  sel = { who: b.id, clip: null, key: null };
}

const resize = new ResizeObserver(() => { draw(); frameUi(); }); resize.observe($('stage'));
(async () => {
  const back = await recall(); let note = 'Your last scene is back.';
  if (!back) { try { await demo(); note = 'This is a sample scene with computer-made voices. Put on headphones and press Play, or choose New to start your own.'; } catch { P = M.newProject(); sel.who = P.tracks[0].id; note = 'Record or upload a voice to begin.'; } }
  if (!whoOf(sel.who)) sel.who = P.tracks[0]?.id || 'ear';
  showTab(sel.who === 'ear' ? 'ear' : 'voice'); last = ''; commit(note);
})();
requestAnimationFrame(loop);
window.studio = { get project() { return P; }, renderAll, bank, seek }; // handy in the console and for tests
