import assert from 'node:assert/strict';
import test from 'node:test';

import { scanMeshMinima } from '../meshMinima';
import { invokeSoupScan } from '../nativeSoupScan';

type Call = { command: string; body: unknown; headers: Record<string, string> };

/** Stands in for the desktop bridge and records what crosses it. */
function withBridge(answer: unknown, run: (calls: Call[]) => Promise<void>): Promise<void> {
  const calls: Call[] = [];
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const invoke = async (command: string, body: unknown, options?: { headers?: Record<string, string> }) => {
    calls.push({ command, body, headers: options?.headers ?? {} });
    return answer;
  };
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { document: {}, __TAURI_INTERNALS__: { invoke } },
  });
  return run(calls).finally(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  });
}

test('a soup scan sends the positions as raw bytes, never as JSON', async () => {
  await withBridge({ regions: [] }, async (calls) => {
    const backing = new Float32Array([99, 0, 0, 1, 1, 0, 1, 0, 1, 1]);
    // A view into a larger buffer: only its own floats may be sent.
    await invokeSoupScan('scan_overhangs', backing.subarray(1), { pxMm: 0.25, label: 'C:\\peças\\ação.stl' });

    assert.equal(calls.length, 1);
    const { body, headers } = calls[0];
    assert.ok(body instanceof Uint8Array);
    assert.deepEqual(
      Array.from(new Float32Array(body.slice().buffer)),
      [0, 0, 1, 1, 0, 1, 0, 1, 1],
    );
    assert.match(headers['x-scan-options'], /^[\x21-\x7e]+$/);
    assert.deepEqual(
      JSON.parse(decodeURIComponent(headers['x-scan-options'])),
      { pxMm: 0.25, label: 'C:\\peças\\ação.stl' },
    );
  });
});

test('the minima scan goes through the raw path and maps its answer', async () => {
  const answer = [{ vertexIndex: 3, position: { x: 1, y: 2, z: 3 }, seedTriangleId: 7 }];
  await withBridge(answer, async (calls) => {
    const minima = await scanMeshMinima(new Float32Array(9), 2);

    assert.ok(calls[0].body instanceof Uint8Array);
    assert.equal(minima.length, 1);
    assert.equal(minima[0].baseZ, 3);
    assert.equal(minima[0].seedTriangleId, 7);
  });
});
