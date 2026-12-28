// A minimal uncompressed zip: some hosts allow .zip downloads but not .wav.
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = (n >>> 1) ^ (0xEDB88320 & -(n & 1)); return n; });

/** Zips one file, or a list of [name, blob] pairs. */
export async function zip(files, blob) {
  const list = blob ? [[files, blob]] : files, parts = [], directory = []; let offset = 0;
  for (const [name, content] of list) {
    const file = new TextEncoder().encode(name), size = content.size; let crc = -1;
    for (let at = 0; at < size; at += 1 << 24) { const d = new Uint8Array(await content.slice(at, at + (1 << 24)).arrayBuffer()); for (let i = 0; i < d.length; i++) crc = TABLE[(crc ^ d[i]) & 255] ^ (crc >>> 8); }
    crc = (crc ^ -1) >>> 0;
    const head = (sig, extra) => {
      const v = new DataView(new ArrayBuffer(extra ? 46 : 30)); let o = 0;
      const u16 = x => { v.setUint16(o, x, true); o += 2; }, u32 = x => { v.setUint32(o, x, true); o += 4; };
      u32(sig); if (extra) u16(20);
      u16(20); u16(0x0800); u16(0); u16(0); u16(33); u32(crc); u32(size); u32(size); u16(file.length); u16(0);
      if (extra) v.setUint32(42, offset, true);
      return v.buffer;
    };
    parts.push(head(0x04034b50, false), file, content); directory.push(head(0x02014b50, true), file); offset += 30 + file.length + size;
  }
  const end = new DataView(new ArrayBuffer(22)), size = directory.reduce((n, d) => n + d.byteLength, 0);
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, list.length, true); end.setUint16(10, list.length, true); end.setUint32(12, size, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...directory, end], { type: 'application/zip' });
}
