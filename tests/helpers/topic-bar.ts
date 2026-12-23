/**
 * Test helper: the lowest bar for opening a new topic. Writes
 * `topics.new_min_notes`, `topics.new_min_note_sessions` and
 * `topics.new_min_note_days` as 1 into a store, the way a person sets
 * them (`o2b brain settings set`: a human `setting-set` record).
 *
 * For tests whose records come through a tool, a command or a server that
 * writes on the wall clock (an MCP call, a CLI run, a dream pass), so their
 * notes cannot be spread over the sessions and days the shipped bar asks
 * for, and whose subject is not the bar. A group of rule signals alone
 * still never opens a topic: the bar counts notes and decisions only.
 */
import { appendRecords } from "../../src/core/store/appender.ts";
import {
  SETTING_SET_KIND,
  SETTING_TOPIC_MIN_NOTE_DAYS,
  SETTING_TOPIC_MIN_NOTE_SESSIONS,
  SETTING_TOPIC_MIN_NOTES,
} from "../../src/core/store/constants.ts";
import type { StoreHandle } from "../../src/core/store/store-handle.ts";

/** The three bar settings at their lowest value. */
export const LOWEST_TOPIC_BAR: Readonly<Record<string, number>> = Object.freeze({
  [SETTING_TOPIC_MIN_NOTES]: 1,
  [SETTING_TOPIC_MIN_NOTE_SESSIONS]: 1,
  [SETTING_TOPIC_MIN_NOTE_DAYS]: 1,
});

/** Set the lowest bar for a new topic in `store`'s shared settings. */
export function lowestTopicBar(store: StoreHandle, options: { now?: () => number } = {}): void {
  appendRecords(
    store,
    Object.entries(LOWEST_TOPIC_BAR).map(([key, value]) => ({
      partition: "shared" as const,
      stream: "settings" as const,
      kind: SETTING_SET_KIND,
      agent: "o2b",
      body: { authority: "human", key, value },
    })),
    options.now === undefined ? {} : { now: options.now },
  );
}
