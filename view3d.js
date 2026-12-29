// A small WebGL2 view of a scene: a room, people, and the sound's paths. No libraries.
// Metres throughout, as in the engine: x right, y up the plan, z height.

import { geo, patch, seatsOf, settingsOf, steps, wallsOf } from './rooms.js';

// ---------- Vectors and matrices (column-major, z up) ----------
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = a => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const mul = (a, b) => { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
const perspective = (fov, aspect, near, far) => { const f = 1 / Math.tan(fov / 2); return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0]; };
const lookAt = (eye, to, up = [0, 0, 1]) => { const z = unit(sub(eye, to)), x = unit(cross(up, z)), y = cross(z, x); return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]; };
const place = (p, s, turn = 0) => { const c = Math.cos(turn), n = Math.sin(turn); return [c * s[0], n * s[0], 0, 0, -n * s[1], c * s[1], 0, 0, 0, 0, s[2], 0, p[0], p[1], p[2], 1]; };
/** A unit upright cylinder stretched from a to b. */
const between = (a, b, r) => { const d = sub(b, a), l = Math.hypot(...d) || 1e-6, z = [d[0] / l, d[1] / l, d[2] / l], x = unit(cross(Math.abs(z[2]) > 0.95 ? [1, 0, 0] : [0, 0, 1], z)), y = cross(z, x); return [x[0] * r, x[1] * r, x[2] * r, 0, y[0] * r, y[1] * r, y[2] * r, 0, d[0], d[1], d[2], 0, a[0], a[1], a[2], 1]; };
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);

/**
 * Where the eye is and what it sees. `cam` is { yaw, pitch, zoom, look, at } round the room, or a seat.
 * `pad` is how much of each side is covered by panels, as a share of the window: the room is centred in what is left.
 */
export function eyeFor(room, cam, seat, aspect, pad = { l: 0, r: 0, t: 0, b: 0 }) {
  if (seat) {
    const f = (seat.f * Math.PI) / 180, p = (cam.look * Math.PI) / 180, dir = [Math.sin(f) * Math.cos(p), Math.cos(f) * Math.cos(p), Math.sin(p)], eye = [seat.x, seat.y, seat.z], fov = Math.min(1.4, Math.max(0.9, 2 * Math.atan(Math.tan(0.8) / aspect)));
    const vp = mul(perspective(fov, aspect, 0.05, 400), lookAt(eye, [eye[0] + dir[0], eye[1] + dir[1], eye[2] + dir[2]])); for (let c = 0; c < 4; c++) { vp[c * 4] += (pad.l - pad.r) * vp[c * 4 + 3]; vp[c * 4 + 1] += (pad.b - pad.t) * vp[c * 4 + 3]; }
    return { eye, fov, vp };
  }
  const fov = 0.6, tall = room.open ? 2 : room.h, [ox, oy] = cam.at || [0, 0], mid = [room.w / 2, room.d / 2, tall * 0.35], dir = [-Math.sin(cam.yaw) * Math.cos(cam.pitch), -Math.cos(cam.yaw) * Math.cos(cam.pitch), Math.sin(cam.pitch)];
  // Step back until the room fits, then centre what is seen of it (a shift of the lens, so nothing leans).
  const free = [Math.max(0.2, 1 - pad.l - pad.r), Math.max(0.2, 1 - pad.t - pad.b)], corners = wallsOf(room).flatMap(({ a }) => [[...a, 0], [...a, tall]]);
  const look = (far, x = 0, y = 0) => { const to = [mid[0] + x, mid[1] + y, mid[2]], eye = to.map((m, i) => m + dir[i] * far); eye[2] = Math.max(0.3, eye[2]); return [eye, mul(perspective(fov, aspect, 0.1, 1000), lookAt(eye, to))]; };
  const spread = vp => { const q = corners.map(c => toClip(vp, c)); return q.some(c => c[3] < 0.1) ? null : [0, 1].map(k => { const n = q.map(c => c[k] / c[3]), lo = Math.min(...n), hi = Math.max(...n); return [(lo + hi) / 2, (hi - lo) / 2]; }); };
  let far = 1.5, s = null; for (let k = 0; k < 160; k++, far *= 1.04) { s = spread(look(far)[1]); if (s && s[0][1] < 0.95 * free[0] && s[1][1] < 0.92 * free[1]) break; }
  far /= cam.zoom; const [eye, vp] = look(far, ox, oy); if (s) { s[0][0] -= pad.l - pad.r; s[1][0] -= pad.b - pad.t; for (let c = 0; c < 4; c++) for (const k of [0, 1]) vp[c * 4 + k] -= s[k][0] * vp[c * 4 + 3]; }
  return { eye, fov, far, vp };
}
const toClip = (m, p) => [0, 1, 2, 3].map(r => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]);
/** Room point to pixels: { x, y, behind, depth }. */
export function toScreen(vp, p, W, H) { const q = toClip(vp, p), w = q[3]; return { x: ((q[0] / w + 1) / 2) * W, y: ((1 - q[1] / w) / 2) * H, behind: w < 0.05, depth: w }; }
/** The direction a pixel looks in, as a ray from the eye. */
export function rayFrom(vp, eye, x, y, W, H) {
  const u = (x / W) * 2 - 1, v = 1 - (y / H) * 2, row = r => [vp[r], vp[4 + r], vp[8 + r]], a = sub(row(0), row(3).map(k => k * u)), b = sub(row(1), row(3).map(k => k * v)), d = unit(cross(a, b)); // on both planes u and v
  return dot(d, row(3)) > 0 ? d : d.map(k => -k);
}
/** Where a pixel meets the level surface at height z, or null if it looks above it. */
export function onLevel(eye, dir, z) { const t = (z - eye[2]) / dir[2]; return Number.isFinite(t) && t > 0 && t < 400 ? { x: eye[0] + dir[0] * t, y: eye[1] + dir[1] * t } : null; }

