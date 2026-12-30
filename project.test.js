const assert = require('node:assert/strict');
const test = require('node:test');
const {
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
  PAINT_MODES,
  TEAM_PREVIEW_PALETTE,
  UNIT_TYPES,
  BASE_ARCHETYPES,
  CAMERA_PRESETS,
  MAX_SOURCE3D_FILENAME,
  MAX_SOURCE3D_BASE64,
  bytesToBase64,
  base64ToBytes,
  createDefaultView3d,
  isDefaultView3d,
  slugify,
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
} = require('./project.js');

test('slugify normalizes names into lowercase kebab-case ids', () => {
  assert.equal(slugify('Custom Tank'), 'custom-tank');
  assert.equal(slugify('  Heavy  Artillery!!  '), 'heavy-artillery');
  assert.equal(slugify('---'), '');
  assert.equal(slugify('---', 'fallback-id'), 'fallback-id');
  assert.equal(slugify('a'.repeat(80)).length, 48);
});

test('createProject and createUnit produce valid defaults', () => {
  const project = createProject();
  assert.equal(project.units.length, 1);
  const unit = project.units[0];
  assert.equal(unit.type, 'tank');
  assert.equal(unit.base, 'tank');
  assert.equal(unit.baseCustomized, false);
  assert.equal(unit.displayWidth, 36);
  assert.equal(unit.angleOffset, 0);
  assert.equal(unit.gridSize, 16);
  assert.ok(unit.pixels instanceof Map);
  assert.equal(unit.pixels.size, 0);
  assert.deepEqual(GRID_SIZES, [16, 32, 64, 128]);
  assert.deepEqual(UNIT_TYPES, ['infantry', 'tank', 'turret', 'building', 'guardian', 'misc']);
  assert.deepEqual(BASE_ARCHETYPES, ['scout', 'infantry', 'tank', 'artillery', 'turret']);
});

test('applyUnitType updates base only when not customized and ignores non-matching types', () => {
  const unit = createUnit({ type: 'tank', base: 'tank' });

  applyUnitType(unit, 'infantry');
  assert.equal(unit.type, 'infantry');
  assert.equal(unit.base, 'infantry');

  applyUnitType(unit, 'turret');
  assert.equal(unit.type, 'turret');
  assert.equal(unit.base, 'turret');

  // building, guardian, misc leave base unchanged
  applyUnitType(unit, 'building');
  assert.equal(unit.type, 'building');
  assert.equal(unit.base, 'turret');

  applyUnitType(unit, 'guardian');
  assert.equal(unit.type, 'guardian');
  assert.equal(unit.base, 'turret');

  applyUnitType(unit, 'misc');
  assert.equal(unit.type, 'misc');
  assert.equal(unit.base, 'turret');

  // Once customized, changing type never overwrites base
  markBaseCustomized(unit, 'artillery');
  assert.equal(unit.base, 'artillery');
  assert.equal(unit.baseCustomized, true);

  applyUnitType(unit, 'infantry');
  assert.equal(unit.type, 'infantry');
  assert.equal(unit.base, 'artillery');
});

test('resizeUnitGrid nearest-neighbor remaps pixels across 16, 32, and 64 without mutating source', () => {
  const unit = createUnit({
    gridSize: 16,
    pixels: new Map([
      ['0,0', '#ffffff'],
      ['1,0', '#46e0b0'],
    ]),
  });

  const up32 = resizeUnitGrid(unit, 32);
  assert.equal(unit.pixels.size, 2); // source untouched
  assert.equal(up32.size, 8);
  assert.equal(up32.get('0,0'), '#ffffff');
  assert.equal(up32.get('1,0'), '#ffffff');
  assert.equal(up32.get('0,1'), '#ffffff');
  assert.equal(up32.get('1,1'), '#ffffff');
  assert.equal(up32.get('2,0'), '#46e0b0');
  assert.equal(up32.get('3,1'), '#46e0b0');

  const back16 = resizeUnitGrid({ gridSize: 32, pixels: up32 }, 16);
  assert.deepEqual([...back16.entries()], [
    ['0,0', '#ffffff'],
    ['1,0', '#46e0b0'],
  ]);

  const up64 = resizeUnitGrid(unit, 64);
  assert.equal(up64.size, 32);
  assert.equal(up64.get('3,3'), '#ffffff');
  assert.equal(up64.get('4,0'), '#46e0b0');

  const same = resizeUnitGrid(unit, 16);
  assert.notEqual(same, unit.pixels);
  assert.deepEqual([...same.entries()], [...unit.pixels.entries()]);

  assert.throws(() => resizeUnitGrid(unit, 24), /invalid grid size/);
});

test('duplicateUnit clones pixels Map and gridSize independently', () => {
  const original = createUnit({
    name: 'Scout',
    gridSize: 32,
    pixels: new Map([['10,12', '#d0d0d0']]),
  });
  const copy = duplicateUnit(original, 'Scout Copy');
  assert.equal(copy.gridSize, 32);
  assert.equal(copy.pixels.get('10,12'), '#d0d0d0');
  copy.pixels.set('11,12', '#ffffff');
  assert.equal(original.pixels.has('11,12'), false);
});

test('serializeProject and deserializeProject round trip pixels and gridSize cleanly', () => {
  const project = createProject({
    name: 'Frontline Pack',
    units: [
      {
        name: 'Light Bot',
        type: 'infantry',
        base: 'infantry',
        baseCustomized: false,
        displayWidth: 20,
        angleOffset: 15,
        gridSize: 16,
        pixels: new Map([
          ['1,2', '#ffffff'],
          ['3,4', '#46e0b0'],
        ]),
      },
      {
        name: 'Outpost Bunker',
        type: 'building',
        base: 'turret',
        baseCustomized: true,
        displayWidth: 64,
        angleOffset: 0,
        gridSize: 64,
        pixels: new Map([['63,0', '#909090']]),
      },
    ],
  });

  const serialized = serializeProject(project);
  assert.equal(serialized.format, PROJECT_FORMAT);
  assert.equal(serialized.version, PROJECT_VERSION);
  assert.equal(serialized.name, 'Frontline Pack');
  assert.equal(serialized.units[0].gridSize, 16);
  assert.deepEqual(serialized.units[0].pixels, [
    [1, 2, '#ffffff'],
    [3, 4, '#46e0b0'],
  ]);
  assert.equal(serialized.units[1].gridSize, 64);

  const hydrated = deserializeProject(JSON.stringify(serialized));
  assert.equal(hydrated.name, 'Frontline Pack');
  assert.equal(hydrated.units.length, 2);
  assert.equal(hydrated.units[0].type, 'infantry');
  assert.equal(hydrated.units[0].angleOffset, 15);
  assert.equal(hydrated.units[0].gridSize, 16);
  assert.ok(hydrated.units[0].pixels instanceof Map);
  assert.deepEqual([...hydrated.units[0].pixels.entries()], [
    ['1,2', '#ffffff'],
    ['3,4', '#46e0b0'],
  ]);
  assert.equal(hydrated.units[1].baseCustomized, true);
  assert.equal(hydrated.units[1].base, 'turret');
  assert.equal(hydrated.units[1].gridSize, 64);
  assert.equal(hydrated.units[1].pixels.get('63,0'), '#909090');
});

