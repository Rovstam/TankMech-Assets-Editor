const test = require('node:test');
const assert = require('node:assert/strict');
const { GLB_LIMITS, inspectGlbHeader, evaluateGlbBudget } = require('./glb-budget.js');

/** Builds a valid synthetic GLB v2 ArrayBuffer with a JSON chunk. */
function buildSyntheticGlb(jsonObj, options = {}) {
  const magic = options.magic !== undefined ? options.magic : 0x46546c67;
  const version = options.version !== undefined ? options.version : 2;
  const chunkType = options.chunkType !== undefined ? options.chunkType : 0x4e4f534a;

  const jsonText = JSON.stringify(jsonObj);
  const rawBytes = Buffer.from(jsonText, 'utf8');
  const paddedLen = Math.ceil(rawBytes.length / 4) * 4;
  const jsonBytes = Buffer.alloc(paddedLen, 0x20);
  rawBytes.copy(jsonBytes);

  const totalLen = 12 + 8 + paddedLen;
  const declaredLen = options.declaredLength !== undefined ? options.declaredLength : totalLen;

  const buf = new ArrayBuffer(totalLen);
  const view = new DataView(buf);
  view.setUint32(0, magic, true);
  view.setUint32(4, version, true);
  view.setUint32(8, declaredLen, true);
  view.setUint32(12, paddedLen, true);
  view.setUint32(16, chunkType, true);
  new Uint8Array(buf, 20).set(jsonBytes);
  return buf;
}

test('valid GLB within all caps passes budget evaluation', () => {
  const glb = buildSyntheticGlb({
    asset: { version: '2.0' },
    accessors: [
      { count: 12 }, // indexed triangles -> 4 tris
      { count: 8 },
    ],
    meshes: [
      {
        primitives: [{ attributes: { POSITION: 1 }, indices: 0, mode: 4 }],
      },
    ],
    textures: [{ source: 0 }],
    images: [{ mimeType: 'image/png' }],
    animations: [{ name: 'idle' }],
  });

  const inspected = inspectGlbHeader(glb);
  assert.equal(inspected.valid, true);
  assert.equal(inspected.stats.triangles, 4);
  assert.equal(inspected.stats.textureCount, 1);
  assert.equal(inspected.stats.clipCount, 1);
  assert.equal(inspected.stats.skinCount, 0);
  assert.equal(inspected.stats.morphTargetCount, 0);

  const budget = evaluateGlbBudget({
    ...inspected.stats,
    maxTextureWidth: 256,
    maxTextureHeight: 128,
    maxClipFrames: 12,
  });
  assert.equal(budget.ok, true);
  assert.equal(budget.issues.length, 0);
  assert.equal(budget.meters.length, 7);
});

test('inspectGlbHeader counts triangle strip/fan and non-indexed primitives', () => {
  const glb = buildSyntheticGlb({
    asset: { version: '2.0' },
    accessors: [
      { count: 9 }, // TRIANGLES non-indexed -> 3
      { count: 5 }, // TRIANGLE_STRIP -> 3
      { count: 6 }, // TRIANGLE_FAN -> 4
    ],
    meshes: [
      {
        primitives: [
          { attributes: { POSITION: 0 } },
          { attributes: { POSITION: 1 }, mode: 5 },
          { attributes: { POSITION: 2 }, mode: 6 },
        ],
      },
    ],
  });

  const inspected = inspectGlbHeader(glb);
  assert.equal(inspected.valid, true);
  assert.equal(inspected.stats.triangles, 10);
});

test('malformed magic, unsupported version, and truncated buffer return valid: false', () => {
  const badMagic = buildSyntheticGlb({ asset: { version: '2.0' } }, { magic: 0x12345678 });
  assert.equal(inspectGlbHeader(badMagic).valid, false);

  const badVersion = buildSyntheticGlb({ asset: { version: '2.0' } }, { version: 1 });
  assert.equal(inspectGlbHeader(badVersion).valid, false);

  const truncatedDeclared = buildSyntheticGlb(
    { asset: { version: '2.0' } },
    { declaredLength: 9999 }
  );
  assert.equal(inspectGlbHeader(truncatedDeclared).valid, false);

  const tinyBuf = new ArrayBuffer(8);
  assert.equal(inspectGlbHeader(tinyBuf).valid, false);

  const badChunk = buildSyntheticGlb({ asset: { version: '2.0' } }, { chunkType: 0x004e4942 });
  assert.equal(inspectGlbHeader(badChunk).valid, false);
});

