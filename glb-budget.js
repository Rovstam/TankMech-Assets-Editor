(function expose(root) {
  'use strict';

  const GLB_MAGIC = 0x46546c67; // 'glTF' little-endian
  const GLB_VERSION = 2;
  const GLB_CHUNK_JSON = 0x4e4f534a; // 'JSON' little-endian

  const GLB_LIMITS = Object.freeze({
    maxTriangles: 8000,
    maxTextures: 1,
    maxTextureSize: 256,
    maxClips: 4,
    maxFramesPerClip: 24,
    blockedExtensions: Object.freeze([
      'KHR_draco_mesh_compression',
      'EXT_meshopt_compression',
      'KHR_texture_basisu',
    ]),
  });

  function decodeUtf8(bytes) {
    if (typeof TextDecoder !== 'undefined') {
      return new TextDecoder('utf-8').decode(bytes);
    }
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('utf8');
    }
    let out = '';
    for (let i = 0; i < bytes.length; i++) {
      out += String.fromCharCode(bytes[i]);
    }
    return out;
  }

  function toArrayBufferView(input) {
    if (input instanceof ArrayBuffer) {
      return new DataView(input, 0, input.byteLength);
    }
    if (ArrayBuffer.isView(input)) {
      return new DataView(input.buffer, input.byteOffset, input.byteLength);
    }
    return null;
  }

  function countPrimitiveTriangles(primitive, accessors) {
    if (!primitive || typeof primitive !== 'object') return 0;
    const mode = primitive.mode === undefined ? 4 : primitive.mode;
    let count = 0;

    if (typeof primitive.indices === 'number' && accessors[primitive.indices]) {
      count = Number(accessors[primitive.indices].count) || 0;
    } else if (
      primitive.attributes &&
      typeof primitive.attributes.POSITION === 'number' &&
      accessors[primitive.attributes.POSITION]
    ) {
      count = Number(accessors[primitive.attributes.POSITION].count) || 0;
    }

    if (count <= 0) return 0;
    if (mode === 4) {
      return Math.floor(count / 3);
    }
    if (mode === 5 || mode === 6) {
      return Math.max(0, count - 2);
    }
    return 0;
  }

  /**
   * Parses and validates a GLB v2 binary header and its JSON chunk without DOM or Three.js.
   * Returns `{ valid: true, json, stats }` or `{ valid: false, error }`.
   */
  function inspectGlbHeader(arrayBuffer) {
    const view = toArrayBufferView(arrayBuffer);
    if (!view) {
      return { valid: false, error: 'GLB data must be an ArrayBuffer' };
    }
    if (view.byteLength < 12) {
      return { valid: false, error: `GLB buffer too short (${view.byteLength} bytes; need at least 12)` };
    }

    const magic = view.getUint32(0, true);
    if (magic !== GLB_MAGIC) {
      return { valid: false, error: 'Invalid GLB magic header (expected "glTF")' };
    }

    const version = view.getUint32(4, true);
    if (version !== GLB_VERSION) {
      return { valid: false, error: `Unsupported GLB version ${version} (expected 2)` };
    }

    const declaredLength = view.getUint32(8, true);
    if (declaredLength > view.byteLength) {
      return {
        valid: false,
        error: `GLB is truncated (declared ${declaredLength} bytes, got ${view.byteLength})`,
      };
    }

    if (view.byteLength < 20) {
      return { valid: false, error: 'GLB is missing chunk 0 header (JSON)' };
    }

    const chunkLength = view.getUint32(12, true);
    const chunkType = view.getUint32(16, true);
    if (chunkType !== GLB_CHUNK_JSON) {
      return { valid: false, error: 'GLB chunk 0 must be JSON' };
    }
    if (20 + chunkLength > declaredLength || 20 + chunkLength > view.byteLength) {
      return { valid: false, error: 'GLB JSON chunk exceeds file length' };
    }

    let json;
    try {
      const jsonBytes = new Uint8Array(view.buffer, view.byteOffset + 20, chunkLength);
      const rawText = decodeUtf8(jsonBytes).replace(/\0+$/g, '').trim();
      json = JSON.parse(rawText);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { valid: false, error: `Failed to parse GLB JSON chunk: ${message}` };
    }

    if (!json || typeof json !== 'object' || Array.isArray(json)) {
      return { valid: false, error: 'GLB JSON chunk root must be an object' };
    }

    const accessors = Array.isArray(json.accessors) ? json.accessors : [];
    const meshes = Array.isArray(json.meshes) ? json.meshes : [];

    let triangles = 0;
    let morphTargetCount = 0;
    for (let m = 0; m < meshes.length; m++) {
      const mesh = meshes[m];
      const primitives = mesh && Array.isArray(mesh.primitives) ? mesh.primitives : [];
      for (let p = 0; p < primitives.length; p++) {
        const prim = primitives[p];
        triangles += countPrimitiveTriangles(prim, accessors);
        if (prim && Array.isArray(prim.targets)) {
          morphTargetCount += prim.targets.length;
        }
      }
    }

    const textureCount = Math.max(
      Array.isArray(json.textures) ? json.textures.length : 0,
      Array.isArray(json.images) ? json.images.length : 0
    );
    const clipCount = Array.isArray(json.animations) ? json.animations.length : 0;
    const skinCount = Array.isArray(json.skins) ? json.skins.length : 0;
    const extensionsUsed = Array.isArray(json.extensionsUsed) ? [...json.extensionsUsed] : [];
    const extensionsRequired = Array.isArray(json.extensionsRequired) ? [...json.extensionsRequired] : [];

    return {
      valid: true,
      json,
      stats: {
        triangles,
        textureCount,
        maxTextureWidth: 0,
        maxTextureHeight: 0,
        clipCount,
        maxClipFrames: 0,
        skinCount,
        morphTargetCount,
        extensionsUsed,
        extensionsRequired,
      },
    };
  }

  function nonNegativeNumber(value) {
    const num = Number(value);
    return Number.isFinite(num) && num > 0 ? num : 0;
  }

  function uniqueStrings(list) {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const out = [];
    for (const item of list) {
      if (typeof item === 'string' && !seen.has(item)) {
        seen.add(item);
        out.push(item);
      }
    }
    return out;
  }

  /**
   * Evaluates combined GLB stats against GLB_LIMITS.
   * Returns `{ ok, issues, meters }`.
   */
  function evaluateGlbBudget(stats) {
    const s = stats && typeof stats === 'object' ? stats : {};
    const triangles = nonNegativeNumber(s.triangles);
    const textureCount = nonNegativeNumber(s.textureCount);
    const maxTextureWidth = nonNegativeNumber(s.maxTextureWidth);
    const maxTextureHeight = nonNegativeNumber(s.maxTextureHeight);
    const maxTexDim = Math.max(maxTextureWidth, maxTextureHeight);
    const clipCount = nonNegativeNumber(s.clipCount);
    const maxClipFrames = nonNegativeNumber(s.maxClipFrames);
    const skinCount = nonNegativeNumber(s.skinCount);
    const morphTargetCount = nonNegativeNumber(s.morphTargetCount);
    const extensionsUsed = uniqueStrings(s.extensionsUsed);
    const extensionsRequired = uniqueStrings(s.extensionsRequired);

    const issues = [];

    const trianglesOk = triangles <= GLB_LIMITS.maxTriangles;
    if (!trianglesOk) {
      issues.push(`Triangles: ${triangles.toLocaleString('en-US')} exceeds max ${GLB_LIMITS.maxTriangles.toLocaleString('en-US')}`);
    }

    const texturesOk = textureCount <= GLB_LIMITS.maxTextures;
    if (!texturesOk) {
      issues.push(`Textures: ${textureCount} exceeds max ${GLB_LIMITS.maxTextures}`);
    }

    const textureSizeOk = maxTexDim <= GLB_LIMITS.maxTextureSize;
    if (!textureSizeOk) {
      issues.push(
        `Texture size: ${maxTextureWidth}×${maxTextureHeight} exceeds max ${GLB_LIMITS.maxTextureSize}×${GLB_LIMITS.maxTextureSize}`
      );
    }

    const clipCountOk = clipCount <= GLB_LIMITS.maxClips;
    if (!clipCountOk) {
      issues.push(`Animation clips: ${clipCount} exceeds max ${GLB_LIMITS.maxClips}`);
    }

    const clipFramesOk = maxClipFrames <= GLB_LIMITS.maxFramesPerClip;
    if (!clipFramesOk) {
      issues.push(`Frames per clip: ${maxClipFrames} exceeds max ${GLB_LIMITS.maxFramesPerClip}`);
    }

    const clipsOk = clipCountOk && clipFramesOk;

    const skinsOk = skinCount === 0;
    if (!skinsOk) {
      issues.push(`Skins (skeletal rigs): ${skinCount} found; max is 0`);
    }

    const morphsOk = morphTargetCount === 0;
    if (!morphsOk) {
      issues.push(`Morph targets: ${morphTargetCount} found; max is 0`);
    }

    const blockedFound = [];
    for (const ext of GLB_LIMITS.blockedExtensions) {
      if (extensionsUsed.includes(ext) || extensionsRequired.includes(ext)) {
        blockedFound.push(ext);
      }
    }
    const unsupportedRequired = extensionsRequired.filter(
      (ext) => !GLB_LIMITS.blockedExtensions.includes(ext)
    );
    const extensionsOk = blockedFound.length === 0 && unsupportedRequired.length === 0;
    if (blockedFound.length > 0) {
      issues.push(`Blocked compression extensions: ${blockedFound.join(', ')}`);
    }
    if (unsupportedRequired.length > 0) {
      issues.push(`Unsupported required extensions: ${unsupportedRequired.join(', ')}`);
    }

    const extCount = blockedFound.length + unsupportedRequired.length;
    const extValueText = extensionsOk
      ? extensionsUsed.length > 0
        ? `${extensionsUsed.length} used`
        : 'none'
      : `${extCount} blocked`;

    const clipValueText = clipCount > 0 && maxClipFrames > 0
      ? `${clipCount} (${maxClipFrames}f)`
      : `${clipCount}`;

    const meters = [
      {
        id: 'triangles',
        label: 'Triangles',
        valueText: triangles.toLocaleString('en-US'),
        limitText: `/ ${GLB_LIMITS.maxTriangles.toLocaleString('en-US')}`,
        ratio: Math.min(1, triangles / GLB_LIMITS.maxTriangles),
        ok: trianglesOk,
      },
      {
        id: 'textures',
        label: 'Textures',
        valueText: String(textureCount),
        limitText: `/ ${GLB_LIMITS.maxTextures}`,
        ratio: Math.min(1, textureCount / GLB_LIMITS.maxTextures),
        ok: texturesOk,
      },
      {
        id: 'textureSize',
        label: 'Max Texture',
        valueText: maxTexDim > 0 ? `${maxTextureWidth}×${maxTextureHeight}` : '—',
        limitText: `≤ ${GLB_LIMITS.maxTextureSize}×${GLB_LIMITS.maxTextureSize}`,
        ratio: Math.min(1, maxTexDim / GLB_LIMITS.maxTextureSize),
        ok: textureSizeOk,
      },
      {
        id: 'clips',
        label: 'Clips',
        valueText: clipValueText,
        limitText: `/ ${GLB_LIMITS.maxClips} (≤${GLB_LIMITS.maxFramesPerClip}f)`,
        ratio: Math.min(
          1,
          Math.max(
            clipCount / GLB_LIMITS.maxClips,
            maxClipFrames / GLB_LIMITS.maxFramesPerClip
          )
        ),
        ok: clipsOk,
      },
      {
        id: 'skins',
        label: 'Skins',
        valueText: String(skinCount),
        limitText: 'max 0',
        ratio: skinCount > 0 ? 1 : 0,
        ok: skinsOk,
      },
      {
        id: 'morphs',
        label: 'Morphs',
        valueText: String(morphTargetCount),
        limitText: 'max 0',
        ratio: morphTargetCount > 0 ? 1 : 0,
        ok: morphsOk,
      },
      {
        id: 'extensions',
        label: 'Extensions',
        valueText: extValueText,
        limitText: 'no compression',
        ratio: extensionsOk ? 0 : 1,
        ok: extensionsOk,
      },
    ];

    return {
      ok: issues.length === 0,
      issues,
      meters,
    };
  }

  const api = {
    GLB_LIMITS,
    inspectGlbHeader,
    evaluateGlbBudget,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.TankMechEditor = root.TankMechEditor || {};
  root.TankMechEditor.glbBudget = api;
})(typeof window !== 'undefined' ? window : globalThis);