test('deserializeProject supports legacy v1 cells format mapped to DEFAULT_PIXEL_COLOR', () => {
  const legacy = {
    format: PROJECT_FORMAT,
    version: 1,
    name: 'Legacy Pack',
    units: [
      {
        name: 'Old Tank',
        type: 'tank',
        base: 'tank',
        baseCustomized: false,
        displayWidth: 36,
        angleOffset: 0,
        cells: [
          [2, 3],
          [4, 5],
        ],
      },
    ],
  };

  const hydrated = deserializeProject(legacy);
  assert.equal(hydrated.units[0].gridSize, 16);
  assert.ok(hydrated.units[0].pixels instanceof Map);
  assert.equal(hydrated.units[0].pixels.get('2,3'), DEFAULT_PIXEL_COLOR);
  assert.equal(hydrated.units[0].pixels.get('4,5'), DEFAULT_PIXEL_COLOR);
});

test('validateUnit and deserializeProject reject malformed colors, grid sizes, or out-of-range coordinates', () => {
  const valid = createUnit({
    name: 'Alpha',
    gridSize: 16,
    pixels: new Map([['0,0', '#d0d0d0']]),
  });
  assert.equal(validateUnit(valid), null);
  assert.match(validateUnit({ ...valid, gridSize: 24 }), /invalid grid size/);
  assert.match(validateUnit({ ...valid, pixels: new Map([['16,0', '#d0d0d0']]) }), /out of range/);
  assert.match(validateUnit({ ...valid, pixels: new Map([['0,0', '#D0D0D0']]) }), /invalid pixel color/);
  assert.match(validateUnit({ ...valid, pixels: new Map([['0,0', 'red']]) }), /invalid pixel color/);

  const base = {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    name: 'Valid Pack',
    units: [
      {
        name: 'Alpha',
        type: 'tank',
        base: 'tank',
        baseCustomized: false,
        displayWidth: 36,
        angleOffset: 0,
        gridSize: 16,
        pixels: [[0, 0, '#FFFFFF']], // uppercase normalized to lowercase on deserialize
      },
    ],
  };

  const normalized = deserializeProject(base);
  assert.equal(normalized.units[0].pixels.get('0,0'), '#ffffff');

  assert.throws(
    () => deserializeProject({ ...base, format: 'other-format' }),
    /unsupported project format/
  );
  assert.throws(
    () => deserializeProject({ ...base, version: 2 }),
    /unsupported project version/
  );
  assert.throws(
    () => deserializeProject({ ...base, name: '   ' }),
    /project name/
  );
  assert.throws(
    () => deserializeProject({ ...base, units: [] }),
    /at least one unit/
  );
  assert.throws(
    () =>
      deserializeProject({
        ...base,
        units: Array.from({ length: MAX_UNITS + 1 }, (_, i) => ({
          ...base.units[0],
          name: `Unit ${i + 1}`,
        })),
      }),
    new RegExp(`maximum is ${MAX_UNITS}`)
  );
  assert.throws(
    () =>
      deserializeProject({
        ...base,
        units: [{ ...base.units[0], type: 'spaceship' }],
      }),
    /invalid unit type/
  );
  assert.throws(
    () =>
      deserializeProject({
        ...base,
        units: [{ ...base.units[0], base: 'mech' }],
      }),
    /invalid base archetype/
  );
  assert.throws(
    () =>
      deserializeProject({
        ...base,
        units: [{ ...base.units[0], gridSize: 48 }],
      }),
    /invalid gridSize/
  );
  assert.throws(
    () =>
      deserializeProject({
        ...base,
        units: [{ ...base.units[0], pixels: [[16, 0, '#ffffff']] }],
      }),
    /out of range/
  );
  assert.throws(
    () =>
      deserializeProject({
        ...base,
        units: [{ ...base.units[0], pixels: [[-1, 5, '#ffffff']] }],
      }),
    /out of range/
  );
  assert.throws(
    () =>
      deserializeProject({
        ...base,
        units: [{ ...base.units[0], pixels: [[0, 0, 'not-a-hex']] }],
      }),
    /invalid color/
  );
});

