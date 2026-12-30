const assert = require('node:assert/strict');
const test = require('node:test');
const {
  SUPERSAMPLE_OPTIONS,
  DEFAULT_SUPERSAMPLE,
  DEFAULT_ALPHA_THRESHOLD,
  TEAM_SPLIT_MODES,
  DEFAULT_TEAM_SPLIT_MODE,
  downsampleRgbaToPixels,
  toGrayscaleHex,
  grayscalePixels,
  classifyMaterialRole,
  formatWebglDiagnostics,
} = require('./capture.js');

function makeRgba(width, height, fill) {
  const buf = new Uint8ClampedArray(width * height * 4);
  if (typeof fill === 'function') {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const [r, g, b, a] = fill(x, y);
        const i = (y * width + x) * 4;
        buf[i] = r;
        buf[i + 1] = g;
        buf[i + 2] = b;
        buf[i + 3] = a;
      }
    }
  }
  return buf;
}

test('capture exports expected constants', () => {
  assert.deepEqual(SUPERSAMPLE_OPTIONS, [1, 2, 4]);
  assert.equal(DEFAULT_SUPERSAMPLE, 2);
  assert.equal(DEFAULT_ALPHA_THRESHOLD, 128);
  assert.deepEqual(TEAM_SPLIT_MODES, ['off', 'grayscale', 'material']);
  assert.equal(DEFAULT_TEAM_SPLIT_MODE, 'off');
});

test('1x capture preserves exact colors and applies default alpha cutoff', () => {
  const rgba = makeRgba(2, 2, (x, y) => {
    if (x === 0 && y === 0) return [0x46, 0xe0, 0xb0, 255];
    if (x === 1 && y === 0) return [0xff, 0x00, 0x80, 128]; // exact threshold -> keep
    if (x === 0 && y === 1) return [0xff, 0xff, 0xff, 127]; // below threshold -> drop
    return [0x00, 0x00, 0x00, 0];
  });

  const pixels = downsampleRgbaToPixels(rgba, 2, 2, 2);
  assert.equal(pixels.size, 2);
  assert.equal(pixels.get('0,0'), '#46e0b0');
  assert.equal(pixels.get('1,0'), '#ff0080');
  assert.equal(pixels.has('0,1'), false);
  assert.equal(pixels.has('1,1'), false);
});

test('2x and 4x supersampling average color blocks accurately', () => {
  // 2x: 4x4 source -> 2x2 grid
  const rgba2 = makeRgba(4, 4, (x, y) => {
    if (x < 2 && y < 2) {
      // Mix of 200 and 100 red -> avg 150
      return x === 0 ? [200, 0, 0, 255] : [100, 0, 0, 255];
    }
    if (x >= 2 && y >= 2) {
      return [0, 255, 0, 255];
    }
    return [0, 0, 0, 0];
  });
  const px2 = downsampleRgbaToPixels(rgba2, 4, 4, 2);
  assert.equal(px2.size, 2);
  assert.equal(px2.get('0,0'), '#960000'); // 150 in hex is 0x96
  assert.equal(px2.get('1,1'), '#00ff00');

  // 4x: 8x8 source -> 2x2 grid (16 samples per destination pixel)
  const rgba4 = makeRgba(8, 8, (x, y) => {
    if (x < 4 && y < 4) {
      return (x + y) % 2 === 0 ? [255, 255, 255, 255] : [155, 155, 155, 255];
    }
    return [0, 0, 0, 0];
  });
  const px4 = downsampleRgbaToPixels(rgba4, 8, 8, 2);
  assert.equal(px4.size, 1);
  assert.equal(px4.get('0,0'), '#cdcdcd'); // avg(255, 155) = 205 = 0xcd
});

test('alpha-weighted RGB prevents dark fringe when mixing opaque white with transparent black', () => {
  // 2x2 block: 3 opaque white pixels (255,255,255,255) and 1 transparent black (0,0,0,0)
  // avgAlpha = 191.25 >= 128; unweighted avg would be #bfbfbf halo; alpha-weighted avg must be pure #ffffff
  const rgba = makeRgba(2, 2, (x, y) => {
    if (x === 1 && y === 1) return [0, 0, 0, 0];
    return [255, 255, 255, 255];
  });

  const pixels = downsampleRgbaToPixels(rgba, 2, 2, 1);
  assert.equal(pixels.size, 1);
  assert.equal(pixels.get('0,0'), '#ffffff');
});

