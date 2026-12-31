import { buildFilter, hasAdjustment, defaultAdjustments, sharpenLayer, hexToRgba } from './filters.js?v=1.0.49';
import { createToolController } from './tools.js?v=1.0.73';

const APP_VERSION = '1.0.76';
const $ = (id) => document.getElementById(id);
const view = $('view');
const vctx = view.getContext('2d', { willReadFrequently: true });
const stage = $('canvas-stage');
const container = $('canvas-container');

let project = null;
let layers = [];
let docs = [];
let activeDoc = -1;
let activeIndex = -1;
let history = [];
let historyIndex = -1;
let zoom = 1;
let panX = 0;
let panY = 0;
let sharpenPreviewCanvas = null;
let sharpenTimer = null;
let lastCancelledPreview = null;

let adjustments = defaultAdjustments();
let toolOptions = {
  color: '#e74c3c', size: 20, alpha: 1, hardness: 0.8,
  tolerance: 32, text: '', textSize: 48, font: 'Arial', bold: true,
  stroke: 4, filled: false,
  gradientType: 'linear', gradientTo: 'transparent',
  textOwnLayer: true,
};

class Layer {
  constructor(w, h, name, fill) {
    this.name = name;
    this.canvas = document.createElement('canvas');
    this.canvas.width = w;
    this.canvas.height = h;
    this.visible = true;
    this.opacity = 1;
    this.blend = 'source-over';
    this.x = 0;
    this.y = 0;
    if (fill === 'white') {
      const c = this.canvas.getContext('2d');
      c.fillStyle = '#ffffff';
      c.fillRect(0, 0, w, h);
    }
  }
  get ctx() { return this.canvas.getContext('2d'); }
  clone() {
    const l = new Layer(this.canvas.width, this.canvas.height, this.name);
    l.visible = this.visible;
    l.opacity = this.opacity;
    l.blend = this.blend;
    l.x = this.x;
    l.y = this.y;
    l.ctx.drawImage(this.canvas, 0, 0);
    return l;
  }
}

/* ---------- render ---------- */

function activeLayer() { return layers[activeIndex] || null; }

function render() {
  if (!project) return;
  vctx.clearRect(0, 0, project.width, project.height);
  const preview = hasAdjustment(adjustments) ? adjustments : null;
  for (let i = 0; i < layers.length; i++) {
    const L = layers[i];
    if (!L.visible || L.opacity === 0) continue;
    vctx.save();
    vctx.globalAlpha = L.opacity;
    vctx.globalCompositeOperation = L.blend;
    const rotPreview = i === activeIndex && tools.getActiveTool() === 'rotate' && rotAngle ? rotAngle * Math.PI / 180 : 0;
    if (rotPreview) {
      const ccx = L.x + L.canvas.width / 2, ccy = L.y + L.canvas.height / 2;
      vctx.translate(ccx, ccy);
      vctx.rotate(rotPreview);
      vctx.translate(-ccx, -ccy);
    }
    if (i === activeIndex && preview) {
      vctx.filter = buildFilter({ ...preview, sharpen: 0 });
      vctx.drawImage(preview.sharpen > 0 && sharpenPreviewCanvas ? sharpenPreviewCanvas : L.canvas, L.x, L.y);
    } else {
      vctx.drawImage(L.canvas, L.x, L.y);
    }
    vctx.restore();
  }
  const sel = tools.getSelection();
  if (sel) {
    vctx.save();
    vctx.lineWidth = Math.max(1, 1 / zoom);
    vctx.strokeStyle = 'rgba(0,0,0,.85)';
    vctx.stroke(sel.path);
    vctx.setLineDash([6 / zoom, 4 / zoom]);
    vctx.strokeStyle = '#ffffff';
    vctx.stroke(sel.path);
    vctx.restore();
  }
  const selHandles = tools.getActiveTool() === 'marquee' ? tools.getSelectionHandles() : null;
  if (selHandles) {
    const hs = 4 / zoom;
    vctx.save();
    vctx.lineWidth = Math.max(1, 1 / zoom);
    vctx.strokeStyle = 'rgba(0,0,0,.8)';
    vctx.fillStyle = '#ffffff';
    for (const h of selHandles) {
      vctx.beginPath();
      vctx.rect(h.x - hs, h.y - hs, hs * 2, hs * 2);
      vctx.fill();
      vctx.stroke();
    }
    vctx.restore();
  }
  const shapeHandles = tools.getShapeHandles ? tools.getShapeHandles() : null;
  if (shapeHandles) {
    const hs = 4 / zoom;
    vctx.save();
    vctx.lineWidth = Math.max(1, 1 / zoom);
    vctx.strokeStyle = 'rgba(0,0,0,.8)';
    vctx.fillStyle = '#4f8cff';
    for (const h of shapeHandles) {
      vctx.beginPath();
      vctx.rect(h.x - hs, h.y - hs, hs * 2, hs * 2);
      vctx.fill();
      vctx.stroke();
    }
    vctx.restore();
  }
  const cm = tools.getCloneMarker ? tools.getCloneMarker() : null;
  if (cm) {
    const s = 9 / zoom;
    vctx.save();
    vctx.lineWidth = Math.max(2, 3 / zoom);
    vctx.strokeStyle = 'rgba(0,0,0,.75)';
    vctx.beginPath();
    vctx.moveTo(cm.x - s, cm.y);
    vctx.lineTo(cm.x + s, cm.y);
    vctx.moveTo(cm.x, cm.y - s);
    vctx.lineTo(cm.x, cm.y + s);
    vctx.stroke();
    vctx.beginPath();
    vctx.arc(cm.x, cm.y, s, 0, Math.PI * 2);
    vctx.stroke();
    vctx.lineWidth = Math.max(1, 1 / zoom);
    vctx.strokeStyle = '#ffffff';
    vctx.beginPath();
    vctx.moveTo(cm.x - s, cm.y);
    vctx.lineTo(cm.x + s, cm.y);
    vctx.moveTo(cm.x, cm.y - s);
    vctx.lineTo(cm.x, cm.y + s);
    vctx.stroke();
    vctx.beginPath();
    vctx.arc(cm.x, cm.y, s, 0, Math.PI * 2);
    vctx.stroke();
    vctx.restore();
  }
  const sp = tools.getSelectionPreview ? tools.getSelectionPreview() : null;
  if (sp) {
    vctx.save();
    vctx.lineWidth = Math.max(1, 1 / zoom);
    vctx.strokeStyle = 'rgba(0,0,0,.85)';
    if (sp.type === 'rect') {
      vctx.strokeRect(Math.min(sp.x0, sp.x1), Math.min(sp.y0, sp.y1), Math.abs(sp.x1 - sp.x0), Math.abs(sp.y1 - sp.y0));
    } else {
      vctx.beginPath();
      vctx.moveTo(sp.points[0].x, sp.points[0].y);
      for (let i = 1; i < sp.points.length; i++) vctx.lineTo(sp.points[i].x, sp.points[i].y);
      vctx.stroke();
    }
    vctx.setLineDash([5 / zoom, 4 / zoom]);
    vctx.strokeStyle = '#ffffff';
    if (sp.type === 'rect') {
      vctx.strokeRect(Math.min(sp.x0, sp.x1), Math.min(sp.y0, sp.y1), Math.abs(sp.x1 - sp.x0), Math.abs(sp.y1 - sp.y0));
    } else {
      vctx.beginPath();
      vctx.moveTo(sp.points[0].x, sp.points[0].y);
      for (let i = 1; i < sp.points.length; i++) vctx.lineTo(sp.points[i].x, sp.points[i].y);
      vctx.stroke();
    }
    vctx.restore();
  }
  const pf = tools.getPasteFloat ? tools.getPasteFloat() : null;
  if (pf) {
    vctx.drawImage(pf.canvas, pf.x, pf.y);
    vctx.save();
    vctx.lineWidth = Math.max(2, 2 / zoom);
    vctx.setLineDash([7 / zoom, 5 / zoom]);
    vctx.strokeStyle = '#4f8cff';
    vctx.strokeRect(pf.x - 1, pf.y - 1, pf.canvas.width + 2, pf.canvas.height + 2);
    vctx.restore();
  }
  drawShapePreview();
}

function drawShapePreview() {
  const s = tools.getShapePreview();
  if (!s) return;
  const pending = tools.getShapePending ? tools.getShapePending() : false;
  if (s.type === 'gradient') {
    const endColor = toolOptions.gradientTo === 'white' ? '#ffffff'
      : toolOptions.gradientTo === 'black' ? '#000000'
      : hexToRgba(toolOptions.color, 0);
    const g = toolOptions.gradientType === 'radial'
      ? vctx.createRadialGradient(s.x0, s.y0, 0, s.x0, s.y0, Math.max(Math.hypot(s.x1 - s.x0, s.y1 - s.y0), 1))
      : vctx.createLinearGradient(s.x0, s.y0, s.x1, s.y1);
    g.addColorStop(0, toolOptions.color);
    g.addColorStop(1, endColor);
    vctx.save();
    vctx.globalAlpha = toolOptions.alpha;
    vctx.fillStyle = g;
    vctx.fillRect(0, 0, view.width, view.height);
    vctx.restore();
    vctx.save();
    vctx.fillStyle = toolOptions.color;
    vctx.beginPath();
    vctx.arc(s.x0, s.y0, 4 / zoom, 0, Math.PI * 2);
    vctx.fill();
    vctx.restore();
    return;
  }
  vctx.save();
  vctx.strokeStyle = toolOptions.color;
  vctx.fillStyle = toolOptions.color;
  vctx.lineWidth = toolOptions.stroke;
  vctx.lineCap = 'round';
  vctx.lineJoin = 'round';
  if (s.type === 'line') {
    vctx.beginPath();
    vctx.moveTo(s.x0, s.y0);
    vctx.lineTo(s.x1, s.y1);
    vctx.stroke();
  } else {
    const x = Math.min(s.x0, s.x1), y = Math.min(s.y0, s.y1);
    const w = Math.abs(s.x1 - s.x0), h = Math.abs(s.y1 - s.y0);
    vctx.beginPath();
    if (s.type === 'rect' || s.type === 'square') vctx.rect(x, y, w, h);
    else vctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    vctx.globalAlpha = 0.5;
    if (toolOptions.filled) vctx.fill();
    vctx.globalAlpha = 1;
    vctx.stroke();
  }
  vctx.restore();
  if (pending && s.type !== 'line') {
    const bx = Math.min(s.x0, s.x1), by = Math.min(s.y0, s.y1);
    const bw = Math.abs(s.x1 - s.x0), bh = Math.abs(s.y1 - s.y0);
    vctx.save();
    vctx.lineWidth = Math.max(1, 1 / zoom);
    vctx.setLineDash([5 / zoom, 4 / zoom]);
    vctx.strokeStyle = '#4f8cff';
    vctx.strokeRect(bx - 2 / zoom, by - 2 / zoom, bw + 4 / zoom, bh + 4 / zoom);
    vctx.restore();
  }
}

