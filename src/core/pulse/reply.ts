/**
 * The owner's reply lines (design D6, D10; spec `pulse-session` "A reply
 * line has an exact grammar", "Fenced code blocks hold no reply", "The
 * prompt hook injects the item line and writes nothing", "A reply to
 * another group's item is reported and left untouched").
 *
 * A reply line starts in its first column with `=` and a spelling of the
 * one resolver's grammar (`parseSpelling`: a token, a 2.2.0 number, its
 * displaced form as input), followed by the end of the line or white
 * space. It has one of three forms (design D6): a reply with words
 * (`=o2b4 text`); a show (`=o2b4 ?`, or `=o2b4` with no words); an
 * insistence (`=o2b4 ! text`), which from another project's session
 * records the owner's words on the item by its immutable id and does no
 * work and no close there. Lines inside a fenced code block, fence lines
 * included, are no replies, nor are lines that start with `>`. The
 * prompt hook injects one line per reply naming what the spelling names
 * on the board, through the one resolver (`resolver.ts`) over the index
 * of spellings beside the snapshot and the snapshot itself; it never
 * writes the board, so this module reads the two files only.
 *
 * The hook's whole context stays inside the host's output budget
 * ({@link renderReplyContext}): the budget is divided among the reply
 * lines, so every line keeps its own closing instruction and none is
 * dropped; a line that does not fit its share lists fewer candidates, then
 * a shorter summary, and says how many it did not list.
 */

import { fenceUntrustedContent, neutralizeUntrustedText } from "../text/index.ts";
import { PULSE_BLOCK_ORIGIN, pulseOneLine } from "./constants.ts";
import { PULSE_STRINGS, pulseGroupLabel, pulseTokenMarks, type PulseStrings } from "./i18n.ts";
import { cutText } from "./read.ts";
import {
  parseSpelling,
  resolveSpelling,
  type SpellingEntry,
  type SpellingResolution,
} from "./resolver.ts";
import type { SpellingIndex } from "./types.ts";
import type { PulseSnapshot, SnapshotItem } from "./types.ts";

/**
 * At most this many distinct reply lines of one prompt are read, chosen
 * in their order of survival (an insistence and a reply, then a show,
 * then a spelling that names no item); the rest are counted.
 */
export const PULSE_REPLY_LINES_MAX = 5;

/** A summary in an injected line is cut to this many code points. */
export const PULSE_REPLY_SUMMARY = 300;

/** At most this many candidates a spelling that names several items lists. */
export const PULSE_REPLY_CANDIDATES = 5;

/** A candidate's summary in that list is cut to this many code points. */
export const PULSE_REPLY_CANDIDATE_SUMMARY = 80;

/**
 * A reply line's head: `=`, then every character up to the first white
 * space (the spelling, checked by the resolver's own grammar), then the
 * rest of the line. So `=1.0`, `=12abc`, `=o2b4x` and `=o2b4!do it` name
 * no spelling, and the hook and the resolver never disagree on what a
 * token is (design D6).
 */
const REPLY_RE = /^=(\S+)([\s\S]*)$/u;

/** A form's mark: `?` or `!` alone, followed by white space or the end. */
const MARK_RE = /^([?!])(?:\s+([\s\S]*))?$/u;

/**
 * The form of a reply line (design D6): `reply`, words after the
 * spelling; `show`, `?` or no words; `insist`, `!` and words.
 */
export type ReplyForm = "reply" | "show" | "insist";

/** One reply line: the spelling it names and its form. */
export interface ReplyLine {
  readonly spelling: string;
  readonly form: ReplyForm;
}

/**
 * The form of the text after a spelling (`rest`, empty or led by white
 * space). No words is a show; `?` is a show whatever follows it; `!`
 * with words is an insistence, and `!` with none has nothing to record,
 * so it is a show too; any other text is a reply.
 */
function formOf(rest: string): ReplyForm {
  const words = rest.trim();
  if (words === "") return "show";
  const mark = MARK_RE.exec(words);
  if (mark === null) return "reply";
  if (mark[1] === "?") return "show";
  return (mark[2] ?? "").trim() === "" ? "show" : "insist";
}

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
  // A line of the owner's message is what the host gives as one: the
  // prompt split at `\n` (a `\r` before it dropped), never at the other
  // breaks the board's one-line rule folds (`PULSE_LINE_BREAK_RE`). Those
  // rule what the board stores and shows; a reply line is the owner's own
  // text as typed, and splitting it elsewhere would read a reply where the
  // owner wrote none.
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

