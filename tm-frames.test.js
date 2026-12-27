const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const test = require('node:test');
const { encodeTmFrames } = require('./tm-frames.js');

const frameBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d]);

function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

test('encodes a bounded .tmframes container with hashed FRM0 image data', async () => {
  const bytes = await encodeTmFrames('painted-unit', frameBytes, 16, 16, sha256Hex);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jsonLength = view.getUint32(12, true);
  const chunkOffset = 20 + jsonLength;
  const chunkLength = view.getUint32(chunkOffset, true);
  const jsonText = new TextDecoder().decode(bytes.subarray(20, chunkOffset));
  const document = JSON.parse(jsonText);

  assert.equal(new TextDecoder().decode(bytes.subarray(0, 4)), 'TM01');
  assert.equal(view.getUint32(4, true), 1);
  assert.equal(view.getUint32(8, true), bytes.byteLength);
  assert.equal(new TextDecoder().decode(bytes.subarray(16, 20)), 'JSON');
  assert.equal(document.type, 'frames');
  assert.equal(document.id, 'painted-unit');
  assert.deepEqual(document.entries[0], {
    key: 'frame-000',
    kind: 'image',
    chunk: 0,
    byteOffset: 0,
    byteLength: frameBytes.byteLength,
    mime: 'image/png',
    width: 16,
    height: 16,
    sha256: sha256Hex(frameBytes),
  });
  assert.equal(document.chunks[0].type, 'FRM0');
  assert.equal(document.chunks[0].length, chunkLength);
  assert.equal(document.chunks[0].byteLength, frameBytes.byteLength);
  assert.equal(document.chunks[0].sha256, sha256Hex(frameBytes));
  assert.equal(new TextDecoder().decode(bytes.subarray(chunkOffset + 4, chunkOffset + 8)), 'FRM0');
  assert.deepEqual(bytes.subarray(chunkOffset + 8, chunkOffset + 8 + frameBytes.byteLength), frameBytes);
  assert.equal(chunkLength % 4, 0);
  assert.equal(bytes.byteLength % 4, 0);
});

test('rejects invalid identifiers, empty images and dimensions outside the frame limit', async () => {
  await assert.rejects(encodeTmFrames('../escape', frameBytes, 16, 16, sha256Hex), /id must be/);
  await assert.rejects(encodeTmFrames('unit', new Uint8Array(), 16, 16, sha256Hex), /frame PNG must be/);
  await assert.rejects(encodeTmFrames('unit', frameBytes, 129, 16, sha256Hex), /frame dimensions must be/);
});