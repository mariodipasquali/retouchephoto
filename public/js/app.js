import { buildFilter, hasAdjustment, defaultAdjustments, sharpenLayer } from './filters.js?v=1.0.10';
import { createToolController } from './tools.js?v=1.0.10';

const $ = (id) => document.getElementById(id);
const view = $('view');
const vctx = view.getContext('2d', { willReadFrequently: true });
const stage = $('canvas-stage');
const container = $('canvas-container');

let project = null;
let layers = [];
let activeIndex = -1;
let history = [];
let historyIndex = -1;
let zoom = 1;
let panX = 0;
let panY = 0;
let sharpenPreviewCanvas = null;
let sharpenTimer = null;

let adjustments = defaultAdjustments();
let toolOptions = {
  color: '#e74c3c', size: 20, alpha: 1, hardness: 0.8,
  tolerance: 32, text: '', textSize: 48, font: 'Arial', bold: true,
  stroke: 4, filled: false,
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
    if (i === activeIndex && preview) {
      vctx.filter = buildFilter({ ...preview, sharpen: 0 });
      vctx.drawImage(preview.sharpen > 0 && sharpenPreviewCanvas ? sharpenPreviewCanvas : L.canvas, L.x, L.y);
    } else {
      vctx.drawImage(L.canvas, L.x, L.y);
    }
    vctx.restore();
  }
  drawShapePreview();
}

function drawShapePreview() {
  const s = tools.getShapePreview();
  if (!s) return;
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
    if (s.type === 'rect') vctx.rect(x, y, w, h);
    else vctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    vctx.globalAlpha = 0.5;
    if (toolOptions.filled) vctx.fill();
    vctx.globalAlpha = 1;
    vctx.stroke();
  }
  vctx.restore();
}

/* ---------- history ---------- */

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
  if (historyIndex <= 0) return;
  historyIndex--;
  restore(history[historyIndex]);
  updateUndoButtons();
}

function redo() {
  if (historyIndex >= history.length - 1) return;
  historyIndex++;
  restore(history[historyIndex]);
  updateUndoButtons();
}

function updateUndoButtons() {
  $('btn-undo').disabled = historyIndex <= 0;
  $('btn-redo').disabled = historyIndex >= history.length - 1;
}

/* ---------- project & view ---------- */

function syncView() {
  if (!project) return;
  view.width = project.width;
  view.height = project.height;
  stage.style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`;
  $('zoom-label').textContent = Math.round(zoom * 100) + '%';
  $('status-dims').textContent = `${project.width} × ${project.height} px`;
  render();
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
  syncView();
}

function panBy(dx, dy) {
  panX += dx;
  panY += dy;
  stage.style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`;
}

function zoomFit() {
  if (!project) return;
  const z = Math.min(
    (container.clientWidth - 40) / project.width,
    (container.clientHeight - 40) / project.height
  );
  zoom = Math.min(z, 1);
  centerPan();
  syncView();
}