test('buildExportPackage builds multi-unit content package and rejects duplicate unit slugs', () => {
  const project = createProject({
    name: 'Skirmish Pack',
    units: [
      {
        name: 'Scout Buggy',
        type: 'tank',
        base: 'scout',
        baseCustomized: true,
        displayWidth: 32,
        angleOffset: 90,
        gridSize: 32,
        pixels: new Map([
          ['2,3', '#ffffff'],
          ['4,5', '#46e0b0'],
        ]),
      },
      {
        name: 'Guard Tower',
        type: 'turret',
        base: 'turret',
        baseCustomized: false,
        displayWidth: 40,
        angleOffset: 0,
        gridSize: 16,
        pixels: new Map([['8,8', '#909090']]),
      },
    ],
  });

  const pngByUnitId = {
    'scout-buggy': 'data:image/png;base64,AAA=',
    'guard-tower': 'data:image/png;base64,BBB=',
  };

  const { manifest, files } = buildExportPackage(project, pngByUnitId);
  assert.equal(manifest.id, 'skirmish-pack');
  assert.equal(manifest.kind, 'content');
  assert.deepEqual(manifest.content.units, ['scout-buggy', 'guard-tower']);
  assert.equal(manifest.files.length, 8);

  for (const id of ['scout-buggy', 'guard-tower']) {
    assert.ok(files[`content/models/${id}.json`]);
    assert.ok(files[`content/assets/${id}.json`]);
    assert.ok(files[`content/units/${id}.json`]);
    assert.equal(files[`assets/${id}.png`], pngByUnitId[id]);
  }

  assert.deepEqual(files['content/models/scout-buggy.json'].parts[0].cells, [
    { x: 2, y: 3, z: 0 },
    { x: 4, y: 5, z: 0 },
  ]);
  assert.equal(files['content/units/scout-buggy.json'].type, 'tank');
  assert.equal(files['content/units/scout-buggy.json'].base, 'scout');
  assert.equal(files['content/units/guard-tower.json'].type, 'turret');
  assert.equal(files['content/units/guard-tower.json'].base, 'turret');
  assert.ok(Math.abs(files['content/assets/scout-buggy.json'].angleOffset - Math.PI / 2) < 1e-12);

  // Duplicate slug rejection
  const dupProject = createProject({
    name: 'Dup Pack',
    units: [
      { name: 'Iron Tank', type: 'tank', base: 'tank', pixels: new Map([['1,1', '#ffffff']]) },
      { name: 'iron-tank', type: 'tank', base: 'tank', pixels: new Map([['2,2', '#ffffff']]) },
    ],
  });
  assert.throws(
    () => buildExportPackage(dupProject, { 'iron-tank': 'data:image/png;base64,CCC=' }),
    /duplicate unit slug/
  );
});

test('multiplyHex and TEAM_PREVIEW_PALETTE match Phaser MULTIPLY tint math', () => {
  assert.deepEqual(PAINT_MODES, ['team', 'fixed']);
  assert.equal(TEAM_PREVIEW_PALETTE.length, 9);
  assert.equal(TEAM_PREVIEW_PALETTE[0].id, 'raw');
  assert.equal(TEAM_PREVIEW_PALETTE[0].hex, null);
  assert.equal(TEAM_PREVIEW_PALETTE[2].hex, '#4f9d69');

  assert.equal(multiplyHex('#ffffff', '#4f9d69'), '#4f9d69');
  assert.equal(multiplyHex('#000000', '#4f9d69'), '#000000');
  assert.equal(multiplyHex('#808080', '#ff0000'), '#800000');
  assert.equal(multiplyHex('#aabbcc', null), '#aabbcc');
  assert.equal(multiplyHex('invalid', '#4f9d69'), null);
});

test('analyzePaintSaturation detects colored body art without flagging grayscale', () => {
  const empty = analyzePaintSaturation(new Map());
  assert.equal(empty.total, 0);
  assert.equal(empty.saturated, 0);
  assert.equal(empty.ratio, 0);
  assert.equal(empty.isSaturated, false);

  // Pure grayscale + slight neutral warmth (spread <= 28)
  const gray = new Map([
    ['0,0', '#ffffff'],
    ['1,0', '#909090'],
    ['2,0', '#202020'],
    ['3,0', '#e6edf2'], // spread = 12 <= 28
  ]);
  const grayRes = analyzePaintSaturation(gray);
  assert.equal(grayRes.total, 4);
  assert.equal(grayRes.saturated, 0);
  assert.equal(grayRes.isSaturated, false);

  // Saturated pixels above 10% threshold
  const colored = new Map([
    ['0,0', '#ffffff'],
    ['1,0', '#d0d0d0'],
    ['2,0', '#46e0b0'],
  ]);
  const coloredRes = analyzePaintSaturation(colored);
  assert.equal(coloredRes.total, 3);
  assert.equal(coloredRes.saturated, 1);
  assert.equal(coloredRes.isSaturated, true);
});

test('paint mode and trimPixels round trip through serialize/deserialize and default cleanly for legacy v1', () => {
  const project = createProject({
    name: 'Trim Pack',
    units: [
      {
        name: 'Scout',
        type: 'tank',
        base: 'scout',
        gridSize: 16,
        paint: 'fixed',
        pixels: new Map([['1,1', '#d0d0d0']]),
        trimPixels: new Map([['2,2', '#45c3b8']]),
      },
      {
        name: 'Trooper',
        type: 'infantry',
        base: 'infantry',
        gridSize: 16,
        paint: 'team',
        pixels: new Map([['3,3', '#ffffff']]),
      },
    ],
  });

  const serialized = serializeProject(project);
  assert.equal(serialized.units[0].paint, 'fixed');
  assert.deepEqual(serialized.units[0].trimPixels, [[2, 2, '#45c3b8']]);
  assert.equal(serialized.units[1].paint, 'team');
  assert.equal(serialized.units[1].trimPixels, undefined);

  const hydrated = deserializeProject(JSON.stringify(serialized));
  assert.equal(hydrated.units[0].paint, 'fixed');
  assert.equal(hydrated.units[0].trimPixels.get('2,2'), '#45c3b8');
  assert.equal(hydrated.units[1].paint, 'team');
  assert.equal(hydrated.units[1].trimPixels.size, 0);

  // Legacy v1 without paint / trimPixels defaults to team + empty Map
  const legacy = {
    format: PROJECT_FORMAT,
    version: 1,
    name: 'Legacy No Paint',
    units: [
      {
        name: 'Old Bot',
        type: 'infantry',
        base: 'infantry',
        displayWidth: 24,
        angleOffset: 0,
        pixels: [[0, 0, '#ffffff']],
      },
    ],
  };
  const fromLegacy = deserializeProject(legacy);
  assert.equal(fromLegacy.units[0].paint, 'team');
  assert.ok(fromLegacy.units[0].trimPixels instanceof Map);
  assert.equal(fromLegacy.units[0].trimPixels.size, 0);

  // Invalid paint / out-of-range trimPixel rejected
  assert.match(validateUnit({ ...hydrated.units[0], paint: 'rainbow' }), /invalid paint mode/);
  assert.match(
    validateUnit({ ...hydrated.units[0], trimPixels: new Map([['16,0', '#45c3b8']]) }),
    /trim pixel out of range/
  );
  assert.throws(
    () =>
      deserializeProject({
        ...legacy,
        units: [{ ...legacy.units[0], paint: 'gloss' }],
      }),
    /invalid paint mode/
  );

  // resizePixelsMap helper works on trim layer independently
  const resizedTrim = resizePixelsMap(hydrated.units[0].trimPixels, 16, 32);
  assert.equal(resizedTrim.size, 4);
  assert.equal(resizedTrim.get('4,4'), '#45c3b8');
  assert.equal(resizedTrim.get('5,5'), '#45c3b8');
});