// ---------- Shapes ----------
function lathe(profile, n = 24) { // [radius, height] pairs, bottom to top
  const v = [], idx = [];
  profile.forEach(([r, z], i) => { const a = profile[Math.max(0, i - 1)], b = profile[Math.min(profile.length - 1, i + 1)], nz = -(b[0] - a[0]), nr = b[1] - a[1], l = Math.hypot(nz, nr) || 1; for (let k = 0; k <= n; k++) { const t = (k / n) * Math.PI * 2, c = Math.cos(t), s = Math.sin(t); v.push(c * r, s * r, z, (c * nr) / l, (s * nr) / l, nz / l); } });
  for (let i = 0; i < profile.length - 1; i++) for (let k = 0; k < n; k++) { const a = i * (n + 1) + k, b = a + n + 1; idx.push(a, a + 1, b, a + 1, b + 1, b); }
  return [v, idx];
}
const SHAPES = {
  tube: lathe([[1, 0], [1, 1]], 10),
  drum: lathe([[0, 0], [0.0001, 0], [1, 0], [1, 0.0001], [1, 0.9999], [1, 1], [0.0001, 1], [0, 1]], 28),
  ball: lathe(Array.from({ length: 15 }, (_, i) => { const a = (i / 14) * Math.PI - Math.PI / 2; return [Math.cos(a), Math.sin(a)]; }), 24),
  cone: lathe([[1, 0], [0.0001, 1]], 16),
  body: lathe([[0, 0], [0.17, 0], [0.185, 0.03], [0.16, 0.12], [0.135, 0.4], [0.17, 0.68], [0.185, 0.8], [0.15, 0.9], [0.06, 0.95], [0.05, 1]], 24),
  band: (() => { const v = [], idx = [], n = 20, m = 8; for (let i = 0; i <= n; i++) for (let k = 0; k <= m; k++) { const a = (i / n) * Math.PI, b = (k / m) * Math.PI * 2, c = [Math.cos(a), 0, Math.sin(a)], q = [c[0] * Math.cos(b), Math.sin(b), c[2] * Math.cos(b)]; v.push(c[0] + q[0] * 0.12, q[1] * 0.2, c[2] + q[2] * 0.12, ...q); if (i < n && k < m) { const s = i * (m + 1) + k; idx.push(s, s + m + 1, s + 1, s + 1, s + m + 1, s + m + 2); } } return [v, idx]; })(),
  quad: [[0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 1, 0, 0, 0, 1, 0, 1, 0, 0, 0, 1], [0, 1, 2, 0, 2, 3]],
  cube: (() => { const v = [], idx = []; [[0, 1, 2], [1, 2, 0], [2, 0, 1]].forEach(([a, b, c]) => { for (const s of [0, 1]) { const o = v.length / 6, nn = [0, 0, 0]; nn[a] = s ? 1 : -1; for (const [p, q] of [[0, 0], [1, 0], [1, 1], [0, 1]]) { const w = [0, 0, 0]; w[a] = s; w[b] = p; w[c] = q; v.push(...w, ...nn); } idx.push(...(s ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]).map(k => k + o)); } }); return [v, idx]; })(),
};
const SPOT = lathe(Array.from({ length: 7 }, (_, i) => { const a = (i / 6) * Math.PI - Math.PI / 2; return [Math.cos(a), Math.sin(a)]; }), 10);
const LOOK = { plaster: 0, wood: 1, tile: 2, brick: 3, grass: 4, carpet: 5, curtain: 6, acoustic: 7, concrete: 8, glass: 0 };