function newProject(w, h, bg) {
  project = { width: w, height: h };
  layers = [new Layer(w, h, 'Arrière-plan', bg === 'white' ? 'white' : null)];
  activeIndex = 0;
  history = [];
  historyIndex = -1;
  sharpenPreviewCanvas = null;
  adjustments = defaultAdjustments();
  syncAdjustmentInputs();
  pushHistory();
  syncLayerProps();
  zoomFit();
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

function applyAdjustments() {
  const L = activeLayer();
  if (!L || !hasAdjustment(adjustments)) {
    setStatus('Rien à appliquer : réglez d\'abord un ajustement.');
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
  setStatus('Ajustements appliqués au calque actif.');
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

function resolveImportMode(wantsOpen) {
  if (!project) return 'replace';
  if (!wantsOpen) return 'layer';
  return confirmOpen() ? 'replace' : 'layer';
}

async function loadImageFile(file, mode) {
  let img;
  try {
    img = await decodeImage(file);
  } catch (e) {
    setStatus(`Image « ${file.name} » illisible.`);
    return;
  }
  const { w: iw, h: ih } = imageDims(img);
  const name = file.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Image';
  if (mode === 'replace' || !project) {
    newProject(iw, ih, 'transparent');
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
  zoomFit();
  render();
  setStatus(`Image « ${file.name} » chargée (${iw} × ${ih} px).`);
}

function confirmOpen() {
  return confirm('Remplacer le projet en cours ?\n\nOK : remplacer — Annuler : importer comme calque');
}

function exportImage(type) {
  if (!project) return;
  const canvas = document.createElement('canvas');
  canvas.width = project.width;
  canvas.height = project.height;
  const ctx = canvas.getContext('2d');
  if (type === 'image/jpeg') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  for (const L of layers) {
    if (!L.visible || L.opacity === 0) continue;
    ctx.save();
    ctx.globalAlpha = L.opacity;
    ctx.globalCompositeOperation = L.blend;
    ctx.drawImage(L.canvas, L.x, L.y);
    ctx.restore();
  }
  canvas.toBlob((blob) => {
    if (!blob) { setStatus('Export impossible.'); return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `photostudio-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${type === 'image/png' ? 'png' : 'jpg'}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    setStatus('Image exportée.');
  }, type, type === 'image/jpeg' ? 0.92 : undefined);
}

/* ---------- misc UI ---------- */

function setStatus(msg) {
  $('status-msg').textContent = msg;
  clearTimeout(setStatus._t);
  setStatus._t = setTimeout(() => { $('status-msg').textContent = ''; }, 5000);
}

function updateOptGroups() {
  const tool = tools.getTool();
  document.querySelectorAll('.opt-group').forEach((g) => {
    const names = g.dataset.for.split(',');
    g.classList.toggle('show', names.includes(tool));
  });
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
});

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
  document.querySelector('.tool[data-tool="move"]').click();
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
$('opt-color').addEventListener('input', (e) => { toolOptions.color = e.target.value; });
$('opt-text').addEventListener('input', (e) => { toolOptions.text = e.target.value; });
$('opt-text-size').addEventListener('input', (e) => { toolOptions.textSize = Number(e.target.value) || 48; });
$('opt-text-font').addEventListener('change', (e) => { toolOptions.font = e.target.value; });
$('opt-text-bold').addEventListener('change', (e) => { toolOptions.bold = e.target.checked; });
$('opt-filled').addEventListener('change', (e) => { toolOptions.filled = e.target.checked; });

document.querySelectorAll('#adjustments input[type="range"][data-adj]').forEach((input) => {
  input.addEventListener('input', () => {
    const key = input.dataset.adj;
    adjustments[key] = Number(input.value);
    const out = document.querySelector(`.adj-val[data-val="${key}"]`);
    out.textContent = input.value + (out.dataset.unit || '');
    if (key === 'sharpen') scheduleSharpenPreview();
    else render();
  });
});
document.querySelectorAll('#adjustments input[type="checkbox"][data-adj-toggle]').forEach((input) => {
  input.addEventListener('change', () => {
    adjustments[input.dataset.adjToggle] = input.checked;
    render();
  });
});
$('btn-adj-apply').addEventListener('click', applyAdjustments);
$('btn-adj-reset').addEventListener('click', () => {
  adjustments = defaultAdjustments();
  sharpenPreviewCanvas = null;
  syncAdjustmentInputs();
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
  syncAdjustmentInputs();
  scheduleSharpenPreview();
  render();
  setStatus(`Filtre « ${btn.textContent} » en prévisualisation — « Appliquer » pour confirmer.`);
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
  newProject(Number($('new-w').value) || 1200, Number($('new-h').value) || 800, $('new-bg').value);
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

$('btn-open').addEventListener('click', () => { $('file-input').dataset.mode = 'open'; $('file-input').click(); });
$('btn-import-layer').addEventListener('click', () => { $('file-input').dataset.mode = 'layer'; $('file-input').click(); });
$('file-input').addEventListener('change', (e) => {
  const files = [...e.target.files];
  if (!files.length) return;
  if ($('file-input').dataset.mode === 'open') loadImageFile(files[0], resolveImportMode(true));
  else if (project) files.forEach((f) => loadImageFile(f, 'layer'));
  else loadImageFile(files[0], 'replace');
  e.target.value = '';
});

$('btn-save-png').addEventListener('click', () => exportImage('image/png'));
$('btn-save-jpeg').addEventListener('click', () => exportImage('image/jpeg'));
$('btn-undo').addEventListener('click', undo);
$('btn-redo').addEventListener('click', redo);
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
window.addEventListener('drop', (e) => {
  e.preventDefault();
  hideDropHint();
  const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith('image/'));
  if (!files.length) return;
  if (!project) loadImageFile(files[0], 'replace');
  else if (files.length === 1) loadImageFile(files[0], resolveImportMode(true));
  else files.forEach((f) => loadImageFile(f, 'layer'));
});

window.addEventListener('paste', (e) => {
  const items = [...(e.clipboardData?.items || [])].filter((i) => i.type.startsWith('image/'));
  if (!items.length) return;
  const file = items[0].getAsFile();
  if (file) loadImageFile(file, project ? 'layer' : 'replace');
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
    exportImage('image/png');
  } else if (!e.ctrlKey && !e.metaKey) {
    const map = { v: 'move', h: 'pan', b: 'brush', e: 'eraser', g: 'fill', i: 'eyedropper', t: 'text', l: 'line', r: 'rect', o: 'ellipse', c: 'crop' };
    const tool = map[e.key.toLowerCase()];
    if (tool) document.querySelector(`.tool[data-tool="${tool}"]`).click();
  }
});

/* ---------- boot ---------- */

newProject(1200, 800, 'white');
updateOptGroups();
setStatus('Ouvrez une image (Ouvrir, glisser-déposer ou Ctrl+V) pour commencer.');