test('custom alphaThreshold controls low vs high coverage cutoff and clamps out-of-range values', () => {
  // 2x2 block with 1 opaque pixel (255) and 3 transparent (0) -> avgAlpha = 63.75
  const rgba = makeRgba(2, 2, (x, y) => {
    if (x === 0 && y === 0) return [120, 200, 240, 255];
    return [0, 0, 0, 0];
  });

  const low = downsampleRgbaToPixels(rgba, 2, 2, 1, { alphaThreshold: 60 });
  assert.equal(low.size, 1);
  assert.equal(low.get('0,0'), '#78c8f0');

  const high = downsampleRgbaToPixels(rgba, 2, 2, 1, { alphaThreshold: 65 });
  assert.equal(high.size, 0);

  // Clamping: 0 clamps to 1 (keeps 1-alpha pixel), 999 clamps to 255 (keeps 255, drops 254)
  const almostTransparent = makeRgba(1, 1, () => [255, 0, 0, 1]);
  assert.equal(downsampleRgbaToPixels(almostTransparent, 1, 1, 1, { alphaThreshold: 0 }).size, 1);

  const almostOpaque = makeRgba(2, 2, (x, y) => {
    if (x === 0 && y === 0) return [255, 0, 0, 255];
    return [0, 255, 0, 254];
  });
  const clampedHigh = downsampleRgbaToPixels(almostOpaque, 2, 2, 2, { alphaThreshold: 999 });
  assert.equal(clampedHigh.size, 1);
  assert.equal(clampedHigh.get('0,0'), '#ff0000');
});

test('empty/all-transparent input returns empty Map and arbitrary square sizes downsample cleanly', () => {
  const empty = new Uint8ClampedArray(16 * 16 * 4);
  assert.equal(downsampleRgbaToPixels(empty, 16, 16, 8).size, 0);

  // Non-integer factor: 6x6 -> 4x4
  const arb = makeRgba(6, 6, () => [0xaa, 0xbb, 0xcc, 255]);
  const res = downsampleRgbaToPixels(arb, 6, 6, 4);
  assert.equal(res.size, 16);
  for (const hex of res.values()) {
    assert.equal(hex, '#aabbcc');
  }

  // Also accepts Uint8Array
  const u8 = new Uint8Array([10, 20, 30, 255]);
  assert.equal(downsampleRgbaToPixels(u8, 1, 1, 1).get('0,0'), '#0a141e');
});

test('toGrayscaleHex converts #rrggbb using Rec.709 luminance and handles invalid input', () => {
  assert.equal(toGrayscaleHex('#ffffff'), '#ffffff');
  assert.equal(toGrayscaleHex('#000000'), '#000000');
  // Pure red: round(0.2126 * 255) = 54 = 0x36
  assert.equal(toGrayscaleHex('#ff0000'), '#363636');
  // Pure green: round(0.7152 * 255) = 182 = 0xb6
  assert.equal(toGrayscaleHex('#00ff00'), '#b6b6b6');
  // Pure blue: round(0.0722 * 255) = 18 = 0x12
  assert.equal(toGrayscaleHex('#0000ff'), '#121212');
  // Mixed uppercase with whitespace: 0.2126*70 + 0.7152*224 + 0.0722*176 = 187.794 -> 188 = 0xbc
  assert.equal(toGrayscaleHex('  #46E0B0  '), '#bcbcbc');
  // Neutral gray stays identical
  assert.equal(toGrayscaleHex('#808080'), '#808080');
  // Invalid inputs return null
  assert.equal(toGrayscaleHex('red'), null);
  assert.equal(toGrayscaleHex('#fff'), null);
  assert.equal(toGrayscaleHex(null), null);
});

test('grayscalePixels returns a new Map without mutating the source', () => {
  const source = new Map([
    ['0,0', '#ff0000'],
    ['1,0', '#00ff00'],
    ['0,1', '#0000ff'],
    ['1,1', '#808080'],
  ]);
  const gray = grayscalePixels(source);
  assert.notEqual(gray, source);
  assert.equal(gray.size, 4);
  assert.equal(gray.get('0,0'), '#363636');
  assert.equal(gray.get('1,0'), '#b6b6b6');
  assert.equal(gray.get('0,1'), '#121212');
  assert.equal(gray.get('1,1'), '#808080');
  // Original untouched
  assert.equal(source.get('0,0'), '#ff0000');
  assert.equal(source.get('1,0'), '#00ff00');

  // Empty / non-Map returns empty Map
  assert.equal(grayscalePixels(null).size, 0);
  assert.equal(grayscalePixels(new Map()).size, 0);
});