const VERT = `#version 300 es
in vec3 p; in vec3 n; in vec3 c; uniform mat4 vp, m; uniform vec3 inv; out vec3 w, nn, tint;
void main(){ vec4 q = m * vec4(p, 1.); w = q.xyz; nn = mat3(m) * (n * inv); tint = c; gl_Position = vp * q; }`;
const FRAG = `#version 300 es
precision highp float; in vec3 w, nn, tint; out vec4 o;
uniform vec3 color, eye, sky, size; uniform float alpha, glow, open, many; uniform int look, blobs, segs, cut; uniform vec3 blob[24]; uniform vec4 seg[24];
float hash(vec2 v){ return fract(sin(dot(v, vec2(12.99, 78.23))) * 43758.55); }
float noise(vec2 v){ vec2 i = floor(v), f = fract(v); f = f*f*(3.-2.*f); return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
float seam(float v, float wide){ float a = abs(fract(v - .5) - .5), f = fwidth(v); return mix(1. - smoothstep(wide, wide + f, a), wide * 2., clamp(f * 2., 0., 1.)); }
bool inside(vec2 p){ bool r = false; for (int i = 0; i < segs; i++) { vec2 a = seg[i].xy, b = seg[i].zw; if ((a.y > p.y) != (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) r = !r; } return r; }
float toSeg(vec2 p, vec4 s){ vec2 d = s.zw - s.xy; return length(p - s.xy - d * clamp(dot(p - s.xy, d) / dot(d, d), 0., 1.)); }
void main(){
  if (look == 9) { // the dark house around the lit room
    float m = 1e3; for (int i = 0; i < segs; i++) m = min(m, toSeg(w.xy, seg[i])); if (inside(w.xy)) m = 0.;
    float r = max(size.x, size.y); vec3 g = mix(sky, sky * 2.1 + vec3(.05, .025, .045), exp(-m / (r * .32))) * (1. - .6 * exp(-m * 2.2)); o = vec4(g + (hash(gl_FragCoord.xy) - .5) / 160., 1.); return;
  }
  vec3 k = normalize(nn), c = many > .5 ? tint : color; if (cut == 1 && open < .5 && !inside(w.xy)) discard; float d = length(eye - w), soft = exp(-d * .03);
  vec2 u = abs(k.z) > .5 ? w.xy : vec2(dot(w.xy, normalize(vec2(-k.y, k.x))), w.z);
  if (look == 1) { float row = floor(u.y / .16); float shift = hash(vec2(row, 3.)) * 2.; c *= .93 + .12 * hash(vec2(row, floor((u.x + shift) / 1.6))) * soft; c *= 1. - .22 * soft * max(seam(u.y / .16, .02), seam((u.x + shift) / 1.6, .003)); }
  else if (look == 2) c = mix(c, vec3(1.), .35 * max(seam(u.x / .4, .012), seam(u.y / .4, .012)));
  else if (look == 3) { float r = floor(u.y / .1); float s = max(seam(u.y / .1, .05), seam(u.x / .3 + mod(r, 2.) * .5, .02)); c = mix(c * (.9 + .18 * hash(vec2(floor(u.x / .3 + mod(r, 2.) * .5), r)) * soft), vec3(.86, .82, .76), .6 * s); }
  else if (look == 4) c *= .84 + .3 * noise(u * 1.3) * (.5 + .5 * noise(u * 9.));
  else if (look == 5) c *= .93 + .12 * noise(u * 45.) * soft + .02;
  else if (look == 6) c *= .82 + .2 * abs(sin(u.x * 14.));
  else if (look == 7) c *= .82 + .22 * abs(fract(u.x / .15) - .5) * 2.;
  else if (look == 8) c *= (.93 + .1 * noise(u * 2.5)) * (1. - .16 * max(seam(u.x / 1.8, .004), seam(u.y / 1.8, .004)));
  if (look >= 0) { // the room itself: corners gather shade, people cast some
    if (open < .5) { float e = 9.; for (int i = 0; i < segs; i++) { vec2 t = normalize(seg[i].zw - seg[i].xy); if (abs(k.z) > .5 || abs(dot(vec2(-t.y, t.x), k.xy)) < .95) e = min(e, toSeg(w.xy, seg[i])); } float a = .8 + .2 * smoothstep(0., .9, e); if (abs(k.z) < .5) a *= .82 + .18 * smoothstep(0., .8, w.z);
      vec2 mid = size.xy * .5; c *= a * (.86 + .24 * exp(-dot(w.xy - mid, w.xy - mid) / dot(mid, mid))) * (abs(k.z) < .5 ? 1. - .14 * w.z / size.z : 1.); }
    if (k.z > .5) for (int i = 0; i < blobs; i++) c *= 1. - .42 * (1. - smoothstep(blob[i].z * .35, blob[i].z, length(w.xy - blob[i].xy)));
  }
  float light = .62 + .3 * max(0., dot(k, normalize(vec3(.35, -.5, .8)))) + .14 * k.z; c *= mix(light, 1., glow);
  if (open > .5) c = mix(c, sky, smoothstep(25., 110., d));
  o = vec4(c, alpha);
}`;