test('buildExportPackage emits paint, optional <id>-trim asset + PNG, and rejects key collisions', () => {
  const project = createProject({
    name: 'Painted Pack',
    units: [
      {
        name: 'Heavy Tank',
        type: 'tank',
        base: 'tank',
        displayWidth: 40,
        angleOffset: 90,
        gridSize: 16,
        paint: 'team',
        pixels: new Map([['1,1', '#d0d0d0']]),
        trimPixels: new Map([['4,4', '#45c3b8']]),
      },
      {
        name: 'Fixed Turret',
        type: 'turret',
        base: 'turret',
        displayWidth: 32,
        angleOffset: 0,
        gridSize: 16,
        paint: 'fixed',
        pixels: new Map([['2,2', '#d04a4a']]),
      },
    ],
  });

  const pngByUnitId = {
    'heavy-tank': 'data:image/png;base64,BODY1=',
    'fixed-turret': 'data:image/png;base64,BODY2=',
  };
  const trimPngByUnitId = {
    'heavy-tank': 'data:image/png;base64,TRIM1=',
  };

  const { manifest, files } = buildExportPackage(project, pngByUnitId, trimPngByUnitId);
  assert.equal(manifest.files.length, 10); // 4 + 2 (trim) + 4
  assert.equal(files['content/assets/heavy-tank.json'].paint, 'team');
  assert.equal(files['content/assets/heavy-tank.json'].trim, 'heavy-tank-trim');
  assert.deepEqual(files['content/assets/heavy-tank-trim.json'], {
    schemaVersion: 1,
    key: 'heavy-tank-trim',
    kind: 'image',
    file: 'assets/heavy-tank-trim.png',
    displayWidth: 40,
    angleOffset: Math.PI / 2,
    paint: 'fixed',
  });
  assert.equal(files['assets/heavy-tank-trim.png'], 'data:image/png;base64,TRIM1=');

  assert.equal(files['content/assets/fixed-turret.json'].paint, 'fixed');
  assert.equal(files['content/assets/fixed-turret.json'].trim, undefined);

  // Missing trim PNG throws
  assert.throws(
    () => buildExportPackage(project, pngByUnitId, {}),
    /missing trim PNG/
  );

  // <id>-trim collision with another unit's slug rejected
  const collision = createProject({
    name: 'Collision Pack',
    units: [
      {
        name: 'Viper',
        type: 'tank',
        base: 'tank',
        pixels: new Map([['1,1', '#ffffff']]),
        trimPixels: new Map([['2,2', '#45c3b8']]),
      },
      {
        name: 'Viper Trim',
        type: 'misc',
        base: 'tank',
        pixels: new Map([['3,3', '#ffffff']]),
      },
    ],
  });
  assert.match(validateProject(collision, { requireCells: true }), /collides with another unit slug/);
});

test('multi-frame clips defaults, unitHasAnimation, duplicateUnit, and resizeUnitAllFrames', () => {
  assert.deepEqual(CLIP_NAMES, ['idle', 'move']);
  assert.equal(MAX_FRAMES_PER_CLIP, 24);
  assert.equal(MIN_FPS, 1);
  assert.equal(MAX_FPS, 30);

  const single = createUnit({
    name: 'Static',
    gridSize: 16,
    pixels: new Map([['1,1', '#ffffff']]),
  });
  assert.equal(single.pixels, single.clips.idle.frames[0]);
  assert.equal(single.clips.idle.fps, 6);
  assert.equal(single.clips.idle.frames.length, 1);
  assert.equal(single.clips.move.fps, 8);
  assert.equal(single.clips.move.frames.length, 0);
  assert.equal(unitHasAnimation(single), false);

  const animated = createUnit({
    name: 'Tread Tank',
    gridSize: 16,
    trimPixels: new Map([['0,1', '#45c3b8']]),
    clips: {
      idle: {
        fps: 5,
        frames: [
          new Map([['0,0', '#ffffff']]),
          new Map([['1,0', '#d0d0d0']]),
        ],
      },
      move: {
        fps: 10,
        frames: [
          new Map([['2,0', '#909090']]),
        ],
      },
    },
  });
  assert.equal(animated.pixels, animated.clips.idle.frames[0]);
  assert.equal(unitHasAnimation(animated), true);

  const copy = duplicateUnit(animated, 'Tread Tank Copy');
  assert.equal(copy.pixels, copy.clips.idle.frames[0]);
  assert.equal(copy.clips.idle.fps, 5);
  assert.equal(copy.clips.idle.frames.length, 2);
  assert.equal(copy.clips.move.fps, 10);
  assert.equal(copy.clips.move.frames.length, 1);
  copy.clips.idle.frames[1].set('3,3', '#46e0b0');
  assert.equal(animated.clips.idle.frames[1].has('3,3'), false);

  const resized = resizeUnitAllFrames(animated, 32);
  assert.equal(resized.pixels, resized.clips.idle.frames[0]);
  assert.equal(resized.clips.idle.fps, 5);
  assert.equal(resized.clips.move.fps, 10);
  assert.equal(resized.clips.idle.frames[0].size, 4);
  assert.equal(resized.clips.idle.frames[1].size, 4);
  assert.equal(resized.clips.move.frames[0].size, 4);
  assert.equal(resized.trimPixels.size, 4);
  assert.equal(resized.clips.idle.frames[0].get('1,1'), '#ffffff');
  assert.equal(resized.clips.move.frames[0].get('4,0'), '#909090');
  assert.equal(animated.clips.idle.frames[0].size, 1); // source untouched
});

