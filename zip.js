// A minimal uncompressed zip: some hosts allow .zip downloads but not .wav.
export async function zip(name, blob) {
  const data = new Uint8Array(await blob.arrayBuffer()), file = new TextEncoder().encode(name);
  let crc = -1;
  for (let i = 0; i < data.length; i++) { crc ^= data[i]; for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xEDB88320 & -(crc & 1)); }
  crc = (crc ^ -1) >>> 0;
  const head = (sig, extra) => {
    const v = new DataView(new ArrayBuffer(extra ? 46 : 30)); let o = 0;
    const u16 = x => { v.setUint16(o, x, true); o += 2; }, u32 = x => { v.setUint32(o, x, true); o += 4; };
    u32(sig); if (extra) u16(20);
    u16(20); u16(0x0800); u16(0); u16(0); u16(33); u32(crc); u32(data.length); u32(data.length); u16(file.length); u16(0);
    return new Uint8Array(v.buffer);
  };
  const local = head(0x04034b50, false), central = head(0x02014b50, true), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, 1, true); end.setUint16(10, 1, true);
  end.setUint32(12, central.length + file.length, true); end.setUint32(16, local.length + file.length + data.length, true);
  return new Blob([local, file, data, central, file, end], { type: 'application/zip' });
}