/**
 * The prompt's reply lines, in prompt order: each distinct pair of a
 * spelling and a form once, every one of them (the renderer reads at most
 * {@link PULSE_REPLY_LINES_MAX}, chosen by their order of survival, and
 * counts the rest). A line whose head names no spelling of the
 * resolver's grammar is no reply.
 */
export function replyLines(prompt: string): ReplyLine[] {
  const lines: ReplyLine[] = [];
  const seen = new Set<string>();
  for (const line of linesOutsideFences(prompt)) {
    const match = REPLY_RE.exec(line);
    if (match === null || parseSpelling(match[1]!) === null) continue;
    const reply: ReplyLine = { spelling: match[1]!, form: formOf(match[2]!) };
    const key = `${reply.form} ${reply.spelling}`;
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(reply);
  }
  return lines;
}

/** An item on the board with its group. */
interface NamedItem {
  readonly item: SnapshotItem;
  readonly project: string;
  /** Whether its group is a 2.2.0 group no write has adopted yet (design D4.3). */
  readonly old: boolean;
}

/** The display names of the projects `snapshot` shows, by key (change pulse-project-names, D6). */
function displayNames(snapshot: PulseSnapshot): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  for (const group of snapshot.groups) {
    if (group.kind === "project" && typeof group.display_name === "string") {
      names.set(group.project, group.display_name);
    }
  }
  return names;
}

/** The item of the board whose id is `id`; an archived item is on no page. */
function boardItem(snapshot: PulseSnapshot, id: string): NamedItem | undefined {
  for (const group of snapshot.groups) {
    const item = group.items.find((i) => i.id === id);
    if (item !== undefined) return { item, project: group.project, old: group.kind === "old" };
  }
  return undefined;
}

/**
 * Whether the item `named` is of the session in `group`, whose folder
 * 2.2.0 keyed `folderKey` (`pulseFolderKeyOf`). A 2.2.0 group with that
 * key that no write has adopted yet is the session's own (design D4.3):
 * the session's first write adopts it into the session's group, so a
 * reply there acts on the item as it did before the update (scenario A7).
 */
const ownItem = (named: NamedItem, group: string | null, folderKey: string | null): boolean =>
  named.project === group || (named.old && named.project === folderKey);

const isClosed = (item: SnapshotItem): boolean =>
  item.state === "done" || item.state === "withdrawn";

/**
 * An item's text as a reply line quotes it (review of step S5): one line
 * by the board's one rule, and every quotation mark of its own made a
 * single quote, so the quotation marks after the fixed label are the only
 * ones and the item's text cannot read as an instruction of its own.
 */
const asData = (text: string): string => pulseOneLine(text).replaceAll('"', "'");

/**
 * The candidates of a spelling that names several items, as the hook
 * lists them: at most `count` ({@link PULSE_REPLY_CANDIDATES} by
 * default), each with its current token and the marks of the token
 * ("number is changing", never `n@device`), project, raise time and a
 * summary cut to `cut` code points ({@link PULSE_REPLY_CANDIDATE_SUMMARY}
 * by default), quoted as data; then the count of the rest and where to
 * read them.
 */
export function listSpellingCandidates(
  items: ReadonlyArray<SpellingEntry>,
  strings: PulseStrings,
  count: number = PULSE_REPLY_CANDIDATES,
  cut: number = PULSE_REPLY_CANDIDATE_SUMMARY,
  names: ReadonlyMap<string, string> = new Map(),
  more: (n: number) => string = strings.replyMore,
): string {
  const listed = items
    .slice(0, count)
    .map((e) =>
      strings.candidate(
        e.number,
        pulseTokenMarks({ displaced: e.displaced === true, was: null }, strings),
        pulseGroupLabel(e.project, strings, names.get(e.project) ?? null),
        e.raised_at,
        cutText(asData(e.summary), cut),
      ),
    );
  const left = items.length - listed.length;
  if (left > 0) listed.push(more(left));
  return listed.join("; ");
}

/**
 * Where a reply line must fit: `share`, the part of the budget it is
 * given, which it fills by its longest form that fits; else `room`, the
 * budget it may take beyond its share (what the lines before it left,
 * less the least forms of the lines after it), by its longest form that
 * fits there, down to its least form (one code point of summary, no
 * candidate listed).
 */
interface Fits {
  readonly share: (line: string) => boolean;
  readonly room: (line: string) => boolean;
  /** Asks for the least form alone, whatever fits: what a line takes at least. */
  readonly least?: true;
}

/** Every line fits: no budget. */
const UNBOUNDED: Fits = { share: () => true, room: () => true };

