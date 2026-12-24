/**
 * The golden fixture of one repair rule: a small invented store with the
 * defect, the targets the rule must find, and the cases the conformance
 * suite drives over every rule (`../conformance.test.ts`).
 */

import type { StoreHandle } from "../../../../src/core/store/store-handle.ts";

export interface RepairFixture {
  /** The rule id; the fixture file is named after it. */
  readonly rule: string;
  /** Seed the defect; the targets the rule must find. */
  seed(store: StoreHandle): string[];
  /**
   * Append, as an older machine that still writes the old shape, more
   * records with the defect after the repair ran; the new targets.
   */
  olderMachine?(store: StoreHandle): string[];
  /**
   * Seed a violating record that carries the owner's authority; its
   * target, which the rule must leave as it is.
   */
  ownerHeld?(store: StoreHandle): string;
}
