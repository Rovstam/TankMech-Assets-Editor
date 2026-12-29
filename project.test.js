const assert = require('node:assert/strict');
const test = require('node:test');
const {
  GRID_SIZES,
  DEFAULT_PIXEL_COLOR,
  MAX_UNITS,
  PROJECT_FORMAT,
  PROJECT_VERSION,
  UNIT_TYPES,
  BASE_ARCHETYPES,
  slugify,
  createUnit,
  duplicateUnit,
  resizeUnitGrid,
  createProject,
  applyUnitType,
  markBaseCustomized,
  validateUnit,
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
  assert.deepEqual(GRID_SIZES, [16, 32, 64]);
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
