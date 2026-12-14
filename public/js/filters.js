export function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function hexToRgba(hex, a) {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${a})`;
}

export function buildFilter(adj) {
  const parts = [];
  if (adj.brightness !== 100) parts.push(`brightness(${adj.brightness}%)`);
  if (adj.contrast !== 100) parts.push(`contrast(${adj.contrast}%)`);
  if (adj.saturate !== 100) parts.push(`saturate(${adj.saturate}%)`);
  if (adj['hue-rotate'] !== 0) parts.push(`hue-rotate(${adj['hue-rotate']}deg)`);
  if (adj.blur > 0) parts.push(`blur(${adj.blur}px)`);
  if (adj.grayscale) parts.push('grayscale(1)');
  if (adj.sepia) parts.push('sepia(1)');
  if (adj.invert) parts.push('invert(1)');
  return parts.length ? parts.join(' ') : 'none';
}

export function hasAdjustment(adj) {
  return buildFilter(adj) !== 'none' || adj.sharpen > 0;
}

export function defaultAdjustments() {
  return {
    brightness: 100, contrast: 100, saturate: 100, 'hue-rotate': 0,
    blur: 0, sharpen: 0, grayscale: false, sepia: false, invert: false,
  };
}

export function sharpenLayer(sourceCanvas, amount) {
  const k = (amount / 100) * 1.2;
  if (k <= 0) return sourceCanvas;
  const w = sourceCanvas.width, h = sourceCanvas.height;
  const src = sourceCanvas.getContext('2d').getImageData(0, 0, w, h);
  const out = new ImageData(w, h);
  const s = src.data, o = out.data;
  o.set(s);
  const center = 1 + 4 * k;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const v = center * s[i + c]
          - k * s[i - w * 4 + c] - k * s[i + w * 4 + c]
          - k * s[i - 4 + c] - k * s[i + 4 + c];
        o[i + c] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  canvas.getContext('2d').putImageData(out, 0, 0);
  return canvas;
}

export function floodFill(ctx, x, y, hexColor, tolerance) {
  const w = ctx.canvas.width, h = ctx.canvas.height;
  x = Math.floor(x); y = Math.floor(y);
  if (x < 0 || y < 0 || x >= w || y >= h) return false;
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const seed = (y * w + x) * 4;
  const sr = d[seed], sg = d[seed + 1], sb = d[seed + 2], sa = d[seed + 3];
  const [fr, fg, fb] = hexToRgb(hexColor);
  const tol2 = tolerance * tolerance * 4;
  const seen = new Uint8Array(w * h);
  const stack = [y * w + x];
  while (stack.length) {
    const i = stack.pop();
    if (seen[i]) continue;
    seen[i] = 1;
    const p = i * 4;
    const dr = d[p] - sr, dg = d[p + 1] - sg, db = d[p + 2] - sb, da = d[p + 3] - sa;
    if (dr * dr + dg * dg + db * db + da * da > tol2) continue;
    d[p] = fr; d[p + 1] = fg; d[p + 2] = fb; d[p + 3] = 255;
    const x0 = i % w, y0 = (i / w) | 0;
    if (x0 > 0) stack.push(i - 1);
    if (x0 < w - 1) stack.push(i + 1);
    if (y0 > 0) stack.push(i - w);
    if (y0 < h - 1) stack.push(i + w);
  }
  ctx.putImageData(img, 0, 0);
  return true;
}
