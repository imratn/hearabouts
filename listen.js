import { MATERIALS, acoustics, bearing, createEngine, paths, render, wav } from './engine.js';
import { zip } from './zip.js';

const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const say = text => { $('msg').textContent = text; };
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage is optional */ } },
};

// ---------- Scene ----------
const PRESETS = {
  living:    { name: 'Living room', w: 5, d: 4.5, h: 2.6, walls: 'plaster', floor: 'wood', ceiling: 'plaster', furnish: 0.8 },
  bathroom:  { name: 'Bathroom', w: 3, d: 2.5, h: 2.4, walls: 'tile', floor: 'tile', ceiling: 'plaster', furnish: 0.5 },
  classroom: { name: 'Classroom', w: 9, d: 7, h: 3, walls: 'plaster', floor: 'concrete', ceiling: 'plaster', furnish: 0.6 },
  studio:    { name: 'Recording studio', w: 4, d: 3.5, h: 2.5, walls: 'acoustic', floor: 'carpet', ceiling: 'acoustic', furnish: 0.3 },
  hall:      { name: 'Hall', w: 22, d: 15, h: 8, walls: 'plaster', floor: 'wood', ceiling: 'plaster', furnish: 0.5 },
  church:    { name: 'Stone church', w: 36, d: 18, h: 14, walls: 'brick', floor: 'tile', ceiling: 'wood', furnish: 0.5 },
  outdoors:  { name: 'Open field', w: 24, d: 16, h: 3, walls: 'plaster', floor: 'grass', ceiling: 'plaster', furnish: 0, open: true },
};
const fresh = key => {
  const { name, ...room } = PRESETS[key];
  const ear = { x: room.w * 0.45, y: room.d * 0.38, z: 1.6 };
  return {
    preset: key, room: { open: false, ...room }, ear, facing: 0,
    voice: { x: Math.min(room.w - 0.4, ear.x + 1.6), y: Math.min(room.d - 0.4, ear.y + 1.2), z: 1.6 },
  };
};
let scene = fresh('living'), volume = 1.5;
const saved = store.get('voiceroom.scene');
if (saved && saved.scene && saved.scene.room && MATERIALS[saved.scene.room.walls] && PRESETS[saved.scene.preset]) {
  scene = saved.scene; volume = saved.volume ?? 1.5;
}
const persist = () => store.set('voiceroom.scene', { scene, volume });

// ---------- Audio ----------
let ctx, engine, out, meters, source, clip = null, mine = null, playing = false, mode = 'spatial', spin = false;

function audio() {
  if (ctx) return;
  ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
  out = ctx.createGain(); out.gain.value = volume;
  const limit = ctx.createDynamicsCompressor(); // only catches peaks when the voice is very close
  limit.threshold.value = -3; limit.knee.value = 0; limit.ratio.value = 20; limit.attack.value = 0.002; limit.release.value = 0.1;
  const split = ctx.createChannelSplitter(2);
  meters = [0, 1].map(i => { const a = ctx.createAnalyser(); a.fftSize = 1024; split.connect(a, i); return a; });
  out.connect(limit); limit.connect(ctx.destination); limit.connect(split);
  engine = createEngine(ctx, out);
  engine.update(scene); engine.mode(mode);
}

const decoder = () => new OfflineAudioContext(1, 1, 48000);
const bufferOf = data => { const b = new AudioBuffer({ length: data.length, numberOfChannels: 1, sampleRate: 48000 }); b.copyToChannel(data, 0); return b; };

/** Mix to mono, cut silence from the ends and bring the peak to a standard level. */
function tidy(buffer) {
  const n = buffer.length, m = new Float32Array(n), ch = buffer.numberOfChannels;
  for (let c = 0; c < ch; c++) { const d = buffer.getChannelData(c); for (let i = 0; i < n; i++) m[i] += d[i] / ch; }
  let peak = 0; for (const v of m) peak = Math.max(peak, Math.abs(v));
  if (peak < 0.001) throw new Error('silent');
  let a = 0, b = n - 1;
  while (a < b && Math.abs(m[a]) < peak * 0.02) a++;
  while (b > a && Math.abs(m[b]) < peak * 0.02) b--;
  a = Math.max(0, a - 2400); b = Math.min(n, b + 4800);
  return bufferOf(m.slice(a, b).map(v => (v * 0.8) / peak));
}

