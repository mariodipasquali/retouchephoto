/* Extraction des icones embarquees dans un fichier :
   - fichiers ICO (.ico) : toutes les resolutions encodees
   - fichiers PE (.exe, .dll, .scr, .cpl) : ressources RT_ICON
   Charge a la demande par app.js (import dynamique). */

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47];

function isPng(bytes) {
  return bytes.length > 8 && PNG_SIG.every((b, i) => bytes[i] === b);
}

async function decodePng(bytes) {
  const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  const cv = document.createElement('canvas');
  cv.width = bmp.width;
  cv.height = bmp.height;
  cv.getContext('2d').drawImage(bmp, 0, 0);
  bmp.close();
  return cv;
}

async function decodeBmpIco(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const biSize = dv.getUint32(0, true);
  if (biSize < 40) return null;
  const w = dv.getInt32(4, true);
  const h2 = dv.getInt32(8, true);
  const h = h2 >> 1;
  if (w <= 0 || h <= 0 || w > 1024 || h > 1024) return null;
  const bitCount = dv.getUint16(14, true);
  let pixelOff = biSize;
  if (bitCount <= 8) {
    const paletteOff = biSize;
    const colors = bitCount === 8 ? 256 : 1 << bitCount;
    pixelOff += colors * 4;
    if (pixelOff + w * h * 4 > bytes.length) return null;
  }
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(w, h);
  const rowSize = (bitCount === 32 ? w * 4 : bitCount === 24 ? (w * 3 + 3) & ~3 : (w * bitCount + 31) >> 5 << 2);
  const maskRowSize = (w + 31) >> 5 << 2;
  const maskOff = pixelOff + rowSize * h;
  const pal = bitCount <= 8 ? bytes : null;
  for (let y = 0; y < h; y++) {
    const srcY = h - 1 - y;
    const rowOff = pixelOff + srcY * rowSize;
    const maskRow = maskOff + y * maskRowSize;
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, a = 255;
      if (bitCount === 32) {
        const o = rowOff + x * 4;
        b = bytes[o]; g = bytes[o + 1]; r = bytes[o + 2]; a = bytes[o + 3];
      } else if (bitCount === 24) {
        const o = rowOff + x * 3;
        b = bytes[o]; g = bytes[o + 1]; r = bytes[o + 2];
        if (maskRow + (x >> 3) < bytes.length) a = (bytes[maskRow + (x >> 3)] >> (7 - (x & 7)) & 1) ? 0 : 255;
      } else if (pal) {
        const idx = bitCount === 8 ? bytes[rowOff + x] : ((bytes[rowOff + (x >> 1)] >> ((x & 1) ? 0 : 4)) & 0xf);
        const po = paletteOff + idx * 4;
        if (po + 3 < bytes.length) { b = bytes[po]; g = bytes[po + 1]; r = bytes[po + 2]; }
        if (maskRow + (x >> 3) < bytes.length) a = (bytes[maskRow + (x >> 3)] >> (7 - (x & 7)) & 1) ? 0 : 255;
      } else {
        return null;
      }
      const o = (y * w + x) * 4;
      img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; img.data[o + 3] = a;
    }
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}

async function decodeIconImage(bytes) {
  try {
    if (isPng(bytes)) return await decodePng(bytes);
    return await decodeBmpIco(bytes);
  } catch { return null; }
}

function rvaToOff(rva, sections) {
  for (const s of sections) {
    const vsize = Math.max(s.vsize, s.rawsize);
    if (rva >= s.va && rva < s.va + vsize) {
      const off = s.raw + (rva - s.va);
      return off >= 0 ? off : null;
    }
  }
  return null;
}

async function extractFromIco(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (u8.length < 6 || dv.getUint16(0, true) !== 0 || dv.getUint16(2, true) !== 1) return [];
  const count = dv.getUint16(4, true);
  const frames = [];
  for (let i = 0; i < count; i++) {
    const e = 6 + i * 16;
    if (e + 16 > u8.length) break;
    const size = dv.getUint32(e + 8, true);
    const off = dv.getUint32(e + 12, true);
    if (off + size > u8.length || size < 8) continue;
    const cv = await decodeIconImage(u8.subarray(off, off + size));
    if (cv) frames.push(cv);
  }
  return frames;
}

async function extractFromPe(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (u8.length < 0x40 || u8[0] !== 0x4d || u8[1] !== 0x5a) return [];
  const peOff = dv.getUint32(0x3c, true);
  if (peOff + 24 > u8.length || u8[peOff] !== 0x50 || u8[peOff + 1] !== 0x45 || u8[peOff + 2] !== 0 || u8[peOff + 3] !== 0) return [];
  const numSections = dv.getUint16(peOff + 6, true);
  const optSize = dv.getUint16(peOff + 20, true);
  const optOff = peOff + 24;
  if (optSize < 96) return [];
  const magic = dv.getUint16(optOff, true);
  if (magic !== 0x10b && magic !== 0x20b) return [];
  const ddOff = optOff + (magic === 0x20b ? 112 : 96);
  if (ddOff + 16 > u8.length) return [];
  const rsrcRva = dv.getUint32(ddOff + 16, true);
  const sections = [];
  const secOff = optOff + optSize;
  for (let i = 0; i < numSections; i++) {
    const s = secOff + i * 40;
    if (s + 40 > u8.length) break;
    sections.push({
      vsize: dv.getUint32(s + 8, true),
      va: dv.getUint32(s + 12, true),
      rawsize: dv.getUint32(s + 16, true),
      raw: dv.getUint32(s + 20, true),
    });
  }
  const base = rvaToOff(rsrcRva, sections);
  if (base == null || base + 16 > u8.length) return [];
  const readEntries = (off) => {
    const named = dv.getUint16(off + 12, true);
    const idCount = dv.getUint16(off + 14, true);
    const entries = [];
    for (let i = 0; i < named + idCount; i++) {
      const e = off + 16 + i * 8;
      if (e + 8 > u8.length) break;
      const nameOrId = dv.getUint32(e, true);
      const val = dv.getUint32(e + 4, true);
      entries.push({ id: nameOrId & 0x7fffffff, subdir: !!(val & 0x80000000), off: base + (val & 0x7fffffff) });
    }
    return entries;
  };
  const leaves = (off) => {
    const res = [];
    for (const en of readEntries(off)) {
      if (en.subdir) res.push(...leaves(en.off));
      else {
        if (en.off + 16 > u8.length) continue;
        const dataRva = dv.getUint32(en.off, true);
        const size = dv.getUint32(en.off + 4, true);
        const fileOff = rvaToOff(dataRva, sections);
        if (fileOff != null && size > 0 && fileOff + size <= u8.length) res.push(u8.subarray(fileOff, fileOff + size));
      }
    }
    return res;
  };
  const frames = [];
  for (const t of readEntries(base)) {
    if ((t.id & 0xffff) !== 3 || !t.subdir) continue;
    if (t.off + 16 > u8.length) continue;
    for (const bytes of leaves(t.off)) {
      const cv = await decodeIconImage(bytes);
      if (cv) frames.push(cv);
    }
  }
  return frames;
}

export async function extractIcons(file) {
  const buf = await file.arrayBuffer();
  const u8 = new Uint8Array(buf);
  let frames = [];
  try {
    frames = u8[0] === 0x4d && u8[1] === 0x5a ? await extractFromPe(u8) : await extractFromIco(u8);
  } catch { frames = []; }
  return frames.sort((a, b) => b.width * b.height - a.width * a.height);
}
