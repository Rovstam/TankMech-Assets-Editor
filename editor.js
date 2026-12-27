// TankMech Assets Editor — tool-mod entry.
//
// Runs inside the host's sandboxed iframe (opaque origin, `allow-scripts allow-downloads`). It has no access to the
// host page; it announces `ready`, can `log` and `export` through the postMessage protocol, and can download `.tm` files.
//
// The editor authors ONE representative unit: a 16x16 pixel frame painted on the grid, plus a name, an archetype
// whose stats are reused, and a display width. Export writes a versioned content package (schemaVersion 1):
//   content/models/<id>.json   the preserved 3D source (the painted cells as voxels)
//   content/assets/<id>.json   a reusable image asset pointing at the frame, with placement
//   content/units/<id>.json    the unit, referencing the archetype and the asset
//   assets/<id>.png            the exact 2D frame the game renders (transparent, from an offscreen canvas)
// The host re-validates the whole package (src/content/package.ts); the editor never trusts its own output.
(() => {
  'use strict';

  const HOST = 'tankmech-host';
  const TOOL = 'tankmech-tool';

  const statusEl = document.getElementById('status');
  const exportBtn = document.getElementById('export');
  const frameExportBtn = document.getElementById('export-frames');
  const grid = document.getElementById('grid');
  const preview = document.getElementById('preview');
  const ctx = grid.getContext('2d');
  const pctx = preview?.getContext('2d') ?? null;
  const nameEl = document.getElementById('name');
  const baseEl = document.getElementById('base');
  const widthEl = document.getElementById('width');
  const angleEl = document.getElementById('angle');
  const facingEl = document.getElementById('facing');
  const legacyLayout =
    preview === null ||
    nameEl === null ||
    baseEl === null ||
    widthEl === null ||
    angleEl === null ||
    facingEl === null;
  if (legacyLayout) document.querySelector('.tools')?.append(exportBtn);

  const GRID = 16;
  const CELL = grid.width / GRID;
  const cells = new Set();
  let brush = 'paint';
  let counter = 0;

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

  // --- handshake ----------------------------------------------------------------------------

  window.addEventListener('message', (event) => {
    const data = event.data;
    if (!data || data.source !== HOST) return;
    if (data.type === 'hello') {
      if (data.protocol !== 1) {
        setStatus('host protocol mismatch', true);
        return;
      }
      setStatus(legacyLayout ? 'ready (older layout; export uses defaults)' : 'ready');
      log(`editor ready (game ${data.gameVersion}, capabilities: ${(data.capabilities || []).join(', ')})`);
      post({ source: TOOL, type: 'ready' });
    } else if (data.type === 'result') {
      setStatus(data.ok ? data.message || 'done' : `error: ${data.message || 'unknown'}`, !data.ok);
    }
  });

  // --- painting -----------------------------------------------------------------------------

  function key(x, y) {
    return `${x},${y}`;
  }

  function drawGrid() {
    ctx.fillStyle = '#0e1519';
    ctx.fillRect(0, 0, grid.width, grid.height);
    ctx.strokeStyle = '#1c262c';
    ctx.lineWidth = 1;
    for (let i = 0; i <= GRID; i++) {
      ctx.beginPath();
      ctx.moveTo(i * CELL, 0);
      ctx.lineTo(i * CELL, grid.height);
      ctx.moveTo(0, i * CELL);
      ctx.lineTo(grid.width, i * CELL);
      ctx.stroke();
    }
    ctx.fillStyle = '#46e0b0';
    for (const entry of cells) {
      const [x, y] = entry.split(',').map(Number);
      ctx.fillRect(x * CELL + 1, y * CELL + 1, CELL - 2, CELL - 2);
    }
  }

  grid.addEventListener('click', (event) => {
    const rect = grid.getBoundingClientRect();
    const x = Math.floor(((event.clientX - rect.left) / rect.width) * GRID);
    const y = Math.floor(((event.clientY - rect.top) / rect.height) * GRID);
    if (x < 0 || y < 0 || x >= GRID || y >= GRID) return;
    const entry = key(x, y);
    if (brush === 'paint') cells.add(entry);
    else cells.delete(entry);
    drawGrid();
    drawPreview();
  });

  for (const button of document.querySelectorAll('.tools button[data-brush], .tools button[data-cell]')) {
    button.addEventListener('click', () => {
      brush = button.dataset.brush ?? (button.dataset.cell === '0' ? 'erase' : 'paint');
      for (const other of document.querySelectorAll('.tools button[data-brush], .tools button[data-cell]')) {
        other.classList.remove('active');
      }
      button.classList.add('active');
    });
  }

  // --- preview (mirrors the game's sprite placement) ----------------------------------------

  function drawPreview() {
    if (preview === null || pctx === null) return;
    const size = preview.width;
    pctx.clearRect(0, 0, size, size);
    pctx.fillStyle = '#0b0f12';
    pctx.fillRect(0, 0, size, size);
    // A faint ground reference so rotation reads.
    pctx.strokeStyle = '#1c262c';
    pctx.beginPath();
    pctx.moveTo(size / 2, 0);
    pctx.lineTo(size / 2, size);
    pctx.moveTo(0, size / 2);
    pctx.lineTo(size, size / 2);
    pctx.stroke();

    const displayWidth = clampWidth();
    const textureWidth = grid.width;
    const scale = displayWidth / textureWidth; // src/content/placement.ts: spriteScale
    const zoom = 4; // screen pixels per world unit, so a 36-wide unit is visible
    const facing = (Number(facingEl.value) || 0) * (Math.PI / 180);
    const angleOffset = (Number(angleEl.value) || 0) * (Math.PI / 180);
    const rotation = facing + angleOffset; // spriteRotation

    pctx.save();
    pctx.translate(size / 2, size / 2);
    pctx.rotate(rotation);
    pctx.scale(scale * zoom, scale * zoom);
    pctx.imageSmoothingEnabled = false;
    pctx.drawImage(grid, -textureWidth / 2, -textureWidth / 2);
    pctx.restore();
  }

  function clampWidth() {
    const value = Number(widthEl?.value ?? 36);
    if (!Number.isFinite(value)) return 36;
    return Math.min(256, Math.max(1, value));
  }

  for (const input of [widthEl, angleEl, facingEl]) input?.addEventListener('input', drawPreview);

  // --- export -------------------------------------------------------------------------------

  function slugify(text) {
    const slug = text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);
    return slug || `unit-${++counter}`;
  }

  /** The painted cells as a transparent PNG data URL, drawn offscreen so the export has no grid or background. */
  function frameDataUrl() {
    const off = document.createElement('canvas');
    off.width = grid.width;
    off.height = grid.height;
    const octx = off.getContext('2d');
    octx.fillStyle = '#46e0b0';
    for (const entry of cells) {
      const [x, y] = entry.split(',').map(Number);
      octx.fillRect(x * CELL, y * CELL, CELL, CELL);
    }
    return off.toDataURL('image/png');
  }

  function framePngBytes() {
    const off = document.createElement('canvas');
    off.width = GRID;
    off.height = GRID;
    const octx = off.getContext('2d');
    if (octx === null) throw new Error('could not create the frame canvas');
    octx.fillStyle = '#46e0b0';
    for (const entry of cells) {
      const [x, y] = entry.split(',').map(Number);
      octx.fillRect(x, y, 1, 1);
    }
    const base64 = off.toDataURL('image/png').split(',')[1];
    if (!base64) throw new Error('could not encode the painted frame');
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function downloadTmFrames(id, bytes) {
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${id}.tmframes`;
    link.hidden = true;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function validate(id, name, base, displayWidth) {
    if (!name || name.trim() === '') return 'give the unit a name';
    if (cells.size === 0) return 'paint at least one cell before exporting';
    if (!['scout', 'infantry', 'tank', 'artillery', 'turret'].includes(base)) return 'pick a valid archetype';
    if (!(displayWidth >= 1 && displayWidth <= 256)) return 'display width must be 1..256';
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) return 'the name must slug to a usable id';
    return null;
  }

  exportBtn.addEventListener('click', () => {
    const name = nameEl?.value.trim() ?? 'Custom Tank';
    const base = baseEl?.value ?? 'tank';
    const displayWidth = clampWidth();
    const angleOffset = ((Number(angleEl?.value) || 0) * Math.PI) / 180;
    const id = slugify(name);

    const problem = validate(id, name, base, displayWidth);
    if (problem !== null) {
      setStatus(problem, true);
      return;
    }

    const voxels = [...cells].map((entry) => {
      const [x, y] = entry.split(',').map(Number);
      return { x, y, z: 0 };
    });
    const model = { schemaVersion: 1, id, parts: [{ kind: 'voxels', cells: voxels }] };
    const asset = {
      schemaVersion: 1,
      key: id,
      kind: 'image',
      file: `assets/${id}.png`,
      displayWidth,
      angleOffset,
      model: `content/models/${id}.json`,
    };
    const unit = { schemaVersion: 1, id, name, base, asset: id };
    const png = frameDataUrl();

    const files = {
      [`content/models/${id}.json`]: model,
      [`content/assets/${id}.json`]: asset,
      [`content/units/${id}.json`]: unit,
      [`assets/${id}.png`]: png,
    };
    const manifest = {
      schemaVersion: 1,
      id,
      name,
      version: '0.1.0',
      author: 'TankMech',
      description: 'Exported from the TankMech Assets Editor.',
      minGameVersion: '0.0.0',
      kind: 'content',
      content: { units: [id] },
      files: Object.keys(files).map((path) => {
        const value = files[path];
        const size = typeof value === 'string' ? value.length : JSON.stringify(value).length;
        return { path, size };
      }),
    };

    const requestId = `export-${id}-${Date.now()}`;
    log(`exporting ${id} (${voxels.length} voxels, ${displayWidth} wide)`);
    setStatus(`exporting ${id}…`);
    post({ source: TOOL, type: 'export', requestId, manifest, files });
  });

  frameExportBtn?.addEventListener('click', async () => {
    const name = nameEl?.value.trim() ?? 'Custom Tank';
    const base = baseEl?.value ?? 'tank';
    const displayWidth = clampWidth();
    const id = slugify(name);
    const problem = validate(id, name, base, displayWidth);
    if (problem !== null) {
      setStatus(problem, true);
      return;
    }

    try {
      const bytes = await window.TankMechTmFrames.encodeTmFrames(id, framePngBytes(), GRID, GRID);
      downloadTmFrames(id, bytes);
      log(`exported ${id}.tmframes`);
      setStatus(`downloaded ${id}.tmframes`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setStatus(`.tmframes export failed: ${message}`, true);
    }
  });

  drawGrid();
  drawPreview();
  setStatus('loading…');
})();