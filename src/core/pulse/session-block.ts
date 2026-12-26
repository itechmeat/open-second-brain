/**
 * The pulse block of a session (design D11): the open and answered
 * items of the session's group, rendered from the snapshot within
 * `PULSE_BLOCK_CHARS` in the host's own measure, counted on the text as
 * it is printed (neutralised inside the untrusted fence):
 *
 *     Pulse board, project <p>: <o> open, <a> answered, <n> notices, <s> stale.
 *     <the one instruction on the language of the board's texts>
 *     =<n>[ (<marks>)] <kind>[ <blocked|continuing>][ stale]: <summary cut to fit>
 *     ...
 *     Replies waiting: =<n>, =<n>. Read and write with brain_pulse.
 *     +<k> more
 *     Web page: <address>
 *
 * The last line names the address of the board's web page while a
 * service of this machine serves it (design D13), and only when it fits
 * the budget whole; it never takes an item's place.
 *
 * Items in the page's order (open items by number, then the answered
 * ones); a group with no open or answered item, and a session with no
 * group, get no block at all. Every fixed word is English (`i18n.ts`,
 * design D9); the line under the header is the one instruction on the
 * language of the board's texts, naming no language (change
 * pulse-writing-language). The session start
 * hook and `brain_context` deliver the same text, fenced as untrusted:
 * the agents wrote the summaries.
 */

import { fenceUntrustedContent, neutralizeUntrustedText } from "../text/index.ts";
import { PULSE_ASK_RULE } from "./ask-rule.ts";
import { PULSE_LANGUAGE_RULE } from "./language-rule.ts";
import { PULSE_BLOCK_CHARS, PULSE_BLOCK_ORIGIN } from "./constants.ts";
import { wordsWithin } from "./format.ts";
import { openPulseStore } from "./handler.ts";
import {
  requireMembers,
  requirePulseViewOperations,
  rethrowMissingOperation,
  type PulseViewOperations,
} from "./view-operations.ts";
import { pulseFolderKeyOf, pulseGroupOf, pulseKnownIn } from "./identity.ts";
import { PULSE_STRINGS, pulseGroupLabel, pulseTokenMarks, type PulseStrings } from "./i18n.ts";
import { readPulseSnapshot, pulseTurnReminderOn, refreshPulse } from "./snapshot.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { pulseLiveItems, pulseSections, pulseShownStale } from "./listing.ts";
import type { PulseSnapshot, SnapshotItem } from "./types.ts";

/**
 * A closing line of the block with the ask rule's clause after it: a
 * fixed English text, like every fixed word (the pulse ask rule).
 */
const withAskClause = (footer: string): string => `${footer} ${PULSE_ASK_RULE.footer}`;

/** The fence origin of the block, kept here for its importers. */
export { PULSE_BLOCK_ORIGIN };

const CUT = "...";
/** Fewer code points of a summary than this are not worth a line. */
const MIN_SUMMARY = 12;

export interface PulseBlockOptions {
  /** The host's measure (UTF-16 code units by default). */
  readonly measure?: (text: string) => number;
  /** The budget in that measure (default {@link PULSE_BLOCK_CHARS}). */
  readonly maxChars?: number;
}

/** What the block's render takes beside the budget. */
interface PulseBlockRender extends PulseBlockOptions {
  /** The web page's address while a service of this machine serves it. */
  readonly webAddress?: string | null;
  /**
   * Whether the turn reminder is on (the setting `pulse.turn_reminder`,
   * change pulse-notices, D11): with it off, a project with nothing live
   * gives no block at all, as before; the footer's wording is unchanged.
   */
  readonly turnReminder?: boolean;
}

const utf16 = (text: string): number => text.length;

/**
 * The start of an item's line: its token with the marks of the token
 * ("number is changing", "was <token>"; design D2, D7.4), its kind, its
 * waiting and the stale mark. The marks count against the budget like
 * every other word, so a marked item's summary is cut sooner.
 */
