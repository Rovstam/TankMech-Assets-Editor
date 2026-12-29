// TankMech Assets Editor — tool-mod entry.
//
// Runs inside the host's sandboxed iframe (opaque origin, `allow-scripts allow-downloads`). It has no access to the
// host page or browser storage; it announces `ready`, can `log` and `export` through the postMessage protocol, and
// can download `.tmproject.json` and `.tmframes` files.
//
// Classic scripts share `window.TankMechEditor`:
//   project.js   pure project/unit model, validation, serialization, package builder
//   painter.js   2D grid canvas drawing, pure pixel ops, history, pointer tools
//   preview.js   game placement preview & PNG export helpers
//   editor.js    handshake, DOM wiring, unit list, Save/Open, PNG import, Export
(() => {
  'use strict';

  const HOST = 'tankmech-host';
  const TOOL = 'tankmech-tool';

  const projectApi = window.TankMechEditor.project;
  const painterApi = window.TankMechEditor.painter;
  const previewApi = window.TankMechEditor.preview;

  const statusEl = document.getElementById('status');
  const projectNameEl = document.getElementById('project-name');
  const saveProjectBtn = document.getElementById('save-project');
  const openProjectBtn = document.getElementById('open-project');
  const openProjectInput = document.getElementById('open-project-input');
  const exportBtn = document.getElementById('export');
  const frameExportBtn = document.getElementById('export-frames');

  const unitFilterEl = document.getElementById('unit-filter');
  const unitListEl = document.getElementById('unit-list');
  const addUnitBtn = document.getElementById('unit-add');
  const dupUnitBtn = document.getElementById('unit-duplicate');
  const delUnitBtn = document.getElementById('unit-delete');

  const grid = document.getElementById('grid');
  const preview = document.getElementById('preview');
  const nameEl = document.getElementById('name');
  const typeEl = document.getElementById('type');
  const baseEl = document.getElementById('base');
  const gridSizeEl = document.getElementById('grid-size');
  const widthEl = document.getElementById('width');
  const angleEl = document.getElementById('angle');
  const facingEl = document.getElementById('facing');

  const colorPickerEl = document.getElementById('color-picker');
  const colorHexEl = document.getElementById('color-hex');
  const undoBtn = document.getElementById('undo');
  const redoBtn = document.getElementById('redo');
  const clearBtn = document.getElementById('clear');
  const importPngBtn = document.getElementById('import-png');
  const importPngInput = document.getElementById('import-png-input');

  let project = projectApi.createProject();
  let activeIndex = 0;
  let typeFilter = 'all';
  let unitCounter = project.units.length;
  let activeColor = projectApi.DEFAULT_PIXEL_COLOR;

  const histories = new WeakMap();

  function unitHistory(unit) {
    let history = histories.get(unit);
    if (!history) {
      history = painterApi.createHistory(50);
      histories.set(unit, history);
    }
    return history;
  }

  function snapshotUnit(unit) {
    return {
      gridSize: unit.gridSize,
      pixels: new Map(unit.pixels),
    };
  }

  function syncHistoryButtons() {
    const history = unitHistory(activeUnit());
    if (undoBtn) undoBtn.disabled = !history.canUndo();
    if (redoBtn) redoBtn.disabled = !history.canRedo();
  }

  function pushHistory(unit) {
    unitHistory(unit).push(snapshotUnit(unit));
    syncHistoryButtons();
  }

  function applySnapshot(unit, snapshot) {
    unit.gridSize = snapshot.gridSize;
    unit.pixels = new Map(snapshot.pixels);
    if (gridSizeEl) gridSizeEl.value = String(unit.gridSize);
    painter.setGridSize(unit.gridSize);
    painter.setPixels(unit.pixels);
    renderPreview();
    syncHistoryButtons();
  }

  function setActiveColor(hex) {
    const normalized = projectApi.normalizeHexColor(hex);
    if (!normalized) return;
    activeColor = normalized;
    painter.setColor(normalized);
    if (colorPickerEl) colorPickerEl.value = normalized;
    if (colorHexEl) colorHexEl.textContent = normalized;
    for (const swatch of document.querySelectorAll('.swatch[data-color]')) {
      swatch.classList.toggle('active', swatch.dataset.color.toLowerCase() === normalized);
    }
  }

  const painter = painterApi.createPainter(grid, {
    gridSize: projectApi.GRID_SIZE,
    color: activeColor,
    onBeforeChange: () => {
      pushHistory(activeUnit());
    },
    onChange: () => {
      renderPreview();
      syncHistoryButtons();
    },
    onPickColor: (hex) => {
      setActiveColor(hex);
      setStatus(`picked ${hex}`);
    },
  });

  function post(message) {
    window.parent.postMessage(message, '*');
  }

  function setStatus(text, isError) {
    statusEl.textContent = text;
    statusEl.classList.toggle('error', Boolean(isError));
  }

  function log(text) {
    post({ source: TOOL, type: 'log', level: 'info', text });
  }

  function activeUnit() {
    if (activeIndex < 0 || activeIndex >= project.units.length) {
      activeIndex = 0;
    }
    return project.units[activeIndex];
  }

  function downloadBlob(filename, blob) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.hidden = true;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function renderPreview() {
    const unit = activeUnit();
    previewApi.drawPreview(preview, unit.pixels, {
      gridSize: unit.gridSize,
      displayWidth: unit.displayWidth,
      angleOffsetDeg: unit.angleOffset,
      facingDeg: Number(facingEl?.value) || 0,
    });
  }

  function syncUnitFields() {
    const unit = activeUnit();
    if (projectNameEl) projectNameEl.value = project.name;
    if (nameEl) nameEl.value = unit.name;
    if (typeEl) typeEl.value = unit.type;
    if (baseEl) baseEl.value = unit.base;
    if (gridSizeEl) gridSizeEl.value = String(unit.gridSize);
    if (widthEl) widthEl.value = String(unit.displayWidth);
    if (angleEl) angleEl.value = String(unit.angleOffset);
    painter.setGridSize(unit.gridSize);
    painter.setPixels(unit.pixels);
    renderPreview();
    syncHistoryButtons();
  }

  function renderUnitList() {
    if (!unitListEl) return;
    unitListEl.innerHTML = '';

    const visible = [];
    for (let i = 0; i < project.units.length; i++) {
      const unit = project.units[i];
      if (typeFilter === 'all' || unit.type === typeFilter) {
        visible.push({ index: i, unit });
      }
    }

    if (visible.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'unit-empty';
      empty.textContent = 'No units match filter.';
      unitListEl.append(empty);
    } else {
      for (const { index, unit } of visible) {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = index === activeIndex ? 'unit-item active' : 'unit-item';

        const nameSpan = document.createElement('span');
        nameSpan.className = 'unit-name';
        nameSpan.textContent = unit.name.trim() || '(unnamed)';

        const badge = document.createElement('span');
        badge.className = 'unit-badge';
        badge.textContent = projectApi.UNIT_TYPE_LABELS[unit.type] || unit.type;

        item.append(nameSpan, badge);
        item.addEventListener('click', () => {
          activeIndex = index;
          renderUnitList();
          syncUnitFields();
        });
        unitListEl.append(item);
      }
    }

    if (delUnitBtn) delUnitBtn.disabled = project.units.length <= 1;
    if (addUnitBtn) addUnitBtn.disabled = project.units.length >= projectApi.MAX_UNITS;
    if (dupUnitBtn) dupUnitBtn.disabled = project.units.length >= projectApi.MAX_UNITS;
  }

  function uniqueUnitName(baseName) {
    const used = new Set(project.units.map((u) => projectApi.slugify(u.name)));
    let candidate = baseName;
    if (!used.has(projectApi.slugify(candidate))) return candidate;
    let n = 2;
    while (n < 9999) {
      candidate = `${baseName} ${n}`;
      if (!used.has(projectApi.slugify(candidate))) return candidate;
      n++;
    }
    return `${baseName} ${Date.now()}`;
  }

  function performUndo() {
    const unit = activeUnit();
    const prev = unitHistory(unit).undo(snapshotUnit(unit));
    if (!prev) return;
    applySnapshot(unit, prev);
    setStatus('undid last change');
  }

  function performRedo() {
    const unit = activeUnit();
    const next = unitHistory(unit).redo(snapshotUnit(unit));
    if (!next) return;
    applySnapshot(unit, next);
    setStatus('redid change');
  }

  function rgbToHex(r, g, b) {
    return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
  }

  async function decodeImageFile(file) {
    if (typeof createImageBitmap === 'function') {
      return createImageBitmap(file);
    }
    const url = URL.createObjectURL(file);
    try {
      return await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('could not decode image'));
        img.src = url;
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  // --- handshake ----------------------------------------------------------------------------

  window.addEventListener('message', (event) => {
    const data = event.data;
    if (!data || data.source !== HOST) return;
    if (data.type === 'hello') {
      if (data.protocol !== 1) {
        setStatus('host protocol mismatch', true);
        return;
      }
      setStatus('ready');
      log(`editor ready (game ${data.gameVersion}, capabilities: ${(data.capabilities || []).join(', ')})`);
      post({ source: TOOL, type: 'ready' });
    } else if (data.type === 'result') {
      setStatus(data.ok ? data.message || 'done' : `error: ${data.message || 'unknown'}`, !data.ok);
    }
  });

  // --- project header controls --------------------------------------------------------------

  projectNameEl?.addEventListener('input', () => {
    project.name = projectNameEl.value;
  });

  saveProjectBtn?.addEventListener('click', () => {
    try {
      const slug = projectApi.slugify(project.name, 'tankmech-project');
      const json = JSON.stringify(projectApi.serializeProject(project), null, 2);
      downloadBlob(`${slug}.tmproject.json`, new Blob([json], { type: 'application/json' }));
      setStatus(`saved ${slug}.tmproject.json`);
      log(`saved project ${slug}.tmproject.json (${project.units.length} units)`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setStatus(`save failed: ${message}`, true);
    }
  });

  openProjectBtn?.addEventListener('click', () => {
    if (!openProjectInput) return;
    openProjectInput.value = '';
    openProjectInput.click();
  });

  openProjectInput?.addEventListener('change', async () => {
    const file = openProjectInput.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const loaded = projectApi.deserializeProject(text);
      project = loaded;
      activeIndex = 0;
      typeFilter = 'all';
      unitCounter = project.units.length;
      if (unitFilterEl) unitFilterEl.value = 'all';
      renderUnitList();
      syncUnitFields();
      setStatus(`opened ${file.name} (${project.units.length} unit${project.units.length === 1 ? '' : 's'})`);
      log(`opened project ${file.name} (${project.units.length} units)`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setStatus(`open failed: ${message}`, true);
    }
  });

  // --- unit list controls -------------------------------------------------------------------

  unitFilterEl?.addEventListener('change', () => {
    typeFilter = unitFilterEl.value || 'all';
    renderUnitList();
  });

  addUnitBtn?.addEventListener('click', () => {
    if (project.units.length >= projectApi.MAX_UNITS) {
      setStatus(`cannot add more than ${projectApi.MAX_UNITS} units`, true);
      return;
    }
    const defaultType = typeFilter !== 'all' ? typeFilter : 'tank';
    const typeLabel = projectApi.UNIT_TYPE_LABELS[defaultType] || 'Unit';
    unitCounter++;
    const name = uniqueUnitName(`${typeLabel} ${unitCounter}`);
    const nextUnit = projectApi.createUnit({ name, type: defaultType });
    project.units.push(nextUnit);
    activeIndex = project.units.length - 1;
    renderUnitList();
    syncUnitFields();
    setStatus(`added ${nextUnit.name}`);
  });

  dupUnitBtn?.addEventListener('click', () => {
    if (project.units.length >= projectApi.MAX_UNITS) {
      setStatus(`cannot add more than ${projectApi.MAX_UNITS} units`, true);
      return;
    }
    const source = activeUnit();
    const name = uniqueUnitName(`${source.name.trim() || 'Unit'} Copy`);
    const copy = projectApi.duplicateUnit(source, name);
    project.units.splice(activeIndex + 1, 0, copy);
    activeIndex = activeIndex + 1;
    renderUnitList();
    syncUnitFields();
    setStatus(`duplicated ${source.name}`);
  });

  delUnitBtn?.addEventListener('click', () => {
    if (project.units.length <= 1) {
      setStatus('cannot delete the only remaining unit', true);
      return;
    }
    const target = activeUnit();
    const confirmed = window.confirm(`Delete unit "${target.name}"?`);
    if (!confirmed) return;
    project.units.splice(activeIndex, 1);
    if (activeIndex >= project.units.length) {
      activeIndex = project.units.length - 1;
    }
    renderUnitList();
    syncUnitFields();
    setStatus(`deleted ${target.name}`);
  });

  // --- active unit field controls -----------------------------------------------------------

  nameEl?.addEventListener('input', () => {
    activeUnit().name = nameEl.value;
    renderUnitList();
  });

  typeEl?.addEventListener('change', () => {
    const unit = activeUnit();
    projectApi.applyUnitType(unit, typeEl.value);
    if (baseEl) baseEl.value = unit.base;
    renderUnitList();
  });

  baseEl?.addEventListener('change', () => {
    projectApi.markBaseCustomized(activeUnit(), baseEl.value);
  });

  gridSizeEl?.addEventListener('change', () => {
    const unit = activeUnit();
    const nextSize = Number(gridSizeEl.value);
    if (!projectApi.GRID_SIZES.includes(nextSize) || nextSize === unit.gridSize) return;
    pushHistory(unit);
    const remapped = projectApi.resizeUnitGrid(unit, nextSize);
    unit.gridSize = nextSize;
    unit.pixels = remapped;
    painter.setGridSize(nextSize);
    painter.setPixels(unit.pixels);
    renderPreview();
    setStatus(`resized grid to ${nextSize}×${nextSize}`);
  });

  widthEl?.addEventListener('input', () => {
    activeUnit().displayWidth = previewApi.clampWidth(widthEl.value);
    renderPreview();
  });

  angleEl?.addEventListener('input', () => {
    const value = Number(angleEl.value);
    activeUnit().angleOffset = Number.isFinite(value) ? value : 0;
    renderPreview();
  });

  facingEl?.addEventListener('input', renderPreview);

  // --- color palette, tools, history, clear & PNG import ------------------------------------

  colorPickerEl?.addEventListener('input', () => {
    setActiveColor(colorPickerEl.value);
  });

  for (const swatch of document.querySelectorAll('.swatch[data-color]')) {
    swatch.addEventListener('click', () => {
      setActiveColor(swatch.dataset.color);
    });
  }

  for (const button of document.querySelectorAll('.tools button[data-tool]')) {
    button.addEventListener('click', () => {
      painter.setTool(button.dataset.tool);
      for (const other of document.querySelectorAll('.tools button[data-tool]')) {
        other.classList.remove('active');
      }
      button.classList.add('active');
    });
  }

  undoBtn?.addEventListener('click', performUndo);
  redoBtn?.addEventListener('click', performRedo);

  clearBtn?.addEventListener('click', () => {
    const unit = activeUnit();
    if (unit.pixels.size === 0) return;
    pushHistory(unit);
    unit.pixels = new Map();
    painter.setPixels(unit.pixels);
    renderPreview();
    setStatus('cleared frame');
  });

  importPngBtn?.addEventListener('click', () => {
    if (!importPngInput) return;
    importPngInput.value = '';
    importPngInput.click();
  });

  importPngInput?.addEventListener('change', async () => {
    const file = importPngInput.files?.[0];
    if (!file) return;
    const unit = activeUnit();
    const size = unit.gridSize;
    let source = null;
    try {
      source = await decodeImageFile(file);
      const off = document.createElement('canvas');
      off.width = size;
      off.height = size;
      const octx = off.getContext('2d');
      if (!octx) throw new Error('could not create import canvas');
      octx.imageSmoothingEnabled = false;
      octx.clearRect(0, 0, size, size);
      octx.drawImage(source, 0, 0, size, size);
      const data = octx.getImageData(0, 0, size, size).data;
      const imported = new Map();
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const i = (y * size + x) * 4;
          if (data[i + 3] >= 128) {
            imported.set(projectApi.cellKey(x, y), rgbToHex(data[i], data[i + 1], data[i + 2]));
          }
        }
      }
      pushHistory(unit);
      unit.pixels = imported;
      painter.setPixels(unit.pixels);
      renderPreview();
      setStatus(`imported ${file.name} (${imported.size} pixels)`);
      log(`imported PNG ${file.name} onto ${size}x${size} (${imported.size} pixels)`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setStatus(`import failed: ${message}`, true);
    } finally {
      if (source && typeof source.close === 'function') {
        source.close();
      }
    }
  });

  window.addEventListener('keydown', (event) => {
    const tag = event.target && event.target.tagName ? event.target.tagName.toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (!(event.ctrlKey || event.metaKey)) return;

    const key = event.key.toLowerCase();
    if (key === 'z') {
      event.preventDefault();
      if (event.shiftKey) {
        performRedo();
      } else {
        performUndo();
      }
    } else if (key === 'y') {
      event.preventDefault();
      performRedo();
    }
  });

  // --- exports ------------------------------------------------------------------------------

  exportBtn?.addEventListener('click', () => {
    const problem = projectApi.validateProject(project, { requireCells: true });
    if (problem !== null) {
      setStatus(problem, true);
      return;
    }

    try {
      const pngByUnitId = {};
      for (const unit of project.units) {
        const id = projectApi.slugify(unit.name);
        pngByUnitId[id] = previewApi.frameDataUrl(unit.pixels, grid.width, unit.gridSize);
      }

      const { manifest, files } = projectApi.buildExportPackage(project, pngByUnitId);
      const requestId = `export-${manifest.id}-${Date.now()}`;
      log(`exporting ${manifest.id} (${project.units.length} unit${project.units.length === 1 ? '' : 's'})`);
      setStatus(`exporting ${manifest.id}…`);
      post({ source: TOOL, type: 'export', requestId, manifest, files });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setStatus(`export failed: ${message}`, true);
    }
  });

  frameExportBtn?.addEventListener('click', async () => {
    const unit = activeUnit();
    const problem = projectApi.validateUnit(unit, { requireCells: true });
    if (problem !== null) {
      setStatus(problem, true);
      return;
    }

    const id = projectApi.slugify(unit.name);
    try {
      const pngBytes = previewApi.framePngBytes(unit.pixels, unit.gridSize);
      const bytes = await window.TankMechTmFrames.encodeTmFrames(
        id,
        pngBytes,
        unit.gridSize,
        unit.gridSize
      );
      downloadBlob(`${id}.tmframes`, new Blob([bytes], { type: 'application/octet-stream' }));
      log(`exported ${id}.tmframes`);
      setStatus(`downloaded ${id}.tmframes`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setStatus(`.tmframes export failed: ${message}`, true);
    }
  });

  setActiveColor(activeColor);
  renderUnitList();
  syncUnitFields();
  setStatus('loading…');
})();
