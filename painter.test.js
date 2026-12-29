const assert = require('node:assert/strict');
const test = require('node:test');
const {
  linePoints,
  rectPoints,
  floodFill,
  createHistory,
} = require('./painter.js');

test('linePoints traces horizontal, vertical, diagonal, and single-point lines', () => {
  assert.deepEqual(linePoints(2, 3, 2, 3), [[2, 3]]);
  assert.deepEqual(linePoints(0, 1, 3, 1), [
    [0, 1],
    [1, 1],
    [2, 1],
    [3, 1],
  ]);
  assert.deepEqual(linePoints(2, 4, 2, 1), [
    [2, 4],
    [2, 3],
    [2, 2],
    [2, 1],
  ]);
  assert.deepEqual(linePoints(0, 0, 3, 3), [
    [0, 0],
    [1, 1],
    [2, 2],
    [3, 3],
  ]);
});

test('rectPoints builds outline and filled rectangles regardless of drag direction', () => {
  const outline = rectPoints(3, 3, 1, 1, false);
  assert.equal(outline.length, 8);
  assert.ok(!outline.some(([x, y]) => x === 2 && y === 2));
  assert.ok(outline.some(([x, y]) => x === 1 && y === 1));
  assert.ok(outline.some(([x, y]) => x === 3 && y === 3));

  const filled = rectPoints(3, 3, 1, 1, true);
  assert.equal(filled.length, 9);
  assert.ok(filled.some(([x, y]) => x === 2 && y === 2));
});

test('floodFill fills bounded region, transparent areas, erases with null, and no-ops on same color', () => {
  // Draw a 4x4 outline inside a 6x6 grid (interior is (2,2), (3,2), (2,3), (3,3))
  const pixels = new Map();
  for (const [x, y] of rectPoints(1, 1, 4, 4, false)) {
    pixels.set(`${x},${y}`, '#181818');
  }

  // Fill transparent interior
  const filled = floodFill(pixels, 6, 2, 2, '#46e0b0');
  assert.equal(pixels.has('2,2'), false); // original map not mutated
  assert.equal(filled.get('2,2'), '#46e0b0');
  assert.equal(filled.get('3,3'), '#46e0b0');
  assert.equal(filled.has('0,0'), false); // outside border untouched
  assert.equal(filled.get('1,1'), '#181818'); // border untouched

  // Same-color fill is a no-op
  const noop = floodFill(filled, 6, 2, 2, '#46e0b0');
  assert.equal(noop.size, filled.size);
  assert.equal(noop.get('2,2'), '#46e0b0');

  // Erase connected interior using null
  const erased = floodFill(filled, 6, 2, 2, null);
  assert.equal(erased.has('2,2'), false);
  assert.equal(erased.has('3,3'), false);
  assert.equal(erased.get('1,1'), '#181818');

  // Fill transparent full 64x64 grid iteratively without overflowing
  const large = floodFill(new Map(), 64, 0, 0, '#d0d0d0');
  assert.equal(large.size, 64 * 64);
});

test('createHistory supports undo, redo, branch truncation, and maxSteps limit', () => {
  const history = createHistory(3);
  assert.equal(history.canUndo(), false);
  assert.equal(history.canRedo(), false);

  const s0 = new Map();
  const s1 = new Map([['0,0', '#ffffff']]);
  const s2 = new Map([['0,0', '#ffffff'], ['1,0', '#d0d0d0']]);
  const s3 = new Map([['0,0', '#ffffff'], ['1,0', '#d0d0d0'], ['2,0', '#909090']]);

  history.push(s0);
  history.push(s1);
  history.push(s2);
  assert.equal(history.canUndo(), true);
  assert.equal(history.canRedo(), false);

  // Undo s3 -> s2
  const u1 = history.undo(s3);
  assert.deepEqual([...u1.entries()], [...s2.entries()]);
  assert.equal(history.canRedo(), true);

  // Redo s2 -> s3
  const r1 = history.redo(u1);
  assert.deepEqual([...r1.entries()], [...s3.entries()]);
  assert.equal(history.canRedo(), false);

  // Undo and push new branch truncates redo stack
  history.undo(s3);
  assert.equal(history.canRedo(), true);
  history.push(new Map([['5,5', '#46e0b0']]));
  assert.equal(history.canRedo(), false);

  // Max steps limit drops oldest entry (maxSteps = 3)
  history.push(new Map([['6,6', '#46e0b0']]));
  let undos = 0;
  let current = new Map();
  while (history.canUndo()) {
    current = history.undo(current);
    undos++;
  }
  assert.equal(undos, 3);

  history.clear();
  assert.equal(history.canUndo(), false);
  assert.equal(history.canRedo(), false);
});

test('createHistory clones both pixels and trimPixels Maps on object snapshots', () => {
  const history = createHistory(10);
  const s0 = {
    gridSize: 16,
    pixels: new Map([['1,1', '#ffffff']]),
    trimPixels: new Map([['2,2', '#45c3b8']]),
  };
  history.push(s0);

  // Mutating original maps after push must not affect saved snapshot
  s0.pixels.set('1,2', '#d0d0d0');
  s0.trimPixels.set('2,3', '#d04a4a');

  const undone = history.undo(s0);
  assert.equal(undone.gridSize, 16);
  assert.deepEqual([...undone.pixels.entries()], [['1,1', '#ffffff']]);
  assert.deepEqual([...undone.trimPixels.entries()], [['2,2', '#45c3b8']]);

  const redone = history.redo(undone);
  assert.equal(redone.pixels.size, 2);
  assert.equal(redone.trimPixels.size, 2);
});

test('createHistory deep-clones clips snapshots', () => {
  const history = createHistory(10);
  const f0 = new Map([['0,0', '#ffffff']]);
  const f1 = new Map([['1,0', '#d0d0d0']]);
  const m0 = new Map([['2,0', '#909090']]);
  const s0 = {
    gridSize: 16,
    pixels: f0,
    trimPixels: new Map(),
    clips: {
      idle: { fps: 6, frames: [f0, f1] },
      move: { fps: 8, frames: [m0] },
    },
  };
  history.push(s0);

  // Mutating original frames and arrays after push must not affect saved snapshot
  f0.set('0,1', '#46e0b0');
  f1.clear();
  s0.clips.move.frames.push(new Map([['3,0', '#505050']]));
  s0.clips.idle.fps = 12;

  const undone = history.undo(s0);
  assert.equal(undone.clips.idle.fps, 6);
  assert.equal(undone.clips.idle.frames.length, 2);
  assert.deepEqual([...undone.clips.idle.frames[0].entries()], [['0,0', '#ffffff']]);
  assert.deepEqual([...undone.clips.idle.frames[1].entries()], [['1,0', '#d0d0d0']]);
  assert.equal(undone.clips.move.frames.length, 1);
  assert.deepEqual([...undone.clips.move.frames[0].entries()], [['2,0', '#909090']]);

  const redone = history.redo(undone);
  assert.equal(redone.clips.idle.fps, 12);
  assert.equal(redone.clips.move.frames.length, 2);
});
