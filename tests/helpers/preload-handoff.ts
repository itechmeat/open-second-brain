/**
 * What the common preload (`tests/setup.ts`) hands to a preload that runs
 * after it in the same test process: the shared MCP preload
 * (`tests/helpers/shared-mode-preload.ts`) attributes its temp roots to
 * the real-home guard the common preload installed, and creates them
 * beside the per-run temp root rather than inside it, as the other roots
 * that own their teardown do.
 *
 * Module state: every preload of one test global loads this one module,
 * and a fresh global (`--isolate`) runs its preloads again.
 */

/** The common preload's guard attribution and the temp directory it found. */
export interface PreloadHandoff {
  readonly attributeTo: (roots: string[]) => void;
  readonly outerTmpdir: string;
}

let current: PreloadHandoff | null = null;

/** Called once by the common preload before it redirects the temp directory. */
export function handOff(handoff: PreloadHandoff): void {
  current = handoff;
}

/** The common preload's handoff; a preload run without the common one is refused. */
export function preloadHandoff(): PreloadHandoff {
  if (current === null) {
    throw new Error(
      "tests/setup.ts did not run before this preload; run the suite through bunfig.toml",
    );
  }
  return current;
}
