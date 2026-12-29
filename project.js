(function expose(root) {
  'use strict';

  const GRID_SIZE = 16;
  const GRID_SIZES = Object.freeze([16, 32, 64]);
  const DEFAULT_PIXEL_COLOR = '#e8eef2';
  const MAX_UNITS = 60;
  const MAX_EXPORT_FILES = 256;
  const CLIP_NAMES = Object.freeze(['idle', 'move']);
  const MAX_FRAMES_PER_CLIP = 24;
  const MIN_FPS = 1;
  const MAX_FPS = 30;
  const DEFAULT_IDLE_FPS = 6;
  const DEFAULT_MOVE_FPS = 8;
  const PROJECT_FORMAT = 'tankmech-editor-project';
  const PROJECT_VERSION = 1;
  const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  const HEX_COLOR_RE = /^#[0-9a-f]{6}$/;

  const PAINT_MODES = Object.freeze(['team', 'fixed']);

  const TEAM_PREVIEW_PALETTE = Object.freeze([
    Object.freeze({ id: 'raw', label: 'Raw (no tint)', hex: null }),
    Object.freeze({ id: 'neutral', label: '0: Neutral', hex: '#e6edf2' }),
    Object.freeze({ id: 'green', label: '1: Green (Player)', hex: '#4f9d69' }),
    Object.freeze({ id: 'red', label: '2: Red', hex: '#d04a4a' }),
    Object.freeze({ id: 'blue', label: '3: Blue', hex: '#4a86d0' }),
    Object.freeze({ id: 'gold', label: '4: Gold', hex: '#d0a24a' }),
    Object.freeze({ id: 'purple', label: '5: Purple', hex: '#9a5fd0' }),
    Object.freeze({ id: 'teal', label: '6: Teal', hex: '#45c3b8' }),
    Object.freeze({ id: 'pink', label: '7: Pink', hex: '#d057a0' }),
  ]);

  const UNIT_TYPES = Object.freeze([
    'infantry',
    'tank',
    'turret',
    'building',
    'guardian',
    'misc',
  ]);

  const UNIT_TYPE_LABELS = Object.freeze({
    infantry: 'Infantry',
    tank: 'Tank',
    turret: 'Turret',
    building: 'Building',
    guardian: 'Guardian',
    misc: 'Misc',
  });

  const BASE_ARCHETYPES = Object.freeze([
    'scout',
    'infantry',
    'tank',
    'artillery',
    'turret',
  ]);

  const BASE_ARCHETYPE_LABELS = Object.freeze({
    scout: 'Scout',
    infantry: 'Infantry',
    tank: 'Tank',
    artillery: 'Artillery',
    turret: 'Turret',
  });

  const TYPE_TO_DEFAULT_BASE = Object.freeze({
    infantry: 'infantry',
    tank: 'tank',
    turret: 'turret',
  });

  function slugify(text, fallback) {
    const raw = typeof text === 'string' ? text : '';
    const slug = raw
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48)
      .replace(/-+$/g, '');
    return slug || (fallback !== undefined ? fallback : '');
  }

  function cellKey(x, y) {
    return `${x},${y}`;
  }

  function parseCellKey(entry) {
    const [x, y] = String(entry).split(',').map(Number);
    return [x, y];
  }

  function normalizeHexColor(value) {
    if (typeof value !== 'string') return null;
    const normalized = value.trim().toLowerCase();
    return HEX_COLOR_RE.test(normalized) ? normalized : null;
  }

  function parseHexRgb(hex) {
    const normalized = normalizeHexColor(hex);
    if (normalized === null) return null;
    return [
      parseInt(normalized.slice(1, 3), 16),
      parseInt(normalized.slice(3, 5), 16),
      parseInt(normalized.slice(5, 7), 16),
    ];
  }

  /** Multiplies pixelHex by tintHex per channel, matching Phaser's MULTIPLY tint. */
  function multiplyHex(pixelHex, tintHex) {
    const p = parseHexRgb(pixelHex);
    if (!p) return null;
    const t = parseHexRgb(tintHex);
    if (!t) return normalizeHexColor(pixelHex);
    const r = Math.round((p[0] * t[0]) / 255);
    const g = Math.round((p[1] * t[1]) / 255);
    const b = Math.round((p[2] * t[2]) / 255);
    return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
  }

  /** Analyzes a pixel Map for chromatic saturation to warn when team paint art is colored. */
  function analyzePaintSaturation(pixels) {
    let total = 0;
    let saturated = 0;
    if (pixels instanceof Map) {
      for (const hex of pixels.values()) {
        const rgb = parseHexRgb(hex);
        if (!rgb) continue;
        total++;
        const spread = Math.max(rgb[0], rgb[1], rgb[2]) - Math.min(rgb[0], rgb[1], rgb[2]);
        if (spread > 28) {
          saturated++;
        }
      }
    }
    const ratio = total > 0 ? saturated / total : 0;
    return {
      total,
      saturated,
      ratio,
      isSaturated: total > 0 && ratio > 0.1,
    };
  }

  function normalizeGridSize(value) {
    return GRID_SIZES.includes(value) ? value : GRID_SIZE;
  }

  function normalizePixels(input) {
    const out = new Map();
    if (!input) return out;
    if (input instanceof Map) {
      for (const [k, v] of input) {
        const hex = normalizeHexColor(v);
        if (typeof k === 'string' && hex !== null) {
          out.set(k, hex);
        }
      }
      return out;
    }
    if (input instanceof Set) {
      for (const item of input) {
        if (typeof item === 'string') {
          out.set(item, DEFAULT_PIXEL_COLOR);
        }
      }
      return out;
    }
    if (Array.isArray(input) || typeof input[Symbol.iterator] === 'function') {
      for (const item of input) {
        if (typeof item === 'string') {
          out.set(item, DEFAULT_PIXEL_COLOR);
        } else if (Array.isArray(item)) {
          if (item.length === 3) {
            const hex = normalizeHexColor(item[2]);
            if (hex !== null) {
              out.set(cellKey(item[0], item[1]), hex);
            }
          } else if (item.length === 2) {
            out.set(cellKey(item[0], item[1]), DEFAULT_PIXEL_COLOR);
          }
        }
      }
    }
    return out;
  }

  function createDefaultClips(frame0) {
    return {
      idle: { fps: DEFAULT_IDLE_FPS, frames: [frame0] },
      move: { fps: DEFAULT_MOVE_FPS, frames: [] },
    };
  }

  function normalizeFps(value, fallback) {
    return typeof value === 'number' && Number.isFinite(value)
      ? Math.min(MAX_FPS, Math.max(MIN_FPS, value))
      : fallback;
  }

  function unitHasAnimation(unit) {
    if (!unit || !unit.clips || typeof unit.clips !== 'object') return false;
    const idleFrames = unit.clips.idle && Array.isArray(unit.clips.idle.frames)
      ? unit.clips.idle.frames.length
      : 0;
    const moveFrames = unit.clips.move && Array.isArray(unit.clips.move.frames)
      ? unit.clips.move.frames.length
      : 0;
    return idleFrames > 1 || moveFrames > 0;
  }

  function countExportedFilesForUnit(unit) {
    let count = 4;
    if (unit.trimPixels instanceof Map && unit.trimPixels.size > 0) {
      count += 2;
    }
    if (unit.clips && typeof unit.clips === 'object') {
      if (unit.clips.idle && Array.isArray(unit.clips.idle.frames) && unit.clips.idle.frames.length > 1) {
        count += unit.clips.idle.frames.length;
      }
      if (unit.clips.move && Array.isArray(unit.clips.move.frames) && unit.clips.move.frames.length > 0) {
        count += unit.clips.move.frames.length;
      }
    }
    return count;
  }

  function createUnit(overrides) {
    const src = overrides && typeof overrides === 'object' ? overrides : {};
    const type = UNIT_TYPES.includes(src.type) ? src.type : 'tank';
    const defaultBase = TYPE_TO_DEFAULT_BASE[type] || 'tank';
    const base = BASE_ARCHETYPES.includes(src.base) ? src.base : defaultBase;
    const gridSize = normalizeGridSize(src.gridSize);
    const displayWidth =
      typeof src.displayWidth === 'number' && Number.isFinite(src.displayWidth)
        ? Math.min(256, Math.max(1, src.displayWidth))
        : 36;
    const angleOffset =
      typeof src.angleOffset === 'number' && Number.isFinite(src.angleOffset)
        ? src.angleOffset
        : 0;
    const hasExplicitPixels = src.pixels !== undefined || src.cells !== undefined;
    let pixels = src.pixels !== undefined
      ? normalizePixels(src.pixels)
      : src.cells !== undefined
        ? normalizePixels(src.cells)
        : new Map();
    const paint = PAINT_MODES.includes(src.paint) ? src.paint : 'team';
    const trimPixels = src.trimPixels !== undefined
      ? normalizePixels(src.trimPixels)
      : new Map();

    let clips;
    if (src.clips && typeof src.clips === 'object' && !Array.isArray(src.clips)) {
      const rawIdle = src.clips.idle && typeof src.clips.idle === 'object' ? src.clips.idle : null;
      const rawMove = src.clips.move && typeof src.clips.move === 'object' ? src.clips.move : null;
      const idleFrames = rawIdle && Array.isArray(rawIdle.frames) && rawIdle.frames.length > 0
        ? rawIdle.frames.map((frame) => normalizePixels(frame))
        : [pixels];
      if (hasExplicitPixels) {
        idleFrames[0] = pixels;
      } else {
        pixels = idleFrames[0];
      }
      const moveFrames = rawMove && Array.isArray(rawMove.frames)
        ? rawMove.frames.map((frame) => normalizePixels(frame))
        : [];
      clips = {
        idle: { fps: normalizeFps(rawIdle && rawIdle.fps, DEFAULT_IDLE_FPS), frames: idleFrames },
        move: { fps: normalizeFps(rawMove && rawMove.fps, DEFAULT_MOVE_FPS), frames: moveFrames },
      };
    } else {
      clips = createDefaultClips(pixels);
    }

    return {
      name: typeof src.name === 'string' ? src.name : 'Custom Tank',
      type,
      base,
      baseCustomized: Boolean(src.baseCustomized),
      displayWidth,
      angleOffset,
      gridSize,
      paint,
      pixels,
      trimPixels,
      clips,
    };
  }

  function duplicateUnit(unit, newName) {
    const srcClips = unit.clips && typeof unit.clips === 'object' ? unit.clips : null;
    const idleFrames = srcClips && srcClips.idle && Array.isArray(srcClips.idle.frames) && srcClips.idle.frames.length > 0
      ? srcClips.idle.frames.map((frame) => new Map(frame))
      : [new Map(unit.pixels)];
    const moveFrames = srcClips && srcClips.move && Array.isArray(srcClips.move.frames)
      ? srcClips.move.frames.map((frame) => new Map(frame))
      : [];
    const clips = {
      idle: {
        fps: srcClips && srcClips.idle ? srcClips.idle.fps : DEFAULT_IDLE_FPS,
        frames: idleFrames,
      },
      move: {
        fps: srcClips && srcClips.move ? srcClips.move.fps : DEFAULT_MOVE_FPS,
        frames: moveFrames,
      },
    };
    return createUnit({
      name: typeof newName === 'string' ? newName : `${unit.name} Copy`,
      type: unit.type,
      base: unit.base,
      baseCustomized: unit.baseCustomized,
      displayWidth: unit.displayWidth,
      angleOffset: unit.angleOffset,
      gridSize: unit.gridSize,
      paint: unit.paint,
      trimPixels: unit.trimPixels instanceof Map ? new Map(unit.trimPixels) : new Map(),
      clips,
    });
  }

  /** Nearest-neighbor remaps a pixel Map from fromSize to toSize without mutating source. */
  function resizePixelsMap(pixels, fromSize, toSize) {
    if (!GRID_SIZES.includes(toSize)) {
      throw new Error(`invalid grid size: ${String(toSize)}`);
    }
    const srcPixels = pixels instanceof Map ? pixels : new Map();
    const oldSize = normalizeGridSize(fromSize);
    if (toSize === oldSize) {
      return new Map(srcPixels);
    }
    const out = new Map();
    for (let dy = 0; dy < toSize; dy++) {
      const sy = Math.floor((dy * oldSize) / toSize);
      for (let dx = 0; dx < toSize; dx++) {
        const sx = Math.floor((dx * oldSize) / toSize);
        const color = srcPixels.get(cellKey(sx, sy));
        if (color !== undefined) {
          out.set(cellKey(dx, dy), color);
        }
      }
    }
    return out;
  }

  /**
   * Nearest-neighbor remaps unit.pixels from unit.gridSize to nextSize.
   * Pure helper: does not mutate unit; returns the new Map.
   */
  function resizeUnitGrid(unit, nextSize) {
    return resizePixelsMap(
      unit && unit.pixels instanceof Map ? unit.pixels : new Map(),
      unit ? unit.gridSize : GRID_SIZE,
      nextSize
    );
  }

  /**
   * Nearest-neighbor remaps every frame in unit.clips (idle & move) plus trimPixels
   * from unit.gridSize to nextSize. Pure helper: returns { pixels, trimPixels, clips }
   * with pixels === clips.idle.frames[0].
   */
  function resizeUnitAllFrames(unit, nextSize) {
    const oldSize = unit ? unit.gridSize : GRID_SIZE;
    const trimPixels = resizePixelsMap(
      unit && unit.trimPixels instanceof Map ? unit.trimPixels : new Map(),
      oldSize,
      nextSize
    );
    const srcClips = unit && unit.clips && typeof unit.clips === 'object' ? unit.clips : null;
    const idleFrames = srcClips && srcClips.idle && Array.isArray(srcClips.idle.frames) && srcClips.idle.frames.length > 0
      ? srcClips.idle.frames.map((frame) => resizePixelsMap(frame, oldSize, nextSize))
      : [resizePixelsMap(unit && unit.pixels instanceof Map ? unit.pixels : new Map(), oldSize, nextSize)];
    const moveFrames = srcClips && srcClips.move && Array.isArray(srcClips.move.frames)
      ? srcClips.move.frames.map((frame) => resizePixelsMap(frame, oldSize, nextSize))
      : [];
    const clips = {
      idle: {
        fps: srcClips && srcClips.idle ? srcClips.idle.fps : DEFAULT_IDLE_FPS,
        frames: idleFrames,
      },
      move: {
        fps: srcClips && srcClips.move ? srcClips.move.fps : DEFAULT_MOVE_FPS,
        frames: moveFrames,
      },
    };
    return {
      pixels: clips.idle.frames[0],
      trimPixels,
      clips,
    };
  }

  function createProject(overrides) {
    const src = overrides && typeof overrides === 'object' ? overrides : {};
    const name = typeof src.name === 'string' ? src.name : 'TankMech Unit Pack';
    const units = Array.isArray(src.units) && src.units.length > 0
      ? src.units.map((u) => createUnit(u))
      : [createUnit()];
    return { name, units };
  }

  /**
   * Sets unit.type to nextType. If the user has not manually chosen a base
   * archetype yet, pre-selects the matching base for infantry/tank/turret and
   * leaves the base unchanged for building/guardian/misc.
   */
  function applyUnitType(unit, nextType) {
    if (!UNIT_TYPES.includes(nextType)) {
      throw new Error(`invalid unit type: ${String(nextType)}`);
    }
    unit.type = nextType;
    if (!unit.baseCustomized && Object.prototype.hasOwnProperty.call(TYPE_TO_DEFAULT_BASE, nextType)) {
      unit.base = TYPE_TO_DEFAULT_BASE[nextType];
    }
    return unit;
  }

  function markBaseCustomized(unit, nextBase) {
    if (!BASE_ARCHETYPES.includes(nextBase)) {
      throw new Error(`invalid base archetype: ${String(nextBase)}`);
    }
    unit.base = nextBase;
    unit.baseCustomized = true;
    return unit;
  }

  function isValidCellCoord(value, gridSize) {
    return Number.isInteger(value) && value >= 0 && value < gridSize;
  }

  function validatePixelsMap(map, gridSize, label) {
    if (!(map instanceof Map)) {
      return `${label} must be a Map`;
    }
    for (const [entry, color] of map) {
      if (typeof entry !== 'string') {
        return `${label} entry key must be a "x,y" string`;
      }
      const parts = entry.split(',');
      if (parts.length !== 2) {
        return `invalid ${label} coordinate "${entry}"`;
      }
      const x = Number(parts[0]);
      const y = Number(parts[1]);
      if (!isValidCellCoord(x, gridSize) || !isValidCellCoord(y, gridSize)) {
        return `${label} out of range (${entry}); expected 0..${gridSize - 1}`;
      }
      if (typeof color !== 'string' || !HEX_COLOR_RE.test(color)) {
        return `invalid ${label} color "${String(color)}" at (${entry}); expected lowercase #rrggbb`;
      }
    }
    return null;
  }

  function validateUnit(unit, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const requireCells = opts.requireCells !== undefined ? Boolean(opts.requireCells) : true;
    if (!unit || typeof unit !== 'object' || Array.isArray(unit)) {
      return 'unit must be an object';
    }
    if (typeof unit.name !== 'string' || unit.name.trim() === '') {
      return 'give the unit a name';
    }
    const id = slugify(unit.name);
    if (!SLUG_RE.test(id)) {
      return 'the name must slug to a usable id';
    }
    if (!UNIT_TYPES.includes(unit.type)) {
      return `invalid unit type "${String(unit.type)}"`;
    }
    if (!BASE_ARCHETYPES.includes(unit.base)) {
      return `invalid archetype "${String(unit.base)}"`;
    }
    if (typeof unit.displayWidth !== 'number' || !Number.isFinite(unit.displayWidth) || unit.displayWidth < 1 || unit.displayWidth > 256) {
      return 'display width must be 1..256';
    }
    if (typeof unit.angleOffset !== 'number' || !Number.isFinite(unit.angleOffset)) {
      return 'art angle offset must be a finite number';
    }
    if (!GRID_SIZES.includes(unit.gridSize)) {
      return `invalid grid size "${String(unit.gridSize)}" (expected ${GRID_SIZES.join(', ')})`;
    }
    if (unit.paint !== undefined && !PAINT_MODES.includes(unit.paint)) {
      return `invalid paint mode "${String(unit.paint)}" (expected ${PAINT_MODES.join(', ')})`;
    }
    if (!(unit.pixels instanceof Map)) {
      return 'unit pixels must be a Map';
    }
    if (requireCells && unit.pixels.size === 0) {
      return 'paint at least one cell before exporting';
    }
    const pixelErr = validatePixelsMap(unit.pixels, unit.gridSize, 'pixel');
    if (pixelErr !== null) return pixelErr;

    if (unit.trimPixels !== undefined) {
      const trimErr = validatePixelsMap(unit.trimPixels, unit.gridSize, 'trim pixel');
      if (trimErr !== null) return trimErr;
    }

    if (unit.clips !== undefined) {
      if (!unit.clips || typeof unit.clips !== 'object' || Array.isArray(unit.clips)) {
        return 'unit clips must be an object';
      }
      for (const clipKey of Object.keys(unit.clips)) {
        if (!CLIP_NAMES.includes(clipKey)) {
          return `invalid clip name "${clipKey}" (expected ${CLIP_NAMES.join(', ')})`;
        }
      }
      for (const clipName of CLIP_NAMES) {
        const clip = unit.clips[clipName];
        if (!clip || typeof clip !== 'object' || Array.isArray(clip)) {
          return `clip "${clipName}" must be an object`;
        }
        if (typeof clip.fps !== 'number' || !Number.isFinite(clip.fps) || clip.fps < MIN_FPS || clip.fps > MAX_FPS) {
          return `clip "${clipName}" fps must be a number in ${MIN_FPS}..${MAX_FPS}`;
        }
        if (!Array.isArray(clip.frames)) {
          return `clip "${clipName}" frames must be an array`;
        }
        const minFrames = clipName === 'idle' ? 1 : 0;
        if (clip.frames.length < minFrames || clip.frames.length > MAX_FRAMES_PER_CLIP) {
          return `clip "${clipName}" must have ${minFrames}..${MAX_FRAMES_PER_CLIP} frames`;
        }
        for (let f = 0; f < clip.frames.length; f++) {
          const frameErr = validatePixelsMap(clip.frames[f], unit.gridSize, `${clipName} frame ${f + 1}`);
          if (frameErr !== null) return frameErr;
        }
      }
    }
    return null;
  }

  function validateProject(project, options) {
    if (!project || typeof project !== 'object' || Array.isArray(project)) {
      return 'project must be an object';
    }
    if (typeof project.name !== 'string' || project.name.trim() === '') {
      return 'give the project a name';
    }
    const projectId = slugify(project.name);
    if (!SLUG_RE.test(projectId)) {
      return 'project name must slug to a usable id';
    }
    if (!Array.isArray(project.units) || project.units.length === 0) {
      return 'project must contain at least one unit';
    }
    if (project.units.length > MAX_UNITS) {
      return `project exceeds maximum of ${MAX_UNITS} units`;
    }
    const seen = new Set();
    let totalFiles = 0;
    for (let i = 0; i < project.units.length; i++) {
      const unit = project.units[i];
      const err = validateUnit(unit, options);
      if (err !== null) {
        return `unit ${i + 1}: ${err}`;
      }
      const id = slugify(unit.name);
      if (seen.has(id)) {
        return `duplicate unit slug "${id}" (rename unit ${i + 1})`;
      }
      seen.add(id);
      totalFiles += countExportedFilesForUnit(unit);
    }
    for (let i = 0; i < project.units.length; i++) {
      const unit = project.units[i];
      if (unit.trimPixels instanceof Map && unit.trimPixels.size > 0) {
        const id = slugify(unit.name);
        const trimKey = `${id}-trim`;
        if (seen.has(trimKey)) {
          return `trim asset key "${trimKey}" collides with another unit slug`;
        }
      }
    }
    if (totalFiles > MAX_EXPORT_FILES) {
      return `project exports ${totalFiles} files; maximum is ${MAX_EXPORT_FILES}`;
    }
    return null;
  }

  function serializeProject(project) {
    if (!project || typeof project !== 'object' || Array.isArray(project)) {
      throw new Error('project must be an object');
    }
    return {
      format: PROJECT_FORMAT,
      version: PROJECT_VERSION,
      name: typeof project.name === 'string' ? project.name : '',
      units: Array.isArray(project.units)
        ? project.units.map((unit) => {
            const out = {
              name: unit.name,
              type: unit.type,
              base: unit.base,
              baseCustomized: Boolean(unit.baseCustomized),
              displayWidth: unit.displayWidth,
              angleOffset: unit.angleOffset,
              gridSize: normalizeGridSize(unit.gridSize),
              paint: PAINT_MODES.includes(unit.paint) ? unit.paint : 'team',
              pixels: [...unit.pixels.entries()].map(([entry, color]) => {
                const [x, y] = parseCellKey(entry);
                return [x, y, color];
              }),
            };
            if (unit.trimPixels instanceof Map && unit.trimPixels.size > 0) {
              out.trimPixels = [...unit.trimPixels.entries()].map(([entry, color]) => {
                const [x, y] = parseCellKey(entry);
                return [x, y, color];
              });
            }
            if (unitHasAnimation(unit)) {
              const serializeFrames = (frames) =>
                frames.map((frame) =>
                  [...frame.entries()].map(([entry, color]) => {
                    const [x, y] = parseCellKey(entry);
                    return [x, y, color];
                  })
                );
              out.clips = {
                idle: {
                  fps: unit.clips.idle.fps,
                  frames: serializeFrames(unit.clips.idle.frames),
                },
                move: {
                  fps: unit.clips.move.fps,
                  frames: serializeFrames(unit.clips.move.frames),
                },
              };
            }
            return out;
          })
        : [],
    };
  }

  function parseRawPixelArray(rawArray, gridSize, label) {
    if (!Array.isArray(rawArray)) {
      throw new Error(`${label} must be an array of [x, y, "#rrggbb"] entries`);
    }
    const map = new Map();
    for (let p = 0; p < rawArray.length; p++) {
      const entry = rawArray[p];
      if (!Array.isArray(entry) || entry.length !== 3) {
        throw new Error(`${label} entry ${p + 1} must be an [x, y, "#rrggbb"] triple`);
      }
      const [x, y, color] = entry;
      if (!isValidCellCoord(x, gridSize) || !isValidCellCoord(y, gridSize)) {
        throw new Error(`${label} [${String(x)}, ${String(y)}] is out of range 0..${gridSize - 1}`);
      }
      const hex = normalizeHexColor(color);
      if (hex === null) {
        throw new Error(`${label} entry ${p + 1} has invalid color "${String(color)}" (expected #rrggbb)`);
      }
      map.set(cellKey(x, y), hex);
    }
    return map;
  }

  function deserializeProject(input) {
    let data = input;
    if (typeof input === 'string') {
      try {
        data = JSON.parse(input);
      } catch (err) {
        throw new Error(`invalid project JSON: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('project file must be a JSON object');
    }
    if (data.format !== PROJECT_FORMAT) {
      throw new Error(`unsupported project format "${String(data.format)}" (expected "${PROJECT_FORMAT}")`);
    }
    if (data.version !== PROJECT_VERSION) {
      throw new Error(`unsupported project version "${String(data.version)}" (expected ${PROJECT_VERSION})`);
    }
    if (typeof data.name !== 'string' || data.name.trim() === '') {
      throw new Error('project name is missing or empty');
    }
    const projectId = slugify(data.name);
    if (!SLUG_RE.test(projectId)) {
      throw new Error('project name must slug to a usable id');
    }
    if (!Array.isArray(data.units) || data.units.length === 0) {
      throw new Error('project must contain at least one unit');
    }
    if (data.units.length > MAX_UNITS) {
      throw new Error(`project has ${data.units.length} units; maximum is ${MAX_UNITS}`);
    }

    const units = [];
    const seenIds = new Set();
    for (let i = 0; i < data.units.length; i++) {
      const raw = data.units[i];
      const label = `unit ${i + 1}`;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error(`${label} must be an object`);
      }
      if (typeof raw.name !== 'string' || raw.name.trim() === '') {
        throw new Error(`${label}: name is missing or empty`);
      }
      const id = slugify(raw.name);
      if (!SLUG_RE.test(id)) {
        throw new Error(`${label}: name must slug to a usable id`);
      }
      if (seenIds.has(id)) {
        throw new Error(`${label}: duplicate unit slug "${id}"`);
      }
      seenIds.add(id);

      if (!UNIT_TYPES.includes(raw.type)) {
        throw new Error(`${label}: invalid unit type "${String(raw.type)}"`);
      }
      if (!BASE_ARCHETYPES.includes(raw.base)) {
        throw new Error(`${label}: invalid base archetype "${String(raw.base)}"`);
      }
      if (raw.baseCustomized !== undefined && typeof raw.baseCustomized !== 'boolean') {
        throw new Error(`${label}: baseCustomized must be a boolean`);
      }
      if (typeof raw.displayWidth !== 'number' || !Number.isFinite(raw.displayWidth) || raw.displayWidth < 1 || raw.displayWidth > 256) {
        throw new Error(`${label}: displayWidth must be a number in 1..256`);
      }
      const angleOffset = raw.angleOffset === undefined ? 0 : raw.angleOffset;
      if (typeof angleOffset !== 'number' || !Number.isFinite(angleOffset)) {
        throw new Error(`${label}: angleOffset must be a finite number`);
      }

      const gridSize = raw.gridSize === undefined ? GRID_SIZE : raw.gridSize;
      if (!GRID_SIZES.includes(gridSize)) {
        throw new Error(`${label}: invalid gridSize "${String(raw.gridSize)}" (expected ${GRID_SIZES.join(', ')})`);
      }

      const paint = raw.paint === undefined ? 'team' : raw.paint;
      if (!PAINT_MODES.includes(paint)) {
        throw new Error(`${label}: invalid paint mode "${String(raw.paint)}" (expected ${PAINT_MODES.join(', ')})`);
      }

      let pixels = new Map();
      if (raw.pixels !== undefined) {
        pixels = parseRawPixelArray(raw.pixels, gridSize, `${label}: pixels`);
      } else if (Array.isArray(raw.cells)) {
        // Legacy v1 compatibility: [[x, y], ...] mapped to default grayscale color
        for (let c = 0; c < raw.cells.length; c++) {
          const pair = raw.cells[c];
          if (!Array.isArray(pair) || pair.length !== 2) {
            throw new Error(`${label}: cell ${c + 1} must be an [x, y] pair`);
          }
          const [x, y] = pair;
          if (!isValidCellCoord(x, gridSize) || !isValidCellCoord(y, gridSize)) {
            throw new Error(`${label}: cell [${String(x)}, ${String(y)}] is out of range 0..${gridSize - 1}`);
          }
          pixels.set(cellKey(x, y), DEFAULT_PIXEL_COLOR);
        }
      } else {
        throw new Error(`${label}: pixels must be an array of [x, y, "#rrggbb"] entries`);
      }

      const trimPixels = raw.trimPixels !== undefined
        ? parseRawPixelArray(raw.trimPixels, gridSize, `${label}: trimPixels`)
        : new Map();

      let clips = createDefaultClips(pixels);
      if (raw.clips !== undefined) {
        if (!raw.clips || typeof raw.clips !== 'object' || Array.isArray(raw.clips)) {
          throw new Error(`${label}: clips must be an object`);
        }
        for (const clipKey of Object.keys(raw.clips)) {
          if (!CLIP_NAMES.includes(clipKey)) {
            throw new Error(`${label}: invalid clip name "${clipKey}" (expected ${CLIP_NAMES.join(', ')})`);
          }
        }
        const parseClip = (clipName, defaultFps, minFrames, fallbackFrames) => {
          const rawClip = raw.clips[clipName];
          if (rawClip === undefined) {
            return { fps: defaultFps, frames: fallbackFrames };
          }
          if (!rawClip || typeof rawClip !== 'object' || Array.isArray(rawClip)) {
            throw new Error(`${label}: clip "${clipName}" must be an object`);
          }
          if (typeof rawClip.fps !== 'number' || !Number.isFinite(rawClip.fps) || rawClip.fps < MIN_FPS || rawClip.fps > MAX_FPS) {
            throw new Error(`${label}: clip "${clipName}" fps must be a number in ${MIN_FPS}..${MAX_FPS}`);
          }
          if (!Array.isArray(rawClip.frames)) {
            throw new Error(`${label}: clip "${clipName}" frames must be an array`);
          }
          if (rawClip.frames.length < minFrames || rawClip.frames.length > MAX_FRAMES_PER_CLIP) {
            throw new Error(`${label}: clip "${clipName}" must have ${minFrames}..${MAX_FRAMES_PER_CLIP} frames`);
          }
          const frames = rawClip.frames.map((rawFrame, idx) =>
            parseRawPixelArray(rawFrame, gridSize, `${label}: ${clipName} frame ${idx + 1}`)
          );
          return { fps: rawClip.fps, frames };
        };
        const idleClip = parseClip('idle', DEFAULT_IDLE_FPS, 1, [pixels]);
        const moveClip = parseClip('move', DEFAULT_MOVE_FPS, 0, []);
        clips = { idle: idleClip, move: moveClip };
        pixels = clips.idle.frames[0];
      }

      units.push({
        name: raw.name,
        type: raw.type,
        base: raw.base,
        baseCustomized: Boolean(raw.baseCustomized),
        displayWidth: raw.displayWidth,
        angleOffset,
        gridSize,
        paint,
        pixels,
        trimPixels,
        clips,
      });
    }

    return { name: data.name, units };
  }

  function buildExportPackage(project, pngByUnitId, trimPngByUnitId, animPngsByUnitId) {
    const problem = validateProject(project, { requireCells: true });
    if (problem !== null) {
      throw new Error(problem);
    }
    if (!pngByUnitId || typeof pngByUnitId !== 'object') {
      throw new Error('pngByUnitId map is required');
    }

    const projectId = slugify(project.name);
    const files = {};
    const unitIds = [];

    for (const unit of project.units) {
      const id = slugify(unit.name);
      const png = pngByUnitId[id];
      if (typeof png !== 'string' || png.length === 0) {
        throw new Error(`missing PNG data URL for unit "${id}"`);
      }
      const voxels = [...unit.pixels.keys()].map((entry) => {
        const [x, y] = parseCellKey(entry);
        return { x, y, z: 0 };
      });
      const angleOffsetRad = (unit.angleOffset * Math.PI) / 180;
      const paint = PAINT_MODES.includes(unit.paint) ? unit.paint : 'team';
      const hasTrim = unit.trimPixels instanceof Map && unit.trimPixels.size > 0;

      files[`content/models/${id}.json`] = {
        schemaVersion: 1,
        id,
        parts: [{ kind: 'voxels', cells: voxels }],
      };
      const assetDef = {
        schemaVersion: 1,
        key: id,
        kind: 'image',
        file: `assets/${id}.png`,
        displayWidth: unit.displayWidth,
        angleOffset: angleOffsetRad,
        model: `content/models/${id}.json`,
        paint,
      };
      if (hasTrim) {
        const trimKey = `${id}-trim`;
        const trimPng = trimPngByUnitId && typeof trimPngByUnitId === 'object' ? trimPngByUnitId[id] : null;
        if (typeof trimPng !== 'string' || trimPng.length === 0) {
          throw new Error(`missing trim PNG data URL for unit "${id}"`);
        }
        assetDef.trim = trimKey;
        files[`content/assets/${trimKey}.json`] = {
          schemaVersion: 1,
          key: trimKey,
          kind: 'image',
          file: `assets/${trimKey}.png`,
          displayWidth: unit.displayWidth,
          angleOffset: angleOffsetRad,
          paint: 'fixed',
        };
        files[`assets/${trimKey}.png`] = trimPng;
      }
      if (unitHasAnimation(unit)) {
        const animations = {};
        const unitAnimPngs = animPngsByUnitId && typeof animPngsByUnitId === 'object'
          ? animPngsByUnitId[id]
          : null;
        for (const clipName of CLIP_NAMES) {
          const clip = unit.clips[clipName];
          const includeClip = clipName === 'idle'
            ? clip.frames.length > 1
            : clip.frames.length > 0;
          if (!includeClip) continue;
          const pngList = unitAnimPngs && typeof unitAnimPngs === 'object'
            ? unitAnimPngs[clipName]
            : null;
          if (!Array.isArray(pngList) || pngList.length !== clip.frames.length) {
            throw new Error(`missing ${clipName} animation PNG data URLs for unit "${id}" (expected ${clip.frames.length})`);
          }
          const framePaths = [];
          for (let f = 0; f < clip.frames.length; f++) {
            const framePng = pngList[f];
            if (typeof framePng !== 'string' || !framePng.startsWith('data:image/')) {
              throw new Error(`missing or invalid ${clipName} frame ${f} PNG data URL for unit "${id}"`);
            }
            const framePath = `assets/${id}-${clipName}-${f}.png`;
            files[framePath] = framePng;
            framePaths.push(framePath);
          }
          animations[clipName] = { frames: framePaths, fps: clip.fps };
        }
        assetDef.animations = animations;
      }
      files[`content/assets/${id}.json`] = assetDef;
      files[`content/units/${id}.json`] = {
        schemaVersion: 1,
        id,
        name: unit.name.trim(),
        type: unit.type,
        base: unit.base,
        asset: id,
      };
      files[`assets/${id}.png`] = png;
      unitIds.push(id);
    }

    const manifest = {
      schemaVersion: 1,
      id: projectId,
      name: project.name.trim(),
      version: '0.1.0',
      author: 'TankMech',
      description: 'Exported from the TankMech Assets Editor.',
      minGameVersion: '0.0.0',
      kind: 'content',
      content: { units: unitIds },
      files: Object.keys(files).map((path) => {
        const value = files[path];
        const size = typeof value === 'string' ? value.length : JSON.stringify(value).length;
        return { path, size };
      }),
    };

    return { manifest, files };
  }

  const api = {
    GRID_SIZE,
    GRID_SIZES,
    DEFAULT_PIXEL_COLOR,
    MAX_UNITS,
    MAX_EXPORT_FILES,
    CLIP_NAMES,
    MAX_FRAMES_PER_CLIP,
    MIN_FPS,
    MAX_FPS,
    PROJECT_FORMAT,
    PROJECT_VERSION,
    PAINT_MODES,
    TEAM_PREVIEW_PALETTE,
    UNIT_TYPES,
    UNIT_TYPE_LABELS,
    BASE_ARCHETYPES,
    BASE_ARCHETYPE_LABELS,
    slugify,
    cellKey,
    parseCellKey,
    normalizeHexColor,
    multiplyHex,
    analyzePaintSaturation,
    createUnit,
    duplicateUnit,
    unitHasAnimation,
    resizePixelsMap,
    resizeUnitGrid,
    resizeUnitAllFrames,
    createProject,
    applyUnitType,
    markBaseCustomized,
    validateUnit,
    validateProject,
    serializeProject,
    deserializeProject,
    buildExportPackage,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) {
    root.TankMechEditor = Object.assign(root.TankMechEditor || {}, { project: api });
  }
})(typeof globalThis === 'object' ? globalThis : this);
