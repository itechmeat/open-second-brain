/**
 * The one line a start text ends in when something was left out of it.
 *
 * The digest is assembled from lanes that each fit a budget: the pinned
 * context, the active preferences, the lessons. Each lane used to end in
 * a note of its own, and the payload as a whole was cut again to the
 * host's context limit with a third note, so a reader could get three
 * notes, none of which said what was missing in total. Now each lane is
 * budgeted WITHOUT a note and records what it cut on the injection meter;
 * the payload ends in this one note, built from those records: how many
 * characters were kept of how many, how many rule lines and sections of
 * the preference set, how much of the pinned context and how many
 * lessons are not shown, the one call that returns the rules of this project
 * and this reader whole, and the command that prints every rule.
 *
 * Rules may also be missing on purpose: those about another project and
 * those only the owner's own session needs (`rules/rule-choice.ts`). The
 * line counts them by their reason and names no project. It says where all
 * of it is by a call and by a shell command, for an agent without the tools.
 *
 * A line about a cut opens with the same words the lane notes did, so a
 * reader (or a test) that looks for "Injection truncated to budget" still
 * finds it. Integers and fixed words only: no vault text crosses into the note.
 */

import type { BodyCut, RuleReceiver } from "../../rules/index.ts";

/** Which lane a cut belongs to. */
export type DigestCutSource = "active-body" | "lessons-body" | "pinned-context";

/** One lane's cut, as the meter records it. */
export interface DigestCut extends BodyCut {
  readonly source: DigestCutSource;
}

/** Opening words, shared with the earlier per-lane notices. */
export const DIGEST_CUT_NOTE_OPEN = "_Injection truncated to budget:";

/** The shell command that prints every rule. */
const SHELL_COMMAND = "`o2b brain export --format llms-txt`";

/** The call that returns what this session is meant to hold, uncut. */
const SESSION_CALL = "Call `brain_context` for this session's rules";

/** Where every other rule is: the call answers for one project. */
const EVERY_RULE = `(every rule: ${SHELL_COMMAND})`;

/** Where a text points that was cut to its host's ceiling. */
export const HOST_CUT_POINTER = ` ${SESSION_CALL} ${EVERY_RULE}.`;

/** Where a text whose lanes were cut points; the pinned note is the main session's alone. */
const cutPointer = (receiver: RuleReceiver): string =>
  `${SESSION_CALL}${receiver === "main" ? " and pinned note" : ""} ${EVERY_RULE}`;

/**
 * Where the rules are that were left out on purpose, when nothing was cut. The
 * argument that returns them is named by the answer of the call alone: a server
 * started before the update refuses it.
 */
const LEFT_OUT_POINTER = `\`brain_context\` says how to read them, ${SHELL_COMMAND} prints them`;

/** Where the lessons live in full; `brain_context` does not return them. */
const LESSONS_RESOURCE = "`o2b://lessons`";
const LESSONS_POINTER = `, and read the ${LESSONS_RESOURCE} resource for every lesson`;

/** Whether `receiver` can read a resource: a host gives a subagent the tools of a server only. */
const readsResources = (receiver: RuleReceiver): boolean => receiver !== "subagent";

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

/** How many rules a text goes without on purpose, by the reason. */
export interface RulesLeftOut {
  /** About another project. */
  readonly otherProject: number;
  /** Of no use to the receiver's role. */
  readonly role: number;
}

/** Every rule is there, or cut by a budget. */
export const NO_RULES_LEFT_OUT: RulesLeftOut = { otherProject: 0, role: 0 };

/**
 * When a session needs them: told the number and the place alone, agents went
 * without. The answer of `brain_context` says the same (`mcp/brain/context-digest.ts`).
 */
const WHEN_TO_READ = "Before you work in the folder of another project, read its rules.";

/** What to say of the rules left out on purpose, or "". */
function leftOutSentence({ otherProject, role }: RulesLeftOut): string {
  const counts = [
    ...(otherProject > 0
      ? [`${otherProject} ${plural(otherProject, "rule", "rules")} about another project`]
      : []),
    ...(role > 0
      ? [`${role} ${plural(role, "rule", "rules")} only the owner's own session needs`]
      : []),
  ];
  if (counts.length === 0) return "";
  const sentence = `Left out on purpose: ${counts.join(", ")}.`;
  return otherProject > 0 ? `${sentence} ${WHEN_TO_READ}` : sentence;
}