function synth(kind) { // short dry sounds that reveal a room well
  const n = 48000 * 2.4, x = new Float32Array(n);
  const hit = (at, f) => { for (let i = 0; i < 9600; i++) if (at * 48000 + i < n) x[Math.floor(at * 48000) + i] += f(i / 48000); };
  const noise = () => Math.random() * 2 - 1;
  if (kind === 'knock') for (const t of [0.05, 0.27, 0.49, 1.25, 1.47]) hit(t, s => Math.exp(-s * 60) * (Math.sin(s * 2 * Math.PI * 190) + 0.6 * Math.sin(s * 2 * Math.PI * 430)) * 0.6 + Math.exp(-s * 500) * noise() * 0.5);
  else for (const t of [0.05, 0.85, 1.65]) hit(t, s => (Math.exp(-s * 160) + (s > 0.006 ? 0.5 * Math.exp(-(s - 0.006) * 220) : 0)) * noise() * 0.8);
  return bufferOf(x);
}

let voiceBuffer = null;
async function sampleVoice() {
  if (!voiceBuffer) {
    const r = await fetch('voice.mp3');
    if (!r.ok) throw new Error('missing');
    voiceBuffer = tidy(await decoder().decodeAudioData(await r.arrayBuffer()));
  }
  return voiceBuffer;
}

async function choose(kind) {
  try {
    clip = kind === 'mine' ? mine : kind === 'voice' ? await sampleVoice() : synth(kind);
    $('clip').textContent = `${clip.duration.toFixed(1)} seconds, playing on repeat`;
    if (playing) start();
  } catch { say('The sample voice could not be loaded. Try knocking or claps, or record your own.'); }
}

function start() {
  audio(); ctx.resume();
  stopSource();
  source = ctx.createBufferSource();
  source.buffer = clip; source.loop = true; source.connect(engine.input); source.start();
  playing = true; showPlay();
}
function stopSource() { if (source) { try { source.stop(); } catch { /* already stopped */ } source.disconnect(); source = null; } }
function stop() { stopSource(); playing = false; showPlay(); }
function showPlay() { $('play').textContent = playing ? 'Stop' : 'Play'; $('play').setAttribute('aria-pressed', playing); }

// ---------- Floor plan ----------
const FLOOR = { plaster: '#e3dccf', brick: '#b9674b', concrete: '#a9adb0', tile: '#a8d4dc', glass: '#c5e6ea', wood: '#d9a066', carpet: '#a86f9c', curtain: '#8d4a5e', acoustic: '#75717d', grass: '#8dbb62' };
const DARK = '#231629', HOT = '#c22f13', BLUE = '#1b45c2';
let map = { s: 50, x: 0, y: 0 };
const px = p => [map.x + p.x * map.s, map.y - p.y * map.s];

