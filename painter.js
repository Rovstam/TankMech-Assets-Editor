(function expose(root) {
  'use strict';

  const TOOLS = Object.freeze(['paint', 'erase', 'fill', 'line', 'rect', 'eyedropper']);

  function cellKey(x, y) {
    return `${x},${y}`;
  }

  /** Bresenham integer line points from (x0, y0) to (x1, y1), inclusive. */
  function linePoints(x0, y0, x1, y1) {
    const points = [];
    let cx = Math.trunc(x0);
    let cy = Math.trunc(y0);
    const tx = Math.trunc(x1);
    const ty = Math.trunc(y1);
    const dx = Math.abs(tx - cx);
    const dy = Math.abs(ty - cy);
    const sx = cx < tx ? 1 : -1;
    const sy = cy < ty ? 1 : -1;
    let err = dx - dy;

    while (true) {
      points.push([cx, cy]);
      if (cx === tx && cy === ty) break;
      const e2 = err * 2;
      if (e2 > -dy) {
        err -= dy;
        cx += sx;
      }
      if (e2 < dx) {
        err += dx;
        cy += sy;
      }
    }
    return points;
  }

  /** Rectangle outline or filled integer points between opposite corners. */
  function rectPoints(x0, y0, x1, y1, filled) {
    const minX = Math.min(Math.trunc(x0), Math.trunc(x1));
    const maxX = Math.max(Math.trunc(x0), Math.trunc(x1));
    const minY = Math.min(Math.trunc(y0), Math.trunc(y1));
    const maxY = Math.max(Math.trunc(y0), Math.trunc(y1));
    const points = [];

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        if (filled || x === minX || x === maxX || y === minY || y === maxY) {
          points.push([x, y]);
        }
      }
    }
    return points;
  }

  /**
   * Iterative 4-connected flood fill on a pixel Map.
   * Returns a new Map with the connected region replaced by targetColor (or deleted when null/undefined).
   */
  function floodFill(pixels, gridSize, startX, startY, targetColor) {
    const copy = pixels instanceof Map ? new Map(pixels) : new Map();
    const sx = Math.trunc(startX);
    const sy = Math.trunc(startY);
    if (sx < 0 || sy < 0 || sx >= gridSize || sy >= gridSize) {
      return copy;
    }

    const startKey = cellKey(sx, sy);
    const startColor = copy.get(startKey);
    const nextColor = targetColor ? String(targetColor).trim().toLowerCase() : undefined;
    if (startColor === nextColor) {
      return copy;
    }

    const queue = [[sx, sy]];
    let head = 0;

    if (nextColor === undefined) {
      copy.delete(startKey);
    } else {
      copy.set(startKey, nextColor);
    }

    while (head < queue.length) {
      const [x, y] = queue[head++];
      const neighbors = [
        [x + 1, y],
        [x - 1, y],
        [x, y + 1],
        [x, y - 1],
      ];
      for (let i = 0; i < neighbors.length; i++) {
        const nx = neighbors[i][0];
        const ny = neighbors[i][1];
        if (nx < 0 || ny < 0 || nx >= gridSize || ny >= gridSize) continue;
        const nk = cellKey(nx, ny);
        if (copy.get(nk) !== startColor) continue;
        if (nextColor === undefined) {
          copy.delete(nk);
        } else {
          copy.set(nk, nextColor);
        }
        queue.push([nx, ny]);
      }
    }

    return copy;
  }

  function cloneSnapshot(snapshot) {
    if (snapshot instanceof Map) {
      return new Map(snapshot);
    }
    if (snapshot && typeof snapshot === 'object') {
      const cloned = { ...snapshot };
      if (snapshot.pixels instanceof Map) {
        cloned.pixels = new Map(snapshot.pixels);
      }
      if (snapshot.trimPixels instanceof Map) {
        cloned.trimPixels = new Map(snapshot.trimPixels);
      }
      if (snapshot.clips && typeof snapshot.clips === 'object') {
        const clonedClips = {};
        for (const name of Object.keys(snapshot.clips)) {
          const clip = snapshot.clips[name];
          if (clip && typeof clip === 'object') {
            clonedClips[name] = {
              fps: clip.fps,
              frames: Array.isArray(clip.frames)
                ? clip.frames.map((frame) => (frame instanceof Map ? new Map(frame) : frame))
                : [],
            };
          }
        }
        cloned.clips = clonedClips;
      }
      return cloned;
    }
    return snapshot;
  }

  /** Undo/redo stack for pixel snapshots (or `{ gridSize, pixels }` snapshots). */
  function createHistory(maxSteps) {
    const limit = typeof maxSteps === 'number' && maxSteps > 0 ? Math.floor(maxSteps) : 50;
    const past = [];
    const future = [];

    return {
      push(snapshot) {
        past.push(cloneSnapshot(snapshot));
        if (past.length > limit) {
          past.shift();
        }
        future.length = 0;
      },
      undo(current) {
        if (past.length === 0) return null;
        const prev = past.pop();
        if (current !== undefined) {
          future.push(cloneSnapshot(current));
        }
        return cloneSnapshot(prev);
      },
      redo(current) {
        if (future.length === 0) return null;
        const next = future.pop();
        if (current !== undefined) {
          past.push(cloneSnapshot(current));
          if (past.length > limit) {
            past.shift();
          }
        }
        return cloneSnapshot(next);
      },
      canUndo() {
        return past.length > 0;
      },
      canRedo() {
        return future.length > 0;
      },
      clear() {
        past.length = 0;
        future.length = 0;
      },
    };
  }

  function createPainter(canvas, options) {
    const opts = options && typeof options === 'object' ? options : {};
    let gridSize = opts.gridSize || 16;
    let color = typeof opts.color === 'string' ? opts.color.toLowerCase() : '#e8eef2';
    const onChange = typeof opts.onChange === 'function' ? opts.onChange : () => {};
    const onBeforeChange = typeof opts.onBeforeChange === 'function' ? opts.onBeforeChange : () => {};
    const onPickColor = typeof opts.onPickColor === 'function' ? opts.onPickColor : () => {};
    const ctx = canvas.getContext('2d');
    let cellSize = canvas.width / gridSize;

    let pixels = new Map();
    let onionPixels = null;
    let onionAlpha = 0.25;
    let referencePixels = null;
    let referenceAlpha = 0.35;
    let referencePosition = 'under';
    let tool = 'paint';
    let drawing = false;
    let strokePushed = false;
    let lastCell = null;
    let dragStart = null;
    let dragCurrent = null;
    let dragShift = false;

    function pointerCell(event) {
      const rect = canvas.getBoundingClientRect();
      const x = Math.floor(((event.clientX - rect.left) / rect.width) * gridSize);
      const y = Math.floor(((event.clientY - rect.top) / rect.height) * gridSize);
      if (x < 0 || y < 0 || x >= gridSize || y >= gridSize) return null;
      return [x, y];
    }

    function previewPoints() {
      if (!dragStart || !dragCurrent) return null;
      if (tool === 'line') {
        return linePoints(dragStart[0], dragStart[1], dragCurrent[0], dragCurrent[1]);
      }
      if (tool === 'rect') {
        return rectPoints(dragStart[0], dragStart[1], dragCurrent[0], dragCurrent[1], dragShift);
      }
      return null;
    }

    function draw() {
      const width = canvas.width;
      const height = canvas.height;
      ctx.clearRect(0, 0, width, height);

      // Subtle checkerboard background for transparent pixels
      const checkSize = gridSize <= 16 ? cellSize / 2 : Math.max(8, cellSize);
      const checkCols = Math.ceil(width / checkSize);
      const checkRows = Math.ceil(height / checkSize);
      for (let cy = 0; cy < checkRows; cy++) {
        for (let cx = 0; cx < checkCols; cx++) {
          ctx.fillStyle = (cx + cy) % 2 === 0 ? '#11181d' : '#182228';
          ctx.fillRect(cx * checkSize, cy * checkSize, checkSize, checkSize);
        }
      }

      // Optional reference layer underneath active pixels (e.g. dimmed body when editing trim)
      if (referencePixels && referenceAlpha > 0 && referencePosition === 'under') {
        ctx.save();
        ctx.globalAlpha = referenceAlpha;
        for (const [entry, hex] of referencePixels) {
          const [x, y] = entry.split(',').map(Number);
          ctx.fillStyle = hex;
          ctx.fillRect(x * cellSize, y * cellSize, cellSize, cellSize);
        }
        ctx.restore();
      }

      // Optional onion-skin layer underneath active pixels (previous animation frame)
      if (onionPixels && onionAlpha > 0) {
        ctx.save();
        ctx.globalAlpha = onionAlpha;
        for (const [entry, hex] of onionPixels) {
          const [x, y] = entry.split(',').map(Number);
          ctx.fillStyle = hex;
          ctx.fillRect(x * cellSize, y * cellSize, cellSize, cellSize);
        }
        ctx.restore();
      }

      // Painted pixels
      for (const [entry, hex] of pixels) {
        const [x, y] = entry.split(',').map(Number);
        ctx.fillStyle = hex;
        ctx.fillRect(x * cellSize, y * cellSize, cellSize, cellSize);
      }

      // Optional reference layer on top of active pixels (e.g. trim when editing body)
      if (referencePixels && referenceAlpha > 0 && referencePosition === 'over') {
        ctx.save();
        ctx.globalAlpha = referenceAlpha;
        for (const [entry, hex] of referencePixels) {
          const [x, y] = entry.split(',').map(Number);
          ctx.fillStyle = hex;
          ctx.fillRect(x * cellSize, y * cellSize, cellSize, cellSize);
        }
        ctx.restore();
      }

      // Live overlay preview for line/rect
      const overlay = previewPoints();
      if (overlay) {
        ctx.save();
        ctx.globalAlpha = 0.72;
        ctx.fillStyle = color;
        for (let i = 0; i < overlay.length; i++) {
          const [px, py] = overlay[i];
          if (px < 0 || py < 0 || px >= gridSize || py >= gridSize) continue;
          ctx.fillRect(px * cellSize, py * cellSize, cellSize, cellSize);
        }
        ctx.restore();
      }

      // Subtle grid lines scaled down at higher resolutions
      const alpha = gridSize <= 16 ? 0.35 : gridSize <= 32 ? 0.22 : gridSize <= 64 ? 0.14 : 0.08;
      ctx.strokeStyle = `rgba(120, 148, 164, ${alpha})`;
      ctx.lineWidth = gridSize >= 64 ? 0.5 : 1;
      ctx.beginPath();
      for (let i = 0; i <= gridSize; i++) {
        const pos = i * cellSize;
        ctx.moveTo(pos, 0);
        ctx.lineTo(pos, height);
        ctx.moveTo(0, pos);
        ctx.lineTo(width, pos);
      }
      ctx.stroke();
    }

    function applyPoint(x, y) {
      if (x < 0 || y < 0 || x >= gridSize || y >= gridSize) return false;
      const entry = cellKey(x, y);
      if (tool === 'paint') {
        if (pixels.get(entry) === color) return false;
        if (!strokePushed) {
          onBeforeChange(pixels);
          strokePushed = true;
        }
        pixels.set(entry, color);
        return true;
      }
      if (tool === 'erase') {
        if (!pixels.has(entry)) return false;
        if (!strokePushed) {
          onBeforeChange(pixels);
          strokePushed = true;
        }
        pixels.delete(entry);
        return true;
      }
      return false;
    }

    function applyStrokeSegment(x, y) {
      const pts = lastCell ? linePoints(lastCell[0], lastCell[1], x, y) : [[x, y]];
      let changed = false;
      for (let i = 0; i < pts.length; i++) {
        if (applyPoint(pts[i][0], pts[i][1])) {
          changed = true;
        }
      }
      lastCell = [x, y];
      if (changed) {
        draw();
        onChange(pixels);
      }
    }

    canvas.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      const cell = pointerCell(event);
      if (!cell) return;
      const [x, y] = cell;

      if (tool === 'eyedropper') {
        const picked = pixels.get(cellKey(x, y));
        if (picked) {
          onPickColor(picked);
        }
        return;
      }

      if (tool === 'fill') {
        const next = floodFill(pixels, gridSize, x, y, color);
        if (next.size === pixels.size) {
          let same = true;
          for (const [k, v] of next) {
            if (pixels.get(k) !== v) {
              same = false;
              break;
            }
          }
          if (same) return;
        }
        onBeforeChange(pixels);
        pixels.clear();
        for (const [k, v] of next) {
          pixels.set(k, v);
        }
        draw();
        onChange(pixels);
        return;
      }

      drawing = true;
      strokePushed = false;
      canvas.setPointerCapture?.(event.pointerId);

      if (tool === 'line' || tool === 'rect') {
        dragStart = [x, y];
        dragCurrent = [x, y];
        dragShift = Boolean(event.shiftKey);
        draw();
        return;
      }

      lastCell = null;
      applyStrokeSegment(x, y);
    });

    canvas.addEventListener('pointermove', (event) => {
      if (!drawing) return;
      const cell = pointerCell(event);
      if (!cell) return;
      const [x, y] = cell;

      if (tool === 'line' || tool === 'rect') {
        dragCurrent = [x, y];
        dragShift = Boolean(event.shiftKey);
        draw();
        return;
      }

      applyStrokeSegment(x, y);
    });

    canvas.addEventListener('pointerup', (event) => {
      if (!drawing) return;
      drawing = false;
      lastCell = null;
      strokePushed = false;

      if ((tool === 'line' || tool === 'rect') && dragStart && dragCurrent) {
        dragShift = Boolean(event.shiftKey || dragShift);
        const pts = previewPoints();
        dragStart = null;
        dragCurrent = null;
        dragShift = false;
        if (pts && pts.length > 0) {
          let changed = false;
          for (let i = 0; i < pts.length; i++) {
            const [px, py] = pts[i];
            if (px < 0 || py < 0 || px >= gridSize || py >= gridSize) continue;
            const entry = cellKey(px, py);
            if (pixels.get(entry) !== color) {
              changed = true;
              break;
            }
          }
          if (changed) {
            onBeforeChange(pixels);
            for (let i = 0; i < pts.length; i++) {
              const [px, py] = pts[i];
              if (px < 0 || py < 0 || px >= gridSize || py >= gridSize) continue;
              pixels.set(cellKey(px, py), color);
            }
            onChange(pixels);
          }
        }
        draw();
      }
    });

    canvas.addEventListener('pointercancel', () => {
      drawing = false;
      lastCell = null;
      strokePushed = false;
      dragStart = null;
      dragCurrent = null;
      dragShift = false;
      draw();
    });

    return {
      draw,
      setGridSize(nextSize) {
        gridSize = Number(nextSize) || 16;
        cellSize = canvas.width / gridSize;
        draw();
      },
      getGridSize() {
        return gridSize;
      },
      setPixels(nextPixels) {
        pixels = nextPixels instanceof Map ? nextPixels : new Map();
        draw();
      },
      getPixels() {
        return pixels;
      },
      setReferencePixels(nextRef, alpha, position) {
        referencePixels = nextRef instanceof Map && nextRef.size > 0 ? nextRef : null;
        referenceAlpha =
          typeof alpha === 'number' && Number.isFinite(alpha)
            ? Math.min(1, Math.max(0, alpha))
            : 0.35;
        referencePosition = position === 'over' ? 'over' : 'under';
        draw();
      },
      setOnionPixels(nextOnion, alpha) {
        onionPixels = nextOnion instanceof Map && nextOnion.size > 0 ? nextOnion : null;
        onionAlpha =
          typeof alpha === 'number' && Number.isFinite(alpha)
            ? Math.min(1, Math.max(0, alpha))
            : 0.25;
        draw();
      },
      setTool(nextTool) {
        if (TOOLS.includes(nextTool)) {
          tool = nextTool;
        }
      },
      getTool() {
        return tool;
      },
      setColor(hex) {
        if (typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex.trim())) {
          color = hex.trim().toLowerCase();
        }
      },
      getColor() {
        return color;
      },
    };
  }

  const api = {
    TOOLS,
    linePoints,
    rectPoints,
    floodFill,
    createHistory,
    createPainter,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) {
    root.TankMechEditor = Object.assign(root.TankMechEditor || {}, { painter: api });
  }
})(typeof globalThis === 'object' ? globalThis : this);
