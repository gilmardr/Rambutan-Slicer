'use client';

import { useEffect } from 'react';
import {
  getSavedUiScale,
  subscribeToUiScale,
} from '@/components/settings/uiScalePreference';

/**
 * Scales from the 1080p reference up to 135% at 4K in CSS pixels.
 * The shorter dimension keeps ultrawide screens with less vertical room compact.
 * Logical pixels account for the display scaling already applied by the OS.
 */
function computeScreenSizeFactor(width: number, height: number): number {
  const equivalentWidth = Math.min(width, height * 16 / 9);
  const factor = 1 + (equivalentWidth / 1920 - 1) * 0.35;
  return Math.round(Math.max(0.85, Math.min(1.35, factor)) * 100) / 100;
}

/**
 * Applies the effective UI zoom as native webview zoom (`Webview::setZoom`):
 *
 *   effective zoom = user UI scale × screen-size factor
 *
 * 100% user scale means "adapt automatically to the screen" (the screen factor
 * does the work); other values are a manual multiplier on top. `window.screen`
 * dimensions are DPI-normalized and unaffected by webview zoom, so the factor
 * is stable and there's no feedback loop. Native page zoom scales the whole
 * interface uniformly and keeps all `getBoundingClientRect()` / pointer math
 * consistent, so the 3D canvas, gizmos, and picking stay correct. No-op outside
 * a Tauri webview (e.g. browser dev).
 */
export function useUiScale() {
  useEffect(() => {
    if (typeof window === 'undefined') return;

    let cancelled = false;
    let lastZoom = 0;

    const applyScale = async () => {
      if (cancelled) return;
      try {
        const { isTauri } = await import('@tauri-apps/api/core');
        if (!isTauri()) return;
        const { getCurrentWebview } = await import('@tauri-apps/api/webview');

        const userScale = getSavedUiScale();
        const { width, height } = window.screen;
        const screenFactor = computeScreenSizeFactor(width, height);
        const effectiveZoom = userScale * screenFactor;

        if (Math.abs(effectiveZoom - lastZoom) < 0.001) return;
        lastZoom = effectiveZoom;

        await getCurrentWebview().setZoom(effectiveZoom);
      } catch {
        // Not running inside a Tauri webview, or zoom not permitted — ignore.
      }
    };

    // Apply on startup...
    void applyScale();

    // ...on UI-scale preference change, and on window resize / monitor move
    // (the screen factor may change when the window lands on another display).
    const unsubscribe = subscribeToUiScale(() => {
      void applyScale();
    });
    window.addEventListener('resize', applyScale);

    return () => {
      cancelled = true;
      unsubscribe();
      window.removeEventListener('resize', applyScale);
    };
  }, []);
}
