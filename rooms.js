// The shape of a room: walls seen from above, a stage, and rows of seats.
// Corners run anticlockwise. A shape, stage and seating are kept as shares (0 to 1) of the room's
// width and depth, so they stretch with it. Treat them as fixed values: replace them, don't edit them.

const EPS = 1e-9;
export const SHAPES = {
  box: { name: 'Box', shape: null },
  ell: { name: 'L-shape', shape: [[0, 0], [1, 0], [1, 0.5], [0.45, 0.5], [0.45, 1], [0, 1]] },
  tee: { name: 'T-shape', shape: [[0.3, 0], [0.7, 0], [0.7, 0.5], [1, 0.5], [1, 1], [0, 1], [0, 0.5], [0.3, 0.5]] },
  cut: { name: 'Cut corners', shape: [[0.25, 0], [0.75, 0], [1, 0.25], [1, 0.75], [0.75, 1], [0.25, 1], [0, 0.75], [0, 0.25]] },
  fan: { name: 'Fan', shape: [[0.06, 0.08], [0.28, 0], [0.72, 0], [0.94, 0.08], [1, 0.16], [0.76, 1], [0.24, 1], [0, 0.16]] },
  round: { name: 'Round', shape: Array.from({ length: 12 }, (_, i) => { const a = ((i + 0.5) / 12) * 2 * Math.PI; return [0.5 + Math.cos(a) * 0.5 / Math.cos(Math.PI / 12), 0.5 + Math.sin(a) * 0.5 / Math.cos(Math.PI / 12)].map(v => Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000); }) },
};
const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const areaOf = c => c.reduce((n, p, i) => { const q = c[(i + 1) % c.length]; return n + (p[0] * q[1] - q[0] * p[1]) / 2; }, 0);
const crosses = (a, b, c, d) => cross(a, b, c) * cross(a, b, d) < -EPS && cross(c, d, a) * cross(c, d, b) < -EPS;
/** A usable shape from anything: anticlockwise, at most 16 corners, no crossed walls. Otherwise null. */
export function goodShape(s) {
  if (!Array.isArray(s) || s.length < 3 || s.length > 16) return null;
  let c = s.map(p => [0, 1].map(k => Math.min(1, Math.max(0, Number(p?.[k]))))); if (c.flat().some(v => !Number.isFinite(v))) return null;
  const area = areaOf(c); if (Math.abs(area) < 0.04) return null; if (area < 0) c = c.reverse();
  for (let i = 0; i < c.length; i++) { const a = c[i], b = c[(i + 1) % c.length]; if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.02) return null; for (let j = i + 2; j < c.length; j++) if ((j + 1) % c.length !== i && crosses(a, b, c[j], c[(j + 1) % c.length])) return null; }
  return c;
}

/** The most rooms one space can be divided into. */
export const MAX_ROOMS = 8;
const within2 = (poly, x, y) => { let r = false; for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) r = !r; } return r; };
/**
 * Cuts a floor into rooms. Each dividing wall runs through a point at an angle until it meets a wall on both sides,
 * so it can never leave a gap, and has one door. Wall i makes room i + 1. Room 0 is what is left of the first.
 */