function draw() {
  const svg = $('stage'), W = svg.clientWidth || 600, H = svg.clientHeight || 400, { room, ear, voice, facing } = scene;
  const s = Math.min((W - 28) / room.w, (H - 28) / room.d);
  map = { s, x: (W - room.w * s) / 2, y: (H + room.d * s) / 2 };
  const x0 = map.x, y0 = map.y - room.d * s, step = Math.max(room.w, room.d) > 14 ? 5 : 1;
  let grid = '';
  for (let i = step; i < room.w; i += step) grid += `M${x0 + i * s} ${y0}V${map.y}`;
  for (let i = step; i < room.d; i += step) grid += `M${x0} ${map.y - i * s}H${x0 + room.w * s}`;
  const [ex, ey] = px(ear), [vx, vy] = px(voice);
  // The four single bounces off the side walls, seen from above.
  let bounce = '';
  if (!room.open) for (const [axis, at] of [['x', 0], ['x', room.w], ['y', 0], ['y', room.d]]) {
    const other = axis === 'x' ? 'y' : 'x', a = Math.abs(voice[axis] - at), b = Math.abs(ear[axis] - at);
    const hit = { [axis]: at, [other]: voice[other] + (ear[other] - voice[other]) * (a + b ? a / (a + b) : 0.5) };
    const [hx, hy] = px(hit); bounce += `M${vx} ${vy}L${hx} ${hy}L${ex} ${ey}`;
  }
  const f = (facing * Math.PI) / 180, hx = ex + Math.sin(f) * 46, hy = ey - Math.cos(f) * 46;
  const under = vy > map.y - 44 ? -28 : 38, underE = ey > map.y - 44 ? -30 : 42;
  const focus = document.activeElement?.dataset?.drag;
  svg.innerHTML = `
    <rect x="${x0}" y="${y0}" width="${room.w * s}" height="${room.d * s}" fill="${FLOOR[room.floor]}" ${room.open ? '' : `stroke="${FLOOR[room.walls]}" stroke-width="16" paint-order="stroke"`}/>
    ${room.open ? '' : `<rect x="${x0}" y="${y0}" width="${room.w * s}" height="${room.d * s}" fill="none" stroke="${DARK}" stroke-width="2"/>`}
    <path d="${grid}" stroke="${DARK}" stroke-opacity=".14"/>
    <path d="${bounce}" fill="none" stroke="${DARK}" stroke-opacity=".38" stroke-dasharray="3 6"/>
    <path d="M${vx} ${vy}L${ex} ${ey}" stroke="${HOT}" stroke-width="3"/>
    <g class="grab" data-drag="ear" tabindex="0" role="button" aria-label="Listener, ${ear.x.toFixed(1)} by ${ear.y.toFixed(1)} metres">
      <circle cx="${ex}" cy="${ey}" r="30" fill="transparent"/>
      <g transform="translate(${ex} ${ey}) rotate(${facing})"><path d="M-6 -15L0 -25L6 -15Z" fill="${BLUE}"/><circle r="17" fill="${BLUE}" stroke="#fff" stroke-width="2"/><path d="M-17 0A17 17 0 0 1 17 0" fill="none" stroke="${DARK}" stroke-width="4"/><rect x="-23" y="-8" width="9" height="16" rx="4" fill="${DARK}"/><rect x="14" y="-8" width="9" height="16" rx="4" fill="${DARK}"/></g>
      <text x="${ex}" y="${ey + underE}" text-anchor="middle" fill="${DARK}" stroke="#fff" stroke-width="4" stroke-linejoin="round" paint-order="stroke">You</text>
    </g>
    <g class="grab" data-drag="turn"><circle cx="${hx}" cy="${hy}" r="20" fill="transparent"/><circle cx="${hx}" cy="${hy}" r="7" fill="#fff" stroke="${BLUE}" stroke-width="3"/></g>
    <g class="grab" data-drag="voice" tabindex="0" role="button" aria-label="Voice, ${voice.x.toFixed(1)} by ${voice.y.toFixed(1)} metres">
      <circle cx="${vx}" cy="${vy}" r="30" fill="transparent"/><circle id="ring" cx="${vx}" cy="${vy}" r="18" fill="${HOT}" fill-opacity=".25"/>
      <circle cx="${vx}" cy="${vy}" r="16" fill="${HOT}" stroke="#fff" stroke-width="2"/><path d="M${vx - 5} ${vy - 3}v6M${vx} ${vy - 7}v14M${vx + 5} ${vy - 3}v6" stroke="#fff" stroke-width="3" stroke-linecap="round"/>
      <text x="${vx}" y="${vy + under}" text-anchor="middle" fill="${DARK}" stroke="#fff" stroke-width="4" stroke-linejoin="round" paint-order="stroke">Voice</text>
    </g>`;
  if (focus) svg.querySelector(`[data-drag=${focus}]`)?.focus({ preventScroll: true });
}