/**
 * The note, or "" when nothing was cut and nothing left out. Where the whole
 * one is longer than `room`, the short one, for a text whose pulse block took
 * the place: the same counts and ways to read, in fewer words. It names to
 * `receiver` only what that one can fetch.
 */
export function renderDigestCutNote(
  cuts: ReadonlyArray<DigestCut>,
  leftOut: RulesLeftOut = NO_RULES_LEFT_OUT,
  room: number = Number.POSITIVE_INFINITY,
  receiver: RuleReceiver = "main",
): string {
  const whole = wholeNote(cuts, leftOut, receiver);
  return whole.length <= room || cuts.length === 0 ? whole : shortNote(cuts, leftOut, receiver);
}

/** The counts of what is missing, each with its reason, and where all of it is. */
function shortNote(
  cuts: ReadonlyArray<DigestCut>,
  { otherProject, role }: RulesLeftOut,
  receiver: RuleReceiver,
): string {
  const parts: string[] = [];
  const of = (source: DigestCutSource): DigestCut | undefined =>
    cuts.find((c) => c.source === source);
  const gone = (cut: DigestCut | undefined): number =>
    cut === undefined ? 0 : cut.itemsTotal - cut.itemsKept;
  const rules = gone(of("active-body"));
  if (rules > 0) parts.push(`${rules} rule ${plural(rules, "line", "lines")}`);
  const lessonsCut = of("lessons-body");
  if (lessonsCut !== undefined) {
    const lessons = gone(lessonsCut);
    const count =
      lessons > 0 ? `${lessons} ${plural(lessons, "lesson", "lessons")}` : "some lessons";
    parts.push(readsResources(receiver) ? `${count} (${LESSONS_RESOURCE})` : count);
  }
  const pinned = of("pinned-context");
  if (pinned !== undefined) {
    parts.push(`${pinned.totalChars - pinned.keptChars} pinned characters`);
  }
  const missing = parts.length > 0 ? ` not shown ${parts.join(", ")}.` : " cut.";
  const reasons = [
    ...(otherProject > 0
      ? [`${otherProject} ${plural(otherProject, "rule", "rules")} about another project`]
      : []),
    ...(role > 0 ? [`${role} for the owner's own session`] : []),
  ];
  const onPurpose = reasons.length > 0 ? ` Left out: ${reasons.join(", ")}.` : "";
  const when = otherProject > 0 ? ` ${WHEN_TO_READ}` : "";
  return `${DIGEST_CUT_NOTE_OPEN}${missing}${onPurpose}${when} See \`brain_context\`; every rule: ${SHELL_COMMAND}._`;
}

function wholeNote(
  cuts: ReadonlyArray<DigestCut>,
  leftOut: RulesLeftOut,
  receiver: RuleReceiver,
): string {
  const onPurpose = leftOutSentence(leftOut);
  if (cuts.length === 0) return onPurpose === "" ? "" : `_${onPurpose} ${LEFT_OUT_POINTER}._`;
  const of = (source: DigestCutSource): DigestCut | undefined =>
    cuts.find((c) => c.source === source);
  const kept = cuts.reduce((sum, c) => sum + c.keptChars, 0);
  const total = cuts.reduce((sum, c) => sum + c.totalChars, 0);
  const missing: string[] = [];
  const active = of("active-body");
  if (active !== undefined) {
    const rules = active.itemsTotal - active.itemsKept;
    if (rules > 0)
      missing.push(
        `${rules} of ${active.itemsTotal} rule ${plural(active.itemsTotal, "line", "lines")}`,
      );
    if (active.sectionsDropped > 0)
      missing.push(
        `${active.sectionsDropped} of ${active.sectionsTotal} ${plural(active.sectionsTotal, "section", "sections")}`,
      );
  }
  const pinned = of("pinned-context");
  if (pinned !== undefined) {
    missing.push(
      `${pinned.totalChars - pinned.keptChars} of ${pinned.totalChars} characters of pinned context`,
    );
  }
  const lessons = of("lessons-body");
  if (lessons !== undefined && lessons.itemsTotal - lessons.itemsKept > 0) {
    missing.push(
      `${lessons.itemsTotal - lessons.itemsKept} of ${lessons.itemsTotal} ${plural(lessons.itemsTotal, "lesson", "lessons")}`,
    );
  }
  const counted =
    ` kept ${kept} of ${total} characters.` +
    (missing.length > 0 ? ` Not shown: ${missing.join(", ")}.` : "") +
    (onPurpose === "" ? "" : ` ${onPurpose}`);
  const everyLesson = lessons !== undefined && readsResources(receiver) ? LESSONS_POINTER : "";
  return `${DIGEST_CUT_NOTE_OPEN}${counted} ${cutPointer(receiver)}${everyLesson}._`;
}