function divide(corners, w, d, splits) {
  const cells = [{ k: 0, poly: corners, tags: corners.map(() => -1) }], chords = [];
  (splits || []).slice(0, MAX_ROOMS - 1).forEach((s, i) => {
    const x = s.x * w, y = s.y * d, r = (s.a * Math.PI) / 180, dx = Math.cos(r), dy = Math.sin(r), at = cells.findIndex(c => within2(c.poly, x, y)); if (at < 0) return; const { poly, tags, k } = cells[at], n = poly.length; let lo = null, hi = null;
    poly.forEach((a, m) => { const b = poly[(m + 1) % n], ex = b[0] - a[0], ey = b[1] - a[1], q = dx * ey - dy * ex; if (Math.abs(q) < 1e-9) return; const t = ((a[0] - x) * ey - (a[1] - y) * ex) / q, u = ((a[0] - x) * dy - (a[1] - y) * dx) / q; if (u < 0 || u >= 1) return; if (t < 0 && (!lo || t > lo.t)) lo = { t, m }; if (t >= 0 && (!hi || t < hi.t)) hi = { t, m }; });
    if (!lo || !hi || lo.m === hi.m) return; const A = [x + dx * lo.t, y + dy * lo.t], B = [x + dx * hi.t, y + dy * hi.t], walk = (from, to) => { const v = [], g = []; for (let j = from; ; j = (j + 1) % n) { g.push(tags[j]); if (j === to) break; v.push(poly[(j + 1) % n]); } return [v, g]; };
    const side = (P, Q, from, to) => { const [v, g] = walk(from, to); let pts = [P, Q, ...v], tg = [i, ...g]; const keep = pts.map((p, j) => { const q = pts[(j + 1) % pts.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6; }); tg = tg.filter((_, j) => keep[j]); pts = pts.filter((_, j) => keep[j]); return { poly: pts, tags: tg }; };
    const left = side(A, B, hi.m, lo.m), right = side(B, A, lo.m, hi.m); if (areaOf(left.poly) < 0.8 || areaOf(right.poly) < 0.8) return;
    const len = hi.t - lo.t, wide = Math.min(s.wide, len - 0.2); if (wide < 0.4) return; const c = wide / 2 + 0.1 + (len - wide - 0.2) * s.at, on = v => [A[0] + dx * v, A[1] + dy * v];
    chords.push({ i, a: A, b: B, len, t: [dx, dy], n: [-dy, dx], p: on(c - wide / 2), q: on(c + wide / 2), c: on(c), wide, open: s.open });
    cells.splice(at, 1, { ...left, k }, { ...right, k: i + 1 });
  });
  return { cells: cells.sort((a, b) => a.k - b.k), chords };
}

const seen = new WeakMap();
/** Everything worked out from a room's outline, remembered until it changes. */
export function geo(room) {
  const { w, d, open } = room, shape = open ? null : room.shape || null, splits = open || !room.splits?.length ? null : room.splits, old = seen.get(room); if (old && old.w === w && old.d === d && old.shape === shape && old.splits === splits) return old;
  const c = shape ? shape.map(([u, v]) => [u * w, v * d]) : [[0, 0], [w, 0], [w, d], [0, d]], n = c.length;
  const walls = c.map((a, i) => { const b = c[(i + 1) % n], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || EPS; return { a, b, len, t: [(b[0] - a[0]) / len, (b[1] - a[1]) / len], n: [-(b[1] - a[1]) / len, (b[0] - a[0]) / len] }; });
  const turns = c.flatMap((p, i) => { const q = walls[(i + n - 1) % n], r = walls[i]; if (cross(q.a, p, r.b) >= -EPS) return []; const m = [q.n[0] + r.n[0], q.n[1] + r.n[1]], l = Math.hypot(...m) || 1; return [{ p, m: [m[0] / l, m[1] / l] }]; }); // corners that jut into the room
  const { cells, chords } = divide(c, w, d, splits), wall = (a, b) => { const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || EPS, t2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len]; return { a, b, len, t: t2, n: [-t2[1], t2[0]], inner: true }; };
  const solid = chords.flatMap(h => [wall(h.a, h.p), wall(h.q, h.b)]).filter(s => s.len > 0.02), inner = solid.flatMap(s => [s, wall(s.b, s.a)]);
  for (const cell of cells) { cell.area = areaOf(cell.poly); cell.around = cell.poly.reduce((s, p, i) => { const q = cell.poly[(i + 1) % cell.poly.length]; return s + Math.hypot(q[0] - p[0], q[1] - p[1]); }, 0); cell.mid = middle(cell.poly); }
  for (const h of chords) { const near = s => { const p = [h.c[0] + h.n[0] * s, h.c[1] + h.n[1] * s]; return cells.find(q => within2(q.poly, ...p))?.k ?? 0; }; h.sides = [near(0.1), near(-0.1)]; }
  const g = { w, d, shape, splits, plain: !shape && !splits, cells, chords, solid, inner, corners: c, walls, turns, area: areaOf(c), around: walls.reduce((s, x) => s + x.len, 0) }; seen.set(room, g); return g;
}
export const outline = room => geo(room).corners;
export const wallsOf = room => geo(room).walls;
export function inside(room, x, y) { let r = false; for (const { a, b } of geo(room).walls) if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) r = !r; return r; }
/** A point well inside a polygon, for names and for sending people there. */
function middle(poly) { const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0; let best = poly[0], far = -1; for (let i = 1; i < 14; i++) for (let j = 1; j < 14; j++) { const x = x0 + (w * i) / 14, y = y0 + (h * j) / 14; if (!within2(poly, x, y)) continue; let m = Infinity; poly.forEach((a, k) => { const b = poly[(k + 1) % poly.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || EPS, u = Math.min(1, Math.max(0, ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) / l / l)); m = Math.min(m, Math.hypot(a[0] + (b[0] - a[0]) * u - x, a[1] + (b[1] - a[1]) * u - y)); }); if (m > far + 1e-6) { far = m; best = [x, y]; } } return best; }
/** The rooms a space is divided into: { k, poly, tags, area, mid }, where k picks its settings. */
export const cellsOf = room => geo(room).cells;
/** Which room a spot is in. */
export function cellAt(room, x, y) { const { cells } = geo(room); if (cells.length < 2) return 0; return cells.find(c => within2(c.poly, x, y))?.k ?? cells.reduce((a, c) => (Math.hypot(c.mid[0] - x, c.mid[1] - y) < Math.hypot(a.mid[0] - x, a.mid[1] - y) ? c : a)).k; }
/** The settings of one of the rooms: its name and what it is made of. */
export function settingsOf(room, k) { const s = k ? room.splits?.[k - 1] || room : room; return { name: (k ? s.name : room.label) || `Room ${k + 1}`, walls: s.walls, floor: s.floor, ceiling: s.ceiling, furnish: s.furnish }; }
/** How much each room counts as holding a spot, as shares of 1. Only in a doorway is it more than one room. */
export function sharesAt(room, x, y) {
  const g = geo(room), out = Array(MAX_ROOMS).fill(0), k = cellAt(room, x, y); out[k] = 1; if (g.cells.length < 2) return out;
  for (const h of g.chords) { const off = (x - h.c[0]) * h.n[0] + (y - h.c[1]) * h.n[1], along = (x - h.c[0]) * h.t[0] + (y - h.c[1]) * h.t[1]; if (Math.abs(off) < 0.6 && Math.abs(along) < h.wide / 2) { const u = ease(0.5 + off / 1.2); out.fill(0); out[h.sides[0]] += u; out[h.sides[1]] += 1 - u; break; } }
  return out;
}
/** Doors that a straight line passes through. */
export const doorsOn = (room, a, b) => geo(room).chords.filter(h => crosses([a.x, a.y], [b.x, b.y], h.p, h.q));
/** Dividing walls that a straight line passes through, or null if it would leave the building. */
export function wallsBetween(room, a, b) { const g = geo(room), p = [a.x, a.y], q = [b.x, b.y]; if (g.turns.length && (g.walls.some(s => crosses(p, q, s.a, s.b)) || !inside(room, (a.x + b.x) / 2, (a.y + b.y) / 2))) return null; return g.solid.filter(s => crosses(p, q, s.a, s.b)).length; }
const nearest = (s, x, y) => { const u = Math.min(s.len, Math.max(0, (x - s.a[0]) * s.t[0] + (y - s.a[1]) * s.t[1])); return [s.a[0] + s.t[0] * u, s.a[1] + s.t[1] * u]; };
const gapAt = (g, x, y) => [...g.walls, ...g.solid].reduce((m, s) => { const [p, q] = nearest(s, x, y); return Math.min(m, Math.hypot(p - x, q - y)); }, Infinity);
/** The nearest spot inside the room, at least `gap` from every wall. */
export function keepIn(room, p, gap = 0.2) {
  const g = geo(room), cl = (v, m) => Math.min(m - gap, Math.max(gap, v)); if (g.plain) return { x: cl(p.x, g.w), y: cl(p.y, g.d) };
  if (inside(room, p.x, p.y) && gapAt(g, p.x, p.y) >= gap - 1e-6) return { x: p.x, y: p.y };
  let best = null, far = Infinity; const lift = gap + 1e-4;
  const offer = (x, y) => { const d = Math.hypot(x - p.x, y - p.y); if (d < far && inside(room, x, y) && gapAt(g, x, y) >= gap - 1e-6) { far = d; best = { x, y }; } };
  for (const s of [...g.walls, ...g.inner]) { const u = (p.x - s.a[0]) * s.t[0] + (p.y - s.a[1]) * s.t[1]; for (let k = -1; k <= 8; k++) { const v = k < 0 ? Math.min(s.len, Math.max(0, u)) : (s.len * k) / 8; offer(s.a[0] + s.t[0] * v + s.n[0] * lift, s.a[1] + s.t[1] * v + s.n[1] * lift); } }
  for (const { p: c, m } of g.turns) offer(c[0] + m[0] * lift, c[1] + m[1] * lift);
  if (!best) for (let i = 1; i < 12; i++) for (let j = 1; j < 12; j++) offer((g.w * i) / 12, (g.d * j) / 12); // squeezed into a sharp corner
  return best || { x: g.w / 2, y: g.d / 2 };
}
/** Whether two spots in the room can see each other. */
export function clear(room, a, b) {
  const g = geo(room); if (!g.turns.length && !g.solid.length) return true; const p = [a.x, a.y], q = [b.x, b.y];
  for (const s of g.solid) if (crosses(p, q, s.a, s.b)) return false; if (!g.turns.length) return true;
  for (const s of g.walls) if (crosses(p, q, s.a, s.b)) return false;
  return inside(room, (a.x + b.x) / 2, (a.y + b.y) / 2);
}
/** The shortest way from a to b without going through a wall: the spots to pass, a and b included. */
export function route(room, a, b, gap = 0.001) {
  const g = geo(room); if ((!g.turns.length && !g.solid.length) || clear(room, a, b)) return [a, b];
  // Sound hugs the edges of a doorway. People walk through the middle.
  const spot = (h, along, off) => ({ x: h.c[0] + h.t[0] * along + h.n[0] * off, y: h.c[1] + h.t[1] * along + h.n[1] * off }), doors = g.chords.flatMap(h => (gap < 0.1 ? [-1, 1].flatMap(s => [-0.01, 0.01].map(o => spot(h, s * (h.wide / 2 - 0.02), o))) : [spot(h, 0, -0.4), spot(h, 0, 0.4)]));
  const at = [a, ...g.turns.map(({ p, m }) => ({ x: p[0] + m[0] * gap, y: p[1] + m[1] * gap })), ...doors, b], n = at.length, cost = Array(n).fill(Infinity), from = Array(n).fill(-1), done = Array(n).fill(false); cost[0] = 0;
  for (;;) {
    let i = -1; for (let k = 0; k < n; k++) if (!done[k] && cost[k] < Infinity && (i < 0 || cost[k] < cost[i])) i = k;
    if (i < 0) return [a, b]; if (i === n - 1) break; done[i] = true;
    for (let k = 1; k < n; k++) { if (done[k]) continue; const l = cost[i] + Math.hypot(at[i].x - at[k].x, at[i].y - at[k].y); if (l < cost[k] && clear(room, at[i], at[k])) { cost[k] = l; from[k] = i; } }
  }
  const way = []; for (let k = n - 1; k >= 0; k = from[k]) way.unshift(at[k]); return way;
}