function describe() {
  const p = paths(scene)[0], b = Math.round(bearing(scene)), side = Math.abs(b);
  const where = p.dist < 0.1 ? 'right on top of you' : side < 8 ? 'straight ahead' : side > 172 ? 'directly behind you'
    : `${side}° to your ${b > 0 ? 'right' : 'left'}${side > 100 ? ', behind you' : ''}`;
  $('where').textContent = `The voice is ${p.dist.toFixed(1)} m away, ${where}`;
  const rt = acoustics(scene.room).rt[1];
  $('echo').textContent = scene.room.open ? 'No walls, so only the ground reflects sound.'
    : `Sound in this room takes ${rt.toFixed(rt < 1 ? 2 : 1)} seconds to die away.`;
}

// ---------- Controls ----------
const m1 = v => `${(+v).toFixed(1)} m`, m2 = v => `${(+v).toFixed(2)} m`, pc = v => `${Math.round(v * 100)}%`;
const SLIDERS = {
  w: ['room', 'w', m1], d: ['room', 'd', m1], h: ['room', 'h', m1], furnish: ['room', 'furnish', pc],
  facing: [null, 'facing', v => `${Math.round(v)}°`], earz: ['ear', 'z', m2], voicez: ['voice', 'z', m2],
};
const options = o => Object.entries(o).map(([k, v]) => `<option value="${k}">${v.name}</option>`).join('');
$('preset').innerHTML = options(PRESETS) + '<option value="custom" hidden>Custom room</option>';
for (const id of ['walls', 'floor', 'ceiling']) $(id).innerHTML = options(MATERIALS);

let custom = false, timer;
function sync() {
  for (const [id, [group, key, show]] of Object.entries(SLIDERS)) {
    const v = group ? scene[group][key] : scene[key];
    $(id).value = v; $(id + 'O').textContent = show(v);
  }
  for (const id of ['walls', 'floor', 'ceiling']) $(id).value = scene.room[id];
  for (const id of ['h', 'walls', 'ceiling', 'furnish']) $(id).disabled = scene.room.open;
  $('preset').value = custom ? 'custom' : scene.preset;
  $('vol').value = volume; $('volO').textContent = pc(volume);
}
function keepInside() {
  const { room } = scene;
  for (const who of [scene.ear, scene.voice]) {
    who.x = clamp(who.x, 0.2, room.w - 0.2); who.y = clamp(who.y, 0.2, room.d - 0.2);
    who.z = clamp(who.z, 0.1, room.open ? 6 : room.h - 0.1);
  }
}
function changed(roomToo = false) {
  keepInside(); draw(); describe(); sync();
  if (engine) {
    engine.update(scene, false);
    if (roomToo) { clearTimeout(timer); timer = setTimeout(() => engine.update(scene), 140); }
  }
  clearTimeout(changed.t); changed.t = setTimeout(persist, 300);
}

for (const [id, [group, key]] of Object.entries(SLIDERS)) $(id).addEventListener('input', e => {
  (group ? scene[group] : scene)[key] = +e.target.value;
  if (group === 'room') custom = true;
  changed(group === 'room');
});
for (const id of ['walls', 'floor', 'ceiling']) $(id).addEventListener('change', e => { scene.room[id] = e.target.value; custom = true; changed(true); });
$('preset').addEventListener('change', e => { custom = false; scene = fresh(e.target.value); changed(true); });
$('vol').addEventListener('input', e => { volume = +e.target.value; if (out) out.gain.setTargetAtTime(volume, ctx.currentTime, 0.03); sync(); persist(); });
$('sample').addEventListener('change', e => choose(e.target.value));
$('play').addEventListener('click', () => { if (playing) stop(); else if (clip) start(); else say('The sound is still loading.'); });
$('reset').addEventListener('click', () => { custom = false; volume = 1.5; if (out) out.gain.value = volume; setSpin(false); scene = fresh('living'); changed(true); });
document.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => {
  mode = b.dataset.mode; engine?.mode(mode);
  document.querySelectorAll('[data-mode]').forEach(o => o.setAttribute('aria-pressed', o === b));
}));

