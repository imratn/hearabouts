// The shape of a room, seen from above. Corners run anticlockwise, in metres.

/** The room's corners. A room without a shape of its own is a box. */
export function outline(room) { const { w, d, shape } = room; return shape?.length > 2 ? shape.map(([u, v]) => [u * w, v * d]) : [[0, 0], [w, 0], [w, d], [0, d]]; }
/** The room's walls: { a, b, n, len }, where n points into the room. */
export function wallsOf(room) { const c = outline(room); return c.map((a, i) => { const b = c[(i + 1) % c.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-9; return { a, b, len, n: [-(b[1] - a[1]) / len, (b[0] - a[0]) / len] }; }); }