test('multi-frame clips serialize/deserialize round trip and legacy project without clips defaults cleanly', () => {
  const project = createProject({
    name: 'Anim Pack',
    units: [
      {
        name: 'Walker',
        type: 'infantry',
        base: 'infantry',
        gridSize: 16,
        clips: {
          idle: {
            fps: 4,
            frames: [
              new Map([['1,1', '#ffffff']]),
              new Map([['1,2', '#d0d0d0']]),
            ],
          },
          move: {
            fps: 12,
            frames: [
              new Map([['2,1', '#909090']]),
              new Map([]), // empty intermediate frame allowed
              new Map([['2,2', '#505050']]),
            ],
          },
        },
      },
      {
        name: 'Crate',
        type: 'misc',
        base: 'tank',
        gridSize: 16,
        pixels: new Map([['4,4', '#d0d0d0']]),
      },
    ],
  });

  const serialized = serializeProject(project);
  assert.ok(serialized.units[0].clips);
  assert.equal(serialized.units[0].clips.idle.fps, 4);
  assert.equal(serialized.units[0].clips.idle.frames.length, 2);
  assert.equal(serialized.units[0].clips.move.fps, 12);
  assert.equal(serialized.units[0].clips.move.frames.length, 3);
  assert.equal(serialized.units[1].clips, undefined);

  const hydrated = deserializeProject(JSON.stringify(serialized));
  assert.equal(hydrated.units[0].pixels, hydrated.units[0].clips.idle.frames[0]);
  assert.equal(hydrated.units[0].clips.idle.fps, 4);
  assert.equal(hydrated.units[0].clips.idle.frames.length, 2);
  assert.equal(hydrated.units[0].clips.idle.frames[1].get('1,2'), '#d0d0d0');
  assert.equal(hydrated.units[0].clips.move.fps, 12);
  assert.equal(hydrated.units[0].clips.move.frames.length, 3);
  assert.equal(hydrated.units[0].clips.move.frames[1].size, 0);
  assert.equal(hydrated.units[1].pixels, hydrated.units[1].clips.idle.frames[0]);
  assert.equal(hydrated.units[1].clips.idle.frames.length, 1);
  assert.equal(hydrated.units[1].clips.move.frames.length, 0);

  // Legacy project without clips defaults cleanly
  const legacy = {
    format: PROJECT_FORMAT,
    version: 1,
    name: 'Legacy No Clips',
    units: [
      {
        name: 'Old Tank',
        type: 'tank',
        base: 'tank',
        displayWidth: 36,
        angleOffset: 0,
        pixels: [[0, 0, '#ffffff']],
      },
    ],
  };
  const fromLegacy = deserializeProject(legacy);
  assert.equal(fromLegacy.units[0].pixels, fromLegacy.units[0].clips.idle.frames[0]);
  assert.equal(fromLegacy.units[0].clips.idle.fps, 6);
  assert.equal(fromLegacy.units[0].clips.move.fps, 8);
  assert.equal(fromLegacy.units[0].clips.move.frames.length, 0);
});

test('buildExportPackage emits animations, omits for single-frame, and rejects bad fps, >24 frames, missing PNGs, and >256 files', () => {
  const project = createProject({
    name: 'Export Anim Pack',
    units: [
      {
        name: 'Single Frame',
        type: 'tank',
        base: 'tank',
        gridSize: 16,
        pixels: new Map([['1,1', '#ffffff']]),
      },
      {
        name: 'Animated Tank',
        type: 'tank',
        base: 'tank',
        gridSize: 16,
        clips: {
          idle: {
            fps: 6,
            frames: [
              new Map([['1,1', '#ffffff']]),
              new Map([['1,2', '#d0d0d0']]),
            ],
          },
          move: {
            fps: 8,
            frames: [
              new Map([['2,1', '#909090']]),
              new Map([['2,2', '#505050']]),
            ],
          },
        },
      },
      {
        name: 'Move Only',
        type: 'infantry',
        base: 'infantry',
        gridSize: 16,
        clips: {
          idle: { fps: 6, frames: [new Map([['0,0', '#ffffff']])] },
          move: { fps: 10, frames: [new Map([['0,1', '#d0d0d0']])] },
        },
      },
    ],
  });

  const pngByUnitId = {
    'single-frame': 'data:image/png;base64,S0=',
    'animated-tank': 'data:image/png;base64,A0=',
    'move-only': 'data:image/png;base64,M0=',
  };
  const animPngsByUnitId = {
    'animated-tank': {
      idle: ['data:image/png;base64,AI0=', 'data:image/png;base64,AI1='],
      move: ['data:image/png;base64,AM0=', 'data:image/png;base64,AM1='],
    },
    'move-only': {
      move: ['data:image/png;base64,MM0='],
    },
  };

  const { manifest, files } = buildExportPackage(project, pngByUnitId, {}, animPngsByUnitId);
  assert.equal(manifest.files.length, 4 + (4 + 4) + (4 + 1)); // 17 files

  assert.equal(files['content/assets/single-frame.json'].animations, undefined);
  assert.deepEqual(files['content/assets/animated-tank.json'].animations, {
    idle: {
      frames: ['assets/animated-tank-idle-0.png', 'assets/animated-tank-idle-1.png'],
      fps: 6,
    },
    move: {
      frames: ['assets/animated-tank-move-0.png', 'assets/animated-tank-move-1.png'],
      fps: 8,
    },
  });
  assert.equal(files['assets/animated-tank-idle-0.png'], 'data:image/png;base64,AI0=');
  assert.equal(files['assets/animated-tank-move-1.png'], 'data:image/png;base64,AM1=');

  // Move-only unit omits single-frame idle clip from animations
  assert.deepEqual(files['content/assets/move-only.json'].animations, {
    move: {
      frames: ['assets/move-only-move-0.png'],
      fps: 10,
    },
  });

  // Missing animation PNGs throw
  assert.throws(
    () => buildExportPackage(project, pngByUnitId, {}, {}),
    /missing idle animation PNG/
  );

  // Bad fps rejected in validateUnit and deserializeProject
  const badFpsUnit = createUnit({
    name: 'Bad Fps',
    gridSize: 16,
    pixels: new Map([['0,0', '#ffffff']]),
  });
  badFpsUnit.clips.idle.fps = 31;
  assert.match(validateUnit(badFpsUnit), /fps must be a number in 1\.\.30/);
  badFpsUnit.clips.idle.fps = 0;
  assert.match(validateUnit(badFpsUnit), /fps must be a number in 1\.\.30/);

  assert.throws(
    () =>
      deserializeProject({
        format: PROJECT_FORMAT,
        version: 1,
        name: 'Bad Fps Pack',
        units: [
          {
            name: 'Bad',
            type: 'tank',
            base: 'tank',
            displayWidth: 36,
            angleOffset: 0,
            pixels: [[0, 0, '#ffffff']],
            clips: { idle: { fps: 60, frames: [[[0, 0, '#ffffff']]] } },
          },
        ],
      }),
    /fps must be a number in 1\.\.30/
  );

  // >24 frames rejected
  const tooMany = createUnit({
    name: 'Too Many',
    gridSize: 16,
    pixels: new Map([['0,0', '#ffffff']]),
  });
  tooMany.clips.move.frames = Array.from({ length: 25 }, () => new Map([['0,0', '#ffffff']]));
  assert.match(validateUnit(tooMany), /0\.\.24 frames/);

  // >256 total files rejected (6 units * (4 base + 24 idle + 24 move) = 312 > 256)
  const hugeProject = createProject({
    name: 'Huge Pack',
    units: Array.from({ length: 6 }, (_, i) => ({
      name: `Unit ${i + 1}`,
      type: 'tank',
      base: 'tank',
      gridSize: 16,
      clips: {
        idle: { fps: 6, frames: Array.from({ length: 24 }, () => new Map([['0,0', '#ffffff']])) },
        move: { fps: 8, frames: Array.from({ length: 24 }, () => new Map([['0,0', '#ffffff']])) },
      },
    })),
  });
  assert.match(
    validateProject(hugeProject, { requireCells: true }),
    new RegExp(`maximum is ${MAX_EXPORT_FILES}`)
  );
});