/* ---------- history ---------- */

let dirty = false;

function snapshot() {
  return {
    width: project.width,
    height: project.height,
    activeIndex,
    layers: layers.map((L) => ({
      name: L.name, visible: L.visible, opacity: L.opacity, blend: L.blend,
      x: L.x, y: L.y,
      canvas: L.clone().canvas,
    })),
  };
}

function pushHistory() {
  lastCancelledPreview = null;
  if (!dirty) {
    dirty = true;
    updateDocTabs();
  }
  if (tools.getPasteFloat && tools.getPasteFloat()) tools.commitPasteFloat();
  history = history.slice(0, historyIndex + 1);
  history.push(snapshot());
  if (history.length > 40) history.shift();
  historyIndex = history.length - 1;
  updateUndoButtons();
  updateLayerList();
}

function restore(s) {
  project.width = s.width;
  project.height = s.height;
  layers = s.layers.map((d) => {
    const L = new Layer(d.canvas.width, d.canvas.height, d.name);
    L.visible = d.visible;
    L.opacity = d.opacity;
    L.blend = d.blend;
    L.x = d.x || 0;
    L.y = d.y || 0;
    L.ctx.drawImage(d.canvas, 0, 0);
    return L;
  });
  activeIndex = Math.min(s.activeIndex, layers.length - 1);
  adjustments = defaultAdjustments();
  sharpenPreviewCanvas = null;
  syncAdjustmentInputs();
  syncView();
  syncLayerProps();
  updateLayerList();
}

function undo() {
  if (historyIndex <= 0) {
    if (hasAdjustment(adjustments)) {
      clearTimeout(sharpenTimer);
      lastCancelledPreview = { ...adjustments };
      adjustments = defaultAdjustments();
      sharpenPreviewCanvas = null;
      syncAdjustmentInputs();
      updateUndoButtons();
      render();
      setStatus('Aperçu du filtre annulé — Rétablir pour le restaurer.');
    }
    return;
  }
  historyIndex--;
  restore(history[historyIndex]);
  updateUndoButtons();
}

function redo() {
  if (historyIndex >= history.length - 1) {
    if (lastCancelledPreview) {
      adjustments = { ...defaultAdjustments(), ...lastCancelledPreview };
      lastCancelledPreview = null;
      sharpenPreviewCanvas = null;
      syncAdjustmentInputs();
      scheduleSharpenPreview();
      updateUndoButtons();
      render();
      setStatus('Aperçu du filtre rétabli — « Appliquer » pour confirmer.');
    }
    return;
  }
  historyIndex++;
  restore(history[historyIndex]);
  updateUndoButtons();
}

function updateUndoButtons() {
  $('btn-undo').disabled = historyIndex <= 0 && !hasAdjustment(adjustments);
  $('btn-redo').disabled = (historyIndex >= history.length - 1) && !lastCancelledPreview;
}

/* ---------- project & view ---------- */

function clampPan() {
  const w = project.width * zoom, h = project.height * zoom;
  const cw = container.clientWidth, ch = container.clientHeight;
  if (w <= cw) panX = (cw - w) / 2;
  else panX = Math.min(0, Math.max(panX, cw - w));
  if (h <= ch) panY = (ch - h) / 2;
  else panY = Math.min(0, Math.max(panY, ch - h));
}

function syncView(skipRender = false) {
  if (!project) return;
  if (!Number.isFinite(zoom) || zoom <= 0) zoom = 1;
  if (!Number.isFinite(panX)) panX = 0;
  if (!Number.isFinite(panY)) panY = 0;
  const sizeChanged = view.width !== project.width || view.height !== project.height;
  if (sizeChanged) {
    view.width = project.width;
    view.height = project.height;
  }
  clampPan();
  stage.style.display = '';
  stage.classList.toggle('pixelated', zoom >= 1);
  stage.style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`;
  $('zoom-label').textContent = Math.round(zoom * 100) + '%';
  $('status-dims').textContent = `${project.width} × ${project.height} px`;
  if (!skipRender || sizeChanged) render();
}

function centerPan() {
  panX = (container.clientWidth - project.width * zoom) / 2;
  panY = (container.clientHeight - project.height * zoom) / 2;
}

function setZoom(z, anchor) {
  if (!project) return;
  z = Math.min(16, Math.max(0.05, z));
  const rect = container.getBoundingClientRect();
  const ax = anchor ? anchor.x - rect.left : rect.width / 2;
  const ay = anchor ? anchor.y - rect.top : rect.height / 2;
  const ix = (ax - panX) / zoom;
  const iy = (ay - panY) / zoom;
  zoom = z;
  panX = ax - ix * z;
  panY = ay - iy * z;
  syncView(true);
}

function panBy(dx, dy) {
  panX += dx;
  panY += dy;
  clampPan();
  stage.style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`;
}

function zoomFit() {
  if (!project) return;
  const z = Math.min(
    Math.max(container.clientWidth - 40, 50) / project.width,
    Math.max(container.clientHeight - 40, 50) / project.height
  );
  zoom = Math.min(Math.max(z, 0.01), 1);
  centerPan();
  syncView();
}

/* Ajustement différé : recalcule après stabilisation de la mise en page,
   avec repli sur les dimensions de la fenêtre si le conteneur est dégénéré. */
function fitView() {
  requestAnimationFrame(() => {
    if (!project) return;
    const cw = Math.max(container.clientWidth, window.innerWidth - 570);
    const ch = Math.max(container.clientHeight, window.innerHeight - 130);
    const z = Math.min((cw - 40) / project.width, (ch - 40) / project.height);
    zoom = Math.min(Math.max(z, 0.01), 1);
    centerPan();
    syncView();
  });
}

function newProject(w, h, bg, push = true) {
  project = { width: w, height: h };
  layers = [new Layer(w, h, 'Arrière-plan', bg === 'white' ? 'white' : null)];
  activeIndex = 0;
  history = [];
  historyIndex = -1;
  sharpenPreviewCanvas = null;
  fileHandle = null;
  lastSave = null;
  openHandle = null;
  openName = null;
  document.title = 'PhotoStudio — Sans titre';
  adjustments = defaultAdjustments();
  syncAdjustmentInputs();
  if (push) pushHistory();
  syncLayerProps();
  zoomFit();
  dirty = false;
}

function cropTo(x, y, w, h) {
  if (!project) return;
  for (const L of layers) {
    L.x -= x;
    L.y -= y;
  }
  project.width = w;
  project.height = h;
  pushHistory();
  zoomFit();
  setStatus(`Recadré en ${w} × ${h} px.`);
}

/* ---------- presse-papiers interne ---------- */

let internalClipboard = null;

function copySelection() {
  const L = activeLayer();
  const b = tools.getSelectionBounds();
  if (!L || !b) {
    setStatus('Sélectionnez d\'abord une zone à copier (M ou F).');
    return;
  }
  const c = document.createElement('canvas');
  c.width = b.w;
  c.height = b.h;
  const cx = c.getContext('2d');
  cx.drawImage(L.canvas, L.x - b.x, L.y - b.y);
  cx.globalCompositeOperation = 'destination-in';
  cx.translate(L.x - b.x, L.y - b.y);
  cx.fill(tools.getSelection().path);
  const px = cx.getImageData(0, 0, c.width, c.height).data;
  let alpha = 0;
  for (let i = 3; i < px.length; i += 4) alpha += px[i];
  if (!alpha) {
    setStatus('La zone copiée est vide sur le calque actif — sélectionnez le calque photo dans le panneau Calques, puis recopiez.');
    return;
  }
  internalClipboard = { canvas: c, x: b.x, y: b.y };
  setStatus(`Zone copiée (${b.w} × ${b.h} px) — Ctrl+V pour coller, le collage se place sur la zone copiée.`);
}

function pasteClipboard() {
  if (!project) return false;
  if (!internalClipboard) {
    setStatus('Rien à coller : copiez d\'abord une zone (Ctrl+C ou bouton Copier).');
    return false;
  }
  const prevTool = tools.getActiveTool ? tools.getActiveTool() : 'marquee';
  tools.startPasteFloat(internalClipboard.canvas, internalClipboard.x, internalClipboard.y, prevTool);
  return true;
}

/* ---------- layers panel ---------- */