test('over 8000 triangles fails with triangles issue', () => {
  const glb = buildSyntheticGlb({
    asset: { version: '2.0' },
    accessors: [{ count: (GLB_LIMITS.maxTriangles + 1) * 3 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
  });

  const inspected = inspectGlbHeader(glb);
  assert.equal(inspected.valid, true);
  assert.equal(inspected.stats.triangles, 8001);

  const budget = evaluateGlbBudget(inspected.stats);
  assert.equal(budget.ok, false);
  assert.ok(budget.issues.some((msg) => /triangle/i.test(msg)));
});

test('over 1 texture and over 256px dimensions fail with texture issues', () => {
  const glb = buildSyntheticGlb({
    asset: { version: '2.0' },
    textures: [{ source: 0 }, { source: 1 }],
    images: [{}, {}],
  });

  const inspected = inspectGlbHeader(glb);
  assert.equal(inspected.valid, true);
  assert.equal(inspected.stats.textureCount, 2);

  const budget = evaluateGlbBudget({
    ...inspected.stats,
    maxTextureWidth: 512,
    maxTextureHeight: 256,
  });
  assert.equal(budget.ok, false);
  assert.ok(budget.issues.some((msg) => /textures:/i.test(msg)));
  assert.ok(budget.issues.some((msg) => /texture size/i.test(msg)));
});

test('over 4 clips or over 24 frames per clip fail', () => {
  const tooManyClips = evaluateGlbBudget({ clipCount: 5, maxClipFrames: 8 });
  assert.equal(tooManyClips.ok, false);
  assert.ok(tooManyClips.issues.some((msg) => /clips/i.test(msg)));

  const tooManyFrames = evaluateGlbBudget({ clipCount: 2, maxClipFrames: 25 });
  assert.equal(tooManyFrames.ok, false);
  assert.ok(tooManyFrames.issues.some((msg) => /frames per clip/i.test(msg)));
});

test('skins and morph targets fail budget check', () => {
  const glb = buildSyntheticGlb({
    asset: { version: '2.0' },
    skins: [{ joints: [0] }],
    meshes: [
      {
        primitives: [
          {
            attributes: { POSITION: 0 },
            targets: [{ POSITION: 1 }, { POSITION: 2 }],
          },
        ],
      },
    ],
    accessors: [{ count: 3 }, { count: 3 }, { count: 3 }],
  });

  const inspected = inspectGlbHeader(glb);
  assert.equal(inspected.valid, true);
  assert.equal(inspected.stats.skinCount, 1);
  assert.equal(inspected.stats.morphTargetCount, 2);

  const budget = evaluateGlbBudget(inspected.stats);
  assert.equal(budget.ok, false);
  assert.ok(budget.issues.some((msg) => /skin/i.test(msg)));
  assert.ok(budget.issues.some((msg) => /morph/i.test(msg)));
});

test('blocked compression extensions fail budget check', () => {
  for (const ext of [
    'KHR_draco_mesh_compression',
    'EXT_meshopt_compression',
    'KHR_texture_basisu',
  ]) {
    const glb = buildSyntheticGlb({
      asset: { version: '2.0' },
      extensionsUsed: [ext],
      extensionsRequired: [ext],
    });
    const inspected = inspectGlbHeader(glb);
    assert.equal(inspected.valid, true);
    const budget = evaluateGlbBudget(inspected.stats);
    assert.equal(budget.ok, false);
    assert.ok(budget.issues.some((msg) => msg.includes(ext)), `expected issue mentioning ${ext}`);
  }
});