// ---------- Stage and seats ----------
const ROW = 0.95, SEAT = 0.56, ease = v => { const u = Math.min(1, Math.max(0, v)); return u * u * (3 - 2 * u); };
/** A share of the floor as metres: { x, y, w, d }. */
export const patch = (room, s) => ({ x: s.x * room.w, y: s.y * room.d, w: s.w * room.w, d: s.d * room.d });
/** Which way the seats look: straight at the stage if there is one, otherwise up the plan. In degrees. */
export function seatsFace(room) {
  if (!room.seats || !room.stage) return 0; const a = patch(room, room.seats), b = patch(room, room.stage), dx = b.x + b.w / 2 - a.x - a.w / 2, dy = b.y + b.d / 2 - a.y - a.d / 2;
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 90 : 270) : dy >= 0 ? 0 : 180;
}
/** How far back in the seating a spot is, in metres from the front edge. Negative or too deep means outside. */
const back = (a, f, x, y) => (f === 0 ? a.y + a.d - y : f === 180 ? y - a.y : f === 90 ? a.x + a.w - x : x - a.x);
const within = (a, x, y, m = 0) => x >= a.x - m && x <= a.x + a.w + m && y >= a.y - m && y <= a.y + a.d + m;
/** Height of the floor at a spot: up on the stage, or on the step of a row of seats. Edges are eased, like a step taken. */
export function groundAt(room, x, y) {
  let z = 0; if (room.open) return 0;
  if (room.seats?.rise) { const a = patch(room, room.seats); if (within(a, x, y)) { const k = Math.max(0, back(a, seatsFace(room), x, y) / ROW), row = Math.floor(k); z = (row - 1 + ease((k - row) * 5)) * room.seats.rise; z = Math.max(0, z); } }
  if (room.stage) { const a = patch(room, room.stage); if (within(a, x, y)) z = Math.max(z, room.stage.h * ease(Math.min(x - a.x, a.x + a.w - x, y - a.y, a.y + a.d - y) / 0.3 + (x - a.x < 0.3 || a.x + a.w - x < 0.3 || y - a.y < 0.3 || a.y + a.d - y < 0.3 ? 0.2 : 0))); }
  return z;
}
const lists = new WeakMap();
/** Every seat: { x, y, z (floor), f, row, n }. Rows count from the front. */
export function seatsOf(room) {
  if (!room.seats || room.open) return []; const key = [room.w, room.d, room.shape, room.stage, room.seats], old = lists.get(room.seats); if (old && old.key.every((k, i) => k === key[i])) return old.list;
  const a = patch(room, room.seats), f = seatsFace(room), side = f % 180 === 0, wide = side ? a.w : a.d, deep = side ? a.d : a.w, rows = Math.min(60, Math.floor(deep / ROW + 0.001)), across = Math.min(80, Math.floor(wide / SEAT + 0.001)), list = [], st = room.stage && patch(room, room.stage), g = geo(room);
  for (let r = 0; r < rows; r++) { let n = 0; for (let k = 0; k < across; k++) {
    const b = (r + 0.55) * ROW, s = wide / 2 + (k - (across - 1) / 2 + (r % 2 ? 0.25 : -0.25)) * SEAT, // every other row looks between the heads in front
      x = side ? a.x + s : f === 90 ? a.x + a.w - b : a.x + b, y = side ? (f === 0 ? a.y + a.d - b : a.y + b) : a.y + s;
    if ((st && within(st, x, y, 0.4)) || !inside(room, x, y) || gapAt(g, x, y) < 0.3) continue; list.push({ x, y, z: r * room.seats.rise, f, row: r + 1, n: ++n });
  } }
  lists.set(room.seats, { key, list }); return list;
}
export const steps = room => { if (!room.seats?.rise || room.open) return []; const a = patch(room, room.seats), f = seatsFace(room), side = f % 180 === 0, rows = Math.floor((side ? a.d : a.w) / ROW + 0.001); return Array.from({ length: Math.min(60, rows) }, (_, r) => { const from = r * ROW, len = r === Math.min(60, rows) - 1 ? (side ? a.d : a.w) - from : ROW; return { h: r * room.seats.rise, x: side ? a.x : f === 90 ? a.x + a.w - from - len : a.x + from, y: side ? (f === 0 ? a.y + a.d - from - len : a.y + from) : a.y, w: side ? a.w : len, d: side ? len : a.d }; }).filter(s => s.h > 0); };