function updateLayerList() {
  const list = $('layer-list');
  list.innerHTML = '';
  for (let i = layers.length - 1; i >= 0; i--) {
    const L = layers[i];
    const li = document.createElement('li');
    if (i === activeIndex) li.classList.add('active');
    const thumb = document.createElement('canvas');
    thumb.className = 'thumb';
    const scale = Math.min(34 / L.canvas.width, 34 / L.canvas.height, 1);
    thumb.width = Math.max(1, Math.round(L.canvas.width * scale));
    thumb.height = Math.max(1, Math.round(L.canvas.height * scale));
    thumb.getContext('2d').drawImage(L.canvas, 0, 0, thumb.width, thumb.height);
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = L.name;
    const vis = document.createElement('button');
    vis.className = 'vis';
    vis.textContent = L.visible ? '👁' : '—';
    vis.title = 'Visibilité';
    vis.addEventListener('click', (e) => {
      e.stopPropagation();
      L.visible = !L.visible;
      pushHistory();
      render();
    });
    li.append(thumb, name, vis);
    li.addEventListener('click', () => {
      activeIndex = i;
      sharpenPreviewCanvas = null;
      updateLayerList();
      syncLayerProps();
      render();
    });
    list.appendChild(li);
  }
  $('btn-layer-del').disabled = layers.length <= 1;
  $('btn-layer-merge').disabled = activeIndex <= 0;
  const blend = $('layer-blend');
  blend.disabled = activeIndex <= 0;
  blend.title = activeIndex <= 0
    ? 'Mode de fusion : nécessite un calque en dessous — sélectionnez un calque supérieur'
    : 'Mode de fusion du calque avec ceux du dessous';
}

function syncLayerProps() {
  const L = activeLayer();
  if (!L) return;
  $('layer-name').value = L.name;
  $('layer-opacity').value = Math.round(L.opacity * 100);
  $('layer-opacity-val').textContent = Math.round(L.opacity * 100) + '%';
  $('layer-blend').value = L.blend;
}

function addLayer(name) {
  if (!project) return;
  const L = new Layer(project.width, project.height, name || `Calque ${layers.length + 1}`);
  layers.push(L);
  activeIndex = layers.length - 1;
  pushHistory();
  syncLayerProps();
  render();
}

/* ---------- adjustments ---------- */

function syncAdjustmentInputs() {
  document.querySelectorAll('#adjustments input[type="range"][data-adj]').forEach((input) => {
    input.value = adjustments[input.dataset.adj];
    const out = document.querySelector(`.adj-val[data-val="${input.dataset.adj}"]`);
    out.textContent = adjustments[input.dataset.adj] + (out.dataset.unit || '');
  });
  document.querySelectorAll('#adjustments input[type="checkbox"][data-adj-toggle]').forEach((input) => {
    input.checked = !!adjustments[input.dataset.adjToggle];
  });
}

function scheduleSharpenPreview() {
  clearTimeout(sharpenTimer);
  sharpenTimer = setTimeout(() => {
    const L = activeLayer();
    sharpenPreviewCanvas = adjustments.sharpen > 0 && L ? sharpenLayer(L.canvas, adjustments.sharpen) : null;
    render();
  }, 150);
}

function applyAdjustments(label) {
  const L = activeLayer();
  if (!L || !hasAdjustment(adjustments)) {
    if (!label) setStatus('Rien à appliquer : réglez d\'abord un ajustement.');
    return;
  }
  const temp = document.createElement('canvas');
  temp.width = L.canvas.width;
  temp.height = L.canvas.height;
  const tctx = temp.getContext('2d');
  tctx.filter = buildFilter({ ...adjustments, sharpen: 0 });
  tctx.drawImage(L.canvas, 0, 0);
  tctx.filter = 'none';
  if (adjustments.sharpen > 0) {
    const sharp = sharpenLayer(temp, adjustments.sharpen);
    tctx.clearRect(0, 0, temp.width, temp.height);
    tctx.drawImage(sharp, 0, 0);
  }
  L.ctx.clearRect(0, 0, L.canvas.width, L.canvas.height);
  L.ctx.drawImage(temp, 0, 0);
  adjustments = defaultAdjustments();
  sharpenPreviewCanvas = null;
  syncAdjustmentInputs();
  pushHistory();
  render();
  setStatus(label || 'Ajustements appliqués au calque actif.');
}

/* ---------- import / export ---------- */

async function decodeImage(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch (e) {
      try {
        return await createImageBitmap(file);
      } catch (e2) { /* repli sur <img> */ }
    }
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('image illisible'));
    };
    img.src = url;
  });
}

function imageDims(im) {
  return { w: im.naturalWidth ?? im.width, h: im.naturalHeight ?? im.height };
}

/* ---------- onglets documents ---------- */

function captureDoc() {
  const d = docs[activeDoc];
  if (!d) return;
  d.project = project;
  d.layers = layers;
  d.activeIndex = activeIndex;
  d.history = history;
  d.historyIndex = historyIndex;
  d.adjustments = adjustments;
  d.zoom = zoom;
  d.panX = panX;
  d.panY = panY;
  d.dirty = dirty;
  d.fileHandle = fileHandle;
  d.lastSave = lastSave;
  d.openHandle = openHandle;
  d.openName = openName;
  d.title = document.title;
}

function resetLive() {
  project = null;
  layers = [];
  activeIndex = -1;
  history = [];
  historyIndex = -1;
  dirty = false;
  fileHandle = null;
  lastSave = null;
  adjustments = defaultAdjustments();
  sharpenPreviewCanvas = null;
  clearTimeout(sharpenTimer);
  sharpenTimer = null;
}

function pushNewDoc(name) {
  docs.push({
    name, project, layers, activeIndex, history, historyIndex, adjustments,
    zoom, panX, panY, dirty, fileHandle, lastSave, openHandle, openName, title: document.title,
  });
  activeDoc = docs.length - 1;
  updateDocTabs();
}

function restoreFromDoc(i) {
  activeDoc = i;
  const d = docs[i];
  project = d.project;
  layers = d.layers;
  activeIndex = d.activeIndex;
  history = d.history;
  historyIndex = d.historyIndex;
  adjustments = d.adjustments;
  zoom = d.zoom;
  panX = d.panX;
  panY = d.panY;
  dirty = d.dirty;
  fileHandle = d.fileHandle;
  lastSave = d.lastSave;
  openHandle = d.openHandle || null;
  openName = d.openName || null;
  sharpenPreviewCanvas = null;
  clearTimeout(sharpenTimer);
  sharpenTimer = null;
  document.title = d.title;
  updateUndoButtons();
  syncAdjustmentInputs();
  updateLayerList();
  syncLayerProps();
  syncView();
  render();
  updateDocTabs();
}

function switchTab(i) {
  if (i === activeDoc || !docs[i]) return;
  tools.cancelFloatingText();
  tools.cancelPasteFloat();
  captureDoc();
  restoreFromDoc(i);
}

function updateDocTabs() {
  const bar = $('doc-tabs');
  bar.textContent = '';
  bar.style.display = docs.length ? 'flex' : 'none';
  docs.forEach((d, i) => {
    const tab = document.createElement('div');
    tab.className = 'doc-tab' + (i === activeDoc ? ' active' : '');
    const label = document.createElement('span');
    label.className = 'doc-tab-label';
    label.textContent = (d.name || 'Sans titre') + ((i === activeDoc ? dirty : d.dirty) ? ' •' : '');
    label.title = d.title || '';
    tab.appendChild(label);
    const x = document.createElement('button');
    x.className = 'doc-tab-close';
    x.textContent = '×';
    x.title = 'Fermer cet onglet';
    x.addEventListener('click', (e) => {
      e.stopPropagation();
      if (i !== activeDoc) switchTab(i);
      if ((i === activeDoc ? dirty : docs[i].dirty)) $('dlg-close').showModal();
      else closeProject();
    });
    tab.appendChild(x);
    tab.addEventListener('click', () => switchTab(i));
    bar.appendChild(tab);
  });
}

const isIconFile = (f) => /\.(exe|dll|ico|scr|cpl)$/i.test(f.name);

async function openInNewTab(file, handle) {
  if (isIconFile(file)) { await handleIconFile(file); return; }
  if (isPdfFile(file)) {
    if (activeDoc >= 0) captureDoc();
    await handlePdfFile(file);
    return;
  }
  if (activeDoc >= 0) captureDoc();
  const prevDoc = activeDoc;
  resetLive();
  tools.resetForNewProject();
  try {
    await loadImageFile(file, 'replace');
  } catch (e) {
    if (prevDoc >= 0) restoreFromDoc(prevDoc);
    setStatus(`Image « ${file.name} » illisible.`, true);
    return;
  }
  if (!project) {
    if (prevDoc >= 0) restoreFromDoc(prevDoc);
    return;
  }
  openHandle = handle || null;
  openName = file.name;
  pushNewDoc(baseName(file.name));
}

async function openFilesAsTabs(files, handle) {
  for (let i = 0; i < files.length; i++) await openInNewTab(files[i], i === 0 ? handle : null);
}

const isHeicFile = (f) => /\.(hei[cf])$/i.test(f.name) || f.type === 'image/heic' || f.type === 'image/heif';

let heicWorker = null;
let heicWorkerFailed = false;
let heicReqId = 0;
function getHeicWorker() {
  if (heicWorkerFailed) return Promise.reject(new Error('worker indisponible'));
  if (!heicWorker) {
    heicWorker = new Promise((resolve, reject) => {
      let w;
      try {
        w = new Worker('js/vendor/heic-worker.js?v=1.0.50');
      } catch (e) {
        heicWorkerFailed = true;
        reject(e);
        return;
      }
      w.onerror = () => {
        heicWorkerFailed = true;
        heicWorker = null;
        reject(new Error('worker indisponible'));
      };
      resolve(w);
    });
  }
  return heicWorker;
}

