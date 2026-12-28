// Gathers files from a folder, a selection, a drop or a zip into one list of { path, blob() }.
const LIMIT = 20000;

/** Lists a zip's files without unpacking them. Each is unpacked only when asked for. */
export async function readZip(blob) {
  const tail = new DataView(await blob.slice(Math.max(0, blob.size - 66000)).arrayBuffer()); let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a zip');
  const count = tail.getUint16(end + 10, true), size = tail.getUint32(end + 12, true), start = tail.getUint32(end + 16, true), dir = new DataView(await blob.slice(start, start + size).arrayBuffer()), out = [];
  for (let i = 0, o = 0; i < count && i < LIMIT && o + 46 <= dir.byteLength && dir.getUint32(o, true) === 0x02014b50; i++) {
    const flags = dir.getUint16(o + 8, true), method = dir.getUint16(o + 10, true), packed = dir.getUint32(o + 20, true), n = dir.getUint16(o + 28, true), at = dir.getUint32(o + 42, true);
    const path = new TextDecoder().decode(new Uint8Array(dir.buffer, dir.byteOffset + o + 46, n)); o += 46 + n + dir.getUint16(o + 30, true) + dir.getUint16(o + 32, true);
    if (path.endsWith('/') || flags & 1 || (method !== 0 && method !== 8)) continue;
    out.push({ path, async blob() {
      const h = new DataView(await blob.slice(at, at + 30).arrayBuffer()), from = at + 30 + h.getUint16(26, true) + h.getUint16(28, true), body = blob.slice(from, from + packed);
      return method === 0 ? body : new Response(body.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
    } });
  }
  return out;
}

async function walk(entry, out, path = '') {
  if (out.length > LIMIT) return;
  if (entry.isFile) { const f = await new Promise((ok, no) => entry.file(ok, no)); out.push([path + f.name, f]); return; }
  const reader = entry.createReader(); for (;;) { const some = await new Promise((ok, no) => reader.readEntries(ok, no)); if (!some.length) break; for (const e of some) await walk(e, out, `${path}${entry.name}/`); }
}
/** From a file input or a drop. Zips are opened in place. */
export async function gather(source) {
  const found = [];
  if (source.items && !(source instanceof FileList)) { const entries = [...source.items].map(i => i.webkitGetAsEntry?.()).filter(Boolean), loose = [...source.files]; if (entries.length) for (const e of entries) await walk(e, found); else loose.forEach(f => found.push([f.name, f])); }
  else for (const f of source) found.push([f.webkitRelativePath || f.name, f]);
  const out = [];
  for (const [path, f] of found) { if (/\.zip$/i.test(path)) { for (const e of await readZip(f)) out.push(e); } else out.push({ path, blob: async () => f }); }
  return out;
}
/** How long each file plays, read from its header where the browser can. */
export async function durations(entries, tell = () => {}) {
  const out = new Map(); let done = 0; const queue = entries.slice();
  const one = async () => { while (queue.length) { const e = queue.shift(), url = URL.createObjectURL(await e.blob()), a = new Audio(); a.preload = 'metadata'; await new Promise(ok => { const t = setTimeout(ok, 4000); a.onloadedmetadata = a.onerror = () => { clearTimeout(t); ok(); }; a.src = url; }); if (Number.isFinite(a.duration)) out.set(e.path, a.duration); a.removeAttribute('src'); URL.revokeObjectURL(url); tell(++done); } };
  await Promise.all(Array.from({ length: 8 }, one)); return out;
}