function itemPrefix(item: SnapshotItem, strings: PulseStrings): string {
  const marks = pulseTokenMarks(item, strings);
  const marked = marks.length === 0 ? "" : ` (${marks.join(", ")})`;
  const waiting = item.waiting === null ? "" : ` ${strings.waiting[item.waiting]}`;
  // A notice waits for no agent: no listing marks one stale, whatever the
  // snapshot holds (change pulse-notices, D6).
  const stale = pulseShownStale(item) ? ` ${strings.stale}` : "";
  return `=${item.number}${marked} ${strings.kind[item.kind]}${waiting}${stale}: `;
}

/**
 * The block's text for `group`, or "" when it has no open or answered
 * item. The 2.2.0 group of the folder's key `folderKey` that no write has
 * adopted yet is the session's own too (design D4.3): its items follow the
 * group's, as the reply hook reads them.
 */
function renderPulseBlock(
  snapshot: PulseSnapshot,
  group: string | null,
  folderKey: string | null,
  options: PulseBlockRender = {},
): string {
  if (group === null) return "";
  const groups = snapshot.groups
    .filter((g) => g.project === group || (g.kind === "old" && g.project === folderKey))
    .toSorted((a, b) => Number(a.project !== group) - Number(b.project !== group));
  // The listing layer gives the order (change pulse-notices, D6): the asks
  // in number order, then the answered items, then the open notices, the
  // most recently raised first — so a burst of notices never pushes an ask
  // out of the block, and a snapshot an earlier release built is listed by
  // this release's rules with no rebuild.
  const live = groups.flatMap((g) => pulseLiveItems(g.items));
  // A project with nothing live gives no block, unless the turn reminder
  // is on (change pulse-notices, D11): then the block carries the reminder
  // and nothing else of the board (no item, no address of the web page),
  // so a session of an empty project is given the duty too.
  if (live.length === 0 && options.turnReminder !== true) return "";
  const host = options.measure ?? utf16;
  // The text is measured as it is printed: the fence neutralises it, and
  // every tag-like `<` of a summary or a name is printed as `&lt;`.
  const measure = (printed: string): number => host(neutralizeUntrustedText(printed));
  const max = options.maxChars ?? PULSE_BLOCK_CHARS;
  const strings = PULSE_STRINGS;
  const sections = groups.flatMap((g) => pulseSections(g.items));
  const answered = sections.flatMap((s) => s.answered);
  // The fixed words are English; the line under the header is the one
  // instruction on the language of the board's texts, naming none.
  const headerOf = (label: string): string =>
    strings.blockHeader(label, {
      open: live.length - answered.length - sections.reduce((n, s) => n + s.news.length, 0),
      answered: answered.length,
      news: sections.reduce((n, s) => n + s.news.length, 0),
      stale: live.filter((i) => pulseShownStale(i)).length,
    }) + `\n${PULSE_LANGUAGE_RULE}`;
  const own = snapshot.groups.find((g) => g.project === group && g.kind === "project");
  const header = headerOf(
    labelThatFits(
      pulseGroupLabel(group, strings, own?.display_name ?? null),
      (label) =>
        measure(
          [
            headerOf(label),
            withAskClause(
              answered.length === 0
                ? strings.blockFooter
                : strings.blockReplies([], answered.length),
            ),
            strings.blockMore(live.length),
          ].join("\n"),
        ) <= max,
    ),
  );
  const text = (lines: ReadonlyArray<string>, footer: string, more: number): string =>
    [header, ...lines, footer, ...(more > 0 ? [strings.blockMore(more)] : [])].join("\n");

  // The replies line names every answered item that fits, and counts the rest.
  const footerOf = (shown: number): string => {
    if (answered.length === 0) return withAskClause(strings.blockFooter);
    const names = answered.slice(0, shown).map((i) => `=${i.number}`);
    return withAskClause(strings.blockReplies(names, answered.length - shown));
  };
  let replies = answered.length;
  while (replies > 0 && measure(text([], footerOf(replies), live.length)) > max) replies -= 1;
  const footer = footerOf(replies);

  const lines: string[] = [];
  for (const item of live) {
    const more = live.length - lines.length - 1;
    const prefix = itemPrefix(item, strings);
    const whole = prefix + item.summary;
    if (measure(text([...lines, whole], footer, more)) <= max) {
      lines.push(whole);
      continue;
    }
    // The summary cut at a word to the longest prefix that fits, if one worth a line does.
    const points = [...item.summary];
    let low = MIN_SUMMARY;
    let high = points.length - 1;
    let best: string | null = null;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const shown = wordsWithin(points, mid);
      const line = prefix + shown + CUT;
      if (measure(text([...lines, line], footer, more)) <= max) {
        // A cut at a word may leave less of the summary than there is room for.
        if ([...shown].length >= MIN_SUMMARY) best = line;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    if (best !== null) lines.push(best);
    break;
  }
  const block = text(lines, footer, live.length - lines.length);
  // The web page's address last, only when it fits whole: it never takes
  // the place of an item. An empty board's reminder block names no address.
  if (options.webAddress === undefined || options.webAddress === null || live.length === 0)
    return block;
  const withAddress = `${block}\n${strings.webPage(options.webAddress)}`;
  return measure(withAddress) <= max ? withAddress : block;
}

/**
 * The project's label `label` as the header can hold it: whole when the
 * least block with it fits (`fits`: the header, the replies line naming no
 * item, the count of every item), else cut with the ellipsis of a summary
 * to the longest prefix of code points with which it fits; the block's
 * budget is never raised for it.
 */
function labelThatFits(label: string, fits: (label: string) => boolean): string {
  if (fits(label)) return label;
  const points = [...label];
  let low = 0;
  let high = points.length - 1;
  let best = CUT;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const cut = points.slice(0, mid).join("").trimEnd() + CUT;
    if (fits(cut)) {
      best = cut;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return best;
}

/** What {@link pulseSessionBlock} takes. */
export interface PulseSessionInput extends PulseBlockOptions {
  readonly vault: string | null;
  readonly workspaceDir: string | null;
  readonly configPath?: string;
  /** The view operations the board refresh renders and refreshes the page through. */
  readonly view: PulseViewOperations;
  /** The served address of the board's web page, read with the store the block opens itself. */
  readonly webAddress: (store: Pick<StoreHandle, "deviceStateDir">) => string | null;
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
  const view = requirePulseViewOperations(input.view, "pulseSessionBlock", {
    host: [
      "deviceId",
      "homeDir",
      "tempRoots",
      "linkConfigPaths",
      "repositoryRoot",
      "repositoryRootNameBefore",
    ],
  });
  requireMembers("pulseSessionBlock", input, ["webAddress"]);
  try {
    const opened = openPulseStore(input.configPath, view.host);
    if (opened.store === null) return "";
    const refreshed = refreshPulse(opened.store, {
      now: Date.now,
      view,
      ...(input.configPath !== undefined ? { configPath: input.configPath } : {}),
      ...(input.budgetMs !== undefined ? { budgetMs: input.budgetMs } : {}),
    });
    const snapshot =
      refreshed.incomplete.length > 0 && input.budgetMs !== undefined
        ? readPulseSnapshot(opened.store)
        : refreshed.snapshot;
    if (snapshot === null) return "";
    // The group an earlier release gave the folder stays its own while the board holds it.
    const group = pulseGroupOf(input.workspaceDir, input.vault, view.host, pulseKnownIn(snapshot));
    const folderKey = pulseFolderKeyOf(input.workspaceDir, input.vault, view.host);
    // The reminder block is only for a board that was read whole: a fold
    // of a partial stream may miss items, so it claims no empty board
    // (design D11); a hook answers from the snapshot on disk instead.
    const whole = !(refreshed.incomplete.length > 0 && input.budgetMs === undefined);
    const text = renderPulseBlock(snapshot, group, folderKey, {
      ...(input.measure !== undefined ? { measure: input.measure } : {}),
      ...(input.maxChars !== undefined ? { maxChars: input.maxChars } : {}),
      webAddress: input.webAddress(opened.store),
      turnReminder: whole && pulseTurnReminderOn(opened.store),
    });
    return text === "" ? "" : fenceUntrustedContent(text, PULSE_BLOCK_ORIGIN);
  } catch (err) {
    rethrowMissingOperation(err);
    return "";
  }
}