// Dragging and arrow keys
let drag = null;
const at = e => { const r = $('stage').getBoundingClientRect(); return { x: (e.clientX - r.left - map.x) / map.s, y: (map.y - e.clientY + r.top) / map.s }; };
$('stage').addEventListener('pointerdown', e => {
  const g = e.target.closest('[data-drag]'); if (!g) return;
  const p = at(e), who = scene[g.dataset.drag];
  drag = { what: g.dataset.drag, dx: who ? who.x - p.x : 0, dy: who ? who.y - p.y : 0 };
  if (drag.what === 'voice') setSpin(false);
  e.preventDefault();
});
addEventListener('pointermove', e => {
  if (!drag) return;
  const p = at(e);
  if (drag.what === 'turn') scene.facing = Math.round((Math.atan2(p.x - scene.ear.x, p.y - scene.ear.y) * 180 / Math.PI + 360) % 360) % 360;
  else Object.assign(scene[drag.what], { x: p.x + drag.dx, y: p.y + drag.dy });
  changed();
});
for (const n of ['pointerup', 'pointercancel']) addEventListener(n, () => { drag = null; });
$('stage').addEventListener('keydown', e => {
  const who = scene[e.target.dataset?.drag]; const k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
  if (!who || !k) return;
  e.preventDefault(); const by = e.shiftKey ? 1 : 0.25; who.x += k[0] * by; who.y += k[1] * by; changed();
});

function setSpin(on) {
  spin = on ? { r: clamp(Math.hypot(scene.voice.x - scene.ear.x, scene.voice.y - scene.ear.y), 0.6, 30), a: Math.atan2(scene.voice.x - scene.ear.x, scene.voice.y - scene.ear.y), t: performance.now() } : null;
  $('orbit').setAttribute('aria-pressed', !!on); $('orbit').textContent = on ? 'Stop circling' : 'Circle around me';
}
$('orbit').addEventListener('click', () => { setSpin(!spin); if (spin && !playing && clip) start(); });

const data = new Float32Array(1024), level = [0, 0];
function frame(now) {
  if (spin) {
    const a = spin.a + ((now - spin.t) / 8000) * 2 * Math.PI, { ear, room } = scene;
    const r = Math.min(spin.r, ear.x - 0.2, room.w - 0.2 - ear.x, ear.y - 0.2, room.d - 0.2 - ear.y);
    scene.voice.x = ear.x + Math.sin(a) * Math.max(r, 0.3); scene.voice.y = ear.y + Math.cos(a) * Math.max(r, 0.3);
    changed();
  }
  if (meters && (playing || level[0] + level[1] > 0.5)) {
    meters.forEach((m, i) => {
      m.getFloatTimeDomainData(data);
      let e = 0; for (const v of data) e += v * v;
      const db = 10 * Math.log10(e / 1024 + 1e-9), v = clamp((db + 55) * 2, 0, 100);
      level[i] = Math.max(v, level[i] * 0.9); $(i ? 'mR' : 'mL').style.width = level[i] + '%';
    });
    $('ring')?.setAttribute('r', 18 + Math.max(...level) * 0.12);
  }
  requestAnimationFrame(frame);
}