async function decodeHeic(file) {
  let worker;
  try {
    worker = await getHeicWorker();
  } catch (e) {
    const err = new Error('unavailable');
    err.kind = 'unavailable';
    throw err;
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const id = ++heicReqId;
  return await new Promise((resolve, reject) => {
    const onMsg = (e) => {
      if (!e.data || e.data.id !== id) return;
      worker.removeEventListener('message', onMsg);
      if (e.data.error) {
        const err = new Error(e.data.error.kind);
        err.kind = e.data.error.kind;
        err.msg = e.data.error.msg;
        reject(err);
        return;
      }
      const { rgba, w, h } = e.data;
      const cv = document.createElement('canvas');
      cv.width = w;
      cv.height = h;
      cv.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(rgba), w, h), 0, 0);
      resolve(cv);
    };
    worker.addEventListener('message', onMsg);
    worker.postMessage({ id, bytes }, [bytes.buffer]);
  });
}

async function loadImageFile(file, mode) {
  if (isPdfFile(file)) {
    await handlePdfFile(file);
    return;
  }
  if (file.name.toLowerCase().endsWith('.pproj')) {
    await loadProjectFile(file, mode);
    return;
  }
  let img;
  try {
    img = await decodeImage(file);
  } catch (e) {
    if (isHeicFile(file)) {
      setStatus(`Décodage HEIC « ${file.name} »… (plusieurs secondes pour une grande photo)`);
      try {
        img = await decodeHeic(file);
      } catch (e2) {
        if (e2.kind === 'invalid') setStatus(`HEIC « ${file.name} » illisible : fichier corrompu ou format inconnu.`, true);
        else if (e2.kind === 'avif') setStatus(`« ${file.name} » est une image AVIF (AV1), non prise en charge par le décodeur intégré.`, true);
        else if (e2.kind === 'unavailable') setStatus(`Décodeur HEIC non chargé — rechargez la page (Ctrl+Maj+R) et réessayez.`, true);
        else setStatus(`HEIC « ${file.name} » illisible : erreur de décodage${e2.msg ? ` (${e2.msg})` : ''}.`, true);
        return;
      }
    } else {
      setStatus(`Image « ${file.name} » illisible.`, true);
      return;
    }
  }
  const { w: iw, h: ih } = imageDims(img);
  const name = file.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Image';
  if (mode === 'replace' || !project) tools.resetForNewProject();
  if (mode === 'replace' || !project) {
    newProject(iw, ih, 'transparent', false);
    layers[0].ctx.drawImage(img, 0, 0);
    layers[0].name = name;
    pushHistory();
    syncLayerProps();
  } else {
    const L = new Layer(project.width, project.height, name);
    const scale = Math.min(1, project.width / iw, project.height / ih);
    const w = iw * scale, h = ih * scale;
    L.ctx.drawImage(img, (project.width - w) / 2, (project.height - h) / 2, w, h);
    layers.push(L);
    activeIndex = layers.length - 1;
    pushHistory();
    syncLayerProps();
  }
  if (typeof img.close === 'function') img.close();
  fitView();
  render();
  setStatus(`Image « ${file.name} » chargée (${iw} × ${ih} px) — zone ${container.clientWidth}×${container.clientHeight}.`);
}

function exportImage(type) {
  if (!project) return;
  compositeCanvas(type).toBlob((blob) => {
    if (!blob) { setStatus('Export impossible.'); return; }
    downloadBlob(blob, `photostudio-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${type === 'image/png' ? 'png' : 'jpg'}`);
    setStatus('Image exportée.');
  }, type, type === 'image/jpeg' ? 0.92 : undefined);
}

/* ---------- PDF ---------- */

const isPdfFile = (f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf';

let pdfLibPromise = null;
function getPdfLib() {
  if (!pdfLibPromise) {
    pdfLibPromise = import('./vendor/pdf.min.mjs?v=1.0.66').then((m) => {
      m.GlobalWorkerOptions.workerSrc = 'js/vendor/pdf.worker.min.mjs?v=1.0.66';
      return m;
    });
  }
  return pdfLibPromise;
}

function askPdfMode(name) {
  return new Promise((resolve) => {
    const dlg = $('dlg-pdf');
    $('dlg-pdf-name').textContent = `Que faire avec « ${name} » ?`;
    const onClose = () => {
      dlg.removeEventListener('close', onClose);
      resolve(dlg.returnValue === 'pages' || dlg.returnValue === 'images' ? dlg.returnValue : null);
    };
    dlg.addEventListener('close', onClose);
    dlg.showModal();
  });
}

async function handlePdfFile(file) {
  const mode = await askPdfMode(file.name);
  if (!mode) return;
  try {
    if (mode === 'pages') await importPdfPages(file);
    else await importPdfImages(file);
  } catch (e) {
    setStatus(`PDF « ${file.name} » illisible${e && e.message ? ` (${e.message})` : ''}.`, true);
  }
}

function addCanvasAsDoc(cv, name) {
  if (activeDoc >= 0) captureDoc();
  resetLive();
  tools.resetForNewProject();
  newProject(cv.width, cv.height, 'transparent', false);
  layers[0].ctx.drawImage(cv, 0, 0);
  layers[0].name = name;
  pushHistory();
  syncLayerProps();
  pushNewDoc(name);
}

async function getPdfDoc(file) {
  const pdfjs = await getPdfLib();
  const data = new Uint8Array(await file.arrayBuffer());
  return { pdfjs, doc: await pdfjs.getDocument({ data }).promise };
}

async function importPdfPages(file) {
  const name = baseName(file.name).slice(0, 40) || 'PDF';
  setStatus(`Lecture du PDF « ${file.name} »…`);
  const { doc } = await getPdfDoc(file);
  for (let p = 1; p <= doc.numPages; p++) {
    setStatus(`Import de la page ${p}/${doc.numPages}…`);
    const page = await doc.getPage(p);
    const vp = page.getViewport({ scale: 2 });
    const cv = document.createElement('canvas');
    cv.width = Math.round(vp.width);
    cv.height = Math.round(vp.height);
    await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
    addCanvasAsDoc(cv, doc.numPages > 1 ? `${name} — page ${p}` : name);
  }
  fitView();
  render();
  setStatus(`PDF « ${file.name} » importé : ${doc.numPages} page(s).`);
}

function imageXObjectToCanvas(o) {
  if (!o || !o.width || !o.height) return null;
  if (o.bitmap) {
    const cv = document.createElement('canvas');
    cv.width = o.width;
    cv.height = o.height;
    cv.getContext('2d').drawImage(o.bitmap, 0, 0);
    return cv;
  }
  if (!o.data) return null;
  const { width: w, height: h } = o;
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d');
  let rgba;
  if (o.kind === 3) {
    rgba = new Uint8ClampedArray(o.data.buffer ? o.data.buffer.slice(0) : o.data.slice(0));
  } else if (o.kind === 2) {
    const src = o.data;
    rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0, j = 0; i < src.length; i += 3, j += 4) {
      rgba[j] = src[i];
      rgba[j + 1] = src[i + 1];
      rgba[j + 2] = src[i + 2];
      rgba[j + 3] = 255;
    }
  } else if (o.kind === 1) {
    const src = o.data;
    rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      const inRow = (h - 1 - y) * ((w + 7) >> 3);
      for (let x = 0; x < w; x++) {
        const bit = (src[inRow + (x >> 3)] >> (7 - (x & 7))) & 1;
        const v = bit ? 255 : 0;
        const j = (y * w + x) * 4;
        rgba[j] = rgba[j + 1] = rgba[j + 2] = v;
        rgba[j + 3] = 255;
      }
    }
  } else {
    return null;
  }
  ctx.putImageData(new ImageData(rgba, w, h), 0, 0);
  return cv;
}

function waitForPdfObj(objs, key, timeoutMs = 8000) {
  return new Promise((resolve) => {
    try {
      if (objs.has(key)) { resolve(objs.get(key)); return; }
    } catch (e) { resolve(null); return; }
    let done = false;
    const finish = (o) => { if (!done) { done = true; resolve(o || null); } };
    try {
      objs.get(key, finish);
    } catch (e) { finish(null); return; }
    setTimeout(() => finish(null), timeoutMs);
  });
}

async function importPdfImages(file) {
  const name = baseName(file.name).slice(0, 40) || 'PDF';
  setStatus(`Recherche d'images dans « ${file.name} »…`);
  const { pdfjs, doc } = await getPdfDoc(file);
  let count = 0;
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const opList = await page.getOperatorList();
    const seen = new Set();
    for (let i = 0; i < opList.fnArray.length; i++) {
      const fn = opList.fnArray[i];
      let obj = null;
      if (fn === pdfjs.OPS.paintImageXObject) {
        const key = opList.argsArray[i][0];
        if (typeof key !== 'string' || seen.has(key)) continue;
        seen.add(key);
        obj = await waitForPdfObj(page.objs, key);
        if (!obj) obj = await waitForPdfObj(page.commonObjs, key, 3000);
      } else if (fn === pdfjs.OPS.paintInlineImageXObject) {
        obj = opList.argsArray[i][0];
      }
      const cv = imageXObjectToCanvas(obj);
      if (!cv) continue;
      count++;
      setStatus(`Extraction de l'image ${count} (page ${p})…`);
      addCanvasAsDoc(cv, `${name} — image ${count} (p.${p})`);
    }
  }
  fitView();
  render();
  if (count) setStatus(`${count} image(s) extraite(s) de « ${file.name} ».`);
  else setStatus(`Aucune image incorporée dans « ${file.name} ».`, true);
}

/* ---------- enregistrement ---------- */

