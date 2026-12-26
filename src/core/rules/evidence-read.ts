import { storePreferenceEntry } from "./preference-store.ts";
import {
  EVIDENCE_LOG_EVENTS,
  matchEvidenceForSlug,
  type CollectEvidenceOptions,
} from "./evidence.ts";
import { logDayReader, storeLogDaysReport } from "../audit/log-days.ts";
import type { BrainLogEntry } from "../brain/log.ts";

export interface EvidenceDay {
  readonly date: string;
  readonly entries: ReadonlyArray<BrainLogEntry>;
}

/** Read each evidence day once, in the pass's checkpoint order. */
export function readEvidenceDays(
  vault: string | null,
  checkpoint: () => void = () => {},
  configPath?: string,
): EvidenceDay[] {
  const log = logDayReader(vault, {
    eventTypes: EVIDENCE_LOG_EVENTS,
    ...(configPath !== undefined ? { configPath } : {}),
  });
  const days: EvidenceDay[] = [];
  for (const date of log.dates) {
    checkpoint();
    days.push({ date, entries: log.day(date).entries });
  }
  return days;
}

/**
 * {@link readEvidenceDays} of a store, with the parts of its log that could
 * not be read: for a caller that decides by what is not there.
 */
export function readStoreEvidence(
  vault: string | null,
  configPath: string,
): {
  readonly days: ReadonlyArray<EvidenceDay>;
  readonly unreadable: ReadonlyArray<string>;
  /** Whether a use was left out because its text has not arrived. */
  readonly skippedPending: boolean;
} {
  return storeLogDaysReport(vault, { configPath, eventTypes: EVIDENCE_LOG_EVENTS });
}

/** Sorted list of `YYYY-MM-DD` log days actually on disk, newest first. */
export function listLogDays(vault: string): string[] {
  try {
    return logDayReader(vault).dates.toReversed();
  } catch {
    return [];
  }
}

/** Whether a private event can count toward the named preference. */
export function privateEvidenceCounts(
  slug: string,
  entryOf: (slug: string) => ReturnType<typeof storePreferenceEntry> = (each) =>
    storePreferenceEntry(each),
): boolean {
  try {
    return entryOf(slug)?.private === true;
  } catch {
    return false;
  }
}

/** Read-backed compatibility API for callers outside a dream pass. */
export function collectEvidenceForSlug(
  vault: string | null,
  slug: string,
  opts: CollectEvidenceOptions,
) {
  let events: BrainLogEntry[];
  try {
    const cutoff = opts.sinceIso.length > 0 ? opts.sinceIso : null;
    const log = logDayReader(vault, {
      ...(cutoff !== null ? { from: cutoff.slice(0, 10) } : {}),
      eventTypes: EVIDENCE_LOG_EVENTS,
    });
    events = log.dates.flatMap((date) => log.day(date).entries);
  } catch {
    return { applied: [], violated: [] };
  }
  return matchEvidenceForSlug(events, slug, opts, (each) => privateEvidenceCounts(each));
}
