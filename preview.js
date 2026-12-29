(function expose(root) {
  'use strict';

  function clampWidth(value) {
    const num = Number(value ?? 36);
    if (!Number.isFinite(num)) return 36;
    return Math.min(256, Math.max(1, num));
  }

  function multiplyHex(pixelHex, tintHex) {
    const projectApi = root && root.TankMechEditor && root.TankMechEditor.project;
    if (projectApi && typeof projectApi.multiplyHex === 'function') {
      return projectApi.multiplyHex(pixelHex, tintHex);
    }
    const cleanP = typeof pixelHex === 'string' ? pixelHex.trim().toLowerCase() : '';
    const cleanT = typeof tintHex === 'string' ? tintHex.trim().toLowerCase() : '';
    if (!/^#[0-9a-f]{6}$/.test(cleanP) || !/^#[0-9a-f]{6}$/.test(cleanT)) {
      return pixelHex;
    }
    const r = Math.round((parseInt(cleanP.slice(1, 3), 16) * parseInt(cleanT.slice(1, 3), 16)) / 255);
    const g = Math.round((parseInt(cleanP.slice(3, 5), 16) * parseInt(cleanT.slice(3, 5), 16)) / 255);
    const b = Math.round((parseInt(cleanP.slice(5, 7), 16) * parseInt(cleanT.slice(5, 7), 16)) / 255);
    return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
  }

  function renderPixelsToCanvas(pixels, gridSize, options) {
    const grid = gridSize || 16;
    const opts = options && typeof options === 'object' ? options : {};
    const paint = opts.paint === 'fixed' ? 'fixed' : 'team';
    const teamColor =
      typeof opts.teamColor === 'string' && /^#[0-9a-f]{6}$/i.test(opts.teamColor.trim())
        ? opts.teamColor.trim().toLowerCase()
        : null;
    const applyTint = paint === 'team' && teamColor !== null;

    const off = document.createElement('canvas');
    off.width = grid;
    off.height = grid;
    const octx = off.getContext('2d');
    if (octx === null) throw new Error('could not create the sprite canvas');
    if (pixels instanceof Map) {
      for (const [entry, hex] of pixels) {
        const [x, y] = entry.split(',').map(Number);
        octx.fillStyle = applyTint ? multiplyHex(hex, teamColor) : hex;
        octx.fillRect(x, y, 1, 1);
      }
    }
    if (opts.trimPixels instanceof Map && opts.trimPixels.size > 0) {
      for (const [entry, hex] of opts.trimPixels) {
        const [x, y] = entry.split(',').map(Number);
        octx.fillStyle = hex;
        octx.fillRect(x, y, 1, 1);
      }
    }
    return off;
  }

  function drawPreview(previewCanvas, pixels, options) {
    if (!previewCanvas) return;
    const pctx = previewCanvas.getContext('2d');
    if (!pctx) return;

    const opts = options && typeof options === 'object' ? options : {};
    const size = previewCanvas.width;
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

    const gridSize = Number(opts.gridSize) || 16;
    const source = pixels instanceof Map
      ? renderPixelsToCanvas(pixels, gridSize, {
          paint: opts.paint,
          teamColor: opts.teamColor,
          trimPixels: opts.trimPixels,
        })
      : pixels;
    if (!source) return;

    const displayWidth = clampWidth(opts.displayWidth);
    const textureWidth = source.width;
    const scale = displayWidth / textureWidth; // src/content/placement.ts: spriteScale
    const zoom = 4; // screen pixels per world unit, so a 36-wide unit is visible
    const facing = (Number(opts.facingDeg) || 0) * (Math.PI / 180);
    const angleOffset = (Number(opts.angleOffsetDeg) || 0) * (Math.PI / 180);
    const rotation = facing + angleOffset; // spriteRotation

    pctx.save();
    pctx.translate(size / 2, size / 2);
    pctx.rotate(rotation);
    pctx.scale(scale * zoom, scale * zoom);
    pctx.imageSmoothingEnabled = false;
    pctx.drawImage(source, -textureWidth / 2, -textureWidth / 2);
    pctx.restore();
  }

  /** Renders a unit's painted pixels as a transparent PNG data URL (no grid or background). */
  function frameDataUrl(pixels, outputSize, gridSize) {
    const size = outputSize || 512;
    const grid = gridSize || 16;
    const cellSize = size / grid;
    const off = document.createElement('canvas');
    off.width = size;
    off.height = size;
    const octx = off.getContext('2d');
    if (octx === null) throw new Error('could not create the frame canvas');
    if (pixels instanceof Map) {
      for (const [entry, hex] of pixels) {
        const [x, y] = entry.split(',').map(Number);
        octx.fillStyle = hex;
        octx.fillRect(x * cellSize, y * cellSize, cellSize, cellSize);
      }
    }
    return off.toDataURL('image/png');
  }

  /** Renders a unit's painted pixels as a gridSize×gridSize PNG byte array for `.tmframes` export. */
  function framePngBytes(pixels, gridSize) {
    const off = renderPixelsToCanvas(pixels, gridSize || 16);
    const base64 = off.toDataURL('image/png').split(',')[1];
    if (!base64) throw new Error('could not encode the painted frame');
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  const api = { clampWidth, drawPreview, frameDataUrl, framePngBytes };
  if (root) {
    root.TankMechEditor = Object.assign(root.TankMechEditor || {}, { preview: api });
  }
})(typeof globalThis === 'object' ? globalThis : this);