const supportsFS = typeof window.showSaveFilePicker === 'function';
let fileHandle = null;
let lastSave = null;
let openHandle = null;
let openName = null;
const FMT_EXT = { pproj: '.pproj', png: '.png', jpeg: '.jpg', ico: '.ico', pdf: '.pdf' };
const FMT_META = {
  pproj: { desc: 'Projet PhotoStudio', mime: 'application/json' },
  png: { desc: 'Image PNG', mime: 'image/png' },
  jpeg: { desc: 'Image JPEG', mime: 'image/jpeg' },
  ico: { desc: 'Icône Windows', mime: 'image/x-icon' },
  pdf: { desc: 'Document PDF', mime: 'application/pdf' },
};

function bakedLayerCanvas(L) {
  if (!hasAdjustment(adjustments)) return L.canvas;
  const src = adjustments.sharpen > 0
    ? (sharpenPreviewCanvas || sharpenLayer(L.canvas, adjustments.sharpen))
    : L.canvas;
  const c = document.createElement('canvas');
  c.width = L.canvas.width;
  c.height = L.canvas.height;
  const ctx = c.getContext('2d');
  ctx.filter = buildFilter({ ...adjustments, sharpen: 0 });
  ctx.drawImage(src, 0, 0);
  return c;
}

function compositeCanvas(type) {
  const canvas = document.createElement('canvas');
  canvas.width = project.width;
  canvas.height = project.height;
  const ctx = canvas.getContext('2d');
  if (type === 'image/jpeg') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  for (let i = 0; i < layers.length; i++) {
    const L = layers[i];
    if (!L.visible || L.opacity === 0) continue;
    const src = i === activeIndex ? bakedLayerCanvas(L) : L.canvas;
    ctx.save();
    ctx.globalAlpha = L.opacity;
    ctx.globalCompositeOperation = L.blend;
    ctx.drawImage(src, L.x, L.y);
    ctx.restore();
  }
  return canvas;
}

function toBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('export'))), type, quality));
}

const ICO_SIZES = [16, 32, 48, 64, 128, 256];

async function icoBlob(srcCanvas) {
  const entries = [];
  for (const s of ICO_SIZES) {
    const c = document.createElement('canvas');
    c.width = s;
    c.height = s;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(srcCanvas, 0, 0, s, s);
    entries.push({ s, blob: await toBlob(c, 'image/png') });
  }
  const headerSize = 6 + 16 * entries.length;
  const dir = new ArrayBuffer(headerSize);
  const dv = new DataView(dir);
  dv.setUint16(0, 0, true);
  dv.setUint16(2, 1, true);
  dv.setUint16(4, entries.length, true);
  let offset = headerSize;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const o = 6 + 16 * i;
    dv.setUint8(o, e.s >= 256 ? 0 : e.s);
    dv.setUint8(o + 1, e.s >= 256 ? 0 : e.s);
    dv.setUint8(o + 2, 0);
    dv.setUint8(o + 3, 0);
    dv.setUint16(o + 4, 1, true);
    dv.setUint16(o + 6, 32, true);
    dv.setUint32(o + 8, e.blob.size, true);
    dv.setUint32(o + 12, offset, true);
    offset += e.blob.size;
  }
  const parts = [new Uint8Array(dir)];
  for (const e of entries) parts.push(new Uint8Array(await e.blob.arrayBuffer()));
  return new Blob(parts, { type: 'image/x-icon' });
}

function serializeProject() {
  return JSON.stringify({
    app: 'photostudio',
    version: 1,
    width: project.width,
    height: project.height,
    activeIndex,
    layers: layers.map((L, i) => ({
      name: L.name, x: L.x, y: L.y, opacity: L.opacity, blend: L.blend, visible: L.visible,
      data: (i === activeIndex ? bakedLayerCanvas(L) : L.canvas).toDataURL('image/png'),
    })),
  });
}

function dataUriToBytes(uri) {
  const bin = atob(uri.slice(uri.indexOf(',') + 1));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function pdfBytesFromCanvas(canvas, quality) {
  const jpegBytes = dataUriToBytes(canvas.toDataURL('image/jpeg', quality));
  const pxW = canvas.width, pxH = canvas.height;
  const W = (pxW * 72 / 96).toFixed(2), H = (pxH * 72 / 96).toFixed(2);
  const enc = (s) => {
    const b = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff;
    return b;
  };
  const parts = [];
  let offset = 0;
  const offsets = [0];
  const push = (chunk) => { parts.push(chunk); offset += chunk.length; };
  const addObj = (num, body) => {
    offsets[num] = offset;
    push(enc(`${num} 0 obj\n${body}\nendobj\n`));
  };
  push(enc('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'));
  addObj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  addObj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  addObj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im1 4 0 R >> /ProcSet [/PDF /ImageC] >> /Contents 5 0 R >>`);
  offsets[4] = offset;
  push(enc(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pxW} /Height ${pxH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`));
  push(jpegBytes);
  push(enc('\nendstream\nendobj\n'));
  const content = `q\n${W} 0 0 ${H} 0 0 cm\n/Im1 Do\nQ\n`;
  addObj(5, `<< /Length ${content.length} >>\nstream\n${content}endstream`);
  const xrefPos = offset;
  let xref = 'xref\n0 6\n0000000000 65535 f \n';
  for (let i = 1; i <= 5; i++) xref += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  xref += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  push(enc(xref));
  return new Blob(parts, { type: 'application/pdf' });
}

async function projectBlob(format, quality) {
  if (format === 'pproj') return new Blob([serializeProject()], { type: 'application/json' });
  if (format === 'ico') return icoBlob(compositeCanvas());
  if (format === 'pdf') return pdfBytesFromCanvas(compositeCanvas('image/jpeg'), quality / 100);
  const canvas = compositeCanvas(format === 'jpeg' ? 'image/jpeg' : 'image/png');
  return toBlob(canvas, format === 'jpeg' ? 'image/jpeg' : 'image/png', format === 'jpeg' ? quality / 100 : undefined);
}

function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function writeBlob(blob, name) {
  if (fileHandle) {
    try {
      const w = await fileHandle.createWritable();
      await w.write(blob);
      await w.close();
      return true;
    } catch (e) {
      fileHandle = null;
    }
  }
  downloadBlob(blob, name);
  return false;
}

function baseName(name) { return name.replace(/\.[^.]+$/, ''); }

function afterSave(filename, format) {
  document.title = `PhotoStudio — ${filename}`;
  if (activeDoc >= 0) docs[activeDoc].name = baseName(filename);
  dirty = false;
  updateDocTabs();
  setStatus(format === 'pproj' ? `Projet enregistré : ${filename}` : `Image enregistrée : ${filename}`);
}

function closeProject() {
  if (!project) return;
  tools.resetForNewProject();
  clearTimeout(sharpenTimer);
  sharpenTimer = null;
  docs.splice(activeDoc, 1);
  if (docs.length) {
    restoreFromDoc(Math.min(activeDoc, docs.length - 1));
    setStatus('Onglet fermé.');
    return;
  }
  activeDoc = -1;
  project = null;
  layers = [];
  activeIndex = -1;
  history = [];
  historyIndex = -1;
  updateUndoButtons();
  adjustments = defaultAdjustments();
  syncAdjustmentInputs();
  sharpenPreviewCanvas = null;
  fileHandle = null;
  lastSave = null;
  dirty = false;
  document.title = 'PhotoStudio';
  stage.style.display = 'none';
  updateLayerList();
  updateDocTabs();
  setStatus('Projet fermé.');
}

async function saveProject() {
  if (!project) return;
  if (fileHandle && lastSave) {
    const { name, format, quality } = lastSave;
    const blob = await projectBlob(format, quality);
    await writeBlob(blob, name);
    afterSave(name, format);
    return;
  }
  if (openHandle) { askOverwriteOriginal(); return; }
  openSaveDialog();
}

function askOverwriteOriginal() {
  $('overwrite-msg').textContent = `Écraser le fichier d'origine « ${openName} » ? (Choisissez « Enregistrer sous… » pour conserver l'original et créer une copie.)`;
  $('dlg-overwrite').showModal();
}

async function overwriteOriginal() {
  try {
    let perm = await openHandle.queryPermission({ mode: 'readwrite' });
    if (perm !== 'granted') perm = await openHandle.requestPermission({ mode: 'readwrite' });
    if (perm !== 'granted') { openSaveDialog(); return; }
    const m = (openName || '').match(/\.([^.]+)$/);
    const ext = m ? m[1].toLowerCase() : '';
    const format = (ext === 'jpg' || ext === 'jpeg') ? 'jpeg' : ext === 'pproj' ? 'pproj' : ext === 'ico' ? 'ico' : 'png';
    const blob = await projectBlob(format, 92);
    const w = await openHandle.createWritable();
    await w.write(blob);
    await w.close();
    fileHandle = openHandle;
    lastSave = { name: openName, format, quality: 92 };
    afterSave(openName, format);
  } catch (e) {
    openHandle = null;
    openSaveDialog();
  }
}

async function doSaveAs(name, format, quality) {
  const clean = baseName(name.trim()) || 'sans-titre';
  const filename = clean + FMT_EXT[format];
  const blob = await projectBlob(format, quality);
  if (supportsFS) {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: filename,
        types: [{ description: FMT_META[format].desc, accept: { [FMT_META[format].mime]: [FMT_EXT[format]] } }],
      });
      const w = await handle.createWritable();
      await w.write(blob);
      await w.close();
      fileHandle = handle;
      lastSave = { name: filename, format, quality };
      afterSave(filename, format);
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      fileHandle = null;
    }
  }
  await writeBlob(blob, filename);
  lastSave = { name: filename, format, quality };
  afterSave(filename, format);
}

function syncQualityRow() {
  const f = $('save-format').value;
  $('save-quality-row').hidden = f !== 'jpeg' && f !== 'pdf';
}

function fmtSize(n) {
  return n >= 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' Mo' : Math.round(n / 1024) + ' Ko';
}

let sizeToken = 0;
let sizeTimer = null;

