(function expose(root) {
  'use strict';

  const GRID_SIZE = 16;
  const GRID_SIZES = Object.freeze([16, 32, 64]);
  const DEFAULT_PIXEL_COLOR = '#e8eef2';
  const MAX_UNITS = 60;
  const PROJECT_FORMAT = 'tankmech-editor-project';
  const PROJECT_VERSION = 1;
  const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  const HEX_COLOR_RE = /^#[0-9a-f]{6}$/;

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
    const pixels = src.pixels !== undefined
      ? normalizePixels(src.pixels)
      : src.cells !== undefined
        ? normalizePixels(src.cells)
        : new Map();
    return {
      name: typeof src.name === 'string' ? src.name : 'Custom Tank',
      type,
      base,
      baseCustomized: Boolean(src.baseCustomized),
      displayWidth,
      angleOffset,
      gridSize,
      pixels,
    };
  }

  function duplicateUnit(unit, newName) {
    return createUnit({
      name: typeof newName === 'string' ? newName : `${unit.name} Copy`,
      type: unit.type,
      base: unit.base,
      baseCustomized: unit.baseCustomized,
      displayWidth: unit.displayWidth,
      angleOffset: unit.angleOffset,
      gridSize: unit.gridSize,
      pixels: new Map(unit.pixels),
    });
  }

  /**
   * Nearest-neighbor remaps unit.pixels from unit.gridSize to nextSize.
   * Pure helper: does not mutate unit; returns the new Map.
   */
  function resizeUnitGrid(unit, nextSize) {
    if (!GRID_SIZES.includes(nextSize)) {
      throw new Error(`invalid grid size: ${String(nextSize)}`);
    }
    const srcPixels = unit && unit.pixels instanceof Map ? unit.pixels : new Map();
    const oldSize = normalizeGridSize(unit ? unit.gridSize : GRID_SIZE);
    if (nextSize === oldSize) {
      return new Map(srcPixels);
    }
    const out = new Map();
    for (let dy = 0; dy < nextSize; dy++) {
      const sy = Math.floor((dy * oldSize) / nextSize);
      for (let dx = 0; dx < nextSize; dx++) {
        const sx = Math.floor((dx * oldSize) / nextSize);
        const color = srcPixels.get(cellKey(sx, sy));
        if (color !== undefined) {
          out.set(cellKey(dx, dy), color);
        }
      }
    }
    return out;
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
    if (!(unit.pixels instanceof Map)) {
      return 'unit pixels must be a Map';
    }
    if (requireCells && unit.pixels.size === 0) {
      return 'paint at least one cell before exporting';
    }
    for (const [entry, color] of unit.pixels) {
      if (typeof entry !== 'string') {
        return 'pixel entry key must be a "x,y" string';
      }
      const parts = entry.split(',');
      if (parts.length !== 2) {
        return `invalid pixel coordinate "${entry}"`;
      }
      const x = Number(parts[0]);
      const y = Number(parts[1]);
      if (!isValidCellCoord(x, unit.gridSize) || !isValidCellCoord(y, unit.gridSize)) {
        return `pixel out of range (${entry}); expected 0..${unit.gridSize - 1}`;
      }
      if (typeof color !== 'string' || !HEX_COLOR_RE.test(color)) {
        return `invalid pixel color "${String(color)}" at (${entry}); expected lowercase #rrggbb`;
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
        ? project.units.map((unit) => ({
            name: unit.name,
            type: unit.type,
            base: unit.base,
            baseCustomized: Boolean(unit.baseCustomized),
            displayWidth: unit.displayWidth,
            angleOffset: unit.angleOffset,
            gridSize: normalizeGridSize(unit.gridSize),
            pixels: [...unit.pixels.entries()].map(([entry, color]) => {
              const [x, y] = parseCellKey(entry);
              return [x, y, color];
            }),
          }))
        : [],
    };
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

      const pixels = new Map();
      if (raw.pixels !== undefined) {
        if (!Array.isArray(raw.pixels)) {
          throw new Error(`${label}: pixels must be an array of [x, y, "#rrggbb"] entries`);
        }
        for (let p = 0; p < raw.pixels.length; p++) {
          const entry = raw.pixels[p];
          if (!Array.isArray(entry) || entry.length !== 3) {
            throw new Error(`${label}: pixel ${p + 1} must be an [x, y, "#rrggbb"] triple`);
          }
          const [x, y, color] = entry;
          if (!isValidCellCoord(x, gridSize) || !isValidCellCoord(y, gridSize)) {
            throw new Error(`${label}: pixel [${String(x)}, ${String(y)}] is out of range 0..${gridSize - 1}`);
          }
          const hex = normalizeHexColor(color);
          if (hex === null) {
            throw new Error(`${label}: pixel ${p + 1} has invalid color "${String(color)}" (expected #rrggbb)`);
          }
          pixels.set(cellKey(x, y), hex);
        }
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

      units.push({
        name: raw.name,
        type: raw.type,
        base: raw.base,
        baseCustomized: Boolean(raw.baseCustomized),
        displayWidth: raw.displayWidth,
        angleOffset,
        gridSize,
        pixels,
      });
    }

    return { name: data.name, units };
  }

  function buildExportPackage(project, pngByUnitId) {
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

      files[`content/models/${id}.json`] = {
        schemaVersion: 1,
        id,
        parts: [{ kind: 'voxels', cells: voxels }],
      };
      files[`content/assets/${id}.json`] = {
        schemaVersion: 1,
        key: id,
        kind: 'image',
        file: `assets/${id}.png`,
        displayWidth: unit.displayWidth,
        angleOffset: angleOffsetRad,
        model: `content/models/${id}.json`,
      };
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
    PROJECT_FORMAT,
    PROJECT_VERSION,
    UNIT_TYPES,
    UNIT_TYPE_LABELS,
    BASE_ARCHETYPES,
    BASE_ARCHETYPE_LABELS,
    slugify,
    cellKey,
    parseCellKey,
    normalizeHexColor,
    createUnit,
    duplicateUnit,
    resizeUnitGrid,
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
