/**
 * The pulse block of a session (design D11): the open and answered
 * items of the session's group, rendered from the snapshot within
 * `PULSE_BLOCK_CHARS` in the host's own measure:
 *
 *     Pulse board (<language>), project <p>: <o> open, <a> answered, <s> stale.
 *     =<n> <kind>[ <blocked|continuing>][ stale]: <summary cut to fit>
 *     ...
 *     Replies waiting: =<n>, =<n>. Read and write with brain_pulse.
 *     +<k> more
 *
 * Items in board order (blocked first); a group with no open or answered
 * item, and a session with no group, get no block at all. The session
 * start hook and `brain_context` deliver the same text, fenced as
 * untrusted: the agents wrote the summaries.
 */

import { fenceUntrustedContent } from "../brain/untrusted-source.ts";
import { PULSE_BLOCK_CHARS } from "./constants.ts";
import { openPulseStore } from "./handler.ts";
import { pulseGroupOf } from "./identity.ts";
import { readPulseSnapshot, refreshPulse } from "./snapshot.ts";
import type { PulseSnapshot, SnapshotItem } from "./types.ts";

/** The fence origin of the block. */
export const PULSE_BLOCK_ORIGIN = "pulse-board";

const CUT = "...";
/** Fewer code points of a summary than this are not worth a line. */
const MIN_SUMMARY = 12;

export interface PulseBlockOptions {
  /** The host's measure (UTF-16 code units by default). */
  readonly measure?: (text: string) => number;
  /** The budget in that measure (default {@link PULSE_BLOCK_CHARS}). */
  readonly maxChars?: number;
}

const utf16 = (text: string): number => text.length;

function itemPrefix(item: SnapshotItem): string {
  const waiting = item.waiting === null ? "" : ` ${item.waiting}`;
  return `=${item.number} ${item.kind}${waiting}${item.stale ? " stale" : ""}: `;
}

/** The block's text for `group`, or "" when it has no open or answered item. */
function renderPulseBlock(
  snapshot: PulseSnapshot,
  group: string | null,
  options: PulseBlockOptions = {},
): string {
  if (group === null) return "";
  const live = (snapshot.groups.find((g) => g.project === group)?.items ?? []).filter(
    (i) => i.state === "open" || i.state === "answered",
  );
  if (live.length === 0) return "";
  const measure = options.measure ?? utf16;
  const max = options.maxChars ?? PULSE_BLOCK_CHARS;
  const answered = live.filter((i) => i.state === "answered");
  const header =
    `Pulse board (${snapshot.language}), project ${group}: ` +
    `${live.length - answered.length} open, ${answered.length} answered, ` +
    `${live.filter((i) => i.stale).length} stale.`;
  const text = (lines: ReadonlyArray<string>, footer: string, more: number): string =>
    [header, ...lines, footer, ...(more > 0 ? [`+${more} more`] : [])].join("\n");

  // The replies line names every answered item that fits, and counts the rest.
  const footerOf = (shown: number): string => {
    if (answered.length === 0) return "Read and write with brain_pulse.";
    const names = answered.slice(0, shown).map((i) => `=${i.number}`);
    const rest = answered.length - shown;
    return `Replies waiting: ${[...names, ...(rest > 0 ? [`+${rest}`] : [])].join(", ")}. Read and write with brain_pulse.`;
  };
  let replies = answered.length;
  while (replies > 0 && measure(text([], footerOf(replies), live.length)) > max) replies -= 1;
  const footer = footerOf(replies);

  const lines: string[] = [];
  for (const item of live) {
    const more = live.length - lines.length - 1;
    const prefix = itemPrefix(item);
    const whole = prefix + item.summary;
    if (measure(text([...lines, whole], footer, more)) <= max) {
      lines.push(whole);
      continue;
    }
    // The summary cut to the longest prefix that fits, if one worth a line does.
    const points = [...item.summary];
    let low = MIN_SUMMARY;
    let high = points.length - 1;
    let best: string | null = null;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const line = prefix + points.slice(0, mid).join("").trimEnd() + CUT;
      if (measure(text([...lines, line], footer, more)) <= max) {
        best = line;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    if (best !== null) lines.push(best);
    break;
  }
  return text(lines, footer, live.length - lines.length);
}

/** What {@link pulseSessionBlock} takes. */
export interface PulseSessionInput extends PulseBlockOptions {
  readonly vault: string | null;
  readonly workspaceDir: string | null;
  readonly configPath?: string;
  /**
   * How long the refresh may wait for its lock (design D5), passed by the
   * hooks; absent (`brain_context`): the store lock wait.
   */
  readonly budgetMs?: number;
}

/**
 * The fenced block of the session's group after a refresh of the
 * snapshot, or "" off the store, with no group, with nothing to show, or
 * on any failure. Appends no record. When the board stream cannot be read
 * whole, a hook (a caller with a lock budget) answers from the snapshot on
 * disk, and `brain_context` from the fold made in memory (design D5 step 2).
 */
export function pulseSessionBlock(input: PulseSessionInput): string {
  try {
    const opened = openPulseStore(input.configPath);
    if (opened.store === null) return "";
    const refreshed = refreshPulse(opened.store, {
      now: Date.now,
      ...(input.configPath !== undefined ? { configPath: input.configPath } : {}),
      ...(input.budgetMs !== undefined ? { budgetMs: input.budgetMs } : {}),
    });
    const snapshot =
      refreshed.incomplete.length > 0 && input.budgetMs !== undefined
        ? readPulseSnapshot(opened.store)
        : refreshed.snapshot;
    if (snapshot === null) return "";
    const group = pulseGroupOf(input.workspaceDir, input.vault);
    const text = renderPulseBlock(snapshot, group, {
      ...(input.measure !== undefined ? { measure: input.measure } : {}),
      ...(input.maxChars !== undefined ? { maxChars: input.maxChars } : {}),
    });
    return text === "" ? "" : fenceUntrustedContent(text, PULSE_BLOCK_ORIGIN);
  } catch {
    return "";
  }
}