async function updateSizeEstimate() {
  const token = ++sizeToken;
  $('save-size-row').hidden = false;
  $('save-size-val').textContent = '…';
  try {
    const blob = await projectBlob($('save-format').value, Number($('save-quality').value));
    if (token !== sizeToken) return;
    $('save-size-val').textContent = fmtSize(blob.size);
  } catch (e) {
    if (token === sizeToken) $('save-size-val').textContent = '—';
  }
}

function scheduleSizeEstimate() {
  clearTimeout(sizeTimer);
  sizeTimer = setTimeout(updateSizeEstimate, 150);
}

function openSaveDialog() {
  if (!project) return;
  const m = openName && !lastSave ? openName.match(/\.([^.]+)$/) : null;
  const origFmt = m ? m[1].toLowerCase() : '';
  $('save-name').value = lastSave ? lastSave.name.replace(/\.[^.]+$/, '')
    : openName ? baseName(openName)
    : `photostudio-${new Date().toISOString().slice(0, 10)}`;
  $('save-format').value = lastSave ? lastSave.format
    : (origFmt === 'png' || origFmt === 'pproj' || origFmt === 'ico' || origFmt === 'pdf') ? origFmt : 'jpeg';
  const q = Math.min(100, Math.max(10, Math.round((lastSave && lastSave.quality) || 92)));
  $('save-quality').value = q;
  $('save-quality-val').textContent = q;
  syncQualityRow();
  $('dlg-save').showModal();
  scheduleSizeEstimate();
}

$('save-format').addEventListener('change', () => { syncQualityRow(); scheduleSizeEstimate(); });
$('save-quality').addEventListener('input', () => { $('save-quality-val').textContent = $('save-quality').value; scheduleSizeEstimate(); });

$('dlg-save').addEventListener('close', () => {
  if ($('dlg-save').returnValue !== 'ok') return;
  doSaveAs($('save-name').value, $('save-format').value, Number($('save-quality').value));
});

/* ---------- extraction d'icones (exe/dll/ico) ---------- */

let iconPickerFile = null;
let iconPickerCanvas = null;

async function handleIconFile(file) {
  setStatus(`Extraction des icônes de « ${file.name} »…`);
  let frames = [];
  try {
    const mod = await import('./fileicons.js?v=1.0.76');
    frames = await mod.extractIcons(file);
  } catch { frames = []; }
  if (!frames.length) { setStatus(`Aucune icône trouvée dans « ${file.name} ».`, true); return; }
  iconPickerFile = file;
  iconPickerCanvas = null;
  const grid = $('extract-grid');
  grid.innerHTML = '';
  for (const cv of frames) {
    const b = document.createElement('button');
    b.type = 'submit';
    b.value = 'ok';
    b.className = 'extract-item';
    const c = document.createElement('canvas');
    c.width = cv.width;
    c.height = cv.height;
    c.getContext('2d').drawImage(cv, 0, 0);
    c.style.width = Math.min(96, cv.width) + 'px';
    const lbl = document.createElement('span');
    lbl.textContent = `${cv.width} × ${cv.height}`;
    b.appendChild(c);
    b.appendChild(lbl);
    b.addEventListener('click', () => { iconPickerCanvas = cv; });
    grid.appendChild(b);
  }
  $('extract-info').textContent = `${frames.length} icône(s) trouvée(s) dans « ${file.name} » — cliquez sur celle à ouvrir :`;
  $('dlg-extract').showModal();
}

$('dlg-extract').addEventListener('close', () => {
  if ($('dlg-extract').returnValue !== 'ok' || !iconPickerCanvas) return;
  const cv = iconPickerCanvas;
  const fname = iconPickerFile ? iconPickerFile.name : 'icône';
  if (activeDoc >= 0) captureDoc();
  resetLive();
  tools.resetForNewProject();
  newProject(cv.width, cv.height, 'transparent', false);
  layers[0].ctx.drawImage(cv, 0, 0);
  layers[0].name = `${baseName(fname)} ${cv.width}×${cv.height}`;
  pushHistory();
  syncLayerProps();
  pushNewDoc(`${baseName(fname)} ${cv.width}×${cv.height}`);
  fitView();
  render();
  setStatus(`Icône ${cv.width} × ${cv.height} extraite de « ${fname} ».`);
});

/* ---------- ouverture d'un projet .pproj ---------- */

function loadDataSource(src) {
  return new Promise((resolve, reject) => {
    if (typeof src !== 'string' || !src.startsWith('data:')) { reject(new Error('source')); return; }
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('donnée'));
    img.src = src;
  });
}

async function loadProjectFile(file, mode) {
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch (e) {
    setStatus(`Projet « ${file.name} » illisible.`);
    return;
  }
  if (!data || data.app !== 'photostudio' || !Array.isArray(data.layers) || !data.layers.length) {
    setStatus(`Fichier « ${file.name} » : projet PhotoStudio non reconnu.`);
    return;
  }
  const imgs = await Promise.all(data.layers.map((d) => loadDataSource(d.data).catch(() => null)));
  if (mode === 'layer' && project) {
    const flat = document.createElement('canvas');
    flat.width = data.width;
    flat.height = data.height;
    const fctx = flat.getContext('2d');
    data.layers.forEach((d, i) => {
      const im = imgs[i];
      if (!im || d.visible === false || d.opacity === 0) return;
      fctx.save();
      fctx.globalAlpha = d.opacity ?? 1;
      fctx.globalCompositeOperation = d.blend || 'source-over';
      fctx.drawImage(im, d.x || 0, d.y || 0);
      fctx.restore();
    });
    const L = new Layer(project.width, project.height, baseName(file.name));
    const scale = Math.min(1, project.width / data.width, project.height / data.height);
    const w = data.width * scale, h = data.height * scale;
    L.ctx.drawImage(flat, (project.width - w) / 2, (project.height - h) / 2, w, h);
    layers.push(L);
    activeIndex = layers.length - 1;
    pushHistory();
    syncLayerProps();
    fitView();
    render();
    setStatus(`Projet « ${file.name} » importé comme calque.`);
    return;
  }
  tools.resetForNewProject();
  newProject(data.width, data.height, 'transparent', false);
  layers = [];
  for (let i = 0; i < data.layers.length; i++) {
    const d = data.layers[i];
    const im = imgs[i];
    const L = new Layer(data.width, data.height, d.name || 'Calque');
    if (im) L.ctx.drawImage(im, 0, 0);
    L.x = d.x || 0;
    L.y = d.y || 0;
    L.opacity = d.opacity ?? 1;
    L.blend = d.blend || 'source-over';
    L.visible = d.visible !== false;
    layers.push(L);
  }
  activeIndex = Math.min(data.activeIndex ?? 0, layers.length - 1);
  pushHistory();
  syncLayerProps();
  updateLayerList();
  fitView();
  render();
  dirty = false;
  document.title = `PhotoStudio — ${baseName(file.name)}`;
  setStatus(`Projet « ${file.name} » chargé (${layers.length} calque${layers.length > 1 ? 's' : ''}).`);
}

/* ---------- misc UI ---------- */

function setStatus(msg, sticky) {
  $('status-msg').textContent = msg;
  clearTimeout(setStatus._t);
  if (!sticky) setStatus._t = setTimeout(() => { $('status-msg').textContent = ''; }, 5000);
}

const TOOL_LABELS = {
  move: 'Déplacer le calque', pan: 'Naviguer', brush: 'Pinceau', pencil: 'Crayon',
  eraser: 'Gomme', clone: 'Tampon de clonage', fill: 'Pot de peinture',
  gradient: 'Dégradé', eyedropper: 'Pipette', text: 'Texte', line: 'Ligne',
  rect: 'Rectangle', ellipse: 'Ellipse', marquee: 'Sélection rectangulaire',
  lasso: 'Lasso', crop: 'Recadrage', rotate: 'Faire pivoter', circle: 'Cercle', square: 'Carré',
};

let rotAngle = 0;

function rotateProject90(dir) {
  if (!project) return;
  const W = project.width, H = project.height;
  for (const L of layers) {
    const lw = L.canvas.width, lh = L.canvas.height;
    const c = document.createElement('canvas');
    c.width = lh;
    c.height = lw;
    const cx = c.getContext('2d');
    if (dir === 1) {
      cx.translate(lh, 0);
      cx.rotate(Math.PI / 2);
    } else {
      cx.translate(0, lw);
      cx.rotate(-Math.PI / 2);
    }
    cx.drawImage(L.canvas, 0, 0);
    L.canvas = c;
    const nx = dir === 1 ? H - (L.y + lh) : L.y;
    const ny = dir === 1 ? L.x : W - (L.x + lw);
    L.x = nx;
    L.y = ny;
  }
  project.width = H;
  project.height = W;
  pushHistory();
  zoomFit();
  setStatus(dir === 1 ? 'Photo pivotée de 90° vers la droite.' : 'Photo pivotée de 90° vers la gauche.');
}

function bakeLayerRotation(angleDeg) {
  const L = activeLayer();
  if (!L || !angleDeg) return;
  const a = angleDeg * Math.PI / 180;
  const w = L.canvas.width, h = L.canvas.height;
  const nw = Math.ceil(Math.abs(w * Math.cos(a)) + Math.abs(h * Math.sin(a)));
  const nh = Math.ceil(Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a)));
  const c = document.createElement('canvas');
  c.width = nw;
  c.height = nh;
  const cx = c.getContext('2d');
  cx.translate(nw / 2, nh / 2);
  cx.rotate(a);
  cx.drawImage(L.canvas, -w / 2, -h / 2);
  const oldCx = L.x + w / 2, oldCy = L.y + h / 2;
  L.canvas = c;
  L.x = Math.round(oldCx - nw / 2);
  L.y = Math.round(oldCy - nh / 2);
  pushHistory();
  render();
  setStatus(`Calque pivoté de ${angleDeg}° (il peut déborder du canevas).`);
}