const CUT_SOURCES: ReadonlySet<string> = new Set(["active-body", "lessons-body", "pinned-context"]);
const CUT_FIELDS = [
  "keptChars",
  "totalChars",
  "itemsKept",
  "itemsTotal",
  "sectionsDropped",
  "sectionsTotal",
] as const;

/**
 * The cuts a serialized list holds, or [] for anything else. The memory
 * lanes' cuts are kept beside the last-good copy of the memory context,
 * so a payload served from that copy ends in the note its own run wrote.
 */
export function parseDigestCuts(text: string | null): DigestCut[] {
  if (text === null) return [];
  try {
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (cut): cut is DigestCut =>
        cut !== null &&
        typeof cut === "object" &&
        CUT_SOURCES.has((cut as Record<string, unknown>)["source"] as string) &&
        CUT_FIELDS.every((field) => Number.isInteger((cut as Record<string, unknown>)[field])),
    );
  } catch {
    return [];
  }
}

/** The memory context of one start text and what its line has to say, as the last-good copy keeps them. */
export interface MemorySnapshot {
  readonly context: string;
  readonly cuts: ReadonlyArray<DigestCut>;
  readonly leftOut: RulesLeftOut;
}

/** The form of the snapshot; an older one held no choice and is not read. */
const SNAPSHOT_VERSION = 2;

/** `snapshot` as one text, "" when it says nothing at all. */
export function serializeMemorySnapshot({ context, cuts, leftOut }: MemorySnapshot): string {
  const isEmpty = context.length === 0 && renderDigestCutNote(cuts, leftOut) === "";
  return isEmpty ? "" : JSON.stringify({ version: SNAPSHOT_VERSION, context, cuts, leftOut });
}

/** Parse one snapshot; a body of another form cannot be paired with counts that are not its own. */
export function parseMemorySnapshot(text: string): MemorySnapshot | null {
  try {
    const value: unknown = JSON.parse(text);
    if (value === null || typeof value !== "object") return null;
    const { version, context, cuts: kept, leftOut } = value as Record<string, unknown>;
    if (version !== SNAPSHOT_VERSION || typeof context !== "string" || !Array.isArray(kept)) {
      return null;
    }
    const cuts = parseDigestCuts(JSON.stringify(kept));
    if (cuts.length !== kept.length) return null;
    const { otherProject, role } = (leftOut ?? {}) as Record<string, unknown>;
    if (!Number.isInteger(otherProject) || !Number.isInteger(role)) return null;
    return {
      context,
      cuts,
      leftOut: { otherProject: otherProject as number, role: role as number },
    };
  } catch {
    return null;
  }
}

/** The most characters a note can take: every lane cut, both reasons for a choice, every number seven digits wide. */
function widest(render: typeof wholeNote): number {
  const wide = 9_999_999;
  const cut = (source: DigestCutSource): DigestCut => ({
    source,
    keptChars: wide,
    totalChars: wide,
    itemsKept: 0,
    itemsTotal: wide,
    sectionsDropped: wide,
    sectionsTotal: wide,
  });
  return render(
    [cut("active-body"), { ...cut("pinned-context"), keptChars: 0 }, cut("lessons-body")],
    { otherProject: wide, role: wide },
    "main",
  ).length;
}

/**
 * The most characters the note of a fresh payload can take (a digest of ten
 * million characters is past any vault this repository has met). The payload's
 * room is cut by this much before the lanes are budgeted, so the note
 * never pushes the payload past the host's limit and never needs a cut
 * of its own; the rest of the room goes to rules.
 */
export const DIGEST_CUT_NOTE_RESERVE: number = widest(wholeNote);

/**
 * The same of the short note. The notices and the pulse block are admitted
 * against this one, no more than 2.7.1 kept free for its note: what the whole
 * note has to say never costs a session an answer of the owner.
 */
export const DIGEST_CUT_NOTE_SHORT_RESERVE: number = widest(shortNote);
