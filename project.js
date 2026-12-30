(function expose(root) {
  'use strict';

  const GRID_SIZE = 16;
  const GRID_SIZES = Object.freeze([16, 32, 64, 128]);
  const DEFAULT_PIXEL_COLOR = '#e8eef2';
  const MAX_UNITS = 60;
  const MAX_EXPORT_FILES = 256;
  const MAX_EXPORT_BYTES = 8 * 1024 * 1024;
  const SUPERSAMPLE_OPTIONS = Object.freeze([1, 2, 4]);
  const TEAM_SPLIT_MODES = Object.freeze(['off', 'grayscale', 'material']);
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

  const CAMERA_PRESETS = Object.freeze(['top', 'iso', 'orbit']);
  const MAX_SOURCE3D_FILENAME = 128;
  const MAX_SOURCE3D_BASE64 = 6000000;
  const MIN_MODEL_SCALE = 0.1;
  const MAX_MODEL_SCALE = 5;
  const BASE64_CHARS_RE = /^[A-Za-z0-9+/]*={0,2}$/;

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

  function bytesToBase64(bytes) {
    if (!(bytes instanceof Uint8Array)) {
      throw new Error('bytesToBase64 expects a Uint8Array');
    }
    if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
      return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
    }
    const chunkSize = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const end = Math.min(i + chunkSize, bytes.length);
      let chunk = '';
      for (let j = i; j < end; j++) {
        chunk += String.fromCharCode(bytes[j]);
      }
      binary += chunk;
    }
    return btoa(binary);
  }

  function base64ToBytes(str) {
    if (typeof str !== 'string') {
      throw new Error('base64ToBytes expects a string');
    }
    if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
      const buf = Buffer.from(str, 'base64');
      const out = new Uint8Array(buf.length);
      out.set(buf);
      return out;
    }
    const binary = atob(str);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  }

  function createDefaultView3d() {
    return {
      cameraPreset: 'iso',
      cameraPos: null,
      cameraTarget: null,
      cameraZoom: null,
      modelYawDeg: 0,
      modelOffset: [0, 0, 0],
      modelScale: 1,
      clipIndex: 0,
      clipScrub: 0,
      captureFrames: 6,
      supersample: 2,
      alphaThreshold: 128,
      teamSplitMode: 'off',
    };
  }

  function isDefaultView3d(view3d) {
    if (view3d === null || view3d === undefined) return true;
    if (typeof view3d !== 'object' || Array.isArray(view3d)) return false;
    return (
      view3d.cameraPreset === 'iso' &&
      view3d.cameraPos === null &&
      view3d.cameraTarget === null &&
      view3d.cameraZoom === null &&
      view3d.modelYawDeg === 0 &&
      Array.isArray(view3d.modelOffset) &&
      view3d.modelOffset.length === 3 &&
      view3d.modelOffset[0] === 0 &&
      view3d.modelOffset[1] === 0 &&
      view3d.modelOffset[2] === 0 &&
      view3d.modelScale === 1 &&
      view3d.clipIndex === 0 &&
      view3d.clipScrub === 0 &&
      view3d.captureFrames === 6 &&
      view3d.supersample === 2 &&
      view3d.alphaThreshold === 128 &&
      view3d.teamSplitMode === 'off'
    );
  }

  function cloneVec3(vec) {
    return Array.isArray(vec) && vec.length === 3 ? [vec[0], vec[1], vec[2]] : null;
  }

  function cloneSource3d(source3d) {
    if (!source3d || typeof source3d !== 'object') return null;
    return {
      filename: source3d.filename,
      glbBase64: source3d.glbBase64,
    };
  }

  function cloneView3d(view3d) {
    const def = createDefaultView3d();
    if (!view3d || typeof view3d !== 'object' || Array.isArray(view3d)) return def;
    return {
      cameraPreset: view3d.cameraPreset !== undefined ? view3d.cameraPreset : def.cameraPreset,
      cameraPos: view3d.cameraPos !== undefined ? cloneVec3(view3d.cameraPos) : def.cameraPos,
      cameraTarget: view3d.cameraTarget !== undefined ? cloneVec3(view3d.cameraTarget) : def.cameraTarget,
      cameraZoom: view3d.cameraZoom !== undefined ? view3d.cameraZoom : def.cameraZoom,
      modelYawDeg: view3d.modelYawDeg !== undefined ? view3d.modelYawDeg : def.modelYawDeg,
      modelOffset: Array.isArray(view3d.modelOffset) && view3d.modelOffset.length === 3
        ? [view3d.modelOffset[0], view3d.modelOffset[1], view3d.modelOffset[2]]
        : def.modelOffset,
      modelScale: view3d.modelScale !== undefined ? view3d.modelScale : def.modelScale,
      clipIndex: view3d.clipIndex !== undefined ? view3d.clipIndex : def.clipIndex,
      clipScrub: view3d.clipScrub !== undefined ? view3d.clipScrub : def.clipScrub,
      captureFrames: view3d.captureFrames !== undefined ? view3d.captureFrames : def.captureFrames,
      supersample: view3d.supersample !== undefined ? view3d.supersample : def.supersample,
      alphaThreshold: view3d.alphaThreshold !== undefined ? view3d.alphaThreshold : def.alphaThreshold,
      teamSplitMode: view3d.teamSplitMode !== undefined ? view3d.teamSplitMode : def.teamSplitMode,
    };
  }

  function validateSource3d(source3d) {
    if (source3d === undefined || source3d === null) return null;
    if (typeof source3d !== 'object' || Array.isArray(source3d)) {
      return 'source3d must be an object or null';
    }
    if (typeof source3d.filename !== 'string' || source3d.filename.trim().length === 0 || source3d.filename.length > MAX_SOURCE3D_FILENAME) {
      return `source3d.filename must be a string of 1..${MAX_SOURCE3D_FILENAME} characters`;
    }
    if (typeof source3d.glbBase64 !== 'string' || source3d.glbBase64.length === 0) {
      return 'source3d.glbBase64 must be a non-empty base64 string';
    }
    if (source3d.glbBase64.length > MAX_SOURCE3D_BASE64) {
      return `source3d.glbBase64 exceeds maximum length of ${MAX_SOURCE3D_BASE64} characters`;
    }
    if (source3d.glbBase64.length % 4 !== 0 || !BASE64_CHARS_RE.test(source3d.glbBase64)) {
      return 'source3d.glbBase64 is not valid base64';
    }
    return null;
  }

  function isFiniteVec3(val) {
    return (
      Array.isArray(val) &&
      val.length === 3 &&
      typeof val[0] === 'number' && Number.isFinite(val[0]) &&
      typeof val[1] === 'number' && Number.isFinite(val[1]) &&
      typeof val[2] === 'number' && Number.isFinite(val[2])
    );
  }

  function validateView3d(view3d) {
    if (view3d === undefined || view3d === null) return null;
    if (typeof view3d !== 'object' || Array.isArray(view3d)) {
      return 'view3d must be an object';
    }
    if (!CAMERA_PRESETS.includes(view3d.cameraPreset)) {
      return `view3d.cameraPreset must be one of ${CAMERA_PRESETS.join(', ')}`;
    }
    if (view3d.cameraPos !== null && !isFiniteVec3(view3d.cameraPos)) {
      return 'view3d.cameraPos must be null or [x, y, z] finite numbers';
    }
    if (view3d.cameraTarget !== null && !isFiniteVec3(view3d.cameraTarget)) {
      return 'view3d.cameraTarget must be null or [x, y, z] finite numbers';
    }
    if (view3d.cameraZoom !== null && (typeof view3d.cameraZoom !== 'number' || !Number.isFinite(view3d.cameraZoom) || view3d.cameraZoom <= 0)) {
      return 'view3d.cameraZoom must be null or a finite positive number';
    }
    if (typeof view3d.modelYawDeg !== 'number' || !Number.isFinite(view3d.modelYawDeg)) {
      return 'view3d.modelYawDeg must be a finite number';
    }
    if (!isFiniteVec3(view3d.modelOffset)) {
      return 'view3d.modelOffset must be [x, y, z] finite numbers';
    }
    if (typeof view3d.modelScale !== 'number' || !Number.isFinite(view3d.modelScale) || view3d.modelScale < MIN_MODEL_SCALE || view3d.modelScale > MAX_MODEL_SCALE) {
      return `view3d.modelScale must be a finite number in ${MIN_MODEL_SCALE}..${MAX_MODEL_SCALE}`;
    }
    if (!Number.isInteger(view3d.clipIndex) || view3d.clipIndex < 0) {
      return 'view3d.clipIndex must be a non-negative integer';
    }
    if (typeof view3d.clipScrub !== 'number' || !Number.isFinite(view3d.clipScrub) || view3d.clipScrub < 0 || view3d.clipScrub > 1) {
      return 'view3d.clipScrub must be a finite number in 0..1';
    }
    if (!Number.isInteger(view3d.captureFrames) || view3d.captureFrames < 1 || view3d.captureFrames > MAX_FRAMES_PER_CLIP) {
      return `view3d.captureFrames must be an integer in 1..${MAX_FRAMES_PER_CLIP}`;
    }
    if (view3d.supersample !== undefined && !SUPERSAMPLE_OPTIONS.includes(view3d.supersample)) {
      return `view3d.supersample must be one of ${SUPERSAMPLE_OPTIONS.join(', ')}`;
    }
    if (view3d.alphaThreshold !== undefined && (!Number.isInteger(view3d.alphaThreshold) || view3d.alphaThreshold < 1 || view3d.alphaThreshold > 255)) {
      return 'view3d.alphaThreshold must be an integer in 1..255';
    }
    if (view3d.teamSplitMode !== undefined && !TEAM_SPLIT_MODES.includes(view3d.teamSplitMode)) {
      return `view3d.teamSplitMode must be one of ${TEAM_SPLIT_MODES.join(', ')}`;
    }
    return null;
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
      source3d: cloneSource3d(src.source3d),
      view3d: cloneView3d(src.view3d),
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
      source3d: cloneSource3d(unit.source3d),
      view3d: cloneView3d(unit.view3d),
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

    if (unit.source3d !== undefined) {
      const srcErr = validateSource3d(unit.source3d);
      if (srcErr !== null) return srcErr;
    }

    if (unit.view3d !== undefined) {
      const viewErr = validateView3d(unit.view3d);
      if (viewErr !== null) return viewErr;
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
            if (unit.source3d !== null && unit.source3d !== undefined) {
              out.source3d = cloneSource3d(unit.source3d);
            }
            if (unit.view3d !== null && unit.view3d !== undefined && !isDefaultView3d(unit.view3d)) {
              out.view3d = cloneView3d(unit.view3d);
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

      let source3d = null;
      if (raw.source3d !== undefined && raw.source3d !== null) {
        const srcErr = validateSource3d(raw.source3d);
        if (srcErr !== null) {
          throw new Error(`${label}: ${srcErr}`);
        }
        source3d = cloneSource3d(raw.source3d);
      }

      let view3d = createDefaultView3d();
      if (raw.view3d !== undefined && raw.view3d !== null) {
        if (typeof raw.view3d !== 'object' || Array.isArray(raw.view3d)) {
          throw new Error(`${label}: view3d must be an object`);
        }
        const def = createDefaultView3d();
        const candidate = {
          cameraPreset: raw.view3d.cameraPreset !== undefined ? raw.view3d.cameraPreset : def.cameraPreset,
          cameraPos: raw.view3d.cameraPos !== undefined ? raw.view3d.cameraPos : def.cameraPos,
          cameraTarget: raw.view3d.cameraTarget !== undefined ? raw.view3d.cameraTarget : def.cameraTarget,
          cameraZoom: raw.view3d.cameraZoom !== undefined ? raw.view3d.cameraZoom : def.cameraZoom,
          modelYawDeg: raw.view3d.modelYawDeg !== undefined ? raw.view3d.modelYawDeg : def.modelYawDeg,
          modelOffset: raw.view3d.modelOffset !== undefined ? raw.view3d.modelOffset : def.modelOffset,
          modelScale: raw.view3d.modelScale !== undefined ? raw.view3d.modelScale : def.modelScale,
          clipIndex: raw.view3d.clipIndex !== undefined ? raw.view3d.clipIndex : def.clipIndex,
          clipScrub: raw.view3d.clipScrub !== undefined ? raw.view3d.clipScrub : def.clipScrub,
          captureFrames: raw.view3d.captureFrames !== undefined ? raw.view3d.captureFrames : def.captureFrames,
          supersample: raw.view3d.supersample !== undefined ? raw.view3d.supersample : def.supersample,
          alphaThreshold: raw.view3d.alphaThreshold !== undefined ? raw.view3d.alphaThreshold : def.alphaThreshold,
          teamSplitMode: raw.view3d.teamSplitMode !== undefined ? raw.view3d.teamSplitMode : def.teamSplitMode,
        };
        const viewErr = validateView3d(candidate);
        if (viewErr !== null) {
          throw new Error(`${label}: ${viewErr}`);
        }
        view3d = cloneView3d(candidate);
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
        source3d,
        view3d,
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
      let voxels;
      if (unit.gridSize > 64) {
        const seen = new Set();
        voxels = [];
        for (const entry of unit.pixels.keys()) {
          const [x, y] = parseCellKey(entry);
          const vx = Math.floor((x * 64) / unit.gridSize);
          const vy = Math.floor((y * 64) / unit.gridSize);
          const key = `${vx},${vy}`;
          if (seen.has(key)) continue;
          seen.add(key);
          voxels.push({ x: vx, y: vy, z: 0 });
        }
      } else {
        voxels = [...unit.pixels.keys()].map((entry) => {
          const [x, y] = parseCellKey(entry);
          return { x, y, z: 0 };
        });
      }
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

    const manifestFiles = Object.keys(files).map((path) => {
      const value = files[path];
      const size = typeof value === 'string' ? value.length : JSON.stringify(value).length;
      return { path, size };
    });
    const totalBytes = manifestFiles.reduce((sum, entry) => sum + entry.size, 0);
    if (totalBytes > MAX_EXPORT_BYTES) {
      throw new Error(`export package size ${totalBytes} bytes exceeds maximum of ${MAX_EXPORT_BYTES} bytes (8 MiB)`);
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
      files: manifestFiles,
    };

    return { manifest, files };
  }

  const api = {
    GRID_SIZE,
    GRID_SIZES,
    DEFAULT_PIXEL_COLOR,
    MAX_UNITS,
    MAX_EXPORT_FILES,
    MAX_EXPORT_BYTES,
    SUPERSAMPLE_OPTIONS,
    TEAM_SPLIT_MODES,
    CLIP_NAMES,
    MAX_FRAMES_PER_CLIP,
    MIN_FPS,
    MAX_FPS,
    PROJECT_FORMAT,
    PROJECT_VERSION,
    CAMERA_PRESETS,
    MAX_SOURCE3D_FILENAME,
    MAX_SOURCE3D_BASE64,
    MIN_MODEL_SCALE,
    MAX_MODEL_SCALE,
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
    bytesToBase64,
    base64ToBytes,
    createDefaultView3d,
    isDefaultView3d,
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