/** Draws scenes onto a canvas. Throws if the browser has no WebGL2. */
export function createView(canvas) {
  let gl, prog, chairs = { key: null }, at = {}, meshes = {}, view = null, lost = false; const cam = { yaw: -0.5, pitch: 0.62, zoom: 1, look: -4, at: [0, 0] }; let pad = { l: 0, r: 0, t: 0, b: 0 };
  function setUp() {
    gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'low-power' }); if (!gl) throw new Error('no webgl2');
    const part = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s)); return s; };
    prog = gl.createProgram(); gl.attachShader(prog, part(gl.VERTEX_SHADER, VERT)); gl.attachShader(prog, part(gl.FRAGMENT_SHADER, FRAG)); gl.bindAttribLocation(prog, 0, 'p'); gl.bindAttribLocation(prog, 1, 'n'); gl.bindAttribLocation(prog, 2, 'c'); chairs = { key: null }; gl.linkProgram(prog); gl.useProgram(prog);
    for (const u of ['vp', 'm', 'inv', 'color', 'eye', 'sky', 'size', 'alpha', 'glow', 'open', 'look', 'blobs', 'blob', 'segs', 'seg', 'cut', 'many']) at[u] = gl.getUniformLocation(prog, u);
    for (const [name, [v, i]] of Object.entries(SHAPES)) { const vao = gl.createVertexArray(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(i), gl.STATIC_DRAW); meshes[name] = { vao, n: i.length }; }
    gl.enable(gl.DEPTH_TEST); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.cullFace(gl.BACK);
  }
  setUp();
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); lost = true; }); canvas.addEventListener('webglcontextrestored', () => { lost = false; setUp(); if (view) draw(view.state); });

  /** All the seats as one mesh, rebuilt only when they or their colours change. `tints` is a colour per seat. */
  function seating(room, tints, plain, me, near) {
    const list = seatsOf(room), full = room.seats?.full || 0, key = [list, tints, full, plain, near, Math.round(me.x * 5), Math.round(me.y * 5)]; if (chairs.key && key.every((k, i) => k === chairs.key[i])) return chairs.n;
    const v = [], idx = [], [box, boxI] = SHAPES.cube, [ball, ballI] = SPOT, dim = rgb(plain);
    const part = ([pts, ix], s, turn, off, size, color) => { const o = v.length / 9, c = Math.cos(turn), n = Math.sin(turn); for (let i = 0; i < pts.length; i += 6) { const x = off[0] + pts[i] * size[0], y = off[1] + pts[i + 1] * size[1]; v.push(s.x + c * x - n * y, s.y + n * x + c * y, s.z + off[2] + pts[i + 2] * size[2], c * pts[i + 3] - n * pts[i + 4], n * pts[i + 3] + c * pts[i + 4], pts[i + 5], ...color); } for (const k of ix) idx.push(k + o); };
    list.forEach((s, i) => {
      const turn = (-s.f * Math.PI) / 180, color = tints ? rgb(tints[i]) : dim, dark = color.map(k => k * 0.8);
      part([box, boxI], s, turn, [-0.23, -0.2, 0.36], [0.46, 0.42, 0.09], color); part([box, boxI], s, turn, [-0.23, -0.27, 0.36], [0.46, 0.07, 0.5], dark);
      if ((i * 0.618034) % 1 < full && Math.hypot(s.x - me.x, s.y - me.y) > near) { const skin = [0.36, 0.3, 0.38].map((k, j) => k + ((i * (7 + j)) % 5) * 0.03); part([ball, ballI], s, turn, [0, -0.06, 0.74], [0.17, 0.12, 0.31], skin); part([ball, ballI], s, turn, [0, -0.02, 1.16], [0.1, 0.1, 0.125], skin.map(k => k * 1.25)); }
    });
    if (!chairs.vao) { chairs.vao = gl.createVertexArray(); chairs.vb = gl.createBuffer(); chairs.ib = gl.createBuffer(); }
    gl.bindVertexArray(chairs.vao); gl.bindBuffer(gl.ARRAY_BUFFER, chairs.vb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW); for (const k of [0, 1, 2]) { gl.enableVertexAttribArray(k); gl.vertexAttribPointer(k, 3, gl.FLOAT, false, 36, k * 12); }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, chairs.ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(idx), gl.STATIC_DRAW); chairs.key = key; return (chairs.n = idx.length);
  }
  function put(shape, m, color, { alpha = 1, look = -1, glow = 0, cull = false, cut = false } = {}) {
    const len = i => m[i] * m[i] + m[i + 1] * m[i + 1] + m[i + 2] * m[i + 2] || 1;
    gl.uniformMatrix4fv(at.m, false, m); gl.uniform3f(at.inv, 1 / len(0), 1 / len(4), 1 / len(8)); gl.uniform3fv(at.color, typeof color === 'string' ? rgb(color) : color); gl.uniform1f(at.alpha, alpha); gl.uniform1f(at.glow, glow); gl.uniform1i(at.look, look); gl.uniform1i(at.cut, cut ? 1 : 0);
    if (cull) gl.enable(gl.CULL_FACE); else gl.disable(gl.CULL_FACE); if (alpha < 1) { gl.enable(gl.BLEND); gl.depthMask(false); } else { gl.disable(gl.BLEND); gl.depthMask(true); }
    gl.bindVertexArray(meshes[shape].vao); gl.drawElements(gl.TRIANGLES, meshes[shape].n, gl.UNSIGNED_SHORT, 0);
  }

  /**
   * state: { room, floor, wall, ceiling (colours), sky, ink, seat, people: [{ x, y, z, color, alpha, selected, talking }],
   *          ear: { x, y, z, f, selected }, lines: [{ points, color, width, alpha }], places: [{ x, y }] }
   */
  function draw(state) {
    if (lost) return; const dpr = Math.min(2, globalThis.devicePixelRatio || 1), W = canvas.clientWidth || 300, H = canvas.clientHeight || 200;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
    const { room, seat, ear } = state, e = eyeFor(room, cam, seat ? ear : null, W / H, pad), { w, d, h } = room; view = { ...e, W, H, state };
    gl.viewport(0, 0, canvas.width, canvas.height); gl.depthMask(true); gl.clearColor(...state.sky, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.useProgram(prog);
    gl.uniformMatrix4fv(at.vp, false, e.vp); gl.uniform3fv(at.eye, e.eye); gl.uniform3fv(at.sky, state.sky); gl.uniform3f(at.size, w, d, h); gl.uniform1f(at.open, room.open ? 1 : 0);
    const bodies = [...state.people.filter(p => p.alpha > 0.6), ...(seat ? [] : [ear])].slice(0, 24); gl.uniform1i(at.blobs, bodies.length); if (bodies.length) gl.uniform3fv(at.blob, bodies.flatMap(p => [p.x, p.y, 0.5 + Math.max(0, p.z - 1.9) * 0.12]));
    const walls = wallsOf(room).slice(0, 24), g = geo(room), edges = list => { const l = list.slice(0, 24); gl.uniform1i(at.segs, l.length); gl.uniform4fv(at.seg, l.flatMap(({ a, b }) => [...a, ...b])); }; edges(walls);
    // The room, like a model on a table: a wall that stands between us and the scene is cut down to a kerb.
    if (room.open) put('quad', place([w / 2 - 150, d / 2 - 150, 0], [300, 300, 1]), state.floor, { look: LOOK[room.floor] });
    else {
      if (!seat) put('quad', place([w / 2 - 300, d / 2 - 300, -0.2], [600, 600, 1]), state.sky, { look: 9 });
      const thick = seat ? 0.05 : Math.max(0.08, Math.min(0.3, Math.max(w, d) * 0.014)), corner = p => g.corners.some(c => Math.hypot(c[0] - p[0], c[1] - p[1]) < 1e-6), slabAt = (a, t, n, len, deep, z, tall, off = 0.008) => [t[0] * len, t[1] * len, 0, 0, -n[0] * deep, -n[1] * deep, 0, 0, 0, 0, tall, 0, a[0] - n[0] * off, a[1] - n[1] * off, z, 1];
      const faceAt = (a, t, n, len, z, tall, off = 0) => [t[0] * len, t[1] * len, 0, 0, 0, 0, tall, 0, n[0], n[1], 0, 0, a[0] + n[0] * off, a[1] + n[1] * off, z, 1], IN = 0.05, low = seat ? h : Math.min(h, 1.15), top = seat ? h : low;
      for (const cell of g.cells) {
        const set = settingsOf(room, cell.k), wall = state.tone[set.walls], shade = rgb(wall).map(k => k * 0.62), cap = rgb(wall).map(k => k * 0.55 + 0.5), n0 = cell.poly.length, sides = cell.poly.map((a, i) => { const b = cell.poly[(i + 1) % n0], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-9, t = [(b[0] - a[0]) / len, (b[1] - a[1]) / len]; return { a, b, len, t, n: [-t[1], t[0]], tag: cell.tags[i] }; }); edges(sides);
        put('quad', place([0, 0, 0], [w, d, 1]), state.tone[set.floor], { look: LOOK[set.floor], cull: true, cut: true });
        if (seat) put('quad', [w, 0, 0, 0, 0, -d, 0, 0, 0, 0, -1, 0, 0, d, h, 1], state.tone[set.ceiling], { look: LOOK[set.ceiling], cull: true, cut: true });
        for (const { a, b, n, t, len, tag } of sides) {
          const facing = (e.eye[0] - a[0]) * n[0] + (e.eye[1] - a[1]) * n[1] > 0;
          if (tag >= 0) { // a wall between rooms: the face on this side, with its doorway left open
            if (!facing) continue; const H = g.chords.find(c => c.i === tag), along = p => Math.max(0, Math.min(len, (p[0] - a[0]) * t[0] + (p[1] - a[1]) * t[1])), [u, v2] = [along(H.p), along(H.q)].sort((x, y) => x - y), on = k => [a[0] + t[0] * k, a[1] + t[1] * k];
            for (const [s, f] of [[0, u], [v2, len]]) if (f - s > 0.01) put('quad', faceAt(on(s), t, n, f - s, 0, top, IN), wall, { look: LOOK[set.walls] }); if (seat && h > 2.1 && v2 - u > 0.05) put('quad', faceAt(on(u), t, n, v2 - u, 2.1, h - 2.1, IN), wall, { look: LOOK[set.walls] }); continue;
          }
          const pre = seat || !corner(a) ? 0 : thick, post = seat || !corner(b) ? 0 : thick, from = [a[0] - t[0] * pre, a[1] - t[1] * pre], full = len + pre + post, slab = (z, tall) => slabAt(from, t, n, full, thick, z, tall);
          if (facing) { put('quad', faceAt(a, t, n, len, 0, h), wall, { look: LOOK[set.walls] }); if (!seat) { put('cube', slab(-0.2, h + 0.2 - 0.012), shade); put('cube', slab(h - 0.012, 0.03), cap, { glow: 0.5 }); } }
          else if (!seat) { put('cube', slab(-0.2, 0.2 + thick * 0.35), shade); put('cube', slab(thick * 0.35, 0.012), cap, { glow: 0.4 }); }
        }
      }
      edges(walls); // Dividing walls have two faces and a core, and are cut low when seen from outside.
      for (const s of g.solid) { put('cube', slabAt(s.a, s.t, s.n, s.len, IN * 2 - 0.012, 0, top - 0.01, -(IN - 0.006)), '#8f8592'); if (!seat) put('cube', slabAt(s.a, s.t, s.n, s.len, IN * 2, top - 0.01, 0.025, -IN), '#f4eef6', { glow: 0.5 }); }
      for (const c of g.chords) {
        if (seat && h > 2.1) put('cube', slabAt(c.p, c.t, c.n, c.wide, IN * 2 - 0.012, 2.1, h - 2.1, -(IN - 0.006)), '#8f8592');
        const turn = (c.open * 95 * Math.PI) / 180, t = [c.t[0] * Math.cos(turn) - c.t[1] * Math.sin(turn), c.t[0] * Math.sin(turn) + c.t[1] * Math.cos(turn)], tall = seat ? 2.06 : Math.min(top, 1.12); put('cube', slabAt(c.p, t, [-t[1], t[0]], c.wide - 0.03, 0.045, 0.01, tall, -0.022), '#a8672f');
      }
    }
    if (!room.open) {
      for (const s of steps(room)) put('cube', place([s.x, s.y, 0], [s.w, s.d, s.h]), state.floor, { look: LOOK[room.floor], cut: true });
      if (room.stage) { const s = patch(room, room.stage); put('cube', place([s.x, s.y, 0], [s.w, s.d, room.stage.h - 0.04]), '#3a2036', { look: 0, cut: true }); put('cube', place([s.x - 0.03, s.y - 0.03, room.stage.h - 0.04], [s.w + 0.06, s.d + 0.06, 0.04]), '#c98f5a', { look: LOOK.wood, cut: true }); }
      if (room.seats) { const n = seating(room, state.tints, '#8c3a4b', ear, seat ? 1.7 : 0.35); if (n) { gl.uniformMatrix4fv(at.m, false, place([0, 0, 0], [1, 1, 1])); gl.uniform3f(at.inv, 1, 1, 1); gl.uniform1f(at.many, 1); gl.uniform1f(at.alpha, 1); gl.uniform1f(at.glow, state.tints ? 0.35 : 0); gl.uniform1i(at.look, -1); gl.uniform1i(at.cut, 0); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND); gl.depthMask(true); gl.bindVertexArray(chairs.vao); gl.drawElements(gl.TRIANGLES, n, gl.UNSIGNED_INT, 0); gl.uniform1f(at.many, 0); } }
    }
    for (const q of state.places) { put('cube', place([q.x - 0.13, q.y - 0.13, q.g || 0], [0.26, 0.26, 0.34]), '#ffffff'); }
    const thin = p => (seat ? 0.004 : Math.hypot(...sub(e.eye, p)) * 0.0013);
    const solid = p => {
      const g = p.g || 0, feet = p.z - g > 1.95 ? p.z - 1.55 : g, tall = Math.max(0.25, p.z - feet - 0.09), o = { alpha: p.alpha ?? 1 };
      if (feet > g) { put('drum', place([p.x, p.y, feet - 0.07], [0.5, 0.5, 0.07]), '#8d8494', o); put('tube', between([p.x, p.y, g], [p.x, p.y, feet - 0.07], 0.035), '#8d8494', o); }
      put('body', place([p.x, p.y, feet], [1, 1, tall]), p.color, o); put('ball', place([p.x, p.y, p.z + 0.03], [0.125, 0.125, 0.145]), p.skin || p.color, o);
    };
    for (const p of state.people) if (!((p.alpha ?? 1) < 1)) solid(p);
    if (!seat) {
      const f = (-ear.f * Math.PI) / 180, side = [Math.cos(f), Math.sin(f)]; solid(ear); put('band', place([ear.x, ear.y, ear.z + 0.05], [0.15, 0.15, 0.15], f), '#231629');
      for (const s of [-1, 1]) put('ball', place([ear.x + side[0] * 0.14 * s, ear.y + side[1] * 0.14 * s, ear.z + 0.04], [0.045, 0.07, 0.08], f), '#231629');
      const a = [ear.x - side[1] * 0.1, ear.y + side[0] * 0.1, ear.z + 0.02], b = [ear.x - side[1] * 0.2, ear.y + side[0] * 0.2, ear.z + 0.01]; put('cone', between(a, b, 0.035), ear.color);
      const t = [ear.x - side[1] * 0.7, ear.y + side[0] * 0.7, ear.z]; put('tube', between(b, t, thin(t)), ear.color, { glow: 0.6 }); put('ball', place(t, [1, 1, 1].map(() => thin(t) * 5)), '#ffffff', { glow: 0.5 });
    }
    for (const l of state.lines) for (let i = 1; i < l.points.length; i++) put('tube', between(l.points[i - 1], l.points[i], thin(l.points[i]) * (l.width || 1)), l.color, { alpha: l.alpha ?? 1, glow: 0.8 });
    for (const p of state.people) if ((p.alpha ?? 1) < 1) solid(p);
    for (const p of [...state.people, ...(seat ? [] : [ear])]) {
      const g = p.g || 0, feet = p.z - g > 1.95 ? p.z - 1.55 : g;
      if (p.talking) put('drum', place([p.x, p.y, feet + 0.012], [0.62, 0.62, 0.004]), p.color, { alpha: 0.35, glow: 1 });
      if (p.selected && !seat) { put('drum', place([p.x, p.y, feet + 0.02], [0.38, 0.38, 0.004]), '#ffffff', { alpha: 0.6, glow: 1 }); }
    }
  }
  return {
    cam, draw,
    spin(dx, dy) { cam.yaw += dx * 0.008; cam.pitch = Math.min(1.5, Math.max(0.06, cam.pitch + dy * 0.006)); },
    /** Slides the view across the floor, in metres. */
    pan(x, y) { cam.at = [cam.at[0] + x, cam.at[1] + y]; },
    set pad(p) { pad = p; },
    tilt(dy) { cam.look = Math.min(60, Math.max(-60, cam.look + dy * 0.15)); },
    zoom(k) { cam.zoom = Math.min(12, Math.max(0.5, cam.zoom * k)); },
    home() { Object.assign(cam, { yaw: -0.5, pitch: 0.62, zoom: 1, look: -4, at: [0, 0] }); },
    /** The point under a pixel at height z, or null. */
    level(x, y, z = 0) { return view && onLevel(view.eye, rayFrom(view.vp, view.eye, x, y, view.W, view.H), z); },
    screen(p) { return view && toScreen(view.vp, p, view.W, view.H); },
    /** Metres that one pixel covers at a point, for dragging up and down. */
    scale(p) { return view ? (2 * Math.tan(view.fov / 2) * toScreen(view.vp, p, view.W, view.H).depth) / view.H : 0.01; },
    size: () => view && { W: view.W, H: view.H },
  };
}