// ---------- Recording and files ----------
let recorder = null, recTimer;
async function record() {
  if (recorder) { recorder.stop(); return; }
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { say('This browser cannot record here. Upload a recording instead.'); return; }
  let stream;
  try {
    // Call processing is off: it thins the voice and changes its level.
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  } catch (e) {
    say(e.name === 'NotFoundError' ? 'No microphone was found. Connect one, or upload a recording.'
      : 'The microphone is not available. If you just allowed it, press Record again. Otherwise open this page in a web browser, or upload a recording.');
    return;
  }
  stop();
  const parts = [], began = performance.now();
  recorder = new MediaRecorder(stream, { audioBitsPerSecond: 192000 });
  recorder.ondataavailable = e => parts.push(e.data);
  recorder.onstop = async () => {
    clearInterval(recTimer); stream.getTracks().forEach(t => t.stop());
    const type = recorder.mimeType; recorder = null;
    $('rec').classList.remove('on'); $('rec').textContent = 'Record again';
    await load(new Blob(parts, { type }), 'My recording');
  };
  recorder.start();
  $('rec').classList.add('on');
  const tick = () => { const t = (performance.now() - began) / 1000; $('rec').textContent = `Stop recording (${Math.floor(t)} s)`; if (t > 120) recorder?.stop(); };
  tick(); recTimer = setInterval(tick, 250); say('Recording. Speak close to the microphone.');
}
async function load(blob, name) {
  try {
    mine = tidy(await decoder().decodeAudioData(await blob.arrayBuffer()));
    const o = $('sample').querySelector('[value=mine]'); o.hidden = false; o.textContent = name;
    $('sample').value = 'mine'; await choose('mine'); start(); say(`Playing ${name}. Drag the voice to move it.`);
  } catch (e) { say(e.message === 'silent' ? 'That recording is silent. Check the microphone and try again.' : 'That file could not be read as audio. Try a WAV or MP3 file.'); }
}
$('rec').addEventListener('click', record);
$('file').addEventListener('change', e => { const f = e.target.files[0]; if (f) load(f, f.name); e.target.value = ''; });

const downloads = window.claude?.use ? window.claude.use('downloads').catch(() => null) : null;
$('save').addEventListener('click', async () => {
  if (!clip) return;
  $('save').disabled = true; say('Rendering your file.');
  try {
    const file = wav(await render(clip, structuredClone(scene), mode));
    const filename = 'voice-in-a-room.wav';
    if (downloads) {
      const d = await downloads; if (!d) throw new Error('none');
      await d.save({ filename: 'voice-in-a-room.zip', data: await zip(filename, file) }); // this host refuses .wav
    } else {
      const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = filename; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    }
    say('Exported with the voice where it is now. Listen on headphones.');
  } catch { say('The file was not saved. Try again, or open this page in a web browser.'); }
  $('save').disabled = false;
});

// ---------- Blind listening test ----------
// Fixed room and sample voice, so results from different people can be compared.
const TEST = { room: { w: 7, d: 6, h: 2.8, walls: 'plaster', floor: 'wood', ceiling: 'plaster', furnish: 0.7, open: false }, ear: { x: 3.5, y: 1.8, z: 1.6 }, facing: 0 };
const placed = (deg, r) => { const a = (deg * Math.PI) / 180; return { ...TEST, voice: { x: 3.5 + Math.sin(a) * r, y: 1.8 + Math.cos(a) * r, z: 1.6 } }; };
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const rnd = (a, b) => a + Math.random() * (b - a);
let trials, step, score, tNodes = [], run = 0;

