/**
 * The scan record of one signal and the archive plan of one signal, as
 * the dream pass (`src/core/dream/dream-plan.ts`, which re-exports them by
 * name) and the signal archive step (`src/core/rules/signal-archive.ts`)
 * exchange them.
 */

import type { BrainSignal } from "../../brain/types.ts";

export interface SignalRecord {
  readonly path: string;
  readonly signal: BrainSignal;
  /** The event time selected by the dream window; absent outside a pass. */
  readonly effectiveTime?: string;
  /** True iff the file lives in `inbox/` (not `processed/` or `archived/`). */
  readonly active: boolean;
  /**
   * True iff the file lives in `inbox/archived/`: an inbox signal a previous
   * pass archived because it had left the contradiction window unconsumed.
   */
  readonly archived?: true;
  /**
   * The record's normalised `visibility:` tokens (`pageVisibility`), read by
   * the scan. A preference the pass drafts from records carries the
   * strictest of theirs, so a page drafted from reserved text stays
   * reserved. Absent (or empty) means default visibility.
   */
  readonly visibility?: ReadonlyArray<string>;
}

export interface SignalArchivePlan {
  readonly id: string;
  /** Absolute path of the inbox file. */
  readonly path: string;
}
