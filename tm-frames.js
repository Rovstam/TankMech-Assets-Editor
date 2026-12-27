(function expose(root) {
  const TEXT_ENCODER = new TextEncoder();
  const MAX_CONTAINER_BYTES = 8 * 1024 * 1024;
  const MAX_JSON_BYTES = 256 * 1024;
  const MAX_IMAGE_BYTES = 512 * 1024;
  const MAX_FRAME_DIMENSION = 128;

  function paddedLength(length) {
    return (length + 3) & ~3;
  }

  async function sha256Hex(bytes) {
    if (!globalThis.crypto?.subtle) throw new Error('SHA-256 requires a secure browser context');
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, '0')).join('');
  }

  function writeText(target, offset, text) {
    target.set(TEXT_ENCODER.encode(text), offset);
  }

  async function encodeTmFrames(id, imageBytes, width, height, hashBytes = sha256Hex) {
    if (typeof id !== 'string' || id.length > 64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) {
      throw new Error('id must be a lowercase kebab-case value of at most 64 characters');
    }
    if (!(imageBytes instanceof Uint8Array) || imageBytes.byteLength === 0 || imageBytes.byteLength > MAX_IMAGE_BYTES) {
      throw new Error('frame PNG must be 1..524288 bytes');
    }
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > MAX_FRAME_DIMENSION || height > MAX_FRAME_DIMENSION) {
      throw new Error('frame dimensions must be integers in 1..128');
    }

    const imageHash = await hashBytes(imageBytes);
    if (typeof imageHash !== 'string' || !/^[0-9a-f]{64}$/.test(imageHash)) {
      throw new Error('SHA-256 must return a 64-character lowercase hex digest');
    }
    const imageLength = imageBytes.byteLength;
    const frameChunkLength = paddedLength(imageLength);
    const document = {
      schemaVersion: 1,
      type: 'frames',
      id,
      version: '1.0.0',
      generator: 'TankMech Assets editor 0.1.0',
      entries: [
        {
          key: 'frame-000',
          kind: 'image',
          chunk: 0,
          byteOffset: 0,
          byteLength: imageLength,
          mime: 'image/png',
          width,
          height,
          sha256: imageHash,
        },
      ],
      chunks: [{ type: 'FRM0', length: frameChunkLength, byteLength: imageLength, sha256: imageHash }],
    };
    const jsonBytes = TEXT_ENCODER.encode(JSON.stringify(document));
    const jsonLength = paddedLength(jsonBytes.byteLength);
    if (jsonLength > MAX_JSON_BYTES) throw new Error('frame metadata exceeds the 256 KiB JSON limit');
    const totalLength = 20 + jsonLength + 8 + frameChunkLength;
    if (totalLength > MAX_CONTAINER_BYTES) throw new Error('frame container exceeds the 8 MiB limit');

    const output = new Uint8Array(totalLength);
    const view = new DataView(output.buffer);
    writeText(output, 0, 'TM01');
    view.setUint32(4, 1, true);
    view.setUint32(8, totalLength, true);
    view.setUint32(12, jsonLength, true);
    writeText(output, 16, 'JSON');
    output.set(jsonBytes, 20);
    output.fill(0x20, 20 + jsonBytes.byteLength, 20 + jsonLength);

    const chunkOffset = 20 + jsonLength;
    view.setUint32(chunkOffset, frameChunkLength, true);
    writeText(output, chunkOffset + 4, 'FRM0');
    output.set(imageBytes, chunkOffset + 8);
    return output;
  }

  const api = { encodeTmFrames };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.TankMechTmFrames = api;
})(typeof globalThis === 'object' ? globalThis : this);