test('bytesToBase64 and base64ToBytes round-trip binary data including multi-KB buffers', () => {
  const small = new Uint8Array([0, 1, 2, 127, 128, 254, 255]);
  const smallB64 = bytesToBase64(small);
  assert.deepEqual(base64ToBytes(smallB64), small);

  // 100 KB pseudo-random binary payload (exceeds JS call-stack limit if spread into fromCharCode)
  const large = new Uint8Array(100 * 1024);
  for (let i = 0; i < large.length; i++) {
    large[i] = (i * 73 + 19) & 0xff;
  }
  const largeB64 = bytesToBase64(large);
  const decoded = base64ToBytes(largeB64);
  assert.equal(decoded.length, large.length);
  assert.equal(decoded.byteOffset, 0);
  assert.deepEqual(decoded, large);

  assert.throws(() => bytesToBase64('not-bytes'), /Uint8Array/);
  assert.throws(() => base64ToBytes(123), /string/);
});

test('source3d and view3d defaults, serialization omission, round-trip, and legacy compat', () => {
  assert.deepEqual(CAMERA_PRESETS, ['top', 'iso', 'orbit']);
  const defView = createDefaultView3d();
  assert.equal(isDefaultView3d(defView), true);
  assert.equal(isDefaultView3d(null), true);
  assert.equal(isDefaultView3d({ ...defView, cameraPreset: 'top' }), false);
  assert.equal(isDefaultView3d({ ...defView, modelOffset: [0, 0.5, 0] }), false);
  assert.equal(isDefaultView3d({ ...defView, modelScale: 1.5 }), false);

  const glbBytes = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 0x02, 0x00, 0x00, 0x00]);
  const glbBase64 = bytesToBase64(glbBytes);

  const project = createProject({
    name: '3D Pack',
    units: [
      {
        name: 'Default Tank',
        type: 'tank',
        base: 'tank',
        gridSize: 16,
        pixels: new Map([['1,1', '#ffffff']]),
      },
      {
        name: 'GLB Tank',
        type: 'tank',
        base: 'tank',
        gridSize: 16,
        pixels: new Map([['2,2', '#d0d0d0']]),
        source3d: { filename: 'tank.glb', glbBase64 },
        view3d: {
          cameraPreset: 'orbit',
          cameraPos: [3.1, 2.2, 4.3],
          cameraTarget: [0, 0.5, 0.1],
          cameraZoom: 1.25,
          modelYawDeg: 90,
          modelOffset: [0.1, -0.2, 0.3],
          modelScale: 1.5,
          clipIndex: 2,
          clipScrub: 0.45,
          captureFrames: 12,
          supersample: 4,
          alphaThreshold: 96,
          teamSplitMode: 'material',
        },
      },
    ],
  });

  const serialized = serializeProject(project);
  // Default unit omits source3d and view3d completely
  assert.equal(serialized.units[0].source3d, undefined);
  assert.equal(serialized.units[0].view3d, undefined);

  // Configured unit persists both
  assert.deepEqual(serialized.units[1].source3d, { filename: 'tank.glb', glbBase64 });
  assert.deepEqual(serialized.units[1].view3d, {
    cameraPreset: 'orbit',
    cameraPos: [3.1, 2.2, 4.3],
    cameraTarget: [0, 0.5, 0.1],
    cameraZoom: 1.25,
    modelYawDeg: 90,
    modelOffset: [0.1, -0.2, 0.3],
    modelScale: 1.5,
    clipIndex: 2,
    clipScrub: 0.45,
    captureFrames: 12,
    supersample: 4,
    alphaThreshold: 96,
    teamSplitMode: 'material',
  });

  const hydrated = deserializeProject(JSON.stringify(serialized));
  assert.equal(hydrated.units[0].source3d, null);
  assert.equal(isDefaultView3d(hydrated.units[0].view3d), true);
  assert.deepEqual(hydrated.units[1].source3d, { filename: 'tank.glb', glbBase64 });
  assert.deepEqual(hydrated.units[1].view3d, serialized.units[1].view3d);

  // Legacy v1 without source3d/view3d deserializes cleanly with defaults
  const legacy = {
    format: PROJECT_FORMAT,
    version: 1,
    name: 'Legacy No 3D',
    units: [
      {
        name: 'Old Bot',
        type: 'infantry',
        base: 'infantry',
        displayWidth: 24,
        angleOffset: 0,
        pixels: [[0, 0, '#ffffff']],
      },
    ],
  };
  const fromLegacy = deserializeProject(legacy);
  assert.equal(fromLegacy.units[0].source3d, null);
  assert.equal(isDefaultView3d(fromLegacy.units[0].view3d), true);
});

