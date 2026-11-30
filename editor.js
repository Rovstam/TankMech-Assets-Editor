// TankMech Assets Editor — tool-mod entry.
//
// Runs inside the host's sandboxed iframe (opaque origin, `allow-scripts`). It has no access to the host page; its
// only link is the postMessage protocol in src/mod/protocol.ts. It announces `ready`, can `log`, and can `export`
// a finished content package for the host to validate and install.
(() => {
  'use strict';

  const HOST = 'tankmech-host';
  const TOOL = 'tankmech-tool';

  const statusEl = document.getElementById('status');
  const exportBtn = document.getElementById('export');
  const canvas = document.getElementById('grid');
  const ctx = canvas.getContext('2d');

  const GRID = 16;
  const CELL = canvas.width / GRID;
  const filled = new Set();
  let brush = 1;
  let counter = 0;

  function post(message) {
    window.parent.postMessage(message, '*');
  }

  function setStatus(text) {
    statusEl.textContent = text;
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
        setStatus('host protocol mismatch');
        return;
      }
      setStatus('ready');
      log(`editor ready (game ${data.gameVersion}, capabilities: ${(data.capabilities || []).join(', ')})`);
      post({ source: TOOL, type: 'ready' });
    } else if (data.type === 'result') {
      setStatus(data.ok ? data.message || 'done' : `error: ${data.message || 'unknown'}`);
    }
  });

  // --- grid editor --------------------------------------------------------------------------

  function draw() {
    ctx.fillStyle = '#0e1519';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#1c262c';
    ctx.lineWidth = 1;
    for (let i = 0; i <= GRID; i++) {
      ctx.beginPath();
      ctx.moveTo(i * CELL, 0);
      ctx.lineTo(i * CELL, canvas.height);
      ctx.moveTo(0, i * CELL);
      ctx.lineTo(canvas.width, i * CELL);
      ctx.stroke();
    }
    ctx.fillStyle = '#46e0b0';
    for (const key of filled) {
      const [x, y] = key.split(',').map(Number);
      ctx.fillRect(x * CELL + 1, y * CELL + 1, CELL - 2, CELL - 2);
    }
  }

  canvas.addEventListener('click', (event) => {
    const rect = canvas.getBoundingClientRect();
    const x = Math.floor(((event.clientX - rect.left) / rect.width) * GRID);
    const y = Math.floor(((event.clientY - rect.top) / rect.height) * GRID);
    const key = `${x},${y}`;
    if (brush === 1) filled.add(key);
    else filled.delete(key);
    draw();
  });

  for (const button of document.querySelectorAll('.tools button')) {
    button.addEventListener('click', () => {
      brush = Number(button.dataset.cell);
      for (const other of document.querySelectorAll('.tools button')) other.classList.remove('active');
      button.classList.add('active');
    });
  }

  // --- export -------------------------------------------------------------------------------

  exportBtn.addEventListener('click', () => {
    counter += 1;
    const id = `custom-unit-${counter}`;
    const voxels = [...filled].map((key) => {
      const [x, y] = key.split(',').map(Number);
      return { x, y, z: 0 };
    });
    const model = { schemaVersion: 1, parts: [{ kind: 'voxels', cells: voxels }] };
    const manifest = {
      schemaVersion: 1,
      id,
      name: `Custom Unit ${counter}`,
      version: '0.1.0',
      author: 'TankMech',
      description: 'Exported from the TankMech Assets Editor.',
      minGameVersion: '0.0.0',
      kind: 'content',
      files: [{ path: `models/${id}.json`, size: JSON.stringify(model).length }],
    };
    const requestId = `export-${counter}-${Date.now()}`;
    log(`exporting ${id} (${voxels.length} voxels)`);
    post({ source: TOOL, type: 'export', requestId, manifest, files: { [`models/${id}.json`]: model } });
  });

  draw();
  setStatus('loading…');
})();