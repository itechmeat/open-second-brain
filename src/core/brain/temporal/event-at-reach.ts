/**
 * The per-event rule of `../log-events-at-reach.ts` for the temporal
 * events the briefs and the event readers render: an event naming a
 * record the reader cannot read is dropped, and a dream is trimmed to its
 * readable transitions. The rule itself, `recordRefs` and the transition
 * trim, is storage's; rendering a temporal event stays here, above it
 * (design Decision 2 of the change `decouple-storage-and-diagnostics`).
 */

import type { ArtifactRefView } from "../artifact-ref-view.ts";
import {
  artifactShown,
  DREAM_SUMMARY_SLOTS,
  recordShown,
  textShown,
  trimTransitions,
} from "../log-events-at-reach.ts";
import { isBrainLogRel } from "../path-constants.ts";
import { BRAIN_LOG_EVENT_KIND } from "../../paths/index.ts";
import type { DreamSummarySlots, TemporalEvent } from "./types.ts";

/**
 * The event as a reader behind `refs` may see it, or `null` when it names
 * a record the reader cannot read. See the module docblock for the rule.
 *
 * The page an event was read from is asked too, except a Brain log page:
 * every log event comes from one, and its own verdict below local reach
 * is the reason this per-event rule exists.
 */
export function eventAtReach(refs: ArtifactRefView, ev: TemporalEvent): TemporalEvent | null {
  // An event of the store's `private` partition is withheld below local
  // reach whatever it names, as in `logEntryAtReach`.
  if (refs.withholdsPrivate === true && ev.fromPrivatePartition === true) return null;
  if (refs.filtersNothing) return ev;
  if (!isBrainLogRel(ev.source.path) && !refs.visible(ev.source.path)) return null;
  if (ev.kind !== BRAIN_LOG_EVENT_KIND.dream) {
    const { at, prefId, artifact, text, reason } = ev;
    const shown =
      (prefId === undefined || recordShown(refs, prefId, at)) &&
      (artifact === undefined || artifactShown(refs, artifact, at)) &&
      [text, reason].every((each) => each === undefined || textShown(refs, each, at));
    return shown ? ev : null;
  }
  const summary = ev.dreamSummary;
  if (summary === undefined) return ev;
  const trimmed = trimTransitions(
    refs,
    DREAM_SUMMARY_SLOTS.map((slot) => [slot, summary[slot]] as const),
    ev.at,
  );
  if (trimmed === "unchanged") return ev;
  if (trimmed === null) return null;
  const dreamSummary: DreamSummarySlots = Object.freeze(Object.fromEntries(trimmed));
  return Object.freeze({ ...ev, dreamSummary });
}