test('validateUnit and deserializeProject reject malformed source3d and view3d', () => {
  const valid = createUnit({
    name: 'Alpha',
    gridSize: 16,
    pixels: new Map([['0,0', '#ffffff']]),
  });

  // source3d validation
  assert.match(validateUnit({ ...valid, source3d: 'bad' }), /source3d must be an object/);
  assert.match(validateUnit({ ...valid, source3d: { filename: '', glbBase64: 'AAAA' } }), /filename/);
  assert.match(
    validateUnit({ ...valid, source3d: { filename: 'a'.repeat(MAX_SOURCE3D_FILENAME + 1), glbBase64: 'AAAA' } }),
    /filename/
  );
  assert.match(validateUnit({ ...valid, source3d: { filename: 'a.glb', glbBase64: '' } }), /non-empty base64/);
  assert.match(validateUnit({ ...valid, source3d: { filename: 'a.glb', glbBase64: 'not!valid' } }), /not valid base64/);
  assert.match(
    validateUnit({ ...valid, source3d: { filename: 'a.glb', glbBase64: 'A'.repeat(MAX_SOURCE3D_BASE64 + 4) } }),
    /exceeds maximum length/
  );

  // view3d validation
  const def = createDefaultView3d();
  assert.match(validateUnit({ ...valid, view3d: { ...def, cameraPreset: 'side' } }), /cameraPreset/);
  assert.match(validateUnit({ ...valid, view3d: { ...def, cameraPos: [1, 2] } }), /cameraPos/);
  assert.match(validateUnit({ ...valid, view3d: { ...def, cameraTarget: [NaN, 0, 0] } }), /cameraTarget/);
  assert.match(validateUnit({ ...valid, view3d: { ...def, cameraZoom: 0 } }), /cameraZoom/);
  assert.match(validateUnit({ ...valid, view3d: { ...def, modelYawDeg: Infinity } }), /modelYawDeg/);
  assert.match(validateUnit({ ...valid, view3d: { ...def, modelOffset: [0, 0] } }), /modelOffset/);
  assert.match(validateUnit({ ...valid, view3d: { ...def, modelScale: 0.05 } }), /modelScale/);
  assert.match(validateUnit({ ...valid, view3d: { ...def, modelScale: 6 } }), /modelScale/);
  assert.match(validateUnit({ ...valid, view3d: { ...def, clipIndex: -1 } }), /clipIndex/);
  assert.match(validateUnit({ ...valid, view3d: { ...def, clipScrub: 1.5 } }), /clipScrub/);
  assert.match(validateUnit({ ...valid, view3d: { ...def, captureFrames: 25 } }), /captureFrames/);
  assert.match(validateUnit({ ...valid, view3d: { ...def, supersample: 3 } }), /supersample/);
  assert.match(validateUnit({ ...valid, view3d: { ...def, alphaThreshold: 0 } }), /alphaThreshold/);
  assert.match(validateUnit({ ...valid, view3d: { ...def, alphaThreshold: 256 } }), /alphaThreshold/);
  assert.match(validateUnit({ ...valid, view3d: { ...def, alphaThreshold: 128.5 } }), /alphaThreshold/);

  // deserializeProject rejects malformed source3d / view3d
  const baseProj = {
    format: PROJECT_FORMAT,
    version: 1,
    name: 'Bad 3D Pack',
    units: [
      {
        name: 'Alpha',
        type: 'tank',
        base: 'tank',
        displayWidth: 36,
        angleOffset: 0,
        pixels: [[0, 0, '#ffffff']],
      },
    ],
  };
  assert.throws(
    () => deserializeProject({ ...baseProj, units: [{ ...baseProj.units[0], source3d: { filename: 'x.glb', glbBase64: '!!!' } }] }),
    /not valid base64/
  );
  assert.throws(
    () => deserializeProject({ ...baseProj, units: [{ ...baseProj.units[0], view3d: 'nope' }] }),
    /view3d must be an object/
  );
  assert.throws(
    () => deserializeProject({ ...baseProj, units: [{ ...baseProj.units[0], view3d: { modelScale: 99 } }] }),
    /modelScale/
  );
  assert.throws(
    () => deserializeProject({ ...baseProj, units: [{ ...baseProj.units[0], view3d: { cameraPos: [1, 2] } }] }),
    /cameraPos/
  );
  assert.throws(
    () => deserializeProject({ ...baseProj, units: [{ ...baseProj.units[0], view3d: { cameraPos: 'bad' } }] }),
    /cameraPos/
  );
  assert.throws(
    () => deserializeProject({ ...baseProj, units: [{ ...baseProj.units[0], view3d: { modelOffset: [1, 2] } }] }),
    /modelOffset/
  );
});

test('duplicateUnit deep-clones source3d and view3d independently', () => {
  const original = createUnit({
    name: 'Mech',
    gridSize: 16,
    pixels: new Map([['1,1', '#ffffff']]),
    source3d: { filename: 'mech.glb', glbBase64: 'AAAA' },
    view3d: {
      cameraPreset: 'top',
      cameraPos: [0, 5, 0],
      cameraTarget: [0, 0, 0],
      cameraZoom: 1.8,
      modelYawDeg: 45,
      modelOffset: [0.5, 0, -0.5],
      modelScale: 2,
      clipIndex: 1,
      clipScrub: 0.25,
      captureFrames: 8,
    },
  });

  const copy = duplicateUnit(original, 'Mech Copy');
  assert.deepEqual(copy.source3d, original.source3d);
  assert.notEqual(copy.source3d, original.source3d);
  assert.deepEqual(copy.view3d, original.view3d);
  assert.notEqual(copy.view3d, original.view3d);
  assert.notEqual(copy.view3d.cameraPos, original.view3d.cameraPos);
  assert.notEqual(copy.view3d.cameraTarget, original.view3d.cameraTarget);
  assert.notEqual(copy.view3d.modelOffset, original.view3d.modelOffset);

  copy.source3d.filename = 'other.glb';
  copy.view3d.cameraPos[1] = 10;
  copy.view3d.cameraTarget[0] = 3;
  copy.view3d.modelOffset[2] = 9;
  assert.equal(original.source3d.filename, 'mech.glb');
  assert.equal(original.view3d.cameraPos[1], 5);
  assert.equal(original.view3d.cameraTarget[0], 0);
  assert.equal(original.view3d.modelOffset[2], -0.5);
});

