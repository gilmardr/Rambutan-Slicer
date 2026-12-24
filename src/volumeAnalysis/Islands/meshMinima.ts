import * as THREE from 'three';
import { isTauriRuntime } from '@/utils/tauriRuntime';
import { invokeSoupScan } from './nativeSoupScan';
import type { DetectedIsland } from './types';

/** Raw shape returned by the `scan_mesh_minima` Tauri command (camelCase). */
interface RawLocalMinimum {
  vertexIndex: number;
  position: { x: number; y: number; z: number };
  seedTriangleId: number;
}

/**
 * Invoke the stateless Rust mesh-minima scanner on world-space (build-plate)
 * positions and map the result to unified {@link DetectedIsland}s (source
 * 'minima'). A plain browser returns no minima
 * without trying to invoke a desktop command. No ROIs, no brushes — just coordinates.
 */
export async function scanMeshMinima(positions: Float32Array, k?: number): Promise<DetectedIsland[]> {
  if (!isTauriRuntime()) return [];

  const raw = await invokeSoupScan<RawLocalMinimum[]>('scan_mesh_minima', positions, { k });
  return raw.map((m, i) => ({
    id: `m${i}`,
    source: 'minima' as const,
    contact: new THREE.Vector3(m.position.x, m.position.y, m.position.z),
    baseZ: m.position.z,
    vertexIndex: m.vertexIndex,
    seedTriangleId: m.seedTriangleId,
  }));
}
