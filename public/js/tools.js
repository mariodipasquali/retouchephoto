import { hexToRgba, floodFill } from './filters.js';

export function createToolController(deps) {
  const view = document.getElementById('view');
  const overlay = document.getElementById('crop-overlay');
  const container = document.getElementById('canvas-container');

  let tool = 'move';
  let dragging = false;
  let last = null;
  let start = null;
  let layerOrigin = null;
  let shapePreview = null;
  let cropRect = null;
  let onCropChange = () => {};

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
    const { color, size, alpha, hardness } = opts();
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

  function strokeTo(p) {
    const ctx = activeLayer().ctx;
    const o = offset();
    const q = { x: p.x - o.x, y: p.y - o.y };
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
    last = q;
    deps.render();
  }

  function onDown(e) {
    if (e.button !== 0 || !deps.getProject()) return;
    const p = imgPoint(e);
    if (tool === 'pan') {
      dragging = true;
      start = { x: e.clientX, y: e.clientY, sl: container.scrollLeft, st: container.scrollTop };
      e.preventDefault();
      return;
    }
    const L = activeLayer();
    if (!L || !L.visible) { deps.setStatus('Calque actif masqué ou absent.'); return; }
    dragging = true;
    start = p;
    last = null;

    if (tool === 'brush' || tool === 'eraser') {
      strokeTo(p);
    } else if (tool === 'move') {
      layerOrigin = { x: L.x, y: L.y };
    } else if (tool === 'fill') {
      const o = offset();
      if (floodFill(L.ctx, p.x - o.x, p.y - o.y, opts().color, opts().tolerance)) {
        deps.render();
        deps.pushHistory();
      }
      dragging = false;
    } else if (tool === 'eyedropper') {
      deps.pickColor(p.x, p.y);
      dragging = false;
    } else if (tool === 'text') {
      drawText(p);
      dragging = false;
    } else if (tool === 'crop') {
      cropRect = { x: p.x, y: p.y, w: 0, h: 0 };
      updateCropOverlay();
    }
  }

  function onMove(e) {
    const p = imgPoint(e);
    deps.setPointer(p);
    if (!dragging) return;
    if (tool === 'pan') {
      container.scrollLeft = start.sl - (e.clientX - start.x);
      container.scrollTop = start.st - (e.clientY - start.y);
      return;
    }
    if (tool === 'brush' || tool === 'eraser') {
      strokeTo(p);
    } else if (tool === 'move') {
      const L = activeLayer();
      L.x = layerOrigin.x + Math.round(p.x - start.x);
      L.y = layerOrigin.y + Math.round(p.y - start.y);
      deps.render();
    } else if (tool === 'line' || tool === 'rect' || tool === 'ellipse') {
      let x1 = p.x, y1 = p.y;
      if (p.shift && start) {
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
    if (tool === 'brush' || tool === 'eraser' || tool === 'move') {
      deps.pushHistory();
      deps.render();
    } else if (tool === 'line' || tool === 'rect' || tool === 'ellipse') {
      bakeShape();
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
        if (type === 'rect') ctx.rect(x, y, w, h);
        else ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
        if (filled) ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
      deps.pushHistory();
    }
    shapePreview = null;
    deps.render();
  }

  function drawText(p) {
    const L = activeLayer();
    const { color } = opts();
    const text = opts().text;
    if (!L) return;
    if (!text) { deps.setStatus('Saisissez d\'abord un texte dans les options de l\'outil.'); return; }
    const o = offset();
    const ctx = L.ctx;
    ctx.save();
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `${opts().bold ? 'bold ' : ''}${opts().textSize}px ${opts().font}`;
    ctx.fillText(text, p.x - o.x, p.y - o.y);
    ctx.restore();
    deps.pushHistory();
    deps.render();
  }

  function updateCropOverlay() {
    const { getProject, getZoom } = deps;
    if (!cropRect) { overlay.hidden = true; onCropChange(null); return; }
    const x = Math.min(cropRect.x, cropRect.x + cropRect.w);
    const y = Math.min(cropRect.y, cropRect.y + cropRect.h);
    const w = Math.abs(cropRect.w), h = Math.abs(cropRect.h);
    if (w < 2 || h < 2) { overlay.hidden = true; onCropChange(null); return; }
    const z = getZoom();
    overlay.hidden = false;
    overlay.style.left = x * z + 'px';
    overlay.style.top = y * z + 'px';
    overlay.style.width = w * z + 'px';
    overlay.style.height = h * z + 'px';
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
  view.addEventListener('dblclick', () => { if (tool === 'crop') applyCrop(); });
  document.addEventListener('keydown', (e) => {
    if (tool !== 'crop') return;
    if (e.key === 'Enter') { e.preventDefault(); applyCrop(); }
    if (e.key === 'Escape') cancelCrop();
  });

  return {
    setTool(name) {
      if (tool === 'crop' && name !== 'crop') cancelCrop();
      if ((tool === 'line' || tool === 'rect' || tool === 'ellipse') && shapePreview) {
        shapePreview = null;
        deps.render();
      }
      tool = name;
      view.style.cursor = name === 'pan' ? 'grab'
        : name === 'move' ? 'move'
        : name === 'text' ? 'text'
        : name === 'eyedropper' ? 'crosshair'
        : 'crosshair';
    },
    getTool: () => tool,
    getShapePreview: () => shapePreview,
    setCropCallback(fn) { onCropChange = fn; },
    isPanning: () => dragging && tool === 'pan',
  };
}