function resetRotPreview() {
  rotAngle = 0;
  $('rot-angle').value = 0;
  $('rot-angle-val').textContent = '0';
}

function updateOptGroups() {
  const tool = tools.getTool();
  if (tool !== 'rotate' && rotAngle) { resetRotPreview(); render(); }
  document.querySelectorAll('.opt-group').forEach((g) => {
    const names = g.dataset.for.split(',');
    g.classList.toggle('show', names.includes(tool));
  });
  $('opt-title').textContent = `Options — ${TOOL_LABELS[tool] || tool}`;
  if (typeof syncAlphaSliders === 'function') syncAlphaSliders();
}

function pickColor(x, y) {
  const d = vctx.getImageData(Math.floor(x), Math.floor(y), 1, 1).data;
  if (d[3] === 0) { setStatus('Pixel transparent.'); return; }
  const hex = '#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('');
  $('opt-color').value = hex;
  toolOptions.color = hex;
  setStatus(`Couleur capturée : ${hex}`);
}

/* ---------- tool controller ---------- */

const tools = createToolController({
  getProject: () => project,
  getZoom: () => zoom,
  getActiveLayer: () => layers[activeIndex] || null,
  getOptions: () => toolOptions,
  render,
  pushHistory,
  setStatus,
  setPointer: (p) => {
    $('status-pos').textContent = `${Math.max(0, Math.round(p.x))}, ${Math.max(0, Math.round(p.y))}`;
  },
  pickColor,
  panBy,
  getLayerOffset: () => {
    const L = layers[activeIndex];
    return L ? { x: L.x, y: L.y } : { x: 0, y: 0 };
  },
  cropTo,
  getActiveLayerIndex: () => activeIndex,
  setActiveLayerIndex: (i) => {
    if (i == null || i < 0 || i >= layers.length) return;
    activeIndex = i;
    syncLayerProps();
    updateLayerList();
    render();
  },
  createTextLayer: (name) => {
    const L = new Layer(project.width, project.height, name);
    layers.push(L);
    activeIndex = layers.length - 1;
    syncLayerProps();
    updateLayerList();
    return L;
  },
  removeLayer: (L) => {
    const i = layers.indexOf(L);
    if (i < 0) return;
    layers.splice(i, 1);
    activeIndex = Math.max(0, Math.min(activeIndex, layers.length - 1));
    syncLayerProps();
    updateLayerList();
    render();
  },
  commitTextLayer: (L) => {
    const i = layers.indexOf(L);
    if (i > 0) {
      const below = layers[i - 1];
      below.ctx.save();
      below.ctx.globalAlpha = L.opacity;
      below.ctx.globalCompositeOperation = L.blend;
      below.ctx.drawImage(L.canvas, L.x - below.x, L.y - below.y);
      below.ctx.restore();
      layers.splice(i, 1);
      activeIndex = i - 1;
      syncLayerProps();
      updateLayerList();
    }
    render();
  },
  onToolChanged: (name) => {
    document.querySelectorAll('.tool').forEach((b) => b.classList.toggle('active', b.dataset.tool === name));
    updateOptGroups();
  },
});

if (typeof tools.getSelection !== 'function') {
  setStatus('Version en cache obsolète : rechargez la page avec Ctrl+Maj+R.');
}

tools.setCropCallback((rect) => {
  $('btn-crop-apply').hidden = !rect;
  if (rect) setStatus(`Zone de recadrage : ${rect.w} × ${rect.h} px — Entrée pour valider.`);
});

/* ---------- wiring ---------- */

document.querySelectorAll('.tool').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tool').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    tools.setTool(btn.dataset.tool);
    updateOptGroups();
  });
});

$('btn-crop-apply').addEventListener('click', () => {
  tools.applyCrop();
});

const bindRange = (id, valId, fn) => {
  $(id).addEventListener('input', (e) => {
    $(valId).textContent = e.target.value;
    fn(Number(e.target.value));
  });
};
bindRange('opt-size', 'opt-size-val', (v) => { toolOptions.size = v; });
bindRange('opt-alpha', 'opt-alpha-val', (v) => { toolOptions.alpha = v / 100; });
bindRange('opt-hardness', 'opt-hardness-val', (v) => { toolOptions.hardness = v / 100; });
bindRange('opt-tolerance', 'opt-tolerance-val', (v) => { toolOptions.tolerance = v; });
bindRange('opt-stroke', 'opt-stroke-val', (v) => { toolOptions.stroke = v; });
bindRange('opt-grad-alpha', 'opt-grad-alpha-val', (v) => { toolOptions.alpha = v / 100; syncAlphaSliders(); });
$('opt-grad-type').addEventListener('change', (e) => { toolOptions.gradientType = e.target.value; });

$('rot-90cw').addEventListener('click', () => rotateProject90(1));
$('rot-90ccw').addEventListener('click', () => rotateProject90(-1));
bindRange('rot-angle', 'rot-angle-val', (v) => {
  rotAngle = v;
  render();
});
$('rot-apply').addEventListener('click', () => {
  if (!rotAngle) { setStatus('Angle à 0° : rien à appliquer.'); return; }
  bakeLayerRotation(rotAngle);
  resetRotPreview();
  render();
});
$('rot-reset').addEventListener('click', () => {
  resetRotPreview();
  render();
});
$('opt-grad-to').addEventListener('change', (e) => { toolOptions.gradientTo = e.target.value; });
$('btn-deselect').addEventListener('click', () => tools.clearSelection());

function syncAlphaSliders() {
  const pct = Math.round(toolOptions.alpha * 100);
  for (const [num, val] of [['opt-alpha', 'opt-alpha-val'], ['opt-grad-alpha', 'opt-grad-alpha-val']]) {
    const n = $(num), v = $(val);
    if (n) { n.value = pct; if (v) v.textContent = pct; }
  }
}
$('opt-color').addEventListener('input', (e) => { toolOptions.color = e.target.value; tools.updateFloatingText(); });
$('opt-text').addEventListener('input', (e) => { toolOptions.text = e.target.value; tools.updateFloatingText(); });
$('opt-text-size').addEventListener('input', (e) => { toolOptions.textSize = Number(e.target.value) || 48; tools.updateFloatingText(); });
$('opt-text-font').addEventListener('change', (e) => {
  toolOptions.font = e.target.value;
  $('opt-text-custom-font').value = '';
  tools.updateFloatingText();
});
$('opt-text-custom-font').addEventListener('input', (e) => {
  const v = e.target.value.trim();
  if (v) {
    toolOptions.font = v;
    tools.updateFloatingText();
  }
});
$('opt-text-bold').addEventListener('change', (e) => { toolOptions.bold = e.target.checked; tools.updateFloatingText(); });
$('btn-text-apply').addEventListener('click', () => tools.commitFloatingText());
$('opt-filled').addEventListener('change', (e) => { toolOptions.filled = e.target.checked; });

document.querySelectorAll('#adjustments input[type="range"][data-adj]').forEach((input) => {
  input.addEventListener('input', () => {
    const key = input.dataset.adj;
    lastCancelledPreview = null;
    adjustments[key] = Number(input.value);
    const out = document.querySelector(`.adj-val[data-val="${key}"]`);
    out.textContent = input.value + (out.dataset.unit || '');
    if (key === 'sharpen') scheduleSharpenPreview();
    else render();
    updateUndoButtons();
  });
  input.addEventListener('change', () => {
    clearTimeout(sharpenTimer);
    applyAdjustments();
  });
});
document.querySelectorAll('#adjustments input[type="checkbox"][data-adj-toggle]').forEach((input) => {
  input.addEventListener('change', () => {
    lastCancelledPreview = null;
    adjustments[input.dataset.adjToggle] = input.checked;
    applyAdjustments();
  });
});
$('btn-adj-apply').addEventListener('click', applyAdjustments);
$('btn-adj-reset').addEventListener('click', () => {
  adjustments = defaultAdjustments();
  sharpenPreviewCanvas = null;
  syncAdjustmentInputs();
  updateUndoButtons();
  render();
});

const presets = {
  vivid: { saturate: 150, contrast: 115, brightness: 104 },
  soft: { brightness: 108, contrast: 92, saturate: 92, blur: 0 },
  mono: { grayscale: true, contrast: 120 },
  vintage: { sepia: true, contrast: 92, brightness: 106, saturate: 85 },
  cold: { 'hue-rotate': 15, saturate: 115, brightness: 100, contrast: 108 },
  warm: { 'hue-rotate': 340, saturate: 120, brightness: 104 },
  fade: { contrast: 82, saturate: 75, brightness: 112 },
};
$('filter-presets').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-preset]');
  if (!btn) return;
  adjustments = { ...defaultAdjustments(), ...presets[btn.dataset.preset] };
  applyAdjustments(`Filtre « ${btn.textContent} » appliqué au calque — Annuler pour revenir.`);
});