// ---------- Doors that move ----------
/** Seconds a door takes to swing. */
export const SWING = 0.7;
/** How far open a door is at time t. `moves` are { t, open }, in order; before the first it is as `open` says. */
export function doorAt(split, t) {
  let from = split.open, to = from, t0 = -Infinity; const at = x => (t0 === -Infinity ? to : from + (to - from) * ease((x - t0) / SWING));
  for (const k of split.moves || []) { if (k.t > t) break; from = at(k.t); to = k.open; t0 = k.t; } return at(t);
}
/** What a door is, or is on its way to, at time t. */
export const doorGoal = (split, t) => (split.moves || []).reduce((v, k) => (k.t <= t ? k.open : v), split.open);
const later = new WeakMap(), alike = (a, b) => { const k = Object.keys(a); return k.length === Object.keys(b).length && k.every(q => a[q] === b[q]); };
const withDoors = (room, opens, key) => { let m = later.get(room); if (!m || !alike(m.was, room)) later.set(room, (m = { was: { ...room }, at: new Map() })); if (!m.at.has(key)) { if (m.at.size > 300) m.at.clear(); m.at.set(key, { ...room, splits: room.splits.map((s, i) => ({ ...s, open: opens[i], moves: undefined })) }); } return m.at.get(key); };
const still = room => room.open || !room.splits?.some(s => s.moves?.length);
/** The room as it is at time t, with its doors where they are then. */
export function roomAt(room, t) { if (still(room)) return room; const o = room.splits.map(s => Math.round(doorAt(s, t) * 50) / 50); return withDoors(room, o, o.join()); }
/** The room to work out the length of its echo from: one steady value while doors come and go. */
export function restRoom(room) { if (still(room)) return room; const o = room.splits.map(s => { const l = [s.open, ...(s.moves || []).map(k => k.open)]; return l.reduce((x, y) => x + y, 0) / l.length; }); return withDoors(room, o, `rest${o.join()}`); }
/** Whether any door moves between two times. */
export const doorsMove = (room, from, to) => !still(room) && room.splits.some(s => s.moves?.some(k => k.t < to && k.t + SWING > from));
/** Opens or shuts door i at time t. */
export function moveDoor(room, i, t, open) { const s = room.splits[i], moves = [...(s.moves || []).filter(k => Math.abs(k.t - t) > 0.05), { t: Math.max(0, t), open }].sort((x, y) => x.t - y.t); return { ...room, splits: room.splits.map((q, k) => (k === i ? { ...q, moves } : q)) }; }
const said = new WeakMap();
/** Doors as things that make a sound: { id, i, x, y, z, clips }, one clip for each time the door moves. */
export function doorVoices(room) {
  if (still(room)) return []; const old = said.get(room.splits); if (old && old.w === room.w && old.d === room.d && old.shape === room.shape) return old.list;
  const list = geo(room).chords.flatMap(c => { const s = room.splits[c.i]; if (!s.moves?.length || s.quiet) return []; let was = s.open; const clips = s.moves.flatMap((k, n) => { const kind = k.open < was - 0.02 ? (k.open < 0.03 ? 'shut' : 'creak') : k.open > was + 0.02 ? (was < 0.03 ? 'open' : 'creak') : null; was = k.open; return kind ? [{ id: `door:${c.i}:${n}`, sound: `door:${kind}`, start: k.t, in: 0, out: 1.3, gain: 1, fadeIn: 0, fadeOut: 0.05 }] : []; }); return [{ id: `door:${c.i}`, i: c.i, x: c.c[0], y: c.c[1], z: 1, f: 0, keys: [], gain: 0.7, clips }]; });
  said.set(room.splits, { w: room.w, d: room.d, shape: room.shape, list }); return list;
}
