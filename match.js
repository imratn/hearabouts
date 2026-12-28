// Works out which recording belongs to which line of a script, from whatever clues there are:
// words in the file name, a manifest, the character's name, the order, and how long it lasts.
// No audio or page code here, so all of it can be tested in Node.

export const letters = s => String(s).normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const words = s => String(s).normalize('NFKD').toLowerCase().replace(/[’']/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
export const isAudio = name => /\.(mp3|wav|m4a|aac|ogg|oga|opus|flac|webm|mp4)$/i.test(name) && !/(^|\/)(\._|__MACOSX)/.test(name);
export const natural = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare;
const base = p => p.split('/').pop();
const folder = p => p.split('/').slice(0, -1).join('/');
const FILLER = new Set(['turn', 'turns', 'clip', 'clips', 'line', 'lines', 'take', 'takes', 'part', 'track', 'audio', 'voice', 'dialogue', 'dialog', 'speech', 'final', 'edit', 'edited', 'mix', 'master', 'clean', 'recording', 'rec', 'file', 'scene', 'act', 'chapter', 'mono', 'stereo', 'export', 'copy', 'new', 'i', 'ii', 'iii', 'iv', 'v', 'mp3', 'wav']);

/** Someone called "Torvald Helmer" in the files is "Helmer" in the script. */
export function sameName(a, b) {
  const x = words(a), y = words(b).filter(w => !['mr', 'mrs', 'miss', 'ms', 'dr', 'the'].includes(w)), z = x.filter(w => !['mr', 'mrs', 'miss', 'ms', 'dr', 'the'].includes(w));
  if (!y.length || !z.length) return x.join() === words(b).join();
  const titled = l => l.some(w => ['mrs', 'miss', 'ms'].includes(w)); if (titled(x) !== titled(words(b)) && y.length === 1 && z.length === 1) return false; // Mrs Grey is not Grey
  return z.every(w => y.includes(w)) || y.every(w => z.includes(w));
}

// ---------- Reading manifests ----------
export function parseCsv(text) {
  const rows = [[]]; let cell = '', quoted = false; text = text.replace(/^\uFEFF/, '');
  const sep = (text.split('\n')[0].match(/\t/g) || []).length > 1 ? '\t' : (text.split('\n')[0].match(/;/g) || []).length > (text.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; }
    else if (c === '"' && !cell) quoted = true; else if (c === sep) { rows.at(-1).push(cell); cell = ''; }
    else if (c === '\n') { rows.at(-1).push(cell.replace(/\r$/, '')); cell = ''; rows.push([]); } else cell += c;
  }
  rows.at(-1).push(cell); const head = rows.shift().map(h => h.trim());
  return rows.filter(r => r.length > 1).map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}
/** Every table of records in a CSV or JSON manifest. */
export function tablesIn(name, text) {
  try {
    if (!/\.json$/i.test(name)) return [parseCsv(text)];
    const out = [], look = (v, d) => { if (Array.isArray(v)) { if (v.some(x => x && typeof x === 'object')) out.push(v.filter(x => x && typeof x === 'object')); } else if (v && typeof v === 'object' && d < 4) Object.values(v).forEach(x => look(x, d + 1)); };
    look(JSON.parse(text), 0); return out;
  } catch { return []; }
}
const pick = (row, re, not = /$^/) => { for (const [k, v] of Object.entries(row)) if (re.test(k) && !not.test(k) && typeof v === 'string' && v.trim()) return v.trim(); return ''; };
/** What the manifests say about each file, by file name: { who, text, role }. */
export function readManifests(tables, files) {
  const known = new Map(files.map(f => [base(f).toLowerCase(), f])), out = new Map();
  for (const table of tables) for (const row of table) {
    const cells = Object.entries(row).filter(([, v]) => typeof v === 'string');
    // The first file a row names is what the row is about; a row about someone else's file says nothing here.
    const hit = cells.map(([k, v]) => [k, known.get(base(v.trim()).toLowerCase())]).find(([, f]) => f); if (!hit) continue;
    let text = pick(row, /^(text|line|words|dialogue|dialog|transcript|content|spoken|speech|caption)(_?text)?$/i);
    if (!text) text = pick(row, /(source|original).*(file)?name/i).split('|').map(s => base(s.trim()).replace(/\.[a-z0-9]+$/i, '').replace(/ ?\(\d+\)$/, '')).join(' | ');
    const said = { who: pick(row, /(speaker|character|voice|actor|role).*name|^(speaker|character|who|actor)$/i, /file|label/i), text, role: pick(row, /role|type|kind|category/i) }, was = out.get(hit[1]);
    if (!was || JSON.stringify(said).length > JSON.stringify(was).length) out.set(hit[1], said);
  }
  return out;
}

// ---------- Reading file names ----------
/** Clues held in one file's name and folder. `cast` is the list of character names. */
export function clues(path, cast, fact = {}) {
  const name = base(path).replace(/\.[a-z0-9]+$/i, '').replace(/[ _]?\(\d+\)$/, ''), noNumber = name.replace(/^[\d\s._-]+/, ''), all = words(noNumber), plain = all.filter(w => !FILLER.has(w) && !/^\d+$/.test(w));
  const role = /cue|marker/i.test(fact.role || '') ? 'name' : /direct|stage|scene_desc|action|sfx/i.test(fact.role || '') ? 'direction' : /title|head/i.test(fact.role || '') ? 'heading' : /dialog|spoken|speech|line/i.test(fact.role || '') ? 'speech' : '';
  let who = fact.who ? cast.find(c => letters(c) === letters(fact.who)) || cast.find(c => sameName(fact.who, c)) || '' : '';
  const nameWords = new Set(cast.flatMap(words)), extra = plain.filter(w => !nameWords.has(w)), inName = cast.filter(c => { const n = words(c).filter(w => !['the', 'mr', 'mrs', 'miss', 'dr'].includes(w)); return n.length && n.some(w => plain.includes(w)); });
  // "turn_004_torvald_helmer_clips_040" only names a person; "012__Come_in_here__Torvald" is a line that mentions one.
  const labels = all.some(w => FILLER.has(w)) || /\d/.test(noNumber), onlyName = !extra.length && inName.length > 0;
  let texts = [], label = '';
  if (fact.text) texts = fact.text.split('|').map(s => s.replace(/_/g, ' ').trim()).filter(Boolean);
  else if (!onlyName && !(labels && inName.length && extra.length <= 1) && letters(noNumber).length > 1 && plain.length) { texts = [noNumber.replace(/_/g, ' ').trim()]; const lead = cast.find(c => letters(noNumber).startsWith(letters(c)) && letters(noNumber).length > letters(c).length + 2); if (lead) label = lead; }
  else if (onlyName && !labels) texts = [noNumber.replace(/_/g, ' ')];
  if (!who && (onlyName ? labels : labels && inName.length && extra.length <= 1)) who = inName.sort((a, b) => words(b).filter(w => plain.includes(w)).length - words(a).filter(w => plain.includes(w)).length)[0];
  if (!who && label) who = label;
  if (!who) { const f = folder(path).split('/').pop() || ''; who = cast.find(c => letters(c) === letters(f)) || (words(f).length && words(f).length <= 3 ? cast.find(c => sameName(f, c)) : '') || ''; }
  return { path, who, role, texts, justName: onlyName && !labels && !role, named: inName[0] || '' };
}

// ---------- The script as a run of pieces ----------
/** Splits every line at the directions inside it. Files may hold a whole line, or only a piece. */
export function piecesOf(scenes) {
  const out = []; let n = 0;
  scenes.forEach((scene, s) => scene.script?.lines.forEach((l, i) => {
    const who = scene.tracks.find(t => t.id === l.track)?.name || '', cues = (scene.script.cues || []).filter(c => c.line === l.id && !c.aloud).sort((a, b) => a.at - b.at), id = l.id, common = { scene: s, line: i, id, n: n++, who };
    const directions = list => { const at = new Map(); for (const c of list) at.set(c.at, (at.get(c.at) || '') + letters(c.text)); return at; }; // one recording often covers several sentences
    for (const t of directions(cues.filter(x => !x.at)).values()) out.push({ ...common, kind: 'direction', text: t });
    out.push({ ...common, kind: 'name', text: letters(who) });
    let from = 0, first = true; const add = to => { const t = letters(l.text.slice(from, to)); if (t || first) { out.push({ ...common, kind: 'speech', text: t, first, chars: l.text.length, whole: letters(l.text) }); first = false; } from = to; };
    for (const [at, t] of directions(cues.filter(x => x.at))) { if (at > from) add(Math.min(at, l.text.length)); out.push({ ...common, kind: 'direction', text: t }); }
    if (from < l.text.length || first) add(l.text.length);
  }));
  return out;
}

const PACE = 14; // letters and spaces a second, about how fast lines are read aloud
function fit(f, g) {
  const told = f.role === 'direction' && g.kind === 'speech' && letters(g.who) === 'narrator'; // a direction the narrator reads aloud
  if (f.role && f.role !== 'heading' && f.role !== g.kind && !told) return -9;
  if (f.role === 'heading') return -9;
  let s = 0;
  if (f.who && g.kind !== 'direction' && !told) { if (letters(f.who) === letters(g.who)) s += 1.5; else return -9; }
  if (g.kind === 'speech' && /^recording\d+$/.test(g.whole)) return g.first ? s + 0.8 : -9; // made from recordings alone, so there are no words to compare
  if (f.texts.length) {
    let best = -3;
    for (const [k, t] of f.keys.entries()) {
      if (!t) continue; let v;
      const inPiece = g.text.includes(t), inLine = !inPiece && g.first && f.keys.length > 1 && g.whole.includes(t);
      if (inPiece || inLine) v = t.length < 6 ? (g.text === t ? 3 : g.text.startsWith(t) ? 1.6 : 0.4) : 2.5 + Math.min(t.length, 40) / 10;
      else { // spoken words that differ a little from the script
        const w = f.wordsOf[k]; if (w.length < 3) v = -2.5; else { const hit = w.filter(x => x.length > 2 && g.text.includes(x)).length / w.filter(x => x.length > 2).length || 0; v = hit > 0.6 ? 2.5 * hit : -2.5; }
      }
      best = Math.max(best, v);
    }
    if (f.keys.length > 1) { const share = f.keys.filter(t => t && g.whole?.includes(t)).length / f.keys.length; best = g.first ? best + 2 * share : best - 2; } // a file holding several pieces belongs at the start of its line
    s += best; if (g.kind === 'name') return s > 1 ? 0.6 : -9; // a name read out is never needed, so it must not push a real line aside
  } else {
    if (g.kind !== 'speech' || !g.first) return -9;
    if (f.seconds) s += 0.6 - Math.min(2, Math.abs(Math.log(f.seconds / (g.chars / PACE + 0.5))) * 0.9);
  }
  return s;
}

/**
 * Lines files up with pieces, keeping both in order. Either side may have gaps.
 * `pins` maps a file's path to a line id, or to null for "not used"; the rest is fitted around them.
 * Returns one entry per file: { path, id, kind, sure }, with id null when nothing fits.
 */
export function align(files, pieces, pins = new Map()) {
  const F = files.map(f => ({ ...f, keys: f.texts.map(letters), wordsOf: f.texts.map(words) })), n = F.length, m = pieces.length;
  if (!n || !m) return F.map(f => ({ path: f.path, id: null, kind: '', sure: false }));
  const back = Array.from({ length: n }, () => new Int32Array(m)), used = Array.from({ length: n }, () => new Uint8Array(m));
  // With only numbers to go on, trust the order: one file after another, one line after another.
  const blind = F.filter(f => f.who || f.texts.length).length < n / 2;
  const EACH = blind ? 0.8 : 0.06, FAR = blind ? 12 : 3, IDLE = blind ? 4 : 0.5; // price of each skipped line, of one long jump, and of leaving a file out
  let ends = new Float64Array(m).fill(-1e9), none = 0; // best score with the latest used file on piece j, or with none used yet
  for (let i = 0; i < n; i++) {
    const f = F[i], next = new Float64Array(m), pinned = pins.has(f.path), pin = pins.get(f.path), leave = pinned ? (pin === null ? 0 : 60) : IDLE;
    let near = -1e9, nearFrom = -1, far = -1e9, farFrom = -1;
    for (let j = 0; j < m; j++) {
      const g = pieces[j], score = !pinned ? fit(f, g) : pin === g.id && g.kind === 'speech' && g.first ? 50 : -1e9;
      let v = none - 0.03 * Math.min(60, g.n), b = -1; // a set of files usually starts where the script does
      if (near - EACH * g.n > v) { v = near - EACH * g.n; b = nearFrom; }
      if (far - FAR > v) { v = far - FAR; b = farFrom; }
      const same = ends[j] - (f.texts.length ? 0 : 3); if (same >= v) { v = same; b = j; }
      const placed = score <= -5 ? -1e9 : v + score, idle = ends[j] - leave;
      if (placed > idle) { next[j] = placed; back[i][j] = b; used[i][j] = 1; } else { next[j] = idle; back[i][j] = j; }
      if (ends[j] + EACH * g.n > near) { near = ends[j] + EACH * g.n; nearFrom = j; }
      if (ends[j] > far) { far = ends[j]; farFrom = j; }
    }
    ends = next; none -= leave;
  }
  let j = -1, top = none; for (let k = 0; k < m; k++) if (ends[k] > top) { top = ends[k]; j = k; }
  const out = new Array(n);
  for (let i = n - 1; i >= 0; i--) {
    const f = F[i];
    if (j < 0 || !used[i][j]) { out[i] = { path: f.path, id: null, kind: '', sure: false }; if (j >= 0) j = back[i][j]; continue; }
    const g = pieces[j], solid = f.keys.some(t => t.length > 7 && (g.whole || g.text).includes(t)), ratio = f.seconds ? Math.abs(Math.log(f.seconds / (g.chars / PACE + 0.5))) : 0;
    out[i] = { path: f.path, id: g.id, kind: g.kind, sure: pins.has(f.path) || solid || (!!f.who && !f.texts.length && ratio < 0.7) || (g.kind === 'name') || (f.keys.length > 0 && f.keys[0] === g.text) };
    j = back[i][j];
  }
  return out;
}

/** Matches files to a story. Returns the files used for each line, and those left over. */
export function matchFiles(paths, scenes, { facts = new Map(), seconds = new Map(), pins = new Map() } = {}) {
  const pieces = piecesOf(scenes), cast = [...new Set(pieces.map(p => p.who))], files = paths.slice().sort(natural).map(p => ({ ...clues(p, cast, facts.get(p)), seconds: seconds.get(p) }));
  // "020__NORA" among other clips is somebody reading out her name; in a set named only after people, it is her line.
  if (files.filter(f => f.justName).length > files.length * 0.6) for (const f of files) if (f.justName) { f.who ||= f.named; f.texts = []; f.justName = false; }
  // One folder per character, each numbered from one: the order holds only within a folder.
  const folders = new Map(); for (const f of files) { const k = folder(f.path); if (!folders.has(k)) folders.set(k, []); folders.get(k).push(f); }
  const nums = files.map(f => base(f.path).match(/\d+/)?.[0]).filter(Boolean), clash = new Set(nums).size < nums.length || !nums.length;
  const apart = folders.size > 1 && [...folders.values()].every(l => l[0].who && l.every(f => f.who === l[0].who)) && clash;
  if (!apart) files.sort((a, b) => natural(base(a.path), base(b.path)));
  const placed = apart ? [...folders.values()].flatMap(l => align(l, pieces.filter(p => letters(p.who) === letters(l[0].who)), pins)) : align(files, pieces, pins);
  const lines = new Map(), unused = []; const about = new Map(files.map(f => [f.path, f]));
  for (const r of placed) {
    if (r.id && r.kind === 'speech') { if (!lines.has(r.id)) lines.set(r.id, { files: [], sure: true }); const l = lines.get(r.id); l.files.push(r.path); l.sure &&= r.sure; }
    else unused.push({ path: r.path, why: r.kind === 'direction' || about.get(r.path).role === 'direction' ? 'direction' : r.kind === 'name' || about.get(r.path).role === 'name' ? 'name' : about.get(r.path).role === 'heading' ? 'heading' : '' });
  }
  return { lines, unused, apart };
}

/** Folders that hold audio, busiest first, so people can say which set to use. */
export function audioFolders(paths) {
  const all = new Map(); for (const p of paths) all.set(folder(p), (all.get(folder(p)) || 0) + 1);
  // Folders side by side, one per character, count as one set.
  const parents = new Map(); for (const k of all.keys()) { const up = folder(k); if (k) parents.set(up, [...(parents.get(up) || []), k]); }
  const out = [...all].map(([path, count]) => ({ path, count, paths: paths.filter(p => folder(p) === path) }));
  for (const [up, kids] of parents) if (kids.length > 1 && !all.has(up)) out.push({ path: up, count: kids.reduce((s, k) => s + all.get(k), 0), paths: paths.filter(p => kids.includes(folder(p))), together: kids.length });
  return out.sort((a, b) => b.count - a.count);
}

/** With no script, the recordings themselves say who speaks and in what order. */
export function linesFromFiles(paths, facts = new Map()) {
  const files = paths.slice().sort((a, b) => natural(base(a), base(b)) || natural(a, b)), dirs = new Set(files.map(folder));
  const left = files.map(p => words(base(p).replace(/\.[a-z0-9]+$/i, '')).filter(w => !FILLER.has(w) && !/^\d+$/.test(w)).join(' ')), kinds = new Set(left), named = left.every(x => x && x.split(' ').length <= 3) && kinds.size < files.length && kinds.size <= Math.max(2, files.length / 2);
  const title = s => s.replace(/(^|\s)(\p{L})/gu, (_, a, b) => a + b.toUpperCase());
  return files.map((p, i) => {
    const f = facts.get(p) || {}, dir = folder(p).split('/').pop(); if (/cue|marker/i.test(f.role || '')) return null;
    const who = f.who || (/direct|stage|title|head/i.test(f.role || '') ? 'Narrator' : dirs.size > 1 ? title(dir.replace(/[_-]+/g, ' ')) : named ? title(left[i]) : 'Voice 1');
    const words2 = f.text || (named ? `Recording ${i + 1}` : base(p).replace(/\.[a-z0-9]+$/i, '').replace(/^[\d\s._-]+/, '').replace(/_+/g, ' ').trim() || `Recording ${i + 1}`);
    return { path: p, who, text: words2.replace(/_+/g, ' ').replace(/ \| /g, ' ') };
  }).filter(Boolean);
}
