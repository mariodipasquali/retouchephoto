import { hexToRgba, floodFill } from './filters.js?v=1.0.20';

export function createToolController(deps) {
  const view = document.getElementById('view');
  const overlay = document.getElementById('crop-overlay');

  for (const [name, fx, fy] of [
    ['nw', 0, 0], ['n', .5, 0], ['ne', 1, 0], ['e', 1, .5],
    ['se', 1, 1], ['s', .5, 1], ['sw', 0, 1], ['w', 0, .5],
  ]) {
    const h = document.createElement('div');
    h.className = 'crop-handle crop-' + name;
    h.style.left = (fx * 100) + '%';
    h.style.top = (fy * 100) + '%';
    h.addEventListener('pointerdown', (e) => {
      if (tool !== 'crop' || !cropNorm) return;
      e.stopPropagation();
      e.preventDefault();
      const p = imgPoint(e);
      dragging = true;
      cropResize = { h: name, orig: { ...cropNorm }, start: { x: p.x, y: p.y } };
    });
    overlay.appendChild(h);
  }

  let tool = 'move';
  let dragging = false;
  let last = null;
  let start = null;
  let layerOrigin = null;
  let shapePreview = null;
  let shapePending = false;
  let shapeDrag = null;
  const SHAPE_TOOLS = ['line', 'rect', 'ellipse', 'circle', 'square'];
  let cropRect = null;
  let onCropChange = () => {};
  let selection = null;
  let selDrag = null;
  let lassoPoints = null;
  let selectionBounds = null;
  let selResize = null;
  let cropResize = null;
  let cropNorm = null;
  let cloneSource = null;
  let cloneOffset = null;
  let cloneSnapshot = null;
  let cloneTarget = null;

  function activeLayer() { return deps.getActiveLayer(); }
  function opts() { return deps.getOptions(); }
  function offset() { return deps.getLayerOffset ? deps.getLayerOffset() : { x: 0, y: 0 }; }
  function imgPoint(e) {
    const r = view.getBoundingClientRect();
    const z = deps.getZoom();
    return {
      x: (e.clientX - r.left) / z,
      y: (e.clientY - r.top) / z,
      shift: e.shiftKey,
    };
  }

  function stamp(ctx, x, y) {
    const { color, size, alpha } = opts();
    const hardness = tool === 'pencil' ? 100 : opts().hardness;
    const r = Math.max(size / 2, 0.5);
    ctx.save();
    ctx.globalAlpha = alpha;
    if (tool === 'eraser') ctx.globalCompositeOperation = 'destination-out';
    if (hardness >= 99) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const inner = Math.max(r * hardness / 100, 0.01);
      const g = ctx.createRadialGradient(x, y, inner, x, y, r);
      g.addColorStop(0, tool === 'eraser' ? 'rgba(0,0,0,1)' : color);
      g.addColorStop(1, tool === 'eraser' ? 'rgba(0,0,0,0)' : hexToRgba(color, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function applySelClip(ctx, o) {
    if (!selection) return false;
    ctx.save();
    ctx.translate(-o.x, -o.y);
    ctx.clip(selection.path);
    ctx.translate(o.x, o.y);
    return true;
  }

  function maskCanvas(src, o, keepInside) {
    const c = document.createElement('canvas');
    c.width = src.width;
    c.height = src.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(src, 0, 0);
    ctx.globalCompositeOperation = keepInside ? 'destination-in' : 'destination-out';
    ctx.save();
    ctx.translate(-o.x, -o.y);
    ctx.fill(selection.path);
    ctx.restore();
    return c;
  }

  function strokeTo(p) {
    const ctx = activeLayer().ctx;
    const o = offset();
    const q = { x: p.x - o.x, y: p.y - o.y };
    const clipped = applySelClip(ctx, o);
    if (!last) {
      stamp(ctx, q.x, q.y);
    } else {
      const dist = Math.hypot(q.x - last.x, q.y - last.y);
      const step = Math.max(1, opts().size * 0.15);
      const n = Math.max(1, Math.ceil(dist / step));
      for (let i = 1; i <= n; i++) {
        stamp(ctx, last.x + (q.x - last.x) * i / n, last.y + (q.y - last.y) * i / n);
      }
    }
    if (clipped) ctx.restore();
    last = q;
    deps.render();
  }

  function cloneStamp(p) {
    const L = activeLayer();
    const ctx = L.ctx;
    const o = offset();
    const { size, alpha } = opts();
    const r = Math.max(size / 2, 0.5);
    const clipped = applySelClip(ctx, o);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(p.x - o.x, p.y - o.y, r, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(cloneSnapshot, cloneOffset.dx, cloneOffset.dy);
    ctx.restore();
    if (clipped) ctx.restore();
    deps.render();
  }

  const SEL_HANDLES = [
    ['nw', 0, 0, 'nwse-resize'], ['n', .5, 0, 'ns-resize'], ['ne', 1, 0, 'nesw-resize'],
    ['e', 1, .5, 'ew-resize'], ['se', 1, 1, 'nwse-resize'], ['s', .5, 1, 'ns-resize'],
    ['sw', 0, 1, 'nesw-resize'], ['w', 0, .5, 'ew-resize'],
  ];

  function handlePoints(b) {
    return SEL_HANDLES.map(([name, fx, fy, cur]) => ({ name, cur, x: b.x + b.w * fx, y: b.y + b.h * fy }));
  }

  function hitSelHandle(p) {
    if (!selection || selection.type !== 'rect' || !selectionBounds) return null;
    const t = 9 / deps.getZoom();
    return handlePoints(selectionBounds).find((h) => Math.abs(p.x - h.x) <= t && Math.abs(p.y - h.y) <= t) || null;
  }

  function shapeBounds() {
    const x = Math.min(shapePreview.x0, shapePreview.x1), y = Math.min(shapePreview.y0, shapePreview.y1);
    return { x, y, w: Math.abs(shapePreview.x1 - shapePreview.x0), h: Math.abs(shapePreview.y1 - shapePreview.y0) };
  }

  function getShapeHandles() {
    if (!shapePreview || !shapePending) return null;
    if (shapePreview.type === 'line') {
      return [
        { name: 'p0', cur: 'move', x: shapePreview.x0, y: shapePreview.y0 },
        { name: 'p1', cur: 'move', x: shapePreview.x1, y: shapePreview.y1 },
      ];
    }
    return handlePoints(shapeBounds());
  }

  function hitShapeHandle(p) {
    const hs = getShapeHandles();
    if (!hs) return null;
    const t = 9 / deps.getZoom();
    return hs.find((h) => Math.abs(p.x - h.x) <= t && Math.abs(p.y - h.y) <= t) || null;
  }

  function hitShapeBody(p) {
    if (!shapePreview || !shapePending || shapePreview.type === 'line') return false;
    const b = shapeBounds();
    const t = 4 / deps.getZoom();
    return p.x >= b.x - t && p.x <= b.x + b.w + t && p.y >= b.y - t && p.y <= b.y + b.h + t;
  }

  function updateShapeDrag(p) {
    const o = shapeDrag;
    if (o.mode === 'move') {
      const dx = p.x - o.start.x, dy = p.y - o.start.y;
      shapePreview = { ...o.orig, x0: o.orig.x0 + dx, y0: o.orig.y0 + dy, x1: o.orig.x1 + dx, y1: o.orig.y1 + dy };
      deps.render();
      return;
    }
    if (o.orig.type === 'line') {
      shapePreview = o.h === 'p0' ? { ...o.orig, x0: p.x, y0: p.y } : { ...o.orig, x1: p.x, y1: p.y };
      deps.render();
      return;
    }
    const bx = Math.min(o.orig.x0, o.orig.x1), by = Math.min(o.orig.y0, o.orig.y1);
    const bw = Math.abs(o.orig.x1 - o.orig.x0), bh = Math.abs(o.orig.y1 - o.orig.y0);
    let x1 = bx, y1 = by, x2 = bx + bw, y2 = by + bh;
    if (o.h.includes('w')) x1 = p.x;
    if (o.h.includes('e')) x2 = p.x;
    if (o.h.includes('n')) y1 = p.y;
    if (o.h.includes('s')) y2 = p.y;
    if (o.orig.type === 'circle' || o.orig.type === 'square') {
      const cx = bx + bw / 2, cy = by + bh / 2;
      const r = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1)) / 2;
      x1 = cx - r; x2 = cx + r; y1 = cy - r; y2 = cy + r;
    }
    if (x2 - x1 < 1 || y2 - y1 < 1) { deps.render(); return; }
    shapePreview = { ...o.orig, x0: x1, y0: y1, x1: x2, y1: y2 };
    deps.render();
  }

  function resizeRect(orig, name, p) {
    let x1 = orig.x, y1 = orig.y, x2 = orig.x + orig.w, y2 = orig.y + orig.h;
    if (name.includes('w')) x1 = p.x;
    if (name.includes('e')) x2 = p.x;
    if (name.includes('n')) y1 = p.y;
    if (name.includes('s')) y2 = p.y;
    return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
  }

  function updateSelResize(p) {
    const r = resizeRect(selResize.orig, selResize.h, p);
    if (r.w < 1 || r.h < 1) { deps.render(); return; }
    selectionBounds = { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) };
    const path = new Path2D();
    path.rect(r.x, r.y, r.w, r.h);
    selection = { path, type: 'rect' };
    deps.render();
  }

  function updateCropResize(p) {
    const r = resizeRect(cropResize.orig, cropResize.h, p);
    cropRect = r;
    updateCropOverlay();
  }

  function updateHoverCursor(p) {
    if (tool === 'marquee' && selection && selection.type === 'rect') {
      const h = hitSelHandle(p);
      view.style.cursor = h ? h.cur : 'crosshair';
    } else if (shapePending && SHAPE_TOOLS.includes(tool)) {
      const h = hitShapeHandle(p);
      view.style.cursor = h ? h.cur : (hitShapeBody(p) ? 'move' : 'crosshair');
    }
  }

  function getSelectionHandles() {
    return selection && selection.type === 'rect' && selectionBounds ? handlePoints(selectionBounds) : null;
  }

  function finishSelection() {    const path = new Path2D();
    selectionBounds = null;
    if (tool === 'marquee' && selDrag) {
      const x = Math.min(selDrag.x0, selDrag.x1), y = Math.min(selDrag.y0, selDrag.y1);
      const w = Math.abs(selDrag.x1 - selDrag.x0), h = Math.abs(selDrag.y1 - selDrag.y0);
      if (w >= 2 && h >= 2) {
        path.rect(x, y, w, h);
        selection = { path, type: 'rect' };
        selectionBounds = { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
      }
    } else if (tool === 'lasso' && lassoPoints && lassoPoints.length > 2) {
      let minX = lassoPoints[0].x, minY = lassoPoints[0].y, maxX = lassoPoints[0].x, maxY = lassoPoints[0].y;
      path.moveTo(lassoPoints[0].x, lassoPoints[0].y);
      for (let i = 1; i < lassoPoints.length; i++) {
        path.lineTo(lassoPoints[i].x, lassoPoints[i].y);
        minX = Math.min(minX, lassoPoints[i].x);
        minY = Math.min(minY, lassoPoints[i].y);
        maxX = Math.max(maxX, lassoPoints[i].x);
        maxY = Math.max(maxY, lassoPoints[i].y);
      }
      path.closePath();
      selection = { path, type: 'lasso' };
      selectionBounds = { x: Math.round(minX), y: Math.round(minY), w: Math.round(maxX - minX), h: Math.round(maxY - minY) };
    }
    selDrag = null;
    lassoPoints = null;
    deps.render();
    if (selection) deps.setStatus('Sélection active : Ctrl+C copie, Suppr efface, Ctrl+D désélectionne.');
  }

  function deleteSelection() {
    if (!selection) return;
    const L = activeLayer();
    if (!L) return;
    const o = offset();
    const ctx = L.ctx;
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.translate(-o.x, -o.y);
    ctx.fill(selection.path);
    ctx.restore();
    deps.pushHistory();
    deps.render();
  }

  function clearSelection() {
    if (!selection) return;
    selection = null;
    selectionBounds = null;
    deps.render();
  }

  function makeGradient(ctx, s, o) {
    const { color, gradientType, gradientTo } = opts();
    const endColor = gradientTo === 'white' ? '#ffffff' : gradientTo === 'black' ? '#000000' : hexToRgba(color, 0);
    const x0 = s.x0 - o.x, y0 = s.y0 - o.y, x1 = s.x1 - o.x, y1 = s.y1 - o.y;
    const g = gradientType === 'radial'
      ? ctx.createRadialGradient(x0, y0, 0, x0, y0, Math.max(Math.hypot(x1 - x0, y1 - y0), 1))
      : ctx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, color);
    g.addColorStop(1, endColor);
    return g;
  }

  function bakeGradient() {
    const L = activeLayer();
    if (L && shapePreview && shapePreview.type === 'gradient') {
      const ctx = L.ctx;
      const o = offset();
      const clipped = applySelClip(ctx, o);
      ctx.save();
      ctx.globalAlpha = opts().alpha;
      ctx.fillStyle = makeGradient(ctx, shapePreview, o);
      ctx.fillRect(0, 0, L.canvas.width, L.canvas.height);
      ctx.restore();
      if (clipped) ctx.restore();
      deps.pushHistory();
    }
    shapePreview = null;
    deps.render();
  }

  function onDown(e) {
    if (e.button !== 0 || !deps.getProject()) return;
    const p = imgPoint(e);
    if (tool === 'pan') {
      dragging = true;
      start = { x: e.clientX, y: e.clientY };
      e.preventDefault();
      return;
    }
    const L = activeLayer();
    if (!L || !L.visible) { deps.setStatus('Calque actif masqué ou absent.'); return; }
    dragging = true;
    start = p;
    last = null;

    if (SHAPE_TOOLS.includes(tool)) {
      if (shapePending) {
        const h = hitShapeHandle(p);
        if (h) {
          shapeDrag = { mode: 'resize', h: h.name, orig: { ...shapePreview }, start: p };
          return;
        }
        if (hitShapeBody(p)) {
          shapeDrag = { mode: 'move', orig: { ...shapePreview }, start: p };
          return;
        }
        bakeShape();
      }
      shapePending = false;
      shapeDrag = null;
      return;
    }

    if (tool === 'brush' || tool === 'eraser' || tool === 'pencil') {
      strokeTo(p);
    } else if (tool === 'clone') {
      if (e.altKey) {
        cloneSource = { x: p.x, y: p.y };
        cloneOffset = null;
        deps.setStatus('Source du tampon définie : peignez pour cloner.');
        dragging = false;
        return;
      }
      if (!cloneSource) { deps.setStatus('Définissez d\'abord la source : Alt+clic.'); dragging = false; return; }
      if (!cloneOffset) cloneOffset = { dx: p.x - cloneSource.x, dy: p.y - cloneSource.y };
      cloneSnapshot = document.createElement('canvas');
      cloneSnapshot.width = L.canvas.width;
      cloneSnapshot.height = L.canvas.height;
      cloneSnapshot.getContext('2d').drawImage(L.canvas, 0, 0);
      cloneTarget = p;
      cloneStamp(p);
    } else if (tool === 'marquee' || tool === 'lasso') {
      if (tool === 'marquee') {
        const h = hitSelHandle(p);
        if (h) {
          selResize = { h: h.name, orig: { ...selectionBounds }, start: { x: p.x, y: p.y } };
          view.style.cursor = h.cur;
          return;
        }
      }
      selDrag = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
      lassoPoints = [p];
    } else if (tool === 'gradient') {
      shapePreview = { type: 'gradient', x0: p.x, y0: p.y, x1: p.x, y1: p.y };
    } else if (tool === 'move') {
      if (pasteFloat) {
        const lx = p.x - pasteFloat.x, ly = p.y - pasteFloat.y;
        if (lx >= 0 && ly >= 0 && lx <= pasteFloat.canvas.width && ly <= pasteFloat.canvas.height) {
          pasteOrigin = { x: pasteFloat.x, y: pasteFloat.y };
          draggingPaste = true;
          return;
        }
      }
      layerOrigin = { x: L.x, y: L.y };
    } else if (tool === 'fill') {
      const o = offset();
      const snap = document.createElement('canvas');
      snap.width = L.canvas.width;
      snap.height = L.canvas.height;
      snap.getContext('2d').drawImage(L.canvas, 0, 0);
      if (floodFill(L.ctx, p.x - o.x, p.y - o.y, opts().color, opts().tolerance)) {
        if (selection) {
          const inside = maskCanvas(L.canvas, o, true);
          const outside = maskCanvas(snap, o, false);
          L.ctx.save();
          L.ctx.globalCompositeOperation = 'copy';
          L.ctx.drawImage(outside, 0, 0);
          L.ctx.globalCompositeOperation = 'source-over';
          L.ctx.drawImage(inside, 0, 0);
          L.ctx.restore();
        }
        deps.render();
        deps.pushHistory();
      }
      dragging = false;
    } else if (tool === 'eyedropper') {
      deps.pickColor(p.x, p.y);
      dragging = false;
    } else if (tool === 'text') {
      if (!opts().text) { deps.setStatus('Saisissez d\'abord un texte dans les options de l\'outil.'); dragging = false; return; }
      if (textFloat) {
        const L = textFloat.layer;
        const lx = p.x - L.x - L.canvas.width / 2;
        const ly = p.y - L.y - L.canvas.height / 2;
        if (Math.abs(lx) <= textFloat.w / 2 + 6 && Math.abs(ly) <= textFloat.h / 2 + 6) {
          layerOrigin = { x: L.x, y: L.y };
          return;
        }
        L.x = Math.round(p.x - L.canvas.width / 2);
        L.y = Math.round(p.y - L.canvas.height / 2);
        deps.render();
        dragging = false;
        return;
      }
      const prevActive = deps.getActiveLayerIndex ? deps.getActiveLayerIndex() : null;
      const L = deps.createTextLayer ? deps.createTextLayer(`Texte — ${opts().text.slice(0, 24)}`) : null;
      if (!L) return;
      L.x = Math.round(p.x - L.canvas.width / 2);
      L.y = Math.round(p.y - L.canvas.height / 2);
      textFloat = { layer: L, w: 0, h: 0, prevActive };
      drawFloatText();
      view.style.cursor = 'move';
      deps.render();
      dragging = false;
      deps.setStatus('Texte flottant : glissez-le, ajustez taille/style, Entrée pour valider, Échap pour annuler.');
    } else if (tool === 'crop') {
      cropRect = { x: p.x, y: p.y, w: 0, h: 0 };
      updateCropOverlay();
    }
  }

  function onMove(e) {
    const p = imgPoint(e);
    deps.setPointer(p);
    if (!dragging) { updateHoverCursor(p); return; }
    if (selResize) { updateSelResize(p); return; }
    if (cropResize) { updateCropResize(p); return; }
    if (shapeDrag) { updateShapeDrag(p); return; }
    if (tool === 'pan') {
      deps.panBy(e.clientX - start.x, e.clientY - start.y);
      start = { x: e.clientX, y: e.clientY };
      return;
    }
    if (tool === 'brush' || tool === 'eraser' || tool === 'pencil') {
      strokeTo(p);
    } else if (tool === 'clone') {
      const L = activeLayer();
      if (e.altKey) {
        cloneSource = { x: p.x, y: p.y };
        cloneOffset = null;
        deps.setStatus('Source du tampon définie : peignez pour cloner.');
        dragging = false;
        return;
      }
      if (!cloneSource) { deps.setStatus('Définissez d\'abord la source : Alt+clic.'); dragging = false; return; }
      if (!cloneOffset) cloneOffset = { dx: p.x - cloneSource.x, dy: p.y - cloneSource.y };
      cloneTarget = p;
      cloneStamp(p);
    } else if (tool === 'marquee' || tool === 'lasso') {
      if (!selDrag) { selDrag = { x0: p.x, y0: p.y, x1: p.x, y1: p.y }; lassoPoints = [p]; }
      selDrag.x1 = p.x;
      selDrag.y1 = p.y;
      if (tool === 'lasso' && lassoPoints) lassoPoints.push(p);
      deps.render();
    } else if (tool === 'gradient') {
      if (shapePreview) { shapePreview.x1 = p.x; shapePreview.y1 = p.y; }
      deps.render();
    } else if (tool === 'text' && textFloat) {
      const L = textFloat.layer;
      L.x = layerOrigin.x + Math.round(p.x - start.x);
      L.y = layerOrigin.y + Math.round(p.y - start.y);
      deps.render();
    } else if (tool === 'move') {
      const L = activeLayer();
      if (draggingPaste && pasteFloat) {
        pasteFloat.x = pasteOrigin.x + Math.round(p.x - start.x);
        pasteFloat.y = pasteOrigin.y + Math.round(p.y - start.y);
        deps.render();
        return;
      }
      L.x = layerOrigin.x + Math.round(p.x - start.x);
      L.y = layerOrigin.y + Math.round(p.y - start.y);
      deps.render();
    } else if (tool === 'line' || tool === 'rect' || tool === 'ellipse' || tool === 'circle' || tool === 'square') {
      let x1 = p.x, y1 = p.y;
      if ((p.shift || tool === 'circle' || tool === 'square') && start) {
        if (tool === 'line') {
          const dx = p.x - start.x, dy = p.y - start.y;
          if (Math.abs(dx) > Math.abs(dy)) y1 = start.y; else x1 = start.x;
        } else {
          const s = Math.max(Math.abs(p.x - start.x), Math.abs(p.y - start.y));
          x1 = start.x + Math.sign(p.x - start.x) * s;
          y1 = start.y + Math.sign(p.y - start.y) * s;
        }
      }
      shapePreview = { type: tool, x0: start.x, y0: start.y, x1, y1 };
      deps.render();
    } else if (tool === 'crop' && cropRect) {
      cropRect.w = p.x - cropRect.x;
      cropRect.h = p.y - cropRect.y;
      updateCropOverlay();
    }
  }

  function onUp() {
    if (!dragging) return;
    dragging = false;
    if (selResize) { selResize = null; return; }
    if (cropResize) { cropResize = null; return; }
    cloneTarget = null;
    if (draggingPaste) {
      draggingPaste = false;
      deps.render();
      return;
    }
    if (tool === 'brush' || tool === 'eraser' || tool === 'pencil' || tool === 'clone' || tool === 'move') {
      deps.pushHistory();
      deps.render();
    } else if (SHAPE_TOOLS.includes(tool)) {
      if (shapeDrag) {
        shapeDrag = null;
        view.style.cursor = 'crosshair';
      } else {
        shapePending = true;
        deps.setStatus('Forme en attente : poignées pour redimensionner, glissez-la pour la déplacer, Entrée ou double-clic pour valider, Échap pour annuler.');
      }
      deps.render();
    } else if (tool === 'marquee' || tool === 'lasso') {
      finishSelection();
    } else if (tool === 'gradient') {
      bakeGradient();
    }
  }

  function bakeShape() {
    const L = activeLayer();
    if (L && shapePreview) {
      const ctx = L.ctx;
      const o = offset();
      const { color, stroke, filled } = opts();
      const { type, x0: rx0, y0: ry0, x1: rx1, y1: ry1 } = shapePreview;
      const x0 = rx0 - o.x, y0 = ry0 - o.y, x1 = rx1 - o.x, y1 = ry1 - o.y;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = stroke;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (type === 'line') {
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      } else {
        const x = Math.min(x0, x1), y = Math.min(y0, y1);
        const w = Math.abs(x1 - x0), h = Math.abs(y1 - y0);
        ctx.beginPath();
        if (type === 'rect' || type === 'square') ctx.rect(x, y, w, h);
        else ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
        if (filled) ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
      deps.pushHistory();
    }
    shapePreview = null;
    shapePending = false;
    shapeDrag = null;
    deps.render();
  }

  let textFloat = null;
  let pasteFloat = null;
  let pastePrevTool = 'marquee';
  let draggingPaste = false;
  let pasteOrigin = null;

  function commitPasteFloat() {
    if (!pasteFloat) { deps.setStatus('Aucun collage flottant à valider.'); return; }
    const L = activeLayer();
    if (L) {
      const o = offset();
      const clipped = applySelClip(L.ctx, o);
      L.ctx.drawImage(pasteFloat.canvas, pasteFloat.x - o.x, pasteFloat.y - o.y);
      if (clipped) L.ctx.restore();
    }
    pasteFloat = null;
    draggingPaste = false;
    deps.pushHistory();
    applyTool(pastePrevTool || 'marquee');
    deps.render();
    deps.setStatus('Collage intégré au calque actif — Annuler (Ctrl+Z) pour revenir.');
  }

  function cancelPasteFloat() {
    if (!pasteFloat) return;
    pasteFloat = null;
    draggingPaste = false;
    applyTool(pastePrevTool || 'marquee');
    deps.render();
    deps.setStatus('Collage annulé.');
  }

  function drawFloatText() {
    const t = textFloat;
    if (!t) return;
    const { color, text, textSize, font, bold } = opts();
    const L = t.layer;
    const ctx = L.ctx;
    ctx.clearRect(0, 0, L.canvas.width, L.canvas.height);
    ctx.save();
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `${bold ? 'bold ' : ''}${textSize}px ${font}`;
    ctx.fillText(text, L.canvas.width / 2, L.canvas.height / 2);
    t.w = Math.max(ctx.measureText(text).width, 10);
    t.h = textSize * 1.25;
    ctx.restore();
  }

  function commitFloatingText() {
    if (!textFloat) { deps.setStatus('Aucun texte flottant à valider.'); return; }
    const L = textFloat.layer;
    const prevActive = textFloat.prevActive;
    textFloat = null;
    if (deps.commitTextLayer) deps.commitTextLayer(L);
    else if (prevActive != null && deps.setActiveLayerIndex) deps.setActiveLayerIndex(prevActive);
    deps.pushHistory();
    if (tool === 'text') view.style.cursor = TOOL_CURSORS.text || 'text';
    deps.render();
    deps.setStatus('Texte validé et fusionné avec le calque du dessous — Annuler (Ctrl+Z) pour revenir.');
  }

  function cancelFloatingText() {
    if (!textFloat) return;
    const L = textFloat.layer;
    textFloat = null;
    if (deps.removeLayer) deps.removeLayer(L);
    if (tool === 'text') view.style.cursor = TOOL_CURSORS.text || 'text';
    deps.render();
    deps.setStatus('Texte annulé.');
  }

  function updateCropOverlay() {
    if (!cropRect) { overlay.hidden = true; cropNorm = null; onCropChange(null); return; }
    const x = Math.min(cropRect.x, cropRect.x + cropRect.w);
    const y = Math.min(cropRect.y, cropRect.y + cropRect.h);
    const w = Math.abs(cropRect.w), h = Math.abs(cropRect.h);
    if (w < 2 || h < 2) { overlay.hidden = true; cropNorm = null; onCropChange(null); return; }
    overlay.hidden = false;
    cropNorm = { x, y, w, h };
    overlay.style.left = x + 'px';
    overlay.style.top = y + 'px';
    overlay.style.width = w + 'px';
    overlay.style.height = h + 'px';
    onCropChange({ x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) });
  }

  function applyCrop() {
    if (!cropRect) return;
    const x = Math.min(cropRect.x, cropRect.x + cropRect.w);
    const y = Math.min(cropRect.y, cropRect.y + cropRect.h);
    const w = Math.round(Math.abs(cropRect.w)), h = Math.round(Math.abs(cropRect.h));
    cancelCrop();
    if (w >= 2 && h >= 2) deps.cropTo(Math.round(x), Math.round(y), w, h);
  }

  function cancelCrop() {
    cropRect = null;
    updateCropOverlay();
  }

  view.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  view.addEventListener('dblclick', () => { if (tool === 'crop') applyCrop(); else if (SHAPE_TOOLS.includes(tool) && shapePending) bakeShape(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (pasteFloat) { cancelPasteFloat(); return; }
      if (shapePending && SHAPE_TOOLS.includes(tool)) { shapePreview = null; shapePending = false; deps.render(); return; }
      if (tool === 'text' && textFloat) { cancelFloatingText(); return; }
      if (tool === 'crop') cancelCrop();
      else if (tool === 'marquee' || tool === 'lasso') {
        selDrag = null;
        lassoPoints = null;
        deps.render();
      }
      return;
    }
    if (e.key === 'Enter') {
      if (shapePending && SHAPE_TOOLS.includes(tool)) { e.preventDefault(); bakeShape(); }
      else if (tool === 'crop') { e.preventDefault(); applyCrop(); }
      else if (pasteFloat) { e.preventDefault(); commitPasteFloat(); }
      else if (tool === 'text' && textFloat) { e.preventDefault(); commitFloatingText(); }
      return;
    }
    if (tool !== 'crop') return;
  });

  const cursorSvg = (inner, hx, hy) => `url("data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24' fill='none' stroke-linecap='round' stroke-linejoin='round'>${inner}</svg>`)}") ${hx} ${hy}, crosshair`;
  const outline = (d) => `<path d='${d}' stroke='black' stroke-width='3.5'/><path d='${d}' stroke='white' stroke-width='1.5'/>`;
  const TOOL_CURSORS = {
    pencil: cursorSvg(outline('M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z'), 2, 22),
    brush: cursorSvg(outline('m9.06 11.9 8.07-8.06a2.85 2.85 0 1 1 4.03 4.03l-8.06 8.08') + outline('M7.07 14.94c-1.66 0-3 1.35-3 3.02 0 1.33-2.5 1.52-2 2.02 1.08 1.1 2.49 2.02 4 2.02 2.2 0 4-1.8 4-4.04a3.01 3.01 0 0 0-3-3.02z'), 4, 21),
    eraser: cursorSvg(outline('m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21') + outline('M22 21H7') + outline('m5 11 9 9'), 3, 3),
    fill: cursorSvg(outline('m19 11-8-8-8.6 8.6a2 2 0 0 0 0 2.8l5.2 5.2c.8.8 2 .8 2.8 0L19 11Z') + outline('m5 2 5 5') + outline('M2 13h15'), 5, 16),
    eyedropper: cursorSvg(outline('m2 22 1-1h3l9-9') + outline('M3 21v-3l9-9') + outline('m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4Z'), 2, 22),
    clone: cursorSvg(outline('M5 22h14') + outline('M19.27 13.73A2.5 2.5 0 0 0 17.5 13h-11A2.5 2.5 0 0 0 4 15.5V17a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-1.5c0-.66-.26-1.3-.73-1.77Z') + outline('M14 13V8.5C14 7 15 7 15 5a3 3 0 0 0-6 0c0 2 1 2 1 3.5V13'), 12, 22),
    text: cursorSvg(outline('M4 7V4h16v3') + outline('M9 20h6') + outline('M12 4v16'), 12, 12),
  };

  function applyTool(name) {
    if (tool === 'text' && textFloat && name !== 'text') commitFloatingText();
    if (pasteFloat && name !== 'move') commitPasteFloat();
    if (tool === 'crop' && name !== 'crop') cancelCrop();
    if ((tool === 'line' || tool === 'rect' || tool === 'ellipse' || tool === 'circle' || tool === 'square' || tool === 'gradient') && shapePreview) {
      shapePreview = null;
      shapePending = false;
      shapeDrag = null;
      deps.render();
    }
    if ((tool === 'marquee' || tool === 'lasso') && (selDrag || lassoPoints)) {
      selDrag = null;
      lassoPoints = null;
      deps.render();
    }
    const keepsSelection = ['marquee', 'lasso', 'brush', 'eraser', 'pencil', 'fill', 'clone'].includes(name);
    if (!keepsSelection && selection) {
      selection = null;
      selectionBounds = null;
    }
    tool = name;
    view.style.cursor = TOOL_CURSORS[name]
      || (name === 'pan' ? 'grab'
        : name === 'move' ? 'move'
        : name === 'text' ? 'text'
        : 'crosshair');
    if (deps.onToolChanged) deps.onToolChanged(name);
  }

  return {
    getTool: () => tool,
    getShapePreview: () => shapePreview,
    getShapePending: () => shapePending && SHAPE_TOOLS.includes(tool),
    getShapeHandles,
    getCloneMarker: () => (tool === 'clone' && dragging && cloneSource && cloneOffset && cloneTarget)
      ? { x: cloneTarget.x - cloneOffset.dx, y: cloneTarget.y - cloneOffset.dy }
      : null,
    setTool: applyTool,
    getActiveTool: () => tool,
    setCropCallback(fn) { onCropChange = fn; },
    applyCrop,
    hasFloatingText: () => !!textFloat,
    updateFloatingText() { if (textFloat) { drawFloatText(); deps.render(); } },
    commitFloatingText,
    cancelFloatingText,
    getPasteFloat: () => pasteFloat,
    startPasteFloat(canvas, x, y, returnTool) {
      if (pasteFloat) commitPasteFloat();
      pastePrevTool = returnTool || 'marquee';
      const P = deps.getProject();
      let nx = Math.round(x) + 14;
      let ny = Math.round(y) + 14;
      if (P) {
        nx = Math.max(0, Math.min(nx, P.width - canvas.width));
        ny = Math.max(0, Math.min(ny, P.height - canvas.height));
      }
      pasteFloat = { canvas, x: nx, y: ny };
      draggingPaste = false;
      applyTool('move');
      deps.render();
      deps.setStatus('Collage flottant : glissez-le avec ✥, Entrée pour l\'intégrer, Échap pour annuler.');
    },
    commitPasteFloat,
    cancelPasteFloat,
    getSelectionHandles,
    resetForNewProject() {
      cancelCrop();
      textFloat = null;
      pasteFloat = null;
      draggingPaste = false;
      selection = null;
      selectionBounds = null;
      selDrag = null;
      lassoPoints = null;
      cloneSource = null;
      cloneOffset = null;
      cloneSnapshot = null;
      cloneTarget = null;
      shapePreview = null;
      shapePending = false;
      shapeDrag = null;
      deps.render();
    },
    isPanning: () => dragging && tool === 'pan',
    getSelection: () => selection,
    hasSelection: () => !!selection,
    getSelectionBounds: () => selectionBounds,
    getSelectionPreview: () => {
      if (tool === 'marquee' && selDrag) return { type: 'rect', x0: selDrag.x0, y0: selDrag.y0, x1: selDrag.x1, y1: selDrag.y1 };
      if (tool === 'lasso' && lassoPoints && lassoPoints.length > 1) return { type: 'lasso', points: lassoPoints };
      return null;
    },
    clearSelection,
    deleteSelection,
  };
}
