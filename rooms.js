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

const seen = new WeakMap();
/** Everything worked out from a room's outline, remembered until it changes. */
export function geo(room) {
  const { w, d, open } = room, shape = open ? null : room.shape || null, old = seen.get(room); if (old && old.w === w && old.d === d && old.shape === shape) return old;
  const c = shape ? shape.map(([u, v]) => [u * w, v * d]) : [[0, 0], [w, 0], [w, d], [0, d]], n = c.length;
  const walls = c.map((a, i) => { const b = c[(i + 1) % n], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || EPS; return { a, b, len, t: [(b[0] - a[0]) / len, (b[1] - a[1]) / len], n: [-(b[1] - a[1]) / len, (b[0] - a[0]) / len] }; });
  const turns = c.flatMap((p, i) => { const q = walls[(i + n - 1) % n], r = walls[i]; if (cross(q.a, p, r.b) >= -EPS) return []; const m = [q.n[0] + r.n[0], q.n[1] + r.n[1]], l = Math.hypot(...m) || 1; return [{ p, m: [m[0] / l, m[1] / l] }]; }); // corners that jut into the room
  const g = { w, d, shape, corners: c, walls, turns, area: areaOf(c), around: walls.reduce((s, x) => s + x.len, 0) }; seen.set(room, g); return g;
}
export const outline = room => geo(room).corners;
export const wallsOf = room => geo(room).walls;
export function inside(room, x, y) { let r = false; for (const { a, b } of geo(room).walls) if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) r = !r; return r; }
const nearest = (s, x, y) => { const u = Math.min(s.len, Math.max(0, (x - s.a[0]) * s.t[0] + (y - s.a[1]) * s.t[1])); return [s.a[0] + s.t[0] * u, s.a[1] + s.t[1] * u]; };
const gapAt = (g, x, y) => g.walls.reduce((m, s) => { const [p, q] = nearest(s, x, y); return Math.min(m, Math.hypot(p - x, q - y)); }, Infinity);
/** The nearest spot inside the room, at least `gap` from every wall. */
export function keepIn(room, p, gap = 0.2) {
  const g = geo(room), cl = (v, m) => Math.min(m - gap, Math.max(gap, v)); if (!g.shape) return { x: cl(p.x, g.w), y: cl(p.y, g.d) };
  if (inside(room, p.x, p.y) && gapAt(g, p.x, p.y) >= gap - 1e-6) return { x: p.x, y: p.y };
  let best = null, far = Infinity; const lift = gap + 1e-4;
  const offer = (x, y) => { const d = Math.hypot(x - p.x, y - p.y); if (d < far && inside(room, x, y) && gapAt(g, x, y) >= gap - 1e-6) { far = d; best = { x, y }; } };
  for (const s of g.walls) { const u = (p.x - s.a[0]) * s.t[0] + (p.y - s.a[1]) * s.t[1]; for (let k = -1; k <= 8; k++) { const v = k < 0 ? Math.min(s.len, Math.max(0, u)) : (s.len * k) / 8; offer(s.a[0] + s.t[0] * v + s.n[0] * lift, s.a[1] + s.t[1] * v + s.n[1] * lift); } }
  for (const { p: c, m } of g.turns) offer(c[0] + m[0] * lift, c[1] + m[1] * lift);
  if (!best) for (let i = 1; i < 12; i++) for (let j = 1; j < 12; j++) offer((g.w * i) / 12, (g.d * j) / 12); // squeezed into a sharp corner
  return best || { x: g.w / 2, y: g.d / 2 };
}
/** Whether two spots in the room can see each other. */
export function clear(room, a, b) {
  const g = geo(room); if (!g.turns.length) return true; const p = [a.x, a.y], q = [b.x, b.y];
  for (const s of g.walls) if (crosses(p, q, s.a, s.b)) return false;
  return inside(room, (a.x + b.x) / 2, (a.y + b.y) / 2);
}
/** The shortest way from a to b without going through a wall: the spots to pass, a and b included. */
export function route(room, a, b, gap = 0.001) {
  const g = geo(room); if (!g.turns.length || clear(room, a, b)) return [a, b];
  const at = [a, ...g.turns.map(({ p, m }) => ({ x: p[0] + m[0] * gap, y: p[1] + m[1] * gap })), b], n = at.length, cost = Array(n).fill(Infinity), from = Array(n).fill(-1), done = Array(n).fill(false); cost[0] = 0;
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
