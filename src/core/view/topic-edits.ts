/**
 * Human edits of topic pages as topic records (spec `topics` "Human edits
 * win"; task 3.2). A line of `topic.md` or `archive.md` carries a key
 * `t:<topic id>:<what>` (`topic-pages.ts`); an edit of that line becomes
 * the topic record that says the same thing, with `human` authority, so
 * it beats every agent and decision-model record on that item and moves
 * with the topic through a rename:
 *
 *  - the title line: `topic-rename` of the title; the description line:
 *    `topic-rename` of the description (deleted: cleared);
 *  - the status line: `topic-status` when the text names a status (a
 *    done date in brackets is kept); a status the view does not name is
 *    refused;
 *  - the goal line: `topic-goal` (deleted: cleared);
 *  - a milestone, decision, open question or log line reworded: the
 *    item's record with the new text (a milestone ticked `[x]` also gets a
 *    `milestone-done`); deleted: the item's tombstone;
 *  - a goal proposal deleted: an `undo` of the agent's goal record;
 *    reworded: the user's own goal;
 *  - a line added under a section heading or item: a new item of that
 *    section (a line added to the log is a `note`), whose id comes from its
 *    topic, section and text, so one line added twice is one item.
 *
 * Generated decorations (the list marker, a checkbox, the done or "looks
 * done" marker, the date and class of a log line, "serves" and answer
 * tails) are stripped before the text is stored. On a page an earlier
 * release wrote in other fixed words they are not this release's words:
 * the decorations are read from where the record's own fields stand in
 * the saved base, and an edit whose text cannot be told apart from them is
 * refused, kept for recovery and never stored with them. Any other line
 * (headings, the related section) is not mapped here: `null` sends it to
 * the generic correction of the view (`corrections.ts`).
 */

import { sha256Hex } from "../integrity/digest.ts";
import { TOPIC_STATUSES, type TopicItemKind, type TopicStatus } from "../topics/constants.ts";
import { topicBodyRejection } from "../topics/records.ts";
import type { StoreRecord } from "../store/envelope.ts";
import type { EditRecord } from "./edit-record.ts";
import { VIEW_STRINGS } from "./i18n.ts";

const KEY_RE = /^t:([0-9A-HJKMNP-TV-Z]{26}):(.+)$/;
const LIST_MARKER_RE = /^\s*(?:[-*+]|\d+[.)])\s+/;
const CHECKBOX_RE = /^\[( |x|X)\]\s*/;
const DAY = "\\d{4}-\\d{2}-\\d{2}";

const escape = (text: string): string => text.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A pattern from a template: each hole is the source text of its group. */
function template(text: string, holes: ReadonlyArray<string>): string {
  let out = escape(text);
  holes.forEach((hole, i) => {
    out = out.replace(String.fromCharCode(i + 1), hole);
  });
  return out;
}

const S = VIEW_STRINGS;
const alt = (parts: ReadonlyArray<string>): string => parts.join("|");

const MILESTONE_TAIL_RE = new RegExp(
  `\\s*\\((?:${alt([template(S.milestoneDone("\u0001"), [DAY]), escape(S.milestoneLooksDone)])})\\)\\s*$`,
);
const DECISION_TAIL_RE = new RegExp(
  `\\s*\\((?:${alt([template(S.serves("\u0001"), [".*"]), escape(S.decisionResolved), template(S.decisionOutcome("\u0001"), [".*"])])})\\)\\s*$`,
);
const QUESTION_TAIL_RE = new RegExp(
  `\\s*\\((?:${alt([template(S.questionAnswer("\u0001"), [".*"]), escape(S.questionLooksAnswered)])})\\)\\s*$`,
);
const LOG_HEAD_RE = new RegExp(
  `^${DAY},\\s*(?:${alt(Object.values(S.logClass).map(escape))}):\\s*`,
  "i",
);
const BECAUSE_RE = new RegExp(`,\\s*${template(S.because("\u0001"), ["(.+)"])}$`);
const GOAL_PROPOSAL_RE = new RegExp(
  `^${template(S.goalProposal("\u0001", "\u0002"), [".+?", "(.+)"])}$`,
);

function human(topic: string, kind: string, body: Record<string, unknown>): EditRecord | null {
  const full = { authority: "human", ...body };
  return topicBodyRejection(kind, topic, full) === null
    ? { stream: "topics", kind, topic, body: full }
    : null;
}