test('128x128 grid size resizes, downsamples exported voxels to 0..63, and enforces 8 MiB export cap', () => {
  assert.equal(MAX_EXPORT_BYTES, 8 * 1024 * 1024);
  assert.deepEqual(SUPERSAMPLE_OPTIONS, [1, 2, 4]);

  const unit16 = createUnit({
    name: 'HiRes Tank',
    type: 'tank',
    base: 'tank',
    gridSize: 16,
    pixels: new Map([['0,0', '#ffffff']]),
  });
  const up128 = resizeUnitGrid(unit16, 128);
  assert.equal(up128.size, 64); // 8x8 block
  assert.equal(up128.get('7,7'), '#ffffff');
  assert.equal(up128.has('8,8'), false);

  // Build a 128x128 unit with pixels that collide into the same 64x64 cell plus far corner (127,127)
  const hiResUnit = createUnit({
    name: 'HiRes Tank',
    type: 'tank',
    base: 'tank',
    gridSize: 128,
    pixels: new Map([
      ['0,0', '#ffffff'],
      ['1,0', '#e0e0e0'],
      ['0,1', '#d0d0d0'],
      ['1,1', '#c0c0c0'],
      ['126,127', '#909090'],
      ['127,127', '#808080'],
    ]),
  });
  assert.equal(validateUnit(hiResUnit), null);

  const project = createProject({ name: 'HiRes Pack', units: [hiResUnit] });
  const { manifest, files } = buildExportPackage(project, {
    'hires-tank': 'data:image/png;base64,AAA=',
  });
  assert.equal(manifest.files.length, 4);
  assert.deepEqual(files['content/models/hires-tank.json'].parts[0].cells, [
    { x: 0, y: 0, z: 0 },
    { x: 63, y: 63, z: 0 },
  ]);

  // MAX_EXPORT_BYTES rejection (> 8 MiB total)
  const oversizedPng = `data:image/png;base64,${'A'.repeat(MAX_EXPORT_BYTES + 100)}`;
  assert.throws(
    () => buildExportPackage(project, { 'hires-tank': oversizedPng }),
    /exceeds maximum of .*8 MiB/
  );
});

test('view3d supersample and alphaThreshold default cleanly for legacy v1 and reject invalid values on deserialize', () => {
  const def = createDefaultView3d();
  assert.equal(def.supersample, 2);
  assert.equal(def.alphaThreshold, 128);
  assert.equal(isDefaultView3d({ ...def, supersample: 1 }), false);
  assert.equal(isDefaultView3d({ ...def, alphaThreshold: 100 }), false);

  const legacyWithoutCapture = {
    format: PROJECT_FORMAT,
    version: 1,
    name: 'Legacy View3D Pack',
    units: [
      {
        name: 'Alpha',
        type: 'tank',
        base: 'tank',
        displayWidth: 36,
        angleOffset: 0,
        pixels: [[0, 0, '#ffffff']],
        view3d: {
          cameraPreset: 'top',
          modelYawDeg: 90,
        },
      },
    ],
  };
  const hydrated = deserializeProject(legacyWithoutCapture);
  assert.equal(hydrated.units[0].view3d.supersample, 2);
  assert.equal(hydrated.units[0].view3d.alphaThreshold, 128);

  assert.throws(
    () =>
      deserializeProject({
        ...legacyWithoutCapture,
        units: [{ ...legacyWithoutCapture.units[0], view3d: { supersample: 8 } }],
      }),
    /supersample/
  );
  assert.throws(
    () =>
      deserializeProject({
        ...legacyWithoutCapture,
        units: [{ ...legacyWithoutCapture.units[0], view3d: { alphaThreshold: 0 } }],
      }),
    /alphaThreshold/
  );
});

test('view3d teamSplitMode round-trips, omits default, handles legacy compat, and rejects invalid values', () => {
  assert.deepEqual(TEAM_SPLIT_MODES, ['off', 'grayscale', 'material']);
  const def = createDefaultView3d();
  assert.equal(def.teamSplitMode, 'off');
  assert.equal(isDefaultView3d({ ...def, teamSplitMode: 'grayscale' }), false);
  assert.equal(isDefaultView3d({ ...def, teamSplitMode: 'material' }), false);

  // Default unit omits view3d on serialize
  const defaultProj = createProject({
    name: 'Default Split Pack',
    units: [
      {
        name: 'Plain Tank',
        type: 'tank',
        base: 'tank',
        gridSize: 16,
        pixels: new Map([['1,1', '#ffffff']]),
        view3d: { ...def, teamSplitMode: 'off' },
      },
    ],
  });
  assert.equal(serializeProject(defaultProj).units[0].view3d, undefined);

  // Non-default teamSplitMode round-trips
  const splitProj = createProject({
    name: 'Split Pack',
    units: [
      {
        name: 'Gray Tank',
        type: 'tank',
        base: 'tank',
        gridSize: 16,
        pixels: new Map([['1,1', '#d0d0d0']]),
        view3d: { ...def, teamSplitMode: 'grayscale' },
      },
      {
        name: 'Mat Tank',
        type: 'tank',
        base: 'tank',
        gridSize: 16,
        pixels: new Map([['2,2', '#d0d0d0']]),
        view3d: { ...def, teamSplitMode: 'material' },
      },
    ],
  });
  const hydrated = deserializeProject(JSON.stringify(serializeProject(splitProj)));
  assert.equal(hydrated.units[0].view3d.teamSplitMode, 'grayscale');
  assert.equal(hydrated.units[1].view3d.teamSplitMode, 'material');

  // Legacy project without teamSplitMode defaults to 'off'
  const legacy = {
    format: PROJECT_FORMAT,
    version: 1,
    name: 'Legacy Split Pack',
    units: [
      {
        name: 'Old Unit',
        type: 'tank',
        base: 'tank',
        displayWidth: 36,
        angleOffset: 0,
        pixels: [[0, 0, '#ffffff']],
        view3d: { cameraPreset: 'top' },
      },
    ],
  };
  assert.equal(deserializeProject(legacy).units[0].view3d.teamSplitMode, 'off');

  // Invalid teamSplitMode rejected in validateUnit and deserializeProject
  assert.match(
    validateUnit({ ...hydrated.units[0], view3d: { ...def, teamSplitMode: 'auto' } }),
    /teamSplitMode/
  );
  assert.throws(
    () =>
      deserializeProject({
        ...legacy,
        units: [{ ...legacy.units[0], view3d: { teamSplitMode: 'invalid' } }],
      }),
    /teamSplitMode/
  );
});
