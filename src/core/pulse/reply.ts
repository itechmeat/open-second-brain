/**
 * The owner's reply lines (design D10; spec `pulse-session` "A reply
 * line has an exact grammar", "Fenced code blocks hold no reply", "The
 * prompt hook injects the item line and writes nothing", "A reply to
 * another group's item is reported and left untouched").
 *
 * A reply line starts in its first column with `=` and an item number,
 * followed by the end of the line or white space. Lines inside a fenced
 * code block, fence lines included, are no replies, nor are lines that
 * start with `>`. The prompt hook injects one line per reply naming what
 * the number names on the board; it never writes the board, so this
 * module reads the snapshot only.
 */

import { cutText } from "./read.ts";
import type { PulseSnapshot, SnapshotItem } from "./types.ts";

/** At most this many reply lines of one prompt are handled. */
export const PULSE_REPLY_LINES_MAX = 5;

/** A summary in an injected line is cut to this many code points. */
export const PULSE_REPLY_SUMMARY = 300;

/**
 * A reply: `=`, a number (one to nine digits not starting with `0`,
 * optionally `.` and one to nine more), then the end of the line or white
 * space. Backtracking to a shorter number still meets a character that is
 * not white space, so `=1.0`, `=12abc` and `=1@dev-b` match nothing.
 */
const REPLY_RE = /^=([1-9][0-9]{0,8}(?:\.[1-9][0-9]{0,8})?)(?=$|\s)/;

/** A fence opener: at most three spaces, then three or more backticks or tildes. */
const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})/;
/** A fence closer: the run alone on its line, after at most three spaces. */
const FENCE_CLOSE_RE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

/**
 * The lines of a prompt that are neither inside a fenced code block nor a
 * fence line. The fence rule is the one the feature catalog uses for
 * Markdown (`withoutFencedBlocks` in `scripts/feature-catalog.ts`, which
 * the package does not ship): a backtick fence opens only when the rest of
 * its line holds no backtick, a fence closes on a run of its own character
 * at least as long, and an unclosed fence runs to the end.
 */
function linesOutsideFences(prompt: string): string[] {
  const out: string[] = [];
  let fence: { readonly char: string; readonly length: number } | null = null;
  for (const raw of prompt.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (fence === null) {
      const run = FENCE_OPEN_RE.exec(line);
      const marker = run?.[1];
      if (marker === undefined || run === null) {
        out.push(line);
        continue;
      }
      if (marker.startsWith("`") && line.slice(run[0].length).includes("`")) {
        out.push(line);
        continue;
      }
      fence = { char: marker[0]!, length: marker.length };
      continue;
    }
    const closing = FENCE_CLOSE_RE.exec(line)?.[1];
    if (closing !== undefined && closing[0] === fence.char && closing.length >= fence.length) {
      fence = null;
    }
  }
  return out;
}

/** The numbers the prompt's reply lines name, in prompt order, at most five. */
export function replyNumbers(prompt: string): string[] {
  const numbers: string[] = [];
  for (const line of linesOutsideFences(prompt)) {
    const match = REPLY_RE.exec(line);
    if (match === null) continue;
    numbers.push(match[1]!);
    if (numbers.length === PULSE_REPLY_LINES_MAX) break;
  }
  return numbers;
}

/** An item on the board with its group. */
interface NamedItem {
  readonly item: SnapshotItem;
  readonly project: string;
}

/** Whether a printed number is `number` or its displaced form `<number>@<device>`. */
const namesNumber = (printed: string, number: string): boolean =>
  printed === number || printed.startsWith(`${number}@`);

/**
 * Every item on the board that holds, held or lost `number`: the holder
 * first, then the items that held it before, then the items displaced
 * from it, each once, in board order within each kind.
 */
function itemsNamedBy(snapshot: PulseSnapshot, number: string): NamedItem[] {
  const all = snapshot.groups.flatMap((g) => g.items.map((item) => ({ item, project: g.project })));
  const holders = all.filter((e) => e.item.number === number);
  const former = all.filter((e) => e.item.former_numbers.includes(number));
  const lost = all.filter(
    (e) =>
      (e.item.displaced && namesNumber(e.item.number, number)) ||
      e.item.former_numbers.some((f) => f !== number && namesNumber(f, number)),
  );
  const seen = new Set<string>();
  return [...holders, ...former, ...lost].filter((e) => {
    if (seen.has(e.item.id)) return false;
    seen.add(e.item.id);
    return true;
  });
}

const isClosed = (item: SnapshotItem): boolean =>
  item.state === "done" || item.state === "withdrawn";

/**
 * The line injected for one reply number, as the session in `group` sees
 * it (design D10): the item of its own group, an item of another group, no
 * item, or every item the number names when there is more than one. An
 * item is named by its current number.
 */
function renderReplyLine(snapshot: PulseSnapshot, group: string | null, number: string): string {
  const named = itemsNamedBy(snapshot, number);
  if (named.length === 0) return `Pulse =${number}: no item has this number.`;
  if (named.length > 1) {
    const list = named.map((e) => `${e.item.number} (project ${e.project})`).join(", ");
    return (
      `Pulse =${number} names more than one item: ${list}. ` + "Ask the owner which one is meant."
    );
  }
  const { item, project } = named[0]!;
  if (project !== group) {
    return (
      `Pulse =${item.number} belongs to project ${project}; nothing was done with it. ` +
      "Tell the owner."
    );
  }
  const line =
    `Pulse =${item.number} (${item.kind}, ${item.state}, project ${project}): ` +
    `${cutText(item.summary, PULSE_REPLY_SUMMARY)}. The owner's line is a reply to this ` +
    "item: act on it, record the answer on it with brain_pulse and close it.";
  return isClosed(item)
    ? `${line} It is ${item.state}; reopen it with a reason if the reply needs it.`
    : line;
}

/** One line per distinct reply number, in the order given. */
export function renderReplyLines(
  snapshot: PulseSnapshot,
  group: string | null,
  numbers: ReadonlyArray<string>,
): string[] {
  return [...new Set(numbers)].map((n) => renderReplyLine(snapshot, group, n));
}