function bare(text: string): string {
  return text.replace(LIST_MARKER_RE, "").trim();
}

/** The status a status line names, with its done day. */
function parseStatus(text: string): { status: TopicStatus; resolved?: string } | null {
  const match = new RegExp(
    `^${escape(S.statusLabel)}\\s*:\\s*(.+?)\\s*(?:\\((.*)\\))?\\s*$`,
    "i",
  ).exec(text.trim());
  if (match === null) return null;
  const label = match[1]!.toLowerCase();
  const status = TOPIC_STATUSES.find((st) => S.topicStatus[st].toLowerCase() === label);
  if (status === undefined) return null;
  const day = new RegExp(DAY).exec(match[2] ?? "")?.[0];
  return status === "done" && day !== undefined ? { status, resolved: day } : { status };
}

function milestoneParts(line: string): { checked: boolean; text: string } {
  const rest = bare(line);
  const box = CHECKBOX_RE.exec(rest);
  const text = (box === null ? rest : rest.slice(box[0].length))
    .replace(MILESTONE_TAIL_RE, "")
    .trim();
  return { checked: box !== null && box[1] !== " ", text };
}

function itemText(kind: TopicItemKind, line: string): { text: string; reason?: string } {
  const rest = bare(line);
  switch (kind) {
    case "decision": {
      // A derived decision line can carry its resolution and its outcome
      // as well as the milestones it serves, each in its own parentheses.
      let text = rest;
      for (let prior = ""; prior !== text;) {
        prior = text;
        text = text.replace(DECISION_TAIL_RE, "");
      }
      return { text: text.trim() };
    }
    case "open-question":
      return { text: rest.replace(QUESTION_TAIL_RE, "").trim() };
    case "log-entry": {
      const text = rest.replace(LOG_HEAD_RE, "");
      const because = BECAUSE_RE.exec(text);
      return because === null
        ? { text: text.trim() }
        : {
            text: text.slice(0, because.index).trim(),
            reason: because.slice(1).find(Boolean)!.trim(),
          };
    }
    case "milestone":
      return { text: milestoneParts(line).text };
  }
}

const ITEM_KEYS: Readonly<Record<string, TopicItemKind>> = {
  d: "decision",
  q: "open-question",
  l: "log-entry",
  m: "milestone",
  mx: "milestone",
};

/**
 * An edit of a topic line this module refuses: it is not applied, and the
 * page's edit is kept for `o2b view recover` instead (`corrections.ts`);
 * `refused` says why, for the render report.
 */
export interface TopicEditRefusal {
  readonly refused: string;
}

/** What an edit of a topic line becomes: records, the generic correction (`null`), or a refusal. */
export type TopicEdit = EditRecord[] | TopicEditRefusal | null;

/** Whether `edit` is a refusal. */
export const isTopicEditRefusal = (edit: TopicEdit): edit is TopicEditRefusal =>
  edit !== null && !Array.isArray(edit);

/** One value an item's fields held: its text, and a log entry's reason. */
export interface ItemVersion {
  readonly text: string;
  readonly reason?: string;
}

/** What the page knows of a line besides its two texts. */
export interface TopicLineContext {
  /**
   * Whether the saved base was rendered by an earlier release (its render
   * record carries no `fixed_words` stamp): its decorations may be the
   * words of another language, so they are never read by this release's
   * words unless a value the store holds confirms them.
   */
  readonly earlierRender?: boolean;
  /**
   * Every value the store holds for the line's item (or, for a goal
   * proposal, the goal its record holds): one of them is what the saved
   * base shows, and the edit is read around it.
   */
  readonly versions?: ReadonlyArray<ItemVersion>;
}

/** The refusal of a status line that names no status, with the statuses it may name. */
const STATUS_REFUSAL: TopicEditRefusal = {
  refused:
    `the status line names no status; write ${S.statusLabel}: followed by one of ` +
    `${TOPIC_STATUSES.map((st) => S.topicStatus[st]).join(", ")}`,
};

/**
 * The refusal of an item line of a page an earlier release wrote in other
 * fixed words, whose text could not be told apart from them.
 */
const DECORATION_REFUSAL: TopicEditRefusal = {
  refused:
    "a line an earlier release wrote in other words could not be told apart from its text; " +
    "edit the page again after this render",
};

/** The parts of an item line: its text, a log entry's reason, a milestone's checkbox. */
interface LineParts {
  readonly text: string;
  readonly reason?: string;
  readonly checked?: boolean;
}