/**
 * The largest `n` from 1 to `max` for which `ok(n)` holds, or `null`;
 * `ok` holds for every `n` below one it holds for (a shorter text fits
 * wherever a longer one does).
 */
function largest(max: number, ok: (n: number) => boolean): number | null {
  let low = 1;
  let high = max;
  let best: number | null = null;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    if (ok(mid)) {
      best = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return best;
}

/**
 * `make` of `summary` (quoted as data) cut to `max` code points, or to
 * the longest that fits, first in its share and then in its room; `null`
 * when not even one code point of it fits. The rest of the line, its
 * closing instruction and an item's immutable id included, is never cut:
 * only the summary is shortened.
 */
function withSummary(
  make: (summary: string) => string,
  summary: string,
  max: number,
  fits: Fits,
): string | null {
  const data = asData(summary);
  const at = (k: number): string => make(cutText(data, k));
  if (fits.least === true) return at(1);
  for (const test of [fits.share, fits.room]) {
    if (test(at(max))) return at(max);
    const n = largest(max - 1, (k) => test(at(k)));
    if (n !== null) return at(n);
  }
  return null;
}

/** A line with nothing to shorten: itself when it fits the room left, else `null`. */
const whole = (line: string, fits: Fits): string | null => (fits.room(line) ? line : null);

/**
 * The line injected for one reply line, as the session in `group` sees
 * it (design D6, D10, D5.3), from what the one resolver `found` for its
 * spelling over the whole board, before `group` was looked at. No item,
 * the bounded list of a spelling that names several, or an archived
 * item: the same in every form and every project, nothing to record.
 * Then by the form: a show, in any project, shows the item and records
 * nothing; a reply or an insistence in the item's own project is the
 * reply; a reply in another project's session records nothing and names
 * the two forms; an insistence there records the owner's words on the
 * item named by its immutable id, with no work and no close (a closed
 * item takes no answer). An item is named by its current number, and its
 * summary is quoted as data after a fixed label. A line that does not
 * `fit` lists fewer candidates (at least one while one fits, else none,
 * only their count) or cuts its summary, and keeps its closing
 * instruction; `null` when it cannot fit at all. A declared `child`
 * session writes no board, so each form asks it for what it puts into its
 * report, and says when nothing is to be recorded.
 */
function renderReplyLine(
  snapshot: PulseSnapshot,
  group: string | null,
  folderKey: string | null,
  reply: ReplyLine,
  found: SpellingResolution,
  fits: Fits,
  child: boolean,
): string | null {
  const { spelling, form } = reply;
  const strings = PULSE_STRINGS;
  // The display names of the projects the snapshot shows (change
  // pulse-project-names, D6); the index of spellings names keys only.
  const names = displayNames(snapshot);
  const report = child ? ` ${strings.replyForChild.report}` : "";
  if (found.kind === "unknown") {
    return whole(`${strings.replyUnknown(spelling)}${report}`, fits);
  }
  if (found.kind === "several") {
    const several = (count: number, cut: number): string =>
      (child ? strings.replyForChild.several : strings.replySeveral)(
        spelling,
        listSpellingCandidates(
          found.items,
          strings,
          count,
          cut,
          names,
          child ? strings.replyForChild.more : strings.replyMore,
        ),
      );
    if (fits.least === true) return several(0, 0);
    for (const test of [fits.share, fits.room]) {
      for (let count = Math.min(PULSE_REPLY_CANDIDATES, found.items.length); count >= 1; count--) {
        const line = several(count, PULSE_REPLY_CANDIDATE_SUMMARY);
        if (test(line)) return line;
      }
      const cut = largest(PULSE_REPLY_CANDIDATE_SUMMARY - 1, (n) => test(several(1, n)));
      if (cut !== null) return several(1, cut);
    }
    return whole(several(0, 0), fits);
  }
  const entry = found.items[0]!;
  const named = boardItem(snapshot, entry.item);
  if (named === undefined) {
    return withSummary(
      (summary) =>
        `${strings.replyArchived(
          entry.number,
          pulseGroupLabel(entry.project, strings, names.get(entry.project) ?? null),
          entry.raised_at,
          summary,
        )}${report}`,
      entry.summary,
      PULSE_REPLY_SUMMARY,
      fits,
    );
  }
  const { item, project } = named;
  const label = pulseGroupLabel(project, strings, named.old ? null : (names.get(project) ?? null));
  const own = ownItem(named, group, folderKey);
  if (child) {
    const state = strings.state[item.state];
    const asks = childAsks(form, own, isClosed(item), {
      token: item.number,
      id: item.id,
      state,
      project: label,
    });
    const kind = strings.kind[item.kind];
    return withSummary(
      (summary) => strings.replyChild(item.number, kind, state, label, summary, asks),
      item.summary,
      PULSE_REPLY_SUMMARY,
      fits,
    );
  }
  if (!own && form === "reply") return whole(strings.replyOtherProject(item.number, label), fits);
  // The item's line with the tail of the form: its words never cut, its summary cut to fit.
  const line = (make: (summary: string) => string, tail = ""): string | null =>
    withSummary((summary) => `${make(summary)}${tail}`, item.summary, PULSE_REPLY_SUMMARY, fits);
  const kind = strings.kind[item.kind];
  const state = strings.state[item.state];
  if (form === "show") {
    return line((summary) => strings.replyShow(item.number, kind, state, label, summary));
  }
  if (!own) {
    // An insistence from another project's session (design D6): the
    // owner's words, recorded by the item's immutable id.
    return isClosed(item)
      ? line((summary) => strings.replyInsistClosed(item.number, kind, state, label, summary))
      : line((summary) => strings.replyInsist(item.number, kind, state, label, summary, item.id));
  }
  return line(
    (summary) => strings.replyOwn(item.number, kind, state, label, summary),
    isClosed(item) ? strings.replyClosed(state) : "",
  );
}

/** What a line of `form` asks of a declared child: the choice {@link renderReplyLine} makes for a main session. */
function childAsks(
  form: ReplyLine["form"],
  own: boolean,
  closed: boolean,
  item: Readonly<Record<"token" | "id" | "state" | "project", string>>,
): string {
  const asks = PULSE_STRINGS.replyForChild;
  if (form === "show") return asks.show;
  if (own) return closed ? asks.ownClosed(item.state) : asks.own;
  if (form === "reply") return asks.otherProject(item.token);
  return closed ? asks.insistClosed(item.state, item.project) : asks.insist(item.id);
}

/** The reply lines once each, by spelling and form, in the order given. */
function distinct(replies: ReadonlyArray<ReplyLine>): ReplyLine[] {
  const seen = new Set<string>();
  return replies.filter((r) => {
    const key = `${r.form} ${r.spelling}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The order in which reply lines survive a cut (review of step S5): an
 * insistence and a reply first, a show next, a spelling that names no
 * item last.
 */
function survivalRank(reply: ReplyLine, found: SpellingResolution): number {
  if (found.kind === "unknown") return 2;
  return reply.form === "show" ? 1 : 0;
}

/** How the lines of one context are measured, and the room they have. */
interface Room {
  readonly measure: (line: string) => number;
  readonly room: number;
}

/**
 * The lines of the hook's context, in prompt order, then the line naming
 * how many reply lines were not read when any was not. The lines are
 * ranked by their order of survival; the first
 * {@link PULSE_REPLY_LINES_MAX} of that order are kept, and each in turn
 * gets an equal share of the room the lines before it left, so a line of
 * a higher rank has its room first: one that no form fits in its share
 * takes the longest form that leaves the lines after it their least
 * forms (all the room left when that is too little), and one whose least
 * form does not fit is not read, nor is any line after it. With no room
 * given every kept line is whole.
 */
function contextLines(
  snapshot: PulseSnapshot,
  index: SpellingIndex,
  group: string | null,
  replies: ReadonlyArray<ReplyLine>,
  folderKey: string | null,
  room: Room | null,
  child = false,
): string[] {
  const planned = distinct(replies).map((reply, order) => {
    const found = resolveSpelling(reply.spelling, index);
    return { reply, order, found, rank: survivalRank(reply, found) };
  });
  const kept = planned
    .toSorted((a, b) => a.rank - b.rank || a.order - b.order)
    .slice(0, PULSE_REPLY_LINES_MAX);
  const render = (p: (typeof kept)[number], fits: Fits): string | null =>
    renderReplyLine(snapshot, group, folderKey, p.reply, p.found, fits, child);
  // The least form of each kept line: what a line ahead of it leaves it at least.
  const least =
    room === null
      ? []
      : kept.map((p) => {
          const line = render(p, { share: () => false, room: () => true, least: true });
          return line === null ? 0 : room.measure(line);
        });
  const fill = (space: number | null): Array<{ readonly order: number; readonly line: string }> => {
    // The lines are joined by one line break each, which counts one in either measure.
    let left = space === null ? 0 : space - Math.max(0, kept.length - 1);
    const out: Array<{ readonly order: number; readonly line: string }> = [];
    for (const [i, p] of kept.entries()) {
      let fits = UNBOUNDED;
      if (space !== null && room !== null) {
        const share = Math.floor(left / (kept.length - i));
        const after = least.slice(i + 1).reduce((sum, n) => sum + n, 0);
        // Beyond its share a line may take what the least forms after it leave,
        // or, when that is less than its own least form, all that is left.
        const beyond = left - after >= least[i]! ? left - after : left;
        fits = {
          share: (l) => room.measure(l) <= share,
          room: (l) => room.measure(l) <= beyond,
        };
      }
      const line = render(p, fits);
      // The order of survival is strict: a line that cannot be read leaves
      // every line after it unread too, so none of a lower rank is read in
      // its place.
      if (line === null) break;
      if (room !== null) left -= room.measure(line);
      out.push({ order: p.order, line });
    }
    return out;
  };
  const dropLine = child ? PULSE_STRINGS.replyForChild.dropped : PULSE_STRINGS.replyDropped;
  let lines = fill(room === null ? null : room.room);
  if (lines.length < planned.length && room !== null) {
    // Room for the line that names the lines not read, and its line break:
    // its count is at most every reply line, and the line grows with it.
    lines = fill(room.room - room.measure(dropLine(planned.length)) - 1);
  }
  const ordered = lines.toSorted((a, b) => a.order - b.order).map((l) => l.line);
  const dropped = planned.length - lines.length;
  return dropped > 0 ? [...ordered, dropLine(dropped)] : ordered;
}

/**
 * The lines of the reply lines given (each distinct spelling and form
 * once), from the snapshot on disk and the index of spellings beside it,
 * with no budget: the first {@link PULSE_REPLY_LINES_MAX} by their order
 * of survival, in prompt order, then the line naming how many were not
 * read when any was not.
 */
export function renderReplyLines(
  snapshot: PulseSnapshot,
  index: SpellingIndex,
  group: string | null,
  replies: ReadonlyArray<ReplyLine>,
  folderKey: string | null = null,
): string[] {
  return contextLines(snapshot, index, group, replies, folderKey, null);
}

/** The host's output budget of the reply hook's context. */
export interface ReplyBudget {
  /** How the host measures the context (UTF-16 code units, or UTF-8 bytes). */
  readonly measure: (text: string) => number;
  /** The most the whole context, fence included, may measure. */
  readonly ceiling: number;
}

/**
 * The prompt hook's context for the reply lines (design D6, D10, D5.3;
 * review of step S5): one line per distinct reply line, fenced as
 * untrusted content (the agents wrote the summaries), inside `budget`,
 * which the whole context never exceeds, so the host's last guard never
 * cuts it. Up to {@link PULSE_REPLY_LINES_MAX} lines are read, chosen and
 * given their room in the order of survival (an insistence and a reply,
 * then a show, then a spelling that names no item); each fits its share
 * by listing fewer candidates or a shorter summary, never by losing its
 * closing instruction or an item's id; a line that cannot fit is not
 * read, and the last line then says how many reply lines were not read
 * and asks the agent to have the owner send them again. The lines come
 * in prompt order; none names a language (change pulse-writing-language).
 * The session is in `group`, and its folder had the key `folderKey` under
 * 2.2.0 (`null` when unknown); `child` says that it is a declared child.
 */
export function renderReplyContext(
  snapshot: PulseSnapshot,
  index: SpellingIndex,
  group: string | null,
  replies: ReadonlyArray<ReplyLine>,
  budget: ReplyBudget,
  folderKey: string | null = null,
  child = false,
): string {
  // The fence escapes tag-like text in the body, line by line, so a line
  // is measured as the fence writes it.
  const measure = (line: string): number => budget.measure(neutralizeUntrustedText(line));
  const fence = budget.measure(fenceUntrustedContent("", PULSE_BLOCK_ORIGIN));
  const room = { measure, room: budget.ceiling - fence };
  const lines = contextLines(snapshot, index, group, replies, folderKey, room, child);
  return fenceUntrustedContent(lines.join("\n"), PULSE_BLOCK_ORIGIN);
}

/**
 * The prompt hook's context when the board could not be read just now
 * (its refresh lock stayed busy past the hook's budget and no snapshot is
 * on disk; review of step S5): one line telling the agent to read the
 * item with `brain_pulse` before acting on the owner's line, or a declared
 * `child` to report it.
 */
export function renderReplyBusy(child = false): string {
  const line = child ? PULSE_STRINGS.replyForChild.boardBusy : PULSE_STRINGS.replyBoardBusy;
  return fenceUntrustedContent(line, PULSE_BLOCK_ORIGIN);
}
