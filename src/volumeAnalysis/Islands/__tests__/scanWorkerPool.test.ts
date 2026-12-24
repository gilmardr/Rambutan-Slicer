import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';

import { detectVoxelIslands, scanWorkerCount } from '../detect';

test('the worker pool shrinks when the copies of the model would not fit', () => {
  const million = 1_000_000 * 36;
  assert.equal(scanWorkerCount(24, 2000, million), 24);
  assert.equal(scanWorkerCount(24, 2000, 5 * million), 11);
  assert.equal(scanWorkerCount(24, 2000, 100 * million), 1);
  assert.equal(scanWorkerCount(24, 3, million), 3);
});

test('a scan worker that dies fails the scan instead of hanging it', async () => {
  let live = 0;
  class DyingWorker {
    onerror: ((event: { message: string }) => void) | null = null;
    constructor() { live++; }
    addEventListener() {}
    removeEventListener() {}
    terminate() { live--; }
    postMessage(message: { type: string }) {
      if (message.type === 'layer') queueMicrotask(() => this.onerror?.({ message: 'out of memory' }));
    }
  }
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: DyingWorker });
  try {
    await assert.rejects(
      detectVoxelIslands(
        {
          positions: new Float32Array(9),
          bbox: new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 1, 1)),
        },
        0.1,
        { pxMm: 0.5, supportBufferMm: 0.5 } as Parameters<typeof detectVoxelIslands>[2],
      ),
      /out of memory/,
    );
    assert.equal(live, 0);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'Worker', previous);
    else Reflect.deleteProperty(globalThis, 'Worker');
  }
});