/** The parts of a line this release wrote, read by this release's decorations. */
function partsOf(kind: TopicItemKind, line: string): LineParts {
  return kind === "milestone" ? milestoneParts(line) : itemText(kind, line);
}

/** A line without its list marker and, for a milestone, its checkbox, which say nothing of a language. */
function frame(kind: TopicItemKind, line: string): { rest: string; checked?: boolean } {
  const rest = bare(line);
  if (kind !== "milestone") return { rest };
  const box = CHECKBOX_RE.exec(rest);
  return box === null
    ? { rest, checked: false }
    : { rest: rest.slice(box[0].length), checked: box[1] !== " " };
}

/** A milestone's checkbox state as a part, nothing for a line without one. */
const checkedPart = (state: boolean | undefined): { checked?: boolean } =>
  state === undefined ? {} : { checked: state };

/** How many times `needle` occurs in `haystack`. */
function occurrences(haystack: string, needle: string): number {
  let n = 0;
  for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + 1)) n++;
  return n;
}

/**
 * What surrounds `fields` (an item's text, then a log entry's reason) in
 * `line`: the words before, between and after them, whatever their
 * language. `null` when a field is empty, does not occur exactly once, or
 * the fields are out of order.
 */
function borders(line: string, fields: ReadonlyArray<string>): string[] | null {
  const pieces: string[] = [];
  let at = 0;
  for (const field of fields) {
    if (field === "" || occurrences(line, field) !== 1) return null;
    const start = line.indexOf(field);
    if (start < at) return null;
    pieces.push(line.slice(at, start));
    at = start + field.length;
  }
  pieces.push(line.slice(at));
  return pieces;
}

/**
 * The parts of `after` that stand where `fields` stand in `before`:
 * whatever surrounds them in `before` is what the product wrote around
 * them, whatever its words, and `after` must keep it around the user's
 * edit. `null` when the borders cannot be restored ({@link borders}), or
 * `after` does not keep what surrounds them.
 */
function separate(before: string, after: string, fields: ReadonlyArray<string>): string[] | null {
  const pieces = borders(before, fields);
  if (pieces === null) return null;
  const head = pieces[0]!;
  const tail = pieces.at(-1)!;
  if (after.length < head.length + tail.length) return null;
  if (!after.startsWith(head) || !after.endsWith(tail)) return null;
  const middle = after.slice(head.length, after.length - tail.length);
  if (fields.length === 1) return [middle.trim()];
  // A log entry's text and reason: the words between them, as `before` has them, once.
  const between = pieces[1]!;
  if (between === "" || occurrences(middle, between) !== 1) return null;
  const split = middle.indexOf(between);
  return [middle.slice(0, split).trim(), middle.slice(split + between.length).trim()];
}

/** The fields of `version` in line order: its text, then a log entry's reason. */
const fieldsOf = (version: ItemVersion): string[] =>
  version.reason === undefined ? [version.text] : [version.text, version.reason];

/** Whether `version` holds the same fields as `parts`. */
const sameFields = (version: ItemVersion, parts: LineParts): boolean =>
  version.text === parts.text && version.reason === parts.reason;

/**
 * The parts of an edited item line of a page an earlier release rendered
 * (`context.earlierRender`), read only from what the store holds about
 * that render: the saved base and the values the item has held. When
 * this release's words read the base line to one of those values, the
 * page wrote them and they read the edit too. Otherwise the one value
 * that stands in the base line is located there, and the edit is read
 * between what surrounds it; when no value or more than one stands there
 * (an agent changed the item after the render, say), or the edit does not
 * keep what surrounds it, `null`: the edit is refused, never stored with
 * the old words as its text or split at a newer value's borders.
 */
function earlierParts(
  kind: TopicItemKind,
  before: string,
  after: string,
  versions: ReadonlyArray<ItemVersion>,
): { readonly now: LineParts; readonly was: LineParts } | null {
  const own = partsOf(kind, before);
  if (versions.some((v) => sameFields(v, own))) return { now: partsOf(kind, after), was: own };
  const base = frame(kind, before);
  const edit = frame(kind, after);
  const distinct = [...new Map(versions.map((v) => [fieldsOf(v).join("\u0000"), v])).values()];
  const standing = distinct.filter((v) => borders(base.rest, fieldsOf(v)) !== null);
  if (standing.length !== 1) return null;
  const version = standing[0]!;
  const got = separate(base.rest, edit.rest, fieldsOf(version));
  if (got === null || got[0] === "") return null;
  return {
    now: {
      text: got[0]!,
      ...(got[1] !== undefined ? { reason: got[1] } : {}),
      ...checkedPart(edit.checked),
    },
    was: { ...version, ...checkedPart(base.checked) },
  };
}