const loud = b => { let e = 0; for (let c = 0; c < 2; c++) for (const v of b.getChannelData(c)) e += v * v; return Math.sqrt(e); };
async function phrase() { const v = await sampleVoice(); return bufferOf(v.getChannelData(0).slice(0, 48000 * 2.2)); }
async function prepare(t) {
  const p = await phrase();
  if (t.kind === 'side') return [[await render(p, placed(t.right ? t.deg : -t.deg, 1.8)), 1]];
  if (t.kind === 'near') { const a = await render(p, placed(t.deg, 0.9)), b = await render(p, placed(t.deg, 3.2)); return t.first ? [[a, 1], [b, 1]] : [[b, 1], [a, 1]]; }
  const a = await render(p, placed(t.deg, 1.8)), b = await render(p, placed(t.deg, 1.8), 'pan'), k = loud(a) / loud(b);
  return t.first ? [[a, 1], [b, k]] : [[b, k], [a, 1]];
}
function hush() { tNodes.forEach(n => { n.onended = null; try { n.stop(); } catch { /* done */ } }); tNodes = []; }
function playClips(clips, done) {
  audio(); ctx.resume(); hush();
  let when = ctx.currentTime + 0.08;
  clips.forEach(([b, k]) => {
    const s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = b; g.gain.value = k * 1.4;
    s.connect(g); g.connect(ctx.destination); s.start(when); when += b.duration + 0.35; tNodes.push(s);
  });
  tNodes.at(-1).onended = done;
}
const body = html => { $('tBody').innerHTML = html; };
const ASK = {
  side: ['Which side is the voice on?', ['Left', 'Right']],
  near: ['You will hear it twice. Which one is nearer?', ['First', 'Second']],
  like: ['You will hear it twice. Which one feels more like being in the room?', ['First', 'Second', 'No difference']],
};
function intro() {
  body(`<p>Twelve short questions, about two minutes. You hear a voice and say where it is. Nothing tells you if you are right until the end.</p><p>Wear headphones, with the left one on your left ear.</p><button class="main" id="tGo">Start</button>${tally()}`);
  $('tGo').onclick = begin; wireTally();
}
function begin() {
  score = { side: 0, near: 0, like: 0 }; step = 0;
  const pair = kind => shuffle([true, true, false, false]).map(v => ({ kind, deg: rnd(35, 80) * (kind !== 'side' && Math.random() < 0.5 ? -1 : 1), [kind === 'side' ? 'right' : 'first']: v }));
  trials = [...pair('side'), ...pair('near'), ...pair('like')];
  next();
}
async function next() {
  hush();
  if (step >= trials.length) return finish();
  const t = trials[step], [q, answers] = ASK[t.kind], mineRun = ++run;
  body(`<p class="quiet">Question ${step + 1} of ${trials.length}</p><p class="q">${q}</p><div class="row">${answers.map((a, i) => `<button data-a="${i}" disabled>${a}</button>`).join('')}</div><div class="row"><button id="tAgain" disabled>Play again</button><span class="quiet" id="tState">Listen</span></div>`);
  try {
    const clips = await prepare(t);
    if (mineRun !== run) return;
    const enable = () => { document.querySelectorAll('#tBody button').forEach(b => { b.disabled = false; }); $('tState').textContent = ''; };
    playClips(clips, enable);
    $('tAgain').onclick = () => playClips(clips, null);
    document.querySelectorAll('[data-a]').forEach(b => { b.onclick = () => {
      const a = +b.dataset.a;
      if (t.kind === 'side' ? (a === 1) === t.right : a < 2 && (a === 0) === t.first) score[t.kind]++;
      step++; next();
    }; });
  } catch { body('<p>The test sound could not be loaded. Close this and try again.</p>'); }
}
function finish() {
  const all = store.get('voiceroom.tests') || []; all.push(score); store.set('voiceroom.tests', all);
  const flipped = score.side === 0 ? '<p>Every side was reversed. Your headphones are probably on the wrong way round.</p>' : '';
  body(`<p class="q">Done. Thank you for listening.</p><dl><dt>Left or right</dt><dd>${score.side} of 4 correct</dd><dt>Nearer or further</dt><dd>${score.near} of 4 correct</dd><dt>Preferred the room over simple panning</dt><dd>${score.like} of 4 times</dd></dl>${flipped}<button class="main" id="tGo">Next person</button>${tally()}`);
  $('tGo').onclick = begin; wireTally();
}
function tally() {
  const all = store.get('voiceroom.tests') || []; if (!all.length) return '';
  const place = all.filter(s => s.side === 4 && s.near === 4).length, like = all.filter(s => s.like >= 3).length;
  return `<p class="quiet">On this device: ${all.length} ${all.length === 1 ? 'person' : 'people'} tested. ${place} placed every voice correctly, and ${like} clearly preferred the room. The goal is 8 of 10 placing correctly, and most preferring the room.</p><div class="row"><button id="tClear">Clear these results</button></div>`;
}
function wireTally() { if ($('tClear')) $('tClear').onclick = () => { store.set('voiceroom.tests', []); intro(); }; }
$('testBtn').addEventListener('click', () => { stop(); setSpin(false); intro(); $('test').showModal(); });
$('test').addEventListener('close', () => { run++; hush(); });
$('tClose').addEventListener('click', () => $('test').close());

const resize = new ResizeObserver(draw); resize.observe($('stage'));
changed(); choose('voice'); requestAnimationFrame(frame);
