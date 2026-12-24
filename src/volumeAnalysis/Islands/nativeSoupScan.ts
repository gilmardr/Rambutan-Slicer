/** Mirrors `OPTIONS_HEADER` in `src-tauri/src/soup_request.rs`. */
const OPTIONS_HEADER = 'x-scan-options';

/**
 * Run a native scan over a world-space triangle soup.
 *
 * The positions go as the raw request body. Sent as a JSON array they had to be
 * turned into text on the main thread, about 165 MB per million triangles, which
 * froze the window for seconds whenever auto supports ran on a dense model.
 * The options travel percent-encoded in a header, which carries ASCII only.
 */
export async function invokeSoupScan<T>(
  command: 'scan_overhangs' | 'scan_mesh_minima',
  positions: Float32Array,
  options: Record<string, unknown>,
): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  const body = new Uint8Array(positions.buffer, positions.byteOffset, positions.byteLength);
  return invoke<T>(command, body, {
    headers: {
      'Content-Type': 'application/octet-stream',
      [OPTIONS_HEADER]: encodeURIComponent(JSON.stringify(options)),
    },
  });
}