function itemCorrection(
  topic: string,
  kind: TopicItemKind,
  rest: string,
  before: string,
  after: string | null,
  context: TopicLineContext,
): TopicEdit {
  const parts = rest.split(":");
  const item = parts.at(-1)!;
  const logClass = kind === "log-entry" ? parts[0] : undefined;
  // `mx:<done record>:<item>`: a done milestone, and the record that completed it.
  const doneRecord = kind === "milestone" && parts.length === 2 ? parts[0] : undefined;
  if (after === null)
    return [human(topic, kind, { item, removed: true })].filter((r) => r !== null);
  let now: LineParts;
  let was: LineParts;
  if (context.earlierRender === true) {
    const read = earlierParts(kind, before, after, context.versions ?? []);
    if (read === null) return DECORATION_REFUSAL;
    ({ now, was } = read);
  } else {
    now = partsOf(kind, after);
    was = partsOf(kind, before);
  }
  const out: Array<EditRecord | null> = [];
  if (now.text !== was.text || now.reason !== was.reason) {
    out.push(
      human(topic, kind, {
        item,
        text: now.text,
        ...(logClass !== undefined ? { class: logClass } : {}),
        ...(now.reason !== undefined ? { reason: now.reason } : {}),
      }),
    );
  }
  if (kind === "milestone") {
    const wasDone = was.checked === true;
    const isDone = now.checked === true;
    if (isDone && !wasDone) out.push(human(topic, "milestone-done", { milestone: item }));
    // Unticked: the user takes the completion back.
    if (wasDone && !isDone && doneRecord !== undefined) {
      out.push(human(topic, "undo", { record: doneRecord }));
    }
  }
  if (out.some((r) => r === null)) return null;
  return out as EditRecord[];
}

function one(record: EditRecord | null): EditRecord[] | null {
  return record === null ? null : [record];
}

/**
 * The topic records for the keyed line `key`, reworded from `before` to
 * `after` or deleted (`after` null); `null` when the key is not a topic
 * line this module maps, or the new text does not make a valid record; a
 * refusal when the edit must not be applied: a status line that names no
 * status, or an item line of a page an earlier release wrote in other
 * fixed words whose text cannot be told apart from them (`context`).
 */
