(function expose(root) {
  'use strict';

  const SUPERSAMPLE_OPTIONS = Object.freeze([1, 2, 4]);
  const DEFAULT_SUPERSAMPLE = 2;
  const DEFAULT_ALPHA_THRESHOLD = 128;
  const TEAM_SPLIT_MODES = Object.freeze(['off', 'grayscale', 'material']);
  const DEFAULT_TEAM_SPLIT_MODE = 'off';

  const HEX_COLOR_RE = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i;
  const TRIM_PREFIX_RE = /^(?:trim|fixed)(?:[_\-\s]|$)/i;
  const TEAM_PREFIX_RE = /^team(?:[_\-\s]|$)/i;
  const TRIM_KEYWORD_RE = /(?:trim|fixed|notint|untinted|glass|visor|window|cockpit|glow|emissive|light|lamp|beacon|decal)/i;

  function clampAlphaThreshold(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return DEFAULT_ALPHA_THRESHOLD;
    }
    return Math.min(255, Math.max(1, Math.round(value)));
  }

  function rgbToHex(r, g, b) {
    const cr = Math.min(255, Math.max(0, r));
    const cg = Math.min(255, Math.max(0, g));
    const cb = Math.min(255, Math.max(0, b));
    return `#${cr.toString(16).padStart(2, '0')}${cg.toString(16).padStart(2, '0')}${cb.toString(16).padStart(2, '0')}`;
  }

  /**
   * Downsamples an unpremultiplied RGBA pixel buffer to a gridSize×gridSize pixel Map.
   * Uses average alpha against `alphaThreshold` (1..255) and alpha-weighted RGB so
   * semi-transparent silhouette edges over transparent black do not pick up dark fringes.
   */
  function downsampleRgbaToPixels(rgba, srcWidth, srcHeight, gridSize, options) {
    const pixels = new Map();
    if (!rgba || !(rgba instanceof Uint8ClampedArray || rgba instanceof Uint8Array)) {
      throw new Error('rgba must be a Uint8ClampedArray or Uint8Array');
    }
    if (!Number.isInteger(srcWidth) || srcWidth <= 0 || !Number.isInteger(srcHeight) || srcHeight <= 0) {
      throw new Error('srcWidth and srcHeight must be positive integers');
    }
    if (rgba.length < srcWidth * srcHeight * 4) {
      throw new Error(`rgba buffer length ${rgba.length} is smaller than expected ${srcWidth * srcHeight * 4}`);
    }
    if (!Number.isInteger(gridSize) || gridSize <= 0) {
      throw new Error('gridSize must be a positive integer');
    }

    const opts = options && typeof options === 'object' ? options : {};
    const alphaThreshold = clampAlphaThreshold(opts.alphaThreshold);

    for (let dy = 0; dy < gridSize; dy++) {
      const y0 = Math.floor((dy * srcHeight) / gridSize);
      const y1 = Math.min(srcHeight, Math.max(y0 + 1, Math.floor(((dy + 1) * srcHeight) / gridSize)));

      for (let dx = 0; dx < gridSize; dx++) {
        const x0 = Math.floor((dx * srcWidth) / gridSize);
        const x1 = Math.min(srcWidth, Math.max(x0 + 1, Math.floor(((dx + 1) * srcWidth) / gridSize)));

        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let sumA = 0;
        let pixelCount = 0;

        for (let sy = y0; sy < y1; sy++) {
          const rowOffset = sy * srcWidth * 4;
          for (let sx = x0; sx < x1; sx++) {
            const idx = rowOffset + sx * 4;
            const a = rgba[idx + 3];
            sumA += a;
            if (a > 0) {
              sumR += rgba[idx] * a;
              sumG += rgba[idx + 1] * a;
              sumB += rgba[idx + 2] * a;
            }
            pixelCount++;
          }
        }

        if (pixelCount > 0 && sumA > 0) {
          const avgAlpha = sumA / pixelCount;
          if (avgAlpha >= alphaThreshold) {
            const r = Math.round(sumR / sumA);
            const g = Math.round(sumG / sumA);
            const b = Math.round(sumB / sumA);
            pixels.set(`${dx},${dy}`, rgbToHex(r, g, b));
          }
        }
      }
    }

    return pixels;
  }

  /**
   * Converts a #rrggbb hex string to Rec.709 luminance grayscale #llllll.
   * Returns null for non-matching inputs.
   */
  function toGrayscaleHex(hex) {
    if (typeof hex !== 'string') return null;
    const match = HEX_COLOR_RE.exec(hex.trim());
    if (!match) return null;
    const r = parseInt(match[1], 16);
    const g = parseInt(match[2], 16);
    const b = parseInt(match[3], 16);
    const lum = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
    return rgbToHex(lum, lum, lum);
  }

  /**
   * Returns a new pixel Map with every valid hex color converted to Rec.709 grayscale.
   * Does not mutate the input Map.
   */
  function grayscalePixels(pixels) {
    const out = new Map();
    if (!(pixels instanceof Map)) return out;
    for (const [key, hex] of pixels) {
      const gray = toGrayscaleHex(hex);
      if (gray !== null) {
        out.set(key, gray);
      }
    }
    return out;
  }

  /**
   * Classifies a 3D mesh/material as 'team' (tintable body) or 'trim' (untinted accent)
   * using deterministic prefix -> keyword -> material property rules.
   */
  function classifyMaterialRole(input) {
    const opts = input && typeof input === 'object' ? input : {};
    const matName = typeof opts.materialName === 'string' ? opts.materialName.trim() : '';
    const meshName = typeof opts.meshName === 'string' ? opts.meshName.trim() : '';

    // 1. Explicit prefix priority
    if (TRIM_PREFIX_RE.test(matName) || TRIM_PREFIX_RE.test(meshName)) {
      return 'trim';
    }
    if (TEAM_PREFIX_RE.test(matName) || TEAM_PREFIX_RE.test(meshName)) {
      return 'team';
    }

    // 2. Keyword match (case-insensitive)
    if (TRIM_KEYWORD_RE.test(matName) || TRIM_KEYWORD_RE.test(meshName)) {
      return 'trim';
    }

    // 3. Material property fallback
    if (Boolean(opts.hasEmissive) || Boolean(opts.isTransparent)) {
      return 'trim';
    }

    return 'team';
  }

  /**
   * Formats WebGL 2 context failure information into an actionable diagnostic payload.
   * Pure and safe with missing fields.
   */
  function formatWebglDiagnostics(info) {
    const opts = info && typeof info === 'object' ? info : {};
    const errorMessage = typeof opts.errorMessage === 'string' ? opts.errorMessage.trim() : '';
    const creationError = typeof opts.creationError === 'string' ? opts.creationError.trim() : '';
    const webgl2Supported = Boolean(opts.webgl2Supported);
    const webgl1Supported = Boolean(opts.webgl1Supported);
    const isOpaqueOrigin = Boolean(opts.isOpaqueOrigin);
    const inIframe = Boolean(opts.inIframe);

    const details = [];
    if (errorMessage) {
      details.push(`Error: ${errorMessage}`);
    }
    if (creationError) {
      details.push(`Browser reason: ${creationError}`);
    }
    details.push(
      `WebGL 2: ${webgl2Supported ? 'available' : 'unavailable'} · WebGL 1: ${webgl1Supported ? 'available' : 'unavailable'}`
    );
    details.push(
      `Frame: ${isOpaqueOrigin ? 'opaque (null) origin sandboxed iframe' : inIframe ? 'embedded iframe' : 'standalone tab'}`
    );

    let hints;
    if (isOpaqueOrigin) {
      hints = [
        'Per-site WebGL exceptions (LibreWolf, Firefox RFP, Brave Shields) do not apply to opaque (null) sandboxed srcdoc iframes.',
        'Allow WebGL globally for this browser profile (e.g. check webgl.disabled / webgl.enable-webgl2 in about:config), or run the editor standalone in its own tab (npx serve .), save .tmproject.json, and open it in-game to export.',
      ];
    } else if (!webgl2Supported && webgl1Supported) {
      hints = [
        'Three.js requires WebGL 2, while this browser only exposed WebGL 1. Enable WebGL 2 and hardware acceleration in browser settings.',
      ];
    } else {
      hints = [
        'Enable WebGL 2 and hardware acceleration in your browser settings, and check DevTools Console for GPU blocklist or context-limit errors.',
      ];
    }

    return {
      title: '3D viewport unavailable',
      details,
      hints,
    };
  }

  const api = {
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
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) {
    root.TankMechEditor = Object.assign(root.TankMechEditor || {}, { capture: api });
  }
})(typeof globalThis === 'object' ? globalThis : this);