test('classifyMaterialRole enforces prefix priority, keywords, property fallbacks, and default team', () => {
  // 1. Explicit trim_/fixed_ prefix wins even over team keyword / prefix in the other field
  assert.equal(classifyMaterialRole({ materialName: 'trim_hull', meshName: 'team_body' }), 'trim');
  assert.equal(classifyMaterialRole({ materialName: 'TEAM_armor', meshName: 'fixed-plate' }), 'trim');
  assert.equal(classifyMaterialRole({ materialName: 'trim', meshName: 'chassis' }), 'trim');
  assert.equal(classifyMaterialRole({ materialName: 'fixed', meshName: 'hull' }), 'trim');
  assert.equal(classifyMaterialRole({ materialName: 'Trim Canopy', meshName: 'body' }), 'trim');

  // 2. Explicit team_ prefix overrides trim keywords and emissive/transparent fallbacks
  assert.equal(
    classifyMaterialRole({
      materialName: 'team_glass',
      meshName: 'cockpit_light',
      hasEmissive: true,
      isTransparent: true,
    }),
    'team'
  );
  assert.equal(
    classifyMaterialRole({ materialName: 'visor_mat', meshName: 'team-helmet' }),
    'team'
  );
  assert.equal(classifyMaterialRole({ materialName: 'team', meshName: 'decal' }), 'team');
  assert.equal(classifyMaterialRole({ materialName: 'Team Armor', meshName: 'glow' }), 'team');

  // 3. Keywords (case-insensitive substring or word)
  const keywords = [
    'trim', 'fixed', 'notint', 'untinted', 'glass', 'visor', 'window',
    'cockpit', 'glow', 'emissive', 'light', 'lamp', 'beacon', 'decal',
  ];
  for (const kw of keywords) {
    assert.equal(
      classifyMaterialRole({ materialName: `tank_${kw.toUpperCase()}_mat`, meshName: 'mesh' }),
      'trim',
      `expected material keyword ${kw} to classify as trim`
    );
    assert.equal(
      classifyMaterialRole({ materialName: 'standard_mat', meshName: `part-${kw}` }),
      'trim',
      `expected mesh keyword ${kw} to classify as trim`
    );
  }

  // 4. Material property fallbacks
  assert.equal(classifyMaterialRole({ materialName: 'hull', meshName: 'body', hasEmissive: true }), 'trim');
  assert.equal(classifyMaterialRole({ materialName: 'hull', meshName: 'body', isTransparent: true }), 'trim');
  assert.equal(
    classifyMaterialRole({ materialName: 'hull', meshName: 'body', hasEmissive: false, isTransparent: false }),
    'team'
  );

  // 5. Default fallback
  assert.equal(classifyMaterialRole({ materialName: 'steel_armor', meshName: 'turret_01' }), 'team');
  assert.equal(classifyMaterialRole({}), 'team');
  assert.equal(classifyMaterialRole(), 'team');
});

test('formatWebglDiagnostics returns opaque-origin iframe hints and creationError', () => {
  const diag = formatWebglDiagnostics({
    errorMessage: 'WebGL 2 context could not be created.',
    creationError: 'Failed to create WebGL context: WebGL creation failed.',
    webgl2Supported: false,
    webgl1Supported: false,
    isOpaqueOrigin: true,
    inIframe: true,
  });
  assert.equal(diag.title, '3D viewport unavailable');
  assert.deepEqual(diag.details, [
    'Error: WebGL 2 context could not be created.',
    'Browser reason: Failed to create WebGL context: WebGL creation failed.',
    'WebGL 2: unavailable · WebGL 1: unavailable',
    'Frame: opaque (null) origin sandboxed iframe',
  ]);
  assert.deepEqual(diag.hints, [
    'Per-site WebGL exceptions (LibreWolf, Firefox RFP, Brave Shields) do not apply to opaque (null) sandboxed srcdoc iframes.',
    'Allow WebGL globally for this browser profile (e.g. check webgl.disabled / webgl.enable-webgl2 in about:config), or run the editor standalone in its own tab (npx serve .), save .tmproject.json, and open it in-game to export.',
  ]);
});

test('formatWebglDiagnostics returns WebGL1-only hint when WebGL2 is unavailable', () => {
  const diag = formatWebglDiagnostics({
    errorMessage: 'Error creating WebGL context.',
    webgl2Supported: false,
    webgl1Supported: true,
    isOpaqueOrigin: false,
    inIframe: true,
  });
  assert.equal(diag.title, '3D viewport unavailable');
  assert.deepEqual(diag.details, [
    'Error: Error creating WebGL context.',
    'WebGL 2: unavailable · WebGL 1: available',
    'Frame: embedded iframe',
  ]);
  assert.deepEqual(diag.hints, [
    'Three.js requires WebGL 2, while this browser only exposed WebGL 1. Enable WebGL 2 and hardware acceleration in browser settings.',
  ]);
});

test('formatWebglDiagnostics returns general hint for standalone/non-opaque failure', () => {
  const diag = formatWebglDiagnostics({
    errorMessage: 'GPU process crashed',
    webgl2Supported: false,
    webgl1Supported: false,
    isOpaqueOrigin: false,
    inIframe: false,
  });
  assert.equal(diag.title, '3D viewport unavailable');
  assert.deepEqual(diag.details, [
    'Error: GPU process crashed',
    'WebGL 2: unavailable · WebGL 1: unavailable',
    'Frame: standalone tab',
  ]);
  assert.deepEqual(diag.hints, [
    'Enable WebGL 2 and hardware acceleration in your browser settings, and check DevTools Console for GPU blocklist or context-limit errors.',
  ]);
});

test('formatWebglDiagnostics handles empty and missing input safely', () => {
  const fromUndef = formatWebglDiagnostics();
  assert.equal(fromUndef.title, '3D viewport unavailable');
  assert.deepEqual(fromUndef.details, [
    'WebGL 2: unavailable · WebGL 1: unavailable',
    'Frame: standalone tab',
  ]);
  assert.equal(Array.isArray(fromUndef.hints), true);
  assert.equal(fromUndef.hints.length, 1);

  const fromEmpty = formatWebglDiagnostics({ errorMessage: '   ', creationError: '' });
  assert.deepEqual(fromEmpty.details, [
    'WebGL 2: unavailable · WebGL 1: unavailable',
    'Frame: standalone tab',
  ]);
});