export function topicCorrection(
  key: string,
  before: string,
  after: string | null,
  context: TopicLineContext = {},
): TopicEdit {
  const match = KEY_RE.exec(key);
  if (match === null) return null;
  const [, topic, what] = match as unknown as [string, string, string];
  const [head, ...tail] = what.split(":");
  const rest = tail.join(":");
  switch (head) {
    case "title": {
      // A deleted title is rendered again; the topic keeps its name.
      if (after === null) return [];
      return one(human(topic, "topic-rename", { title: after.replace(/^#+\s*/, "").trim() }));
    }
    case "desc": {
      if (after === null) return one(human(topic, "topic-rename", { description: null }));
      const text = after.trim();
      if (S.topicNoDescription === text) return [];
      return one(human(topic, "topic-rename", { description: text }));
    }
    case "status": {
      if (after === null) return [];
      // A status the view does not name is refused, never kept as a line
      // that shows one status while the topic holds another.
      const parsed = parseStatus(after);
      return parsed === null ? STATUS_REFUSAL : one(human(topic, "topic-status", parsed));
    }
    case "goal":
      return one(human(topic, "topic-goal", { goal: after === null ? null : after.trim() }));
    case "gp": {
      if (after === null) return one(human(topic, "undo", { record: rest }));
      if (context.earlierRender === true) {
        // The proposal's goal is its record's own, fixed for the key.
        const goal = context.versions?.[0]?.text;
        const english = GOAL_PROPOSAL_RE.exec(bare(before))?.slice(1).find(Boolean)?.trim();
        if (goal !== undefined && english === goal) {
          const proposal = GOAL_PROPOSAL_RE.exec(bare(after));
          const mine = proposal === null ? bare(after) : proposal.slice(1).find(Boolean)!.trim();
          return one(human(topic, "topic-goal", { goal: mine }));
        }
        const got = goal === undefined ? null : separate(bare(before), bare(after), [goal]);
        if (got === null || got[0] === "") return DECORATION_REFUSAL;
        return one(human(topic, "topic-goal", { goal: got[0] }));
      }
      const proposal = GOAL_PROPOSAL_RE.exec(bare(after));
      const goal = proposal === null ? bare(after) : proposal.slice(1).find(Boolean)!.trim();
      return one(human(topic, "topic-goal", { goal }));
    }
    default: {
      const kind = ITEM_KEYS[head!];
      return kind === undefined ? null : itemCorrection(topic, kind, rest, before, after, context);
    }
  }
}

/**
 * The values the store holds for what a topic line's key names, from the
 * shared records `records`: for an item line every text (and a log
 * entry's reason) any record of that item ever gave it, for a goal
 * proposal the goal its own record holds. An index built once, on the
 * first key asked for.
 */
export function topicLineVersions(
  records: ReadonlyArray<StoreRecord>,
): (key: string) => ReadonlyArray<ItemVersion> {
  let items: Map<string, ItemVersion[]> | undefined;
  let goals: Map<string, string> | undefined;
  const build = (): void => {
    items = new Map();
    goals = new Map();
    for (const record of records) {
      const body = record.body;
      if (record.kind === "topic-goal" && typeof body["goal"] === "string") {
        goals.set(record.id, body["goal"]);
      }
      if (record.topic === undefined || typeof body["item"] !== "string") continue;
      if (typeof body["text"] !== "string") continue;
      const id = `${record.topic}\u0000${body["item"]}`;
      const list = items.get(id) ?? [];
      list.push({
        text: body["text"],
        ...(typeof body["reason"] === "string" ? { reason: body["reason"] } : {}),
      });
      items.set(id, list);
    }
  };
  return (key) => {
    const match = KEY_RE.exec(key);
    if (match === null) return [];
    if (items === undefined) build();
    const [, topic, what] = match as unknown as [string, string, string];
    const parts = what.split(":");
    if (parts[0] === "gp") {
      const goal = goals!.get(parts.slice(1).join(":"));
      return goal === undefined ? [] : [{ text: goal }];
    }
    return items!.get(`${topic}\u0000${parts.at(-1)}`) ?? [];
  };
}

/** The section an anchor key sits in, as the kind of item a line added there becomes. */
function sectionOf(what: string): TopicItemKind | null {
  const [head, ...tail] = what.split(":");
  const name = head === "a" && tail[0] === "h" ? tail[1] : head === "h" ? tail[0] : null;
  if (name !== null) {
    const bySection: Readonly<Record<string, TopicItemKind>> = {
      milestones: "milestone",
      decisions: "decision",
      questions: "open-question",
      resolved: "open-question",
      log: "log-entry",
    };
    return bySection[name ?? ""] ?? null;
  }
  if (head === "gp") return "open-question";
  return ITEM_KEYS[head!] ?? null;
}

/**
 * The item id of a line the user added: derived from the topic, the
 * section and the text, so the same line added in two copies of a page (a
 * sync tool's conflict copy beside the page) is one item, not two.
 */
function additionId(topic: string, kind: TopicItemKind, text: string): string {
  return `u${sha256Hex(`${topic}\u0000${kind}\u0000${text}`).slice(0, 24)}`;
}

/**
 * The topic records for a line the user added below the keyed line
 * `anchor`; `null` when the anchor is not inside an item section of a
 * topic page.
 */
export function topicAddition(anchor: string | null, line: string): EditRecord[] | null {
  const match = anchor === null ? null : KEY_RE.exec(anchor);
  if (match === null) return null;
  const [, topic, what] = match as unknown as [string, string, string];
  const kind = sectionOf(what);
  if (kind === null) return null;
  if (kind === "milestone") {
    const { checked, text } = milestoneParts(line);
    const item = additionId(topic, kind, text);
    const records = [
      human(topic, kind, { item, text }),
      ...(checked ? [human(topic, "milestone-done", { milestone: item })] : []),
    ];
    return records.some((r) => r === null) ? null : (records as EditRecord[]);
  }
  const { text, reason } = itemText(kind, line);
  const record = human(topic, kind, {
    item: additionId(topic, kind, text),
    text,
    ...(kind === "log-entry" ? { class: "note" } : {}),
    ...(reason !== undefined ? { reason } : {}),
  });
  return record === null ? null : [record];
}