$('btn-layer-add').addEventListener('click', () => addLayer());
$('btn-layer-dup').addEventListener('click', () => {
  const L = activeLayer();
  if (!L) return;
  layers.splice(activeIndex + 1, 0, L.clone());
  activeIndex++;
  pushHistory();
  syncLayerProps();
});
$('btn-layer-del').addEventListener('click', () => {
  if (layers.length <= 1) return;
  layers.splice(activeIndex, 1);
  activeIndex = Math.min(activeIndex, layers.length - 1);
  pushHistory();
  syncLayerProps();
  render();
});
$('btn-layer-up').addEventListener('click', () => {
  if (activeIndex >= layers.length - 1) return;
  [layers[activeIndex], layers[activeIndex + 1]] = [layers[activeIndex + 1], layers[activeIndex]];
  activeIndex++;
  pushHistory();
  updateLayerList();
});
$('btn-layer-down').addEventListener('click', () => {
  if (activeIndex <= 0) return;
  [layers[activeIndex], layers[activeIndex - 1]] = [layers[activeIndex - 1], layers[activeIndex]];
  activeIndex--;
  pushHistory();
  updateLayerList();
});
$('btn-layer-merge').addEventListener('click', () => {
  if (activeIndex <= 0) return;
  const L = layers[activeIndex];
  const below = layers[activeIndex - 1];
  below.ctx.save();
  below.ctx.globalAlpha = L.opacity;
  below.ctx.globalCompositeOperation = L.blend;
  below.ctx.drawImage(L.canvas, L.x - below.x, L.y - below.y);
  below.ctx.restore();
  layers.splice(activeIndex, 1);
  activeIndex--;
  pushHistory();
  syncLayerProps();
  render();
});

$('layer-name').addEventListener('change', (e) => {
  const L = activeLayer();
  if (L) { L.name = e.target.value || L.name; updateLayerList(); }
});
$('layer-opacity').addEventListener('input', (e) => {
  const L = activeLayer();
  if (!L) return;
  L.opacity = Number(e.target.value) / 100;
  $('layer-opacity-val').textContent = e.target.value + '%';
  render();
});
$('layer-opacity').addEventListener('change', pushHistory);
$('layer-blend').addEventListener('change', (e) => {
  const L = activeLayer();
  if (!L) return;
  L.blend = e.target.value;
  pushHistory();
  render();
});

$('btn-new').addEventListener('click', () => $('dlg-new').showModal());
$('dlg-new').addEventListener('close', () => {
  if ($('dlg-new').returnValue !== 'ok') return;
  if (activeDoc >= 0) captureDoc();
  resetLive();
  tools.resetForNewProject();
  newProject(Number($('new-w').value) || 1200, Number($('new-h').value) || 800, $('new-bg').value);
  pushNewDoc('Sans titre');
  fitView();
  setStatus('Nouveau projet créé.');
});

$('btn-resize').addEventListener('click', () => {
  if (!project) return;
  $('resize-w').value = project.width;
  $('resize-h').value = project.height;
  $('dlg-resize').showModal();
});
$('resize-w').addEventListener('input', () => {
  if (!$('resize-lock').checked || !project) return;
  $('resize-h').value = Math.round(Number($('resize-w').value) * project.height / project.width);
});
$('resize-h').addEventListener('input', () => {
  if (!$('resize-lock').checked || !project) return;
  $('resize-w').value = Math.round(Number($('resize-h').value) * project.width / project.height);
});
$('dlg-resize').addEventListener('close', () => {
  if ($('dlg-resize').returnValue !== 'ok' || !project) return;
  const w = Number($('resize-w').value), h = Number($('resize-h').value);
  if (!w || !h) return;
  const rw = w / project.width, rh = h / project.height;
  for (const L of layers) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(L.canvas, 0, 0, w, h);
    L.canvas = c;
    L.x = Math.round(L.x * rw);
    L.y = Math.round(L.y * rh);
  }
  project.width = w;
  project.height = h;
  pushHistory();
  zoomFit();
  setStatus(`Redimensionné en ${w} × ${h} px.`);
});

$('btn-open').addEventListener('click', async () => {
  if (typeof window.showOpenFilePicker === 'function') {
    try {
      const handles = await window.showOpenFilePicker({ multiple: true });
      const files = await Promise.all(handles.map((h) => h.getFile()));
      await openFilesAsTabs(files, handles.length === 1 ? handles[0] : null);
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
  }
  $('file-input').dataset.mode = 'open';
  $('file-input').click();
});
$('btn-import-layer').addEventListener('click', () => { $('file-input').dataset.mode = 'layer'; $('file-input').click(); });
$('file-input').addEventListener('change', async (e) => {
  const files = [...e.target.files];
  if (!files.length) return;
  if ($('file-input').dataset.mode === 'open') await openFilesAsTabs(files);
  else if (project) files.forEach((f) => loadImageFile(f, 'layer'));
  else await openInNewTab(files[0]);
  e.target.value = '';
});

$('btn-save').addEventListener('click', saveProject);
$('btn-save-as').addEventListener('click', openSaveDialog);
$('btn-save-png').addEventListener('click', () => exportImage('image/png'));
$('btn-save-jpeg').addEventListener('click', () => exportImage('image/jpeg'));
$('btn-save-pdf').addEventListener('click', async () => {
  if (!project) return;
  const blob = await projectBlob('pdf', 92);
  downloadBlob(blob, `photostudio-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.pdf`);
  setStatus('PDF exporté.');
});

$('btn-close').addEventListener('click', () => {
  if (!project) { setStatus('Aucun projet ouvert.'); return; }
  if (!dirty) { closeProject(); return; }
  $('dlg-close').showModal();
});

$('dlg-close').addEventListener('close', async () => {
  const v = $('dlg-close').returnValue;
  if (v === 'save') {
    if (!lastSave) { openSaveDialog(); setStatus('Enregistrez le projet (Enregistrer sous…), puis refaites Fermer.'); return; }
    await saveProject();
    if (!dirty) closeProject();
  } else if (v === 'discard') {
    closeProject();
  }
});

window.addEventListener('beforeunload', (e) => {
  captureDoc();
  if (!docs.some((d) => d.dirty)) return;
  e.preventDefault();
  e.returnValue = '';
});
$('btn-undo').addEventListener('click', undo);
$('btn-redo').addEventListener('click', redo);
$('btn-copy').addEventListener('click', copySelection);
$('btn-paste').addEventListener('click', pasteClipboard);
$('btn-zoom-in').addEventListener('click', () => setZoom(zoom * 1.25));
$('btn-zoom-out').addEventListener('click', () => setZoom(zoom / 1.25));
$('btn-zoom-fit').addEventListener('click', zoomFit);

container.addEventListener('wheel', (e) => {
  e.preventDefault();
  setZoom(e.deltaY < 0 ? zoom * 1.15 : zoom / 1.15, { x: e.clientX, y: e.clientY });
}, { passive: false });

let dropHintTimer = null;
const hideDropHint = () => {
  clearTimeout(dropHintTimer);
  $('drop-hint').hidden = true;
};
window.addEventListener('dragover', (e) => {
  e.preventDefault();
  $('drop-hint').hidden = false;
  clearTimeout(dropHintTimer);
  dropHintTimer = setTimeout(hideDropHint, 800);
});
window.addEventListener('dragleave', hideDropHint);
window.addEventListener('dragend', hideDropHint);
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  hideDropHint();
  let handles = [];
  const items = [...(e.dataTransfer.items || [])];
  if (items.length && items[0].getAsFileSystemHandle) {
    try {
      handles = (await Promise.all(items.map((i) => i.getAsFileSystemHandle().catch(() => null)))).filter(Boolean);
    } catch { handles = []; }
  }
  const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith('image/') || /\.(pproj|hei[cf]|pdf|exe|dll|scr|cpl|ico)$/i.test(f.name) || f.type === 'application/pdf');
  if (!files.length) return;
  const h = handles.length === 1 && files.length === 1 ? handles[0] : null;
  if (files.length === 1 && !project) await openInNewTab(files[0], h);
  else await openFilesAsTabs(files, h);
});

window.addEventListener('paste', (e) => {
  const items = [...(e.clipboardData?.items || [])].filter((i) => i.type.startsWith('image/'));
  if (!items.length) {
    if (internalClipboard) pasteClipboard();
    return;
  }
  const file = items[0].getAsFile();
  if (file) project ? loadImageFile(file, 'layer') : openInNewTab(file);
});

document.addEventListener('keydown', (e) => {
  if (e.target instanceof Element && e.target.matches('input, select, textarea')) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    e.shiftKey ? redo() : undo();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    redo();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    e.shiftKey ? openSaveDialog() : saveProject();
  } else if (e.key === 'Delete' && tools.hasSelection()) {
    e.preventDefault();
    tools.deleteSelection();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
    e.preventDefault();
    tools.clearSelection();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
    if (tools.hasSelection()) {
      e.preventDefault();
      copySelection();
    }
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
    if (internalClipboard && pasteClipboard()) e.preventDefault();
  } else if (!e.ctrlKey && !e.metaKey) {
    const map = { v: 'move', h: 'pan', b: 'brush', n: 'pencil', e: 'eraser', s: 'clone', g: 'fill', u: 'gradient', i: 'eyedropper', t: 'text', l: 'line', r: 'rect', o: 'ellipse', m: 'marquee', f: 'lasso', c: 'crop' };
    const tool = map[e.key.toLowerCase()];
    if (tool) document.querySelector(`.tool[data-tool="${tool}"]`).click();
  }
});

/* ---------- boot ---------- */

stage.style.display = 'none';
updateOptGroups();
console.info(`PhotoStudio ${APP_VERSION}`);
setStatus(`PhotoStudio ${APP_VERSION} — Ouvrez une image (Ouvrir, glisser-déposer ou Ctrl+V) pour commencer.`);

window.__ps = () => ({
  zoom, panX, panY,
  project: project ? { w: project.width, h: project.height } : null,
  layers: layers.length,
  container: { w: container.clientWidth, h: container.clientHeight },
  view: { w: view.width, h: view.height },
  transform: stage.style.transform,
  computedTransform: getComputedStyle(stage).transform,
  inner: { w: window.innerWidth, h: window.innerHeight },
  activeIndex,
  shape: {
    preview: tools.getShapePreview ? tools.getShapePreview() : null,
    pending: tools.getShapePending ? tools.getShapePending() : false,
    handles: tools.getShapeHandles ? tools.getShapeHandles() : null,
  },
});
