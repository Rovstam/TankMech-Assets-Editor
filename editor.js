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
  const paintModeEl = document.getElementById('paint-mode');
  const paintWarningEl = document.getElementById('paint-warning');
  const previewTeamEl = document.getElementById('preview-team');
  const previewTeamCustomEl = document.getElementById('preview-team-custom');

  const colorPickerEl = document.getElementById('color-picker');
  const colorHexEl = document.getElementById('color-hex');
  const undoBtn = document.getElementById('undo');
  const redoBtn = document.getElementById('redo');
  const clearBtn = document.getElementById('clear');
  const importPngBtn = document.getElementById('import-png');
  const importPngInput = document.getElementById('import-png-input');

  const frameListEl = document.getElementById('frame-list');
  const frameAddBtn = document.getElementById('frame-add');
  const frameDupBtn = document.getElementById('frame-dup');
  const frameDelBtn = document.getElementById('frame-del');
  const clipFpsEl = document.getElementById('clip-fps');
  const onionToggleBtn = document.getElementById('onion-toggle');
  const animPlayBtn = document.getElementById('anim-play');

  const tab2dBtn = document.getElementById('tab-2d');
  const tab3dBtn = document.getElementById('tab-3d');
  const stage2dEl = document.getElementById('stage-2d');
  const stage3dEl = document.getElementById('stage-3d');
  const animBarEl = document.getElementById('anim-bar');
  const viewport3dEl = document.getElementById('viewport-3d');
  const importGlbBtn = document.getElementById('import-glb');
  const importGlbInput = document.getElementById('import-glb-input');
  const showVoxels3dBtn = document.getElementById('show-voxels-3d');
  const clearGlbBtn = document.getElementById('clear-glb');
  const glbYawEl = document.getElementById('glb-yaw');
  const glbScaleEl = document.getElementById('glb-scale');
  const glbOffsetXEl = document.getElementById('glb-offset-x');
  const glbOffsetYEl = document.getElementById('glb-offset-y');
  const glbOffsetZEl = document.getElementById('glb-offset-z');
  const glbResetViewBtn = document.getElementById('glb-reset-view');
  const capture2dBtn = document.getElementById('capture-2d');
  const glbAnimSectionEl = document.getElementById('glb-anim-section');
  const glbClipEl = document.getElementById('glb-clip');
  const glbScrubEl = document.getElementById('glb-scrub');
  const glbCaptureFramesEl = document.getElementById('glb-capture-frames');
  const glbCaptureClipBtn = document.getElementById('glb-capture-clip');
  const glbBudgetEl = document.getElementById('glb-budget');
  const captureTargetClipEl = document.getElementById('capture-target-clip');
  const captureSupersampleEl = document.getElementById('capture-supersample');
  const captureAlphaThresholdEl = document.getElementById('capture-alpha-threshold');
  const captureAlphaValueEl = document.getElementById('capture-alpha-value');
  const captureTeamSplitEl = document.getElementById('capture-team-split');
  const preview3dTeamTintEl = document.getElementById('preview-3d-team-tint');
  const glbMaterialSummaryEl = document.getElementById('glb-material-summary');

  let activeMode = '2d';
  let viewport3d = null;
  let viewport3dError = null;
  let hasGlbLoaded = false;
  let glbLoadToken = 0;

  let project = projectApi.createProject();
  let activeIndex = 0;
  let typeFilter = 'all';
  let unitCounter = project.units.length;
  let activeColor = projectApi.DEFAULT_PIXEL_COLOR;
  let activeLayer = 'body';
  let activeClip = 'idle';
  let activeFrameIndex = 0;
  let onionEnabled = false;
  let isPlaying = false;
  let playRafId = null;
  let playLastTime = 0;
  let playAccum = 0;
  let playFrameIndex = 0;
  let previewTeamId = 'green';
  let previewTeamCustomColor = '#4f9d69';

  const histories = new WeakMap();

  function ensureClips(unit) {
    if (!unit.clips || typeof unit.clips !== 'object') {
      unit.clips = {
        idle: { fps: 6, frames: [unit.pixels instanceof Map ? unit.pixels : new Map()] },
        move: { fps: 8, frames: [] },
      };
    }
    if (!unit.clips.idle || !Array.isArray(unit.clips.idle.frames) || unit.clips.idle.frames.length === 0) {
      unit.clips.idle = { fps: 6, frames: [unit.pixels instanceof Map ? unit.pixels : new Map()] };
    }
    if (!unit.clips.move || !Array.isArray(unit.clips.move.frames)) {
      unit.clips.move = { fps: 8, frames: [] };
    }
    unit.pixels = unit.clips.idle.frames[0];
    return unit.clips;
  }

  function cloneClips(clips) {
    const out = {};
    for (const name of projectApi.CLIP_NAMES) {
      const clip = clips && clips[name] ? clips[name] : { fps: name === 'idle' ? 6 : 8, frames: [] };
      out[name] = {
        fps: clip.fps,
        frames: Array.isArray(clip.frames) ? clip.frames.map((frame) => new Map(frame)) : [],
      };
    }
    return out;
  }

  function currentClip(unit) {
    return ensureClips(unit)[activeClip] || unit.clips.idle;
  }

  function clampActiveFrameIndex(unit) {
    const clip = currentClip(unit);
    if (clip.frames.length === 0) {
      activeFrameIndex = 0;
    } else if (activeFrameIndex >= clip.frames.length) {
      activeFrameIndex = clip.frames.length - 1;
    } else if (activeFrameIndex < 0) {
      activeFrameIndex = 0;
    }
    return activeFrameIndex;
  }

  function activeFramePixels(unit) {
    const clip = currentClip(unit);
    if (clip.frames.length === 0) return null;
    const idx = clampActiveFrameIndex(unit);
    return clip.frames[idx];
  }

  function activeLayerPixels(unit) {
    if (activeLayer === 'trim') {
      if (!(unit.trimPixels instanceof Map)) unit.trimPixels = new Map();
      return unit.trimPixels;
    }
    return activeFramePixels(unit) || new Map();
  }

  function setActiveLayerPixels(unit, map) {
    if (activeLayer === 'trim') {
      unit.trimPixels = map;
      return;
    }
    const clip = currentClip(unit);
    if (clip.frames.length === 0) return;
    const idx = clampActiveFrameIndex(unit);
    clip.frames[idx] = map;
    if (activeClip === 'idle' && idx === 0) {
      unit.pixels = map;
    }
  }

  function selectedTeamColor() {
    if (previewTeamId === 'custom') {
      return previewTeamCustomColor;
    }
    const entry = projectApi.TEAM_PREVIEW_PALETTE.find((item) => item.id === previewTeamId);
    return entry ? entry.hex : null;
  }

  function syncPaintWarning() {
    if (!paintWarningEl) return;
    const unit = activeUnit();
    const show =
      unit.paint === 'team' &&
      projectApi.analyzePaintSaturation(unit.pixels).isSaturated;
    paintWarningEl.hidden = !show;
  }

  function syncOnionSkin(unit) {
    if (onionEnabled && activeLayer === 'body') {
      const clip = currentClip(unit);
      const idx = clampActiveFrameIndex(unit);
      if (idx > 0 && clip.frames[idx - 1]) {
        painter.setOnionPixels(clip.frames[idx - 1], 0.25);
        return;
      }
    }
    painter.setOnionPixels(null);
  }

  function syncLayerPainter(unit) {
    const bodyFrame = activeFramePixels(unit) || unit.pixels;
    painter.setGridSize(unit.gridSize);
    painter.setPixels(activeLayerPixels(unit));
    if (activeLayer === 'trim') {
      painter.setReferencePixels(bodyFrame, 0.35, 'under');
    } else {
      painter.setReferencePixels(unit.trimPixels, 0.75, 'over');
    }
    syncOnionSkin(unit);
  }

  function syncAnimBar() {
    const unit = activeUnit();
    const clips = ensureClips(unit);
    const clip = currentClip(unit);
    const idx = clampActiveFrameIndex(unit);

    for (const button of document.querySelectorAll('.anim-bar button[data-clip]')) {
      const clipName = button.dataset.clip;
      const count = clips[clipName] ? clips[clipName].frames.length : 0;
      const label = clipName === 'idle' ? 'Idle' : 'Move';
      button.textContent = `${label} (${count})`;
      button.classList.toggle('active', clipName === activeClip);
    }

    if (frameListEl) {
      frameListEl.innerHTML = '';
      if (clip.frames.length === 0) {
        const hint = document.createElement('span');
        hint.className = 'frame-hint';
        hint.textContent = 'No move frames yet — click + Frame to start';
        frameListEl.append(hint);
      } else {
        for (let i = 0; i < clip.frames.length; i++) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = i === idx ? 'frame-btn active' : 'frame-btn';
          btn.textContent = String(i + 1);
          btn.addEventListener('click', () => {
            if (activeFrameIndex === i) return;
            activeFrameIndex = i;
            syncLayerPainter(activeUnit());
            syncAnimBar();
            renderPreview();
          });
          frameListEl.append(btn);
        }
      }
    }

    if (clipFpsEl) {
      clipFpsEl.value = String(clip.fps);
    }
    if (frameAddBtn) {
      frameAddBtn.disabled = clip.frames.length >= projectApi.MAX_FRAMES_PER_CLIP;
    }
    if (frameDupBtn) {
      frameDupBtn.disabled = clip.frames.length >= projectApi.MAX_FRAMES_PER_CLIP;
    }
    if (frameDelBtn) {
      frameDelBtn.disabled = activeClip === 'idle' ? clip.frames.length <= 1 : clip.frames.length === 0;
    }
    if (onionToggleBtn) {
      onionToggleBtn.classList.toggle('active', onionEnabled);
    }
    if (animPlayBtn) {
      animPlayBtn.disabled = clip.frames.length < 2 && !isPlaying;
      animPlayBtn.textContent = isPlaying ? 'Pause' : 'Play';
      animPlayBtn.classList.toggle('active', isPlaying);
    }
    if (captureTargetClipEl) {
      captureTargetClipEl.value = activeClip;
    }
  }

  function stopPlayback() {
    if (playRafId !== null) {
      cancelAnimationFrame(playRafId);
      playRafId = null;
    }
    isPlaying = false;
    playAccum = 0;
    playLastTime = 0;
    if (animPlayBtn) {
      animPlayBtn.textContent = 'Play';
      animPlayBtn.classList.remove('active');
    }
    renderPreview();
    syncAnimBar();
  }

  function startPlayback() {
    const unit = activeUnit();
    const clip = currentClip(unit);
    if (clip.frames.length < 2) {
      setStatus('add at least 2 frames to preview animation');
      return;
    }
    if (playRafId !== null) {
      cancelAnimationFrame(playRafId);
      playRafId = null;
    }
    isPlaying = true;
    playFrameIndex = 0;
    playAccum = 0;
    playLastTime = performance.now();
    syncAnimBar();
    renderPreview();

    const tick = (now) => {
      if (!isPlaying) return;
      const curUnit = activeUnit();
      const curClip = currentClip(curUnit);
      if (curClip.frames.length < 2) {
        stopPlayback();
        return;
      }
      const dt = Math.max(0, now - playLastTime);
      playLastTime = now;
      playAccum += dt;
      const frameMs = 1000 / Math.max(projectApi.MIN_FPS, Math.min(projectApi.MAX_FPS, curClip.fps));
      if (playAccum >= frameMs) {
        const steps = Math.floor(playAccum / frameMs);
        playAccum -= steps * frameMs;
        playFrameIndex = (playFrameIndex + steps) % curClip.frames.length;
        renderPreview();
      }
      playRafId = requestAnimationFrame(tick);
    };
    playRafId = requestAnimationFrame(tick);
  }

  function syncLayerButtons() {
    for (const button of document.querySelectorAll('.tools button[data-layer]')) {
      button.classList.toggle('active', button.dataset.layer === activeLayer);
    }
  }

  function populatePreviewTeamSelect() {
    if (!previewTeamEl) return;
    previewTeamEl.innerHTML = '';
    for (const entry of projectApi.TEAM_PREVIEW_PALETTE) {
      const opt = document.createElement('option');
      opt.value = entry.id;
      opt.textContent = entry.label;
      previewTeamEl.append(opt);
    }
    const customOpt = document.createElement('option');
    customOpt.value = 'custom';
    customOpt.textContent = 'Custom…';
    previewTeamEl.append(customOpt);
    previewTeamEl.value = previewTeamId;
    if (previewTeamCustomEl) {
      previewTeamCustomEl.value = previewTeamCustomColor;
      previewTeamCustomEl.hidden = previewTeamId !== 'custom';
    }
  }

  function unitHistory(unit) {
    let history = histories.get(unit);
    if (!history) {
      history = painterApi.createHistory(50);
      histories.set(unit, history);
    }
    return history;
  }

  function snapshotUnit(unit) {
    const clips = ensureClips(unit);
    return {
      gridSize: unit.gridSize,
      pixels: new Map(unit.pixels),
      trimPixels: unit.trimPixels instanceof Map ? new Map(unit.trimPixels) : new Map(),
      clips: cloneClips(clips),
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
    if (snapshot.clips && typeof snapshot.clips === 'object') {
      unit.clips = cloneClips(snapshot.clips);
      unit.pixels = unit.clips.idle.frames[0];
    } else {
      unit.pixels = new Map(snapshot.pixels);
      unit.clips = {
        idle: { fps: 6, frames: [unit.pixels] },
        move: { fps: 8, frames: [] },
      };
    }
    unit.trimPixels = snapshot.trimPixels instanceof Map ? new Map(snapshot.trimPixels) : new Map();
    if (gridSizeEl) gridSizeEl.value = String(unit.gridSize);
    clampActiveFrameIndex(unit);
    syncLayerPainter(unit);
    syncAnimBar();
    renderPreview();
    syncPaintWarning();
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
      syncPaintWarning();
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
    const clip = currentClip(unit);
    let sourcePixels = unit.pixels;
    if (isPlaying && clip.frames.length > 0) {
      sourcePixels = clip.frames[playFrameIndex % clip.frames.length] || unit.pixels;
    } else {
      sourcePixels = activeFramePixels(unit) || unit.pixels;
    }
    previewApi.drawPreview(preview, sourcePixels, {
      gridSize: unit.gridSize,
      displayWidth: unit.displayWidth,
      angleOffsetDeg: unit.angleOffset,
      facingDeg: Number(facingEl?.value) || 0,
      paint: unit.paint,
      teamColor: selectedTeamColor(),
      trimPixels: unit.trimPixels,
    });
  }

  function syncUnitFields() {
    const unit = activeUnit();
    ensureClips(unit);
    clampActiveFrameIndex(unit);
    if (projectNameEl) projectNameEl.value = project.name;
    if (nameEl) nameEl.value = unit.name;
    if (typeEl) typeEl.value = unit.type;
    if (baseEl) baseEl.value = unit.base;
    if (gridSizeEl) gridSizeEl.value = String(unit.gridSize);
    if (widthEl) widthEl.value = String(unit.displayWidth);
    if (angleEl) angleEl.value = String(unit.angleOffset);
    if (paintModeEl) paintModeEl.value = unit.paint;
    syncLayerButtons();
    syncLayerPainter(unit);
    syncAnimBar();
    renderPreview();
    syncPaintWarning();
    syncHistoryButtons();
    sync3dControls(unit);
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
        const typeLabel = projectApi.UNIT_TYPE_LABELS[unit.type] || unit.type;
        badge.textContent = unit.source3d ? `${typeLabel} · 3D` : typeLabel;

        item.append(nameSpan, badge);
        item.addEventListener('click', () => {
          stopPlayback();
          activeIndex = index;
          activeClip = 'idle';
          activeFrameIndex = 0;
          renderUnitList();
          syncUnitFields();
          syncViewport3dToUnit(activeUnit());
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
      stopPlayback();
      project = loaded;
      activeIndex = 0;
      activeClip = 'idle';
      activeFrameIndex = 0;
      typeFilter = 'all';
      unitCounter = project.units.length;
      if (unitFilterEl) unitFilterEl.value = 'all';
      renderUnitList();
      syncUnitFields();
      syncViewport3dToUnit(activeUnit());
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
    stopPlayback();
    project.units.push(nextUnit);
    activeIndex = project.units.length - 1;
    activeClip = 'idle';
    activeFrameIndex = 0;
    renderUnitList();
    syncUnitFields();
    syncViewport3dToUnit(activeUnit());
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
    stopPlayback();
    project.units.splice(activeIndex + 1, 0, copy);
    activeIndex = activeIndex + 1;
    activeClip = 'idle';
    activeFrameIndex = 0;
    renderUnitList();
    syncUnitFields();
    syncViewport3dToUnit(activeUnit());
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
    stopPlayback();
    project.units.splice(activeIndex, 1);
    if (activeIndex >= project.units.length) {
      activeIndex = project.units.length - 1;
    }
    activeClip = 'idle';
    activeFrameIndex = 0;
    renderUnitList();
    syncUnitFields();
    syncViewport3dToUnit(activeUnit());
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
    const resized = projectApi.resizeUnitAllFrames(unit, nextSize);
    unit.clips = resized.clips;
    unit.pixels = resized.pixels;
    unit.trimPixels = resized.trimPixels;
    unit.gridSize = nextSize;
    syncLayerPainter(unit);
    syncAnimBar();
    renderPreview();
    syncPaintWarning();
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

  paintModeEl?.addEventListener('change', () => {
    const nextMode = projectApi.PAINT_MODES.includes(paintModeEl.value) ? paintModeEl.value : 'team';
    activeUnit().paint = nextMode;
    renderPreview();
    syncPaintWarning();
  });

  previewTeamEl?.addEventListener('change', () => {
    previewTeamId = previewTeamEl.value || 'green';
    if (previewTeamCustomEl) {
      previewTeamCustomEl.hidden = previewTeamId !== 'custom';
    }
    renderPreview();
    sync3dTeamPreview();
  });

  previewTeamCustomEl?.addEventListener('input', () => {
    const normalized = projectApi.normalizeHexColor(previewTeamCustomEl.value);
    if (!normalized) return;
    previewTeamCustomColor = normalized;
    renderPreview();
    sync3dTeamPreview();
  });

  for (const button of document.querySelectorAll('.tools button[data-layer]')) {
    button.addEventListener('click', () => {
      const nextLayer = button.dataset.layer === 'trim' ? 'trim' : 'body';
      if (nextLayer === activeLayer) return;
      activeLayer = nextLayer;
      syncLayerButtons();
      syncLayerPainter(activeUnit());
      setStatus(activeLayer === 'trim' ? 'editing trim layer (untinted)' : 'editing body layer');
    });
  }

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
    const layer = activeLayerPixels(unit);
    if (layer.size === 0) return;
    pushHistory(unit);
    setActiveLayerPixels(unit, new Map());
    syncLayerPainter(unit);
    renderPreview();
    syncPaintWarning();
    setStatus(activeLayer === 'trim' ? 'cleared trim layer' : 'cleared body layer');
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
      setActiveLayerPixels(unit, imported);
      syncLayerPainter(unit);
      renderPreview();
      syncPaintWarning();
      setStatus(`imported ${file.name} onto ${activeLayer} (${imported.size} pixels)`);
      log(`imported PNG ${file.name} onto ${activeLayer} ${size}x${size} (${imported.size} pixels)`);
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

  // --- animation strip controls -------------------------------------------------------------

  for (const button of document.querySelectorAll('.anim-bar button[data-clip]')) {
    button.addEventListener('click', () => {
      const nextClip = button.dataset.clip === 'move' ? 'move' : 'idle';
      if (nextClip === activeClip) return;
      stopPlayback();
      activeClip = nextClip;
      activeFrameIndex = 0;
      syncLayerPainter(activeUnit());
      syncAnimBar();
      renderPreview();
    });
  }

  frameAddBtn?.addEventListener('click', () => {
    const unit = activeUnit();
    const clip = currentClip(unit);
    if (clip.frames.length >= projectApi.MAX_FRAMES_PER_CLIP) {
      setStatus(`maximum ${projectApi.MAX_FRAMES_PER_CLIP} frames per clip`, true);
      return;
    }
    pushHistory(unit);
    clip.frames.push(new Map());
    activeFrameIndex = clip.frames.length - 1;
    syncLayerPainter(unit);
    syncAnimBar();
    renderPreview();
    setStatus(`added ${activeClip} frame ${activeFrameIndex + 1}`);
  });

  frameDupBtn?.addEventListener('click', () => {
    const unit = activeUnit();
    const clips = ensureClips(unit);
    const clip = clips[activeClip];
    if (clip.frames.length >= projectApi.MAX_FRAMES_PER_CLIP) {
      setStatus(`maximum ${projectApi.MAX_FRAMES_PER_CLIP} frames per clip`, true);
      return;
    }
    pushHistory(unit);
    if (clip.frames.length === 0) {
      // One-click start for Move clip: duplicate Idle frame 1
      clip.frames.push(new Map(clips.idle.frames[0]));
      activeFrameIndex = 0;
    } else {
      const idx = clampActiveFrameIndex(unit);
      clip.frames.splice(idx + 1, 0, new Map(clip.frames[idx]));
      activeFrameIndex = idx + 1;
    }
    syncLayerPainter(unit);
    syncAnimBar();
    renderPreview();
    setStatus(`duplicated to ${activeClip} frame ${activeFrameIndex + 1}`);
  });

  frameDelBtn?.addEventListener('click', () => {
    const unit = activeUnit();
    const clip = currentClip(unit);
    const minFrames = activeClip === 'idle' ? 1 : 0;
    if (clip.frames.length <= minFrames) return;
    stopPlayback();
    pushHistory(unit);
    const idx = clampActiveFrameIndex(unit);
    clip.frames.splice(idx, 1);
    if (activeClip === 'idle') {
      unit.pixels = clip.frames[0];
    }
    clampActiveFrameIndex(unit);
    syncLayerPainter(unit);
    syncAnimBar();
    renderPreview();
    syncPaintWarning();
    setStatus(`deleted ${activeClip} frame ${idx + 1}`);
  });

  clipFpsEl?.addEventListener('input', () => {
    const unit = activeUnit();
    const clip = currentClip(unit);
    const raw = Number(clipFpsEl.value);
    if (!Number.isFinite(raw)) return;
    clip.fps = Math.min(projectApi.MAX_FPS, Math.max(projectApi.MIN_FPS, Math.round(raw)));
  });

  onionToggleBtn?.addEventListener('click', () => {
    onionEnabled = !onionEnabled;
    syncOnionSkin(activeUnit());
    syncAnimBar();
  });

  animPlayBtn?.addEventListener('click', () => {
    if (isPlaying) {
      stopPlayback();
    } else {
      startPlayback();
    }
  });

  // --- 3D viewport & .glb import ------------------------------------------------------------

  function ensureView3d(unit) {
    if (!unit.view3d || typeof unit.view3d !== 'object' || Array.isArray(unit.view3d)) {
      unit.view3d = projectApi.createDefaultView3d();
    }
    const def = projectApi.createDefaultView3d();
    if (!projectApi.CAMERA_PRESETS.includes(unit.view3d.cameraPreset)) {
      unit.view3d.cameraPreset = def.cameraPreset;
    }
    if (!Array.isArray(unit.view3d.modelOffset) || unit.view3d.modelOffset.length !== 3) {
      unit.view3d.modelOffset = def.modelOffset;
    }
    if (typeof unit.view3d.modelYawDeg !== 'number' || !Number.isFinite(unit.view3d.modelYawDeg)) {
      unit.view3d.modelYawDeg = def.modelYawDeg;
    }
    if (typeof unit.view3d.modelScale !== 'number' || !Number.isFinite(unit.view3d.modelScale)) {
      unit.view3d.modelScale = def.modelScale;
    }
    if (!Number.isInteger(unit.view3d.clipIndex) || unit.view3d.clipIndex < 0) {
      unit.view3d.clipIndex = def.clipIndex;
    }
    if (typeof unit.view3d.clipScrub !== 'number' || !Number.isFinite(unit.view3d.clipScrub)) {
      unit.view3d.clipScrub = def.clipScrub;
    }
    if (!Number.isInteger(unit.view3d.captureFrames) || unit.view3d.captureFrames < 1 || unit.view3d.captureFrames > projectApi.MAX_FRAMES_PER_CLIP) {
      unit.view3d.captureFrames = def.captureFrames;
    }
    if (!projectApi.SUPERSAMPLE_OPTIONS.includes(unit.view3d.supersample)) {
      unit.view3d.supersample = def.supersample;
    }
    if (!Number.isInteger(unit.view3d.alphaThreshold) || unit.view3d.alphaThreshold < 1 || unit.view3d.alphaThreshold > 255) {
      unit.view3d.alphaThreshold = def.alphaThreshold;
    }
    if (!projectApi.TEAM_SPLIT_MODES.includes(unit.view3d.teamSplitMode)) {
      unit.view3d.teamSplitMode = def.teamSplitMode;
    }
    return unit.view3d;
  }

  function renderMaterialSummary(summary) {
    if (!glbMaterialSummaryEl) return;
    if (!summary || typeof summary !== 'object') {
      glbMaterialSummaryEl.textContent = '';
      glbMaterialSummaryEl.hidden = true;
      return;
    }
    const teamCount = Number(summary.teamCount) || 0;
    const trimCount = Number(summary.trimCount) || 0;
    glbMaterialSummaryEl.textContent = `Materials: ${teamCount} body (team), ${trimCount} trim (untinted)`;
    glbMaterialSummaryEl.hidden = false;
  }

  function sync3dTeamPreview() {
    if (!viewport3d || typeof viewport3d.setTeamPreview !== 'function') return;
    const unit = activeUnit();
    const view3d = ensureView3d(unit);
    viewport3d.setTeamPreview({
      enabled: Boolean(preview3dTeamTintEl && preview3dTeamTintEl.checked),
      teamColor: selectedTeamColor(),
      splitMode: view3d.teamSplitMode,
    });
  }

  function sync3dControls(unit) {
    const view3d = ensureView3d(unit);
    if (clearGlbBtn) clearGlbBtn.disabled = !unit.source3d;
    if (showVoxels3dBtn) {
      showVoxels3dBtn.textContent = unit.source3d && !hasGlbLoaded ? 'Show .glb' : 'Show 2D voxels';
    }
    if (glbYawEl) glbYawEl.value = String(view3d.modelYawDeg);
    if (glbScaleEl) glbScaleEl.value = String(view3d.modelScale);
    if (glbOffsetXEl) glbOffsetXEl.value = String(view3d.modelOffset[0]);
    if (glbOffsetYEl) glbOffsetYEl.value = String(view3d.modelOffset[1]);
    if (glbOffsetZEl) glbOffsetZEl.value = String(view3d.modelOffset[2]);
    if (glbCaptureFramesEl) glbCaptureFramesEl.value = String(view3d.captureFrames);
    if (captureTargetClipEl) captureTargetClipEl.value = activeClip;
    if (captureSupersampleEl) captureSupersampleEl.value = String(view3d.supersample);
    if (captureAlphaThresholdEl) captureAlphaThresholdEl.value = String(view3d.alphaThreshold);
    if (captureAlphaValueEl) captureAlphaValueEl.textContent = String(view3d.alphaThreshold);
    if (captureTeamSplitEl) captureTeamSplitEl.value = view3d.teamSplitMode;
    for (const button of document.querySelectorAll('.panel-3d button[data-camera]')) {
      button.classList.toggle('active', button.dataset.camera === view3d.cameraPreset);
    }
  }

  function populateGlbClips(clipNames, view3d) {
    if (!glbClipEl || !glbAnimSectionEl) return;
    glbClipEl.innerHTML = '';
    if (Array.isArray(clipNames) && clipNames.length > 0) {
      for (let i = 0; i < clipNames.length; i++) {
        const opt = document.createElement('option');
        opt.value = String(i);
        opt.textContent = clipNames[i];
        glbClipEl.append(opt);
      }
      const clampedIdx = Math.max(0, Math.min(clipNames.length - 1, view3d.clipIndex || 0));
      view3d.clipIndex = clampedIdx;
      glbClipEl.value = String(clampedIdx);
      const clampedScrub = Math.max(0, Math.min(1, view3d.clipScrub || 0));
      view3d.clipScrub = clampedScrub;
      if (glbScrubEl) glbScrubEl.value = String(clampedScrub);
      glbAnimSectionEl.hidden = false;
    } else {
      glbAnimSectionEl.hidden = true;
    }
  }

  function syncViewport3dToUnit(unit) {
    const token = ++glbLoadToken;
    const targetUnit = unit || activeUnit();
    const view3d = ensureView3d(targetUnit);
    sync3dControls(targetUnit);

    if (activeMode !== '3d' || !viewport3d) {
      return;
    }

    if (!targetUnit.source3d) {
      hasGlbLoaded = false;
      if (glbAnimSectionEl) glbAnimSectionEl.hidden = true;
      viewport3d.showUnitVoxels(activeFramePixels(targetUnit) || targetUnit.pixels, targetUnit.gridSize);
      viewport3d.applyCameraState(view3d);
      renderGlbBudget(null);
      renderMaterialSummary(null);
      sync3dControls(targetUnit);
      sync3dTeamPreview();
      return;
    }

    let bytes;
    try {
      bytes = projectApi.base64ToBytes(targetUnit.source3d.glbBase64);
    } catch (error) {
      hasGlbLoaded = false;
      if (glbAnimSectionEl) glbAnimSectionEl.hidden = true;
      viewport3d.showUnitVoxels(activeFramePixels(targetUnit) || targetUnit.pixels, targetUnit.gridSize);
      renderGlbBudget(null);
      renderMaterialSummary(null);
      sync3dControls(targetUnit);
      const message = error instanceof Error ? error.message : String(error);
      setStatus(`failed to decode saved .glb: ${message}`, true);
      return;
    }

    viewport3d
      .loadGlb(bytes.buffer, targetUnit.source3d.filename)
      .then((result) => {
        if (token !== glbLoadToken) return;
        hasGlbLoaded = true;
        viewport3d.setModelTransform(view3d);
        viewport3d.applyCameraState(view3d);
        renderGlbBudget(result);
        renderMaterialSummary(result.materialSummary);
        populateGlbClips(result.clipNames, view3d);
        if (result.clipNames.length > 0) {
          viewport3d.setGlbClip(view3d.clipIndex, view3d.clipScrub);
        }
        sync3dControls(targetUnit);
        sync3dTeamPreview();
      })
      .catch((error) => {
        if (token !== glbLoadToken) return;
        hasGlbLoaded = false;
        if (glbAnimSectionEl) glbAnimSectionEl.hidden = true;
        viewport3d.showUnitVoxels(activeFramePixels(targetUnit) || targetUnit.pixels, targetUnit.gridSize);
        renderGlbBudget(null);
        renderMaterialSummary(null);
        sync3dControls(targetUnit);
        const message = error instanceof Error ? error.message : String(error);
        setStatus(`.glb restore failed: ${message}`, true);
      });
  }

  function showViewport3dError(message, diagnostics) {
    viewport3dError = message;
    if (!viewport3dEl) return;
    viewport3dEl.innerHTML = '';

    const captureApi = window.TankMechEditor && window.TankMechEditor.capture;
    const info = diagnostics || { errorMessage: message };
    const formatted = captureApi && typeof captureApi.formatWebglDiagnostics === 'function'
      ? captureApi.formatWebglDiagnostics(info)
      : {
          title: '3D viewport unavailable',
          details: message ? [`Error: ${message}`] : [],
          hints: ['Enable WebGL 2 and hardware acceleration in your browser settings.'],
        };

    const card = document.createElement('div');
    card.className = 'viewport-3d-diag';

    const heading = document.createElement('h3');
    heading.textContent = formatted.title || '3D viewport unavailable';
    card.append(heading);

    if (Array.isArray(formatted.details) && formatted.details.length > 0) {
      const detailsEl = document.createElement('div');
      detailsEl.className = 'viewport-3d-diag-details';
      for (const line of formatted.details) {
        const p = document.createElement('p');
        p.textContent = line;
        detailsEl.append(p);
      }
      card.append(detailsEl);
    }

    if (Array.isArray(formatted.hints) && formatted.hints.length > 0) {
      const hintsEl = document.createElement('ul');
      hintsEl.className = 'viewport-3d-diag-hints';
      for (const hint of formatted.hints) {
        const li = document.createElement('li');
        li.textContent = hint;
        hintsEl.append(li);
      }
      card.append(hintsEl);
    }

    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'viewport-3d-diag-retry';
    retryBtn.textContent = 'Retry 3D viewport';
    retryBtn.addEventListener('click', () => {
      viewport3dError = null;
      const vp = ensureViewport3d();
      if (vp) {
        vp.setActive(true);
        syncViewport3dToUnit(activeUnit());
        setStatus('3D viewport ready');
      }
    });
    card.append(retryBtn);

    viewport3dEl.append(card);
  }

  function ensureViewport3d() {
    if (viewport3d) return viewport3d;
    if (viewport3dError) return null;
    const api = window.TankMechEditor && window.TankMechEditor.viewport3d;
    if (!api || typeof api.createViewport3D !== 'function') {
      return null;
    }
    try {
      viewport3d = api.createViewport3D(viewport3dEl, {
        onCameraChange: (camState) => {
          const view3d = ensureView3d(activeUnit());
          view3d.cameraPreset = camState.cameraPreset;
          view3d.cameraPos = camState.cameraPos;
          view3d.cameraTarget = camState.cameraTarget;
          view3d.cameraZoom = camState.cameraZoom;
        },
      });
      viewport3d.resize();
      return viewport3d;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const diagnostics = err && err.diagnostics ? err.diagnostics : undefined;
      showViewport3dError(message, diagnostics);
      const reasonPart = diagnostics && diagnostics.creationError ? `; reason=${diagnostics.creationError}` : '';
      const webgl1Part = diagnostics ? `; webgl1=${Boolean(diagnostics.webgl1Supported)}` : '';
      const originPart = diagnostics ? `; opaque=${Boolean(diagnostics.isOpaqueOrigin)}` : '';
      log(`3D viewport unavailable: ${message}${reasonPart}${webgl1Part}${originPart}`);
      setStatus(`3D viewport unavailable: ${message}`, true);
      return null;
    }
  }

  function setMode(mode) {
    const next = mode === '3d' ? '3d' : '2d';
    if (next === activeMode && (next === '2d' || viewport3d)) return;
    activeMode = next;
    const is3d = activeMode === '3d';

    if (tab2dBtn) tab2dBtn.classList.toggle('active', !is3d);
    if (tab3dBtn) tab3dBtn.classList.toggle('active', is3d);
    if (stage2dEl) stage2dEl.hidden = is3d;
    if (animBarEl) animBarEl.hidden = is3d;
    if (stage3dEl) stage3dEl.hidden = !is3d;

    if (is3d) {
      stopPlayback();
      const vp = ensureViewport3d();
      if (vp) {
        vp.setActive(true);
        syncViewport3dToUnit(activeUnit());
      }
    } else if (viewport3d) {
      viewport3d.setActive(false);
    }
  }

  function renderGlbBudget(result) {
    if (!glbBudgetEl) return;
    glbBudgetEl.innerHTML = '';

    const header = document.createElement('div');
    header.className = 'budget-header';
    const title = document.createElement('h3');
    title.textContent = 'Budget Meter';
    const badge = document.createElement('span');
    if (!result || !result.budget) {
      badge.className = 'budget-badge';
      badge.textContent = 'READY';
      header.append(title, badge);
      glbBudgetEl.append(header);
      const empty = document.createElement('p');
      empty.className = 'budget-empty';
      empty.textContent = 'Import a .glb to inspect triangles, textures, clips, skins, morphs, and extensions.';
      glbBudgetEl.append(empty);
      return;
    }

    const { budget, filename } = result;
    badge.className = budget.ok ? 'budget-badge pass' : 'budget-badge fail';
    badge.textContent = budget.ok ? 'PASS' : 'OVER BUDGET';
    header.append(title, badge);
    glbBudgetEl.append(header);

    if (filename) {
      const nameNote = document.createElement('p');
      nameNote.className = 'budget-empty';
      nameNote.textContent = filename;
      glbBudgetEl.append(nameNote);
    }

    for (const meter of budget.meters) {
      const rowWrap = document.createElement('div');
      rowWrap.className = 'budget-meter';

      const row = document.createElement('div');
      row.className = 'budget-meter-row';

      const label = document.createElement('span');
      label.className = 'budget-meter-label';
      label.textContent = meter.label;

      const val = document.createElement('span');
      val.className = meter.ok ? 'budget-meter-val' : 'budget-meter-val fail';
      val.textContent = `${meter.valueText} ${meter.limitText}`;

      row.append(label, val);

      const bar = document.createElement('div');
      bar.className = 'budget-bar';
      const fill = document.createElement('div');
      fill.className = meter.ok ? 'budget-bar-fill' : 'budget-bar-fill fail';
      const pct = Math.max(0, Math.min(100, Math.round((meter.ratio || 0) * 100)));
      fill.style.width = `${pct}%`;
      bar.append(fill);

      rowWrap.append(row, bar);
      glbBudgetEl.append(rowWrap);
    }

    if (budget.issues.length > 0) {
      const ul = document.createElement('ul');
      ul.className = 'budget-issues';
      for (const issue of budget.issues) {
        const li = document.createElement('li');
        li.textContent = issue;
        ul.append(li);
      }
      glbBudgetEl.append(ul);
    }
  }

  tab2dBtn?.addEventListener('click', () => setMode('2d'));
  tab3dBtn?.addEventListener('click', () => setMode('3d'));

  window.addEventListener('tankmech:viewport3d-ready', () => {
    if (activeMode === '3d') {
      const vp = ensureViewport3d();
      if (vp) {
        vp.setActive(true);
        syncViewport3dToUnit(activeUnit());
      }
    }
  });

  window.addEventListener('resize', () => {
    if (activeMode === '3d' && viewport3d) {
      viewport3d.resize();
    }
  });

  for (const button of document.querySelectorAll('.panel-3d button[data-camera]')) {
    button.addEventListener('click', () => {
      const preset = button.dataset.camera;
      const unit = activeUnit();
      const view3d = ensureView3d(unit);
      view3d.cameraPreset = preset;
      view3d.cameraPos = null;
      view3d.cameraTarget = null;
      view3d.cameraZoom = null;
      for (const other of document.querySelectorAll('.panel-3d button[data-camera]')) {
        other.classList.toggle('active', other === button);
      }
      const vp = ensureViewport3d();
      if (vp) vp.setCameraPreset(preset);
    });
  }

  function applyTransformInputs() {
    const unit = activeUnit();
    const view3d = ensureView3d(unit);
    const yaw = Number(glbYawEl && glbYawEl.value);
    const scale = Number(glbScaleEl && glbScaleEl.value);
    const ox = Number(glbOffsetXEl && glbOffsetXEl.value);
    const oy = Number(glbOffsetYEl && glbOffsetYEl.value);
    const oz = Number(glbOffsetZEl && glbOffsetZEl.value);
    view3d.modelYawDeg = Number.isFinite(yaw) ? yaw : 0;
    view3d.modelScale = Number.isFinite(scale)
      ? Math.max(projectApi.MIN_MODEL_SCALE, Math.min(projectApi.MAX_MODEL_SCALE, scale))
      : 1;
    view3d.modelOffset = [
      Number.isFinite(ox) ? ox : 0,
      Number.isFinite(oy) ? oy : 0,
      Number.isFinite(oz) ? oz : 0,
    ];
    if (viewport3d) {
      viewport3d.setModelTransform(view3d);
    }
  }

  for (const input of [glbYawEl, glbScaleEl, glbOffsetXEl, glbOffsetYEl, glbOffsetZEl]) {
    input?.addEventListener('input', applyTransformInputs);
  }

  glbResetViewBtn?.addEventListener('click', () => {
    const unit = activeUnit();
    const view3d = ensureView3d(unit);
    view3d.modelYawDeg = 0;
    view3d.modelOffset = [0, 0, 0];
    view3d.modelScale = 1;
    view3d.cameraPreset = 'iso';
    view3d.cameraPos = null;
    view3d.cameraTarget = null;
    view3d.cameraZoom = null;
    sync3dControls(unit);
    if (viewport3d) {
      viewport3d.setModelTransform(view3d);
      viewport3d.setCameraPreset('iso');
    }
    setStatus(`reset pivot & camera for ${unit.name}`);
  });

  showVoxels3dBtn?.addEventListener('click', () => {
    const vp = ensureViewport3d();
    if (!vp) return;
    const unit = activeUnit();
    if (unit.source3d && !hasGlbLoaded) {
      syncViewport3dToUnit(unit);
      setStatus(`showing .glb for ${unit.name}`);
      return;
    }
    glbLoadToken++;
    hasGlbLoaded = false;
    if (glbAnimSectionEl) glbAnimSectionEl.hidden = true;
    vp.showUnitVoxels(activeFramePixels(unit) || unit.pixels, unit.gridSize);
    renderGlbBudget(null);
    renderMaterialSummary(null);
    sync3dControls(unit);
    setStatus(unit.source3d
      ? `previewing 2D voxels for ${unit.name} (.glb kept)`
      : `showing 2D voxels for ${unit.name}`);
  });

  clearGlbBtn?.addEventListener('click', () => {
    const unit = activeUnit();
    if (!unit.source3d) return;
    unit.source3d = null;
    renderUnitList();
    syncViewport3dToUnit(unit);
    setStatus(`cleared .glb from ${unit.name}`);
  });

  importGlbBtn?.addEventListener('click', () => {
    if (!importGlbInput) return;
    importGlbInput.value = '';
    importGlbInput.click();
  });

  importGlbInput?.addEventListener('change', async () => {
    const file = importGlbInput.files?.[0];
    if (!file) return;
    const vp = ensureViewport3d();
    if (!vp) {
      setStatus('3D viewport is not ready', true);
      return;
    }
    const unit = activeUnit();
    const view3d = ensureView3d(unit);
    const token = ++glbLoadToken;
    try {
      const buf = await file.arrayBuffer();
      const safeFilename = (file.name || '').trim().slice(0, projectApi.MAX_SOURCE3D_FILENAME) || 'model.glb';
      const glbBase64 = projectApi.bytesToBase64(new Uint8Array(buf));
      const tooLargeToEmbed = glbBase64.length > projectApi.MAX_SOURCE3D_BASE64;
      const result = await vp.loadGlb(buf, safeFilename);
      if (token !== glbLoadToken) return;
      unit.source3d = tooLargeToEmbed ? null : { filename: safeFilename, glbBase64 };
      hasGlbLoaded = true;
      vp.setModelTransform(view3d);
      vp.applyCameraState(view3d);
      renderGlbBudget(result);
      renderMaterialSummary(result.materialSummary);
      populateGlbClips(result.clipNames, view3d);
      if (result.clipNames.length > 0) {
        vp.setGlbClip(view3d.clipIndex, view3d.clipScrub);
      }
      sync3dControls(unit);
      sync3dTeamPreview();
      renderUnitList();

      if (tooLargeToEmbed) {
        setStatus(`loaded ${safeFilename} (too large to embed in .tmproject.json; session only)`, true);
      } else if (result.budget.ok) {
        setStatus(`loaded ${safeFilename} (budget PASS)`);
      } else {
        setStatus(`loaded ${safeFilename} (OVER BUDGET: ${result.budget.issues.length} issue${result.budget.issues.length === 1 ? '' : 's'})`, true);
      }
      log(`imported GLB ${safeFilename} (${result.stats.triangles} tris, budget ${result.budget.ok ? 'PASS' : 'FAIL'}${tooLargeToEmbed ? ', not embedded' : ''})`);
    } catch (error) {
      if (token !== glbLoadToken) return;
      const message = error instanceof Error ? error.message : String(error);
      setStatus(`.glb import failed: ${message}`, true);
    }
  });

  glbClipEl?.addEventListener('change', () => {
    const unit = activeUnit();
    const view3d = ensureView3d(unit);
    const idx = Math.max(0, Math.floor(Number(glbClipEl.value) || 0));
    view3d.clipIndex = idx;
    if (!viewport3d || !hasGlbLoaded) return;
    const t = glbScrubEl ? Number(glbScrubEl.value) || 0 : 0;
    viewport3d.setGlbClip(idx, t);
  });

  glbScrubEl?.addEventListener('input', () => {
    const unit = activeUnit();
    const view3d = ensureView3d(unit);
    const t = Math.max(0, Math.min(1, Number(glbScrubEl.value) || 0));
    view3d.clipScrub = t;
    if (!viewport3d || !hasGlbLoaded) return;
    const idx = glbClipEl ? Number(glbClipEl.value) || 0 : 0;
    viewport3d.setGlbClip(idx, t);
  });

  glbCaptureFramesEl?.addEventListener('input', () => {
    const unit = activeUnit();
    const view3d = ensureView3d(unit);
    const rawCount = Number(glbCaptureFramesEl.value);
    if (!Number.isFinite(rawCount)) return;
    view3d.captureFrames = Math.max(1, Math.min(projectApi.MAX_FRAMES_PER_CLIP, Math.round(rawCount)));
  });

  captureTargetClipEl?.addEventListener('change', () => {
    const nextClip = captureTargetClipEl.value === 'move' ? 'move' : 'idle';
    if (nextClip === activeClip) return;
    stopPlayback();
    activeClip = nextClip;
    activeFrameIndex = 0;
    syncLayerPainter(activeUnit());
    syncAnimBar();
    renderPreview();
  });

  captureSupersampleEl?.addEventListener('change', () => {
    const unit = activeUnit();
    const view3d = ensureView3d(unit);
    const val = Number(captureSupersampleEl.value);
    if (projectApi.SUPERSAMPLE_OPTIONS.includes(val)) {
      view3d.supersample = val;
    }
  });

  captureAlphaThresholdEl?.addEventListener('input', () => {
    const unit = activeUnit();
    const view3d = ensureView3d(unit);
    const raw = Number(captureAlphaThresholdEl.value);
    if (!Number.isFinite(raw)) return;
    const clamped = Math.min(255, Math.max(1, Math.round(raw)));
    view3d.alphaThreshold = clamped;
    if (captureAlphaValueEl) captureAlphaValueEl.textContent = String(clamped);
  });

  captureTeamSplitEl?.addEventListener('change', () => {
    const unit = activeUnit();
    const view3d = ensureView3d(unit);
    const next = projectApi.TEAM_SPLIT_MODES.includes(captureTeamSplitEl.value)
      ? captureTeamSplitEl.value
      : 'off';
    view3d.teamSplitMode = next;
    sync3dTeamPreview();
  });

  preview3dTeamTintEl?.addEventListener('change', () => {
    sync3dTeamPreview();
  });

  capture2dBtn?.addEventListener('click', () => {
    const vp = ensureViewport3d();
    if (!vp) {
      setStatus('3D viewport is not ready', true);
      return;
    }
    const unit = activeUnit();
    const view3d = ensureView3d(unit);
    const mode = view3d.teamSplitMode;
    const clipLabel = activeClip === 'idle' ? 'Idle' : 'Move';

    if (mode === 'off') {
      const captured = vp.captureToPixels(unit.gridSize, {
        supersample: view3d.supersample,
        alphaThreshold: view3d.alphaThreshold,
      });
      pushHistory(unit);
      if (activeLayer === 'body' && currentClip(unit).frames.length === 0) {
        currentClip(unit).frames.push(captured);
        activeFrameIndex = 0;
      } else {
        setActiveLayerPixels(unit, captured);
      }
      syncLayerPainter(unit);
      syncAnimBar();
      renderPreview();
      syncPaintWarning();
      setStatus(`captured ${captured.size} pixels to 2D (${clipLabel} frame ${activeFrameIndex + 1})`);
      return;
    }

    const { body, trim } = vp.captureSplitToPixels(unit.gridSize, {
      supersample: view3d.supersample,
      alphaThreshold: view3d.alphaThreshold,
      teamSplitMode: mode,
    });
    pushHistory(unit);
    const clip = currentClip(unit);
    if (clip.frames.length === 0) {
      clip.frames.push(body);
      activeFrameIndex = 0;
    } else {
      const idx = clampActiveFrameIndex(unit);
      clip.frames[idx] = body;
      if (activeClip === 'idle' && idx === 0) {
        unit.pixels = body;
      }
    }
    if (activeClip === 'idle' && activeFrameIndex === 0) {
      unit.pixels = body;
    }
    if (trim !== null) {
      unit.trimPixels = trim;
    }
    unit.paint = 'team';
    if (paintModeEl) paintModeEl.value = 'team';
    syncLayerPainter(unit);
    syncAnimBar();
    renderPreview();
    syncPaintWarning();

    if (mode === 'material' && trim !== null) {
      const hint = trim.size === 0 ? ' (no trim meshes matched; prefix trim_ or paint Trim layer)' : '';
      setStatus(`captured ${body.size} body + ${trim.size} trim pixels (${clipLabel} frame ${activeFrameIndex + 1})${hint}`);
    } else {
      setStatus(`captured ${body.size} grayscale body pixels (${clipLabel} frame ${activeFrameIndex + 1})`);
    }
  });

  glbCaptureClipBtn?.addEventListener('click', () => {
    const vp = ensureViewport3d();
    if (!vp || !hasGlbLoaded) {
      setStatus('import a .glb with animation clips first', true);
      return;
    }
    const unit = activeUnit();
    const view3d = ensureView3d(unit);
    const mode = view3d.teamSplitMode;
    const clipIndex = glbClipEl ? Number(glbClipEl.value) || 0 : 0;
    const rawCount = glbCaptureFramesEl ? Number(glbCaptureFramesEl.value) : 6;
    const frameCount = Math.max(1, Math.min(projectApi.MAX_FRAMES_PER_CLIP, Math.round(rawCount || 6)));
    if (glbCaptureFramesEl) glbCaptureFramesEl.value = String(frameCount);

    const { frames, trim } = vp.captureClipSplitToFrames(clipIndex, frameCount, unit.gridSize, {
      supersample: view3d.supersample,
      alphaThreshold: view3d.alphaThreshold,
      teamSplitMode: mode,
    });
    pushHistory(unit);
    const targetClip = currentClip(unit);
    targetClip.frames = frames;
    if (activeClip === 'idle' && frames.length > 0) {
      unit.pixels = frames[0];
    }
    if (trim !== null) {
      unit.trimPixels = trim;
    }
    if (mode === 'grayscale' || mode === 'material') {
      unit.paint = 'team';
      if (paintModeEl) paintModeEl.value = 'team';
    }
    activeFrameIndex = 0;
    syncLayerPainter(unit);
    syncAnimBar();
    renderPreview();
    syncPaintWarning();
    const clipLabel = activeClip === 'idle' ? 'Idle' : 'Move';
    if (mode === 'material' && trim !== null) {
      const hint = trim.size === 0 ? '; no trim meshes matched' : `; ${trim.size} trim pixels from frame 1`;
      setStatus(`captured ${frames.length} body frames to 2D (${clipLabel}${hint})`);
    } else if (mode === 'grayscale') {
      setStatus(`captured ${frames.length} grayscale frames to 2D (${clipLabel})`);
    } else {
      setStatus(`captured ${frames.length} frames to 2D (${clipLabel})`);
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
      const trimPngByUnitId = {};
      const animPngsByUnitId = {};
      for (const unit of project.units) {
        const id = projectApi.slugify(unit.name);
        pngByUnitId[id] = previewApi.frameDataUrl(unit.pixels, unit.gridSize, unit.gridSize);
        if (unit.trimPixels instanceof Map && unit.trimPixels.size > 0) {
          trimPngByUnitId[id] = previewApi.frameDataUrl(unit.trimPixels, unit.gridSize, unit.gridSize);
        }
        if (projectApi.unitHasAnimation(unit)) {
          const animEntry = {};
          if (unit.clips.idle.frames.length > 1) {
            animEntry.idle = unit.clips.idle.frames.map((frame) =>
              previewApi.frameDataUrl(frame, unit.gridSize, unit.gridSize)
            );
          }
          if (unit.clips.move.frames.length > 0) {
            animEntry.move = unit.clips.move.frames.map((frame) =>
              previewApi.frameDataUrl(frame, unit.gridSize, unit.gridSize)
            );
          }
          animPngsByUnitId[id] = animEntry;
        }
      }

      const { manifest, files } = projectApi.buildExportPackage(
        project,
        pngByUnitId,
        trimPngByUnitId,
        animPngsByUnitId
      );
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
    const framePixels = activeFramePixels(unit) || unit.pixels;
    const problem = projectApi.validateUnit(unit, { requireCells: true });
    if (problem !== null) {
      setStatus(problem, true);
      return;
    }

    const id = projectApi.slugify(unit.name);
    try {
      const pngBytes = previewApi.framePngBytes(framePixels, unit.gridSize);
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

  populatePreviewTeamSelect();
  setActiveColor(activeColor);
  renderUnitList();
  syncUnitFields();
  setStatus('loading…');
})();
