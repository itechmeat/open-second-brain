/**
 * Whom a rule is about: the person (the owner), a project, or the
 * environment (a tool, a model, an account, a machine). The subject
 * decides which page of the human view shows a rule: `about-me.md` holds
 * only rules about the person, `rules.md` holds every rule by subject.
 *
 * A subject is a record of its own beside the rule (`rule-subject`, the
 * `events` stream), keyed by the rule's preference id, so it applies to a
 * rule however that rule reaches the store (a forced confirmation, the
 * nightly promotion of its signals) and never rewrites the rule:
 *
 *  - `about`: `person`, `project` or `environment`. A rule with no subject
 *    record is `unclassified`, never `person`;
 *  - `facet` (person only): `identity`, `tone`, `working-style` or
 *    `personal-project`, the sections of `about-me.md`;
 *  - `project` (project only): the project's name as written.
 *
 * Subjects fold as a register per rule: authority first (the owner's
 * classification, a human record, wins over an agent's), then the later
 * clock.
 *
 * The page's subject is enforced:
 *
 *  - at write time a `person` record is checked deterministically
 *    ({@link personRuleProblem}) and refused when it names a project the
 *    store knows or holds the shape of a repository, a path, a link, a
 *    branch, a command line, a version or a file name;
 *  - later, the same check over the person rules held
 *    ({@link misfiledPersonRules}) quarantines a rule that names a project
 *    learned since: a `rule-subject-quarantine` record that names the
 *    subject record it judged, so a new classification clears it. A
 *    quarantined rule leaves `about-me.md` and is listed on `rules.md`
 *    with the reason; nothing is deleted;
 *  - each refusal and each quarantine is a `rule-strike` against the agent
 *    that wrote the record. From {@link RULE_STRIKE_LIMIT_DEFAULT} strikes
 *    within {@link RULE_STRIKE_WINDOW_DAYS} days, the agent's `person`
 *    writes are accepted only with the owner's own sentence in `raw`. The
 *    owner's own writes (human authority) are never checked or counted.
 *
 * The check reads no model and no word list of any language: a project
 * is a name the store holds, and the shapes are those of machine text.
 */

import { prepareRecords } from "../store-engine/index.ts";
import { recordAuthority, RegisterSet } from "../store/fold.ts";
import { PRODUCT_AUTHORITY, repairOf, withoutVoidedRepairs } from "../store/repair-records.ts";
import { DAY_MS } from "../store/constants.ts";
import {
  compareHlc,
  compareRecords,
  parseHlc,
  type Hlc,
  type StoreRecord,
} from "../store-engine/index.ts";

/** Events stream: whom a rule is about. */
export const RULE_SUBJECT_KIND = "rule-subject";
/** Events stream: a `person` subject held back from `about-me.md`, with the reason. */
export const RULE_QUARANTINE_KIND = "rule-subject-quarantine";
/** Events stream: a refused or quarantined `person` record counted against its agent. */
export const RULE_STRIKE_KIND = "rule-strike";

/** The record kinds of this module, in the order FORMAT.md lists them. */
export const RULE_SUBJECT_RECORD_KINDS = Object.freeze([
  RULE_SUBJECT_KIND,
  RULE_QUARANTINE_KIND,
  RULE_STRIKE_KIND,
] as const);

/** Whom a rule is about. */
export const RULE_ABOUT = Object.freeze(["person", "project", "environment"] as const);
export type RuleAbout = (typeof RULE_ABOUT)[number];

/** A rule no subject record classifies. */
export const RULE_UNCLASSIFIED = "unclassified";

/** The facets of a rule about the person: the sections of `about-me.md`, in page order. */
export const PERSON_FACETS = Object.freeze([
  "identity",
  "tone",
  "working-style",
  "personal-project",
] as const);
export type PersonFacet = (typeof PERSON_FACETS)[number];

/** Default strikes from which an agent's `person` writes need the owner's sentence. */
export const RULE_STRIKE_LIMIT_DEFAULT = 3;
/** Strikes older than this many days no longer count. */
export const RULE_STRIKE_WINDOW_DAYS = 30;

/** Characters of `raw` that count as the owner's sentence: a few words, not a token. */
const OWNER_SENTENCE_MIN = 12;

export function isRuleAbout(value: unknown): value is RuleAbout {
  return typeof value === "string" && (RULE_ABOUT as ReadonlyArray<string>).includes(value);
}

export function isPersonFacet(value: unknown): value is PersonFacet {
  return typeof value === "string" && (PERSON_FACETS as ReadonlyArray<string>).includes(value);
}

/** A rule's subject as the records fold it. */
export interface RuleSubject {
  readonly about: RuleAbout;
  readonly facet: PersonFacet | null;
  readonly project: string | null;
  /** The subject record that wins. */
  readonly recordId: string;
  readonly authority: string;
  readonly agent: string;
  /** Why the winning `person` subject is held back from `about-me.md`; `null` when it is not. */
  readonly quarantine: string | null;
}

/** The input a subject record is built from, as a writer checked it. */
export interface RuleSubjectInput {
  readonly about: RuleAbout;
  readonly facet?: PersonFacet | null;
  readonly project?: string | null;
}

/**
 * Why `input` is not a valid subject, or `null`: a person needs a facet
 * and names no project; a project needs its name; the environment needs
 * neither.
 */
export function subjectInputProblem(input: {
  readonly about: unknown;
  readonly facet?: unknown;
  readonly project?: unknown;
}): string | null {
  if (!isRuleAbout(input.about)) {
    return `about must be one of ${RULE_ABOUT.join(", ")}; got ${JSON.stringify(input.about)}`;
  }
  const facet = input.facet ?? null;
  const project = typeof input.project === "string" ? input.project.trim() : null;
  if (input.about === "person") {
    if (!isPersonFacet(facet)) {
      return `a rule about the person needs a facet, one of ${PERSON_FACETS.join(", ")}`;
    }
    if (project !== null && project !== "") {
      return "a rule about the person names no project; record a project rule with about project";
    }
    return null;
  }
  if (facet !== null && facet !== undefined) return "only a rule about the person has a facet";
  if (input.about === "project" && (project === null || project === "")) {
    return "a rule about a project needs the project's name";
  }
  if (input.about === "environment" && project !== null && project !== "") {
    return "a rule about the environment names no project";
  }
  return null;
}

/** The body of a subject record for preference `preference`. */
export function ruleSubjectBody(
  preference: string,
  input: RuleSubjectInput,
  authority: "human" | "agent",
): Record<string, unknown> {
  return {
    authority,
    preference,
    about: input.about,
    ...(input.about === "person" ? { facet: input.facet } : {}),
    ...(input.about === "project" ? { project: (input.project ?? "").trim() } : {}),
  };
}

function textOf(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/**
 * The subjects among `input`, by preference id: one register per rule
 * (authority, then the later clock), and the quarantine that names the
 * winning record, if any.
 *
 * A subject the product's repair wrote (`repairs/rules/rules-without-subject.ts`,
 * authority `product`) is the weakest: any agent's or the owner's
 * classification beats it. A repair record the owner's undo voids is read
 * as never written (`repairs/records.ts`).
 */
export function foldRuleSubjects(input: Iterable<StoreRecord>): Map<string, RuleSubject> {
  const { records } = prepareRecords(withoutVoidedRepairs([...input]));
  const registers = new RegisterSet<StoreRecord>();
  const quarantined = new Map<string, string>();
  /**
   * Quarantines a re-home wrote, by the repair key of the subject they
   * hold, each with the time of the classification it judged
   * (`subject_at`, the copy's `moved.at`; `null` on a hold without one).
   */
  const quarantinedKeys = new Map<string, Array<{ at: string | null; reason: string }>>();
  for (const record of records.toSorted(subjectOrder)) {
    const product = record.body["authority"] === PRODUCT_AUTHORITY;
    if (product && record.kind === RULE_QUARANTINE_KIND) {
      // A quarantine a re-home copied (`rule-subjects-follow-rules`): it
      // holds the subject of the same repair, or the shared subject it names.
      const key = textOf(record.body["subject_key"]);
      const subject = textOf(record.body["subject"]);
      const reason = textOf(record.body["reason"]);
      if (reason === null || repairOf(record) === null) continue;
      if (key !== null) {
        const held = quarantinedKeys.get(key) ?? [];
        held.push({ at: textOf(record.body["subject_at"]), reason });
        quarantinedKeys.set(key, held);
      } else if (subject !== null) quarantined.set(subject, reason);
      continue;
    }
    // The product ranks below every authority of the format; `model` is
    // the weakest the register knows, and no model writes subjects. A
    // subject the product re-homed ranks as the agent's it was moved from
    // ({@link movedAuthority}).
    const authority =
      product && record.kind === RULE_SUBJECT_KIND
        ? movedAuthority(record) === "agent"
          ? "agent"
          : "model"
        : recordAuthority(record);
    if (authority === null) continue;
    if (record.kind === RULE_SUBJECT_KIND) {
      const preference = textOf(record.body["preference"]);
      if (preference === null) continue;
      if (
        subjectInputProblem({
          about: record.body["about"],
          facet: record.body["facet"],
          project: record.body["project"],
        }) !== null
      ) {
        continue;
      }
      registers.offer(preference, { record, authority, value: record });
    } else if (record.kind === RULE_QUARANTINE_KIND) {
      const subject = textOf(record.body["subject"]);
      const reason = textOf(record.body["reason"]);
      if (subject !== null && reason !== null) quarantined.set(subject, reason);
    }
  }
  const out = new Map<string, RuleSubject>();
  for (const preference of registers.keys()) {
    const state = registers.get(preference)!;
    const record = state.value;
    if (state.removed || record === null) continue;
    const about = record.body["about"] as RuleAbout;
    const moved = movedAuthority(record);
    const authority =
      record.body["authority"] === PRODUCT_AUTHORITY && moved === "agent"
        ? "agent"
        : String(record.body["authority"]);
    const key = repairOf(record)?.key ?? null;
    // A copied hold holds the copy of the classification it judged only.
    const at = movedAt(record);
    const keyHold =
      key === null
        ? undefined
        : quarantinedKeys.get(key)?.find((h) => h.at === null || h.at === at)?.reason;
    out.set(preference, {
      about,
      facet: about === "person" ? (record.body["facet"] as PersonFacet) : null,
      project: about === "project" ? textOf(record.body["project"]) : null,
      recordId: record.id,
      authority,
      agent: movedAgent(record) ?? record.agent,
      // The owner's own classification is never held back.
      quarantine:
        about === "person" && authority !== "human"
          ? (quarantined.get(record.id) ?? keyHold ?? null)
          : null,
    });
  }
  return out;
}

/**
 * The authority a re-homed subject was moved with (`moved.authority` of a
 * subject the product wrote, `repairs/rules/rule-subjects-follow-rules.ts`):
 * `agent` or `product`, never more. The owner's classification is never
 * re-homed by the product, so no product record ranks as the owner's.
 */
export function movedAuthority(record: StoreRecord): "agent" | "product" | null {
  if (record.body["authority"] !== PRODUCT_AUTHORITY) return null;
  const moved = record.body["moved"];
  if (typeof moved !== "object" || moved === null) return null;
  const authority = (moved as Record<string, unknown>)["authority"];
  return authority === "agent" || authority === PRODUCT_AUTHORITY ? authority : null;
}

/** The clock of the subject a re-homed copy was moved from (`moved.at`), or `null`. */
export function movedAt(record: StoreRecord): string | null {
  if (movedAuthority(record) === null) return null;
  const at = textOf((record.body["moved"] as Record<string, unknown>)["at"]);
  return at !== null && parseHlc(at) !== null ? at : null;
}

/**
 * The fold order of subject records: a re-homed copy stands at the place
 * of the subject it copies (`moved.at`, then `moved.device`), just after
 * that subject, so it wins exactly where its original wins, a
 * classification that beat the original at the same clock beats it too,
 * and one stamped later, wherever it arrives from, beats both. A copy
 * 2.6.4 wrote names no device and stands after every record at its
 * clock, as it did. Every other record keeps its own clock and device;
 * the store order breaks the rest.
 */
function subjectOrder(a: StoreRecord, b: StoreRecord): number {
  const ka = orderKey(a);
  const kb = orderKey(b);
  return (
    compareHlc(ka.hlc, kb.hlc) ||
    compareDevice(ka.device, kb.device) ||
    ka.copy - kb.copy ||
    compareRecords(a, b)
  );
}

/** Devices in code unit order; `null` (a copy that names none) after every device. */
function compareDevice(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a < b ? -1 : 1;
}

function orderKey(record: StoreRecord): {
  readonly hlc: Hlc;
  readonly device: string | null;
  readonly copy: number;
} {
  const at = record.kind === RULE_SUBJECT_KIND ? movedAt(record) : null;
  if (at === null) return { hlc: parseHlc(record.hlc)!, device: record.device, copy: 0 };
  return { hlc: parseHlc(at)!, device: movedDevice(record), copy: 1 };
}

/** The device of the subject a re-homed copy was moved from (`moved.device`), or `null`. */
function movedDevice(record: StoreRecord): string | null {
  return textOf((record.body["moved"] as Record<string, unknown>)["device"]);
}

/** The agent a re-homed subject's classification came from, or `null`. */
function movedAgent(record: StoreRecord): string | null {
  if (movedAuthority(record) === null) return null;
  return textOf((record.body["moved"] as Record<string, unknown>)["agent"]);
}

/** One strike against an agent. */
export interface RuleStrike {
  readonly agent: string;
  readonly preference: string;
  readonly reason: string;
  readonly at: number;
}

/** The strikes among `records`, oldest first. */
export function ruleStrikes(records: ReadonlyArray<StoreRecord>): RuleStrike[] {
  return records
    .filter((r) => r.kind === RULE_STRIKE_KIND)
    .toSorted(compareRecords)
    .flatMap((r) => {
      const agent = textOf(r.body["agent"]);
      const preference = textOf(r.body["preference"]) ?? "";
      const reason = textOf(r.body["reason"]) ?? "";
      const at = typeof r.body["at"] === "string" ? Date.parse(r.body["at"]) : Number.NaN;
      if (agent === null || !Number.isFinite(at)) return [];
      return [{ agent, preference, reason, at }];
    });
}

/** The strikes of `agent` within the window before `now`. */
export function activeStrikes(
  strikes: ReadonlyArray<RuleStrike>,
  agent: string,
  now: number,
): RuleStrike[] {
  const since = now - RULE_STRIKE_WINDOW_DAYS * DAY_MS;
  return strikes.filter((s) => s.agent === agent && s.at >= since && s.at <= now + DAY_MS);
}

/**
 * The stems of the words of `text` of four letters or more: lower case,
 * their first five characters, so `answer` and `answers`, `plain` and
 * `plainly` meet.
 */
function contentWords(text: string): Set<string> {
  return new Set(
    (
      normalizeRuleText(text)
        .toLowerCase()
        .match(/[\p{L}\p{N}]{4,}/gu) ?? []
    ).map((w) => [...w].slice(0, 5).join("")),
  );
}

/**
 * Whether `raw` can be the owner's own sentence behind a rule: a few words
 * (at least three, {@link OWNER_SENTENCE_MIN} characters), not the
 * principle copied, and, given the principle, sharing at least one word
 * stem with it (the rule restates what the owner said). A
 * caller that can read the session's log checks the sentence against the
 * owner's turns as well (`ownerQuoteProblem`); this shape check is what
 * holds where no log can be read.
 */
export function holdsOwnerSentence(
  raw: string | null | undefined,
  principle?: string | null,
): boolean {
  if (typeof raw !== "string") return false;
  const text = normalizeRuleText(raw).trim();
  if (text.length < OWNER_SENTENCE_MIN || !/\s/u.test(text)) return false;
  if (text.split(/\s+/u).filter((w) => w !== "").length < 3) return false;
  if (typeof principle !== "string" || principle.trim() === "") return true;
  const fold = (t: string): string =>
    normalizeRuleText(t)
      .toLowerCase()
      .replaceAll(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
  if (fold(text) === fold(principle)) return false;
  const said = contentWords(text);
  for (const word of contentWords(principle)) if (said.has(word)) return true;
  return false;
}

// ----- The deterministic check of a rule about the person -----------------------

/**
 * Shapes of machine text a rule about the person never holds. Each is
 * matched on the rule's own words, never on a list of a language's words.
 */
/** A version `1.2.3` (with an optional `v` and suffix); a date `DD.MM.YYYY` is left out. */
const VERSION_RE =
  /(?<![\w.])v?(?!(?:0?[1-9]|[12]\d|3[01])\.(?:0?[1-9]|1[0-2])\.(?:19|20)\d\d(?![\w.]))\d+\.\d+\.\d+(?:[-+][\w.]+)?(?![\w.])/u;

const MACHINE_SHAPES: ReadonlyArray<{ readonly re: RegExp; readonly what: string }> = [
  { re: /\b[a-z][a-z0-9+.-]*:\/\/\S+/iu, what: "a link" },
  { re: /\bwww\.[\w-]+\.[a-z]{2,}/iu, what: "a link" },
  { re: /(?:^|[\s(`"'])(?:~|\.{1,2})?\/[\w.@-]+\/[\w.@/-]*/u, what: "a path" },
  { re: /\b[A-Za-z]:\\[\w\\. -]+/u, what: "a path" },
  {
    re: /\b(?:feat|fix|chore|release|hotfix|bugfix|feature|refs\/heads)\/[\w./-]+/iu,
    what: "a branch",
  },
  { re: /\b[\w.-]+\/[\w.-]+\.git\b/iu, what: "a repository" },
  {
    re: /\b(?:github|gitlab|bitbucket|codeberg)\.(?:com|org)\b/iu,
    what: "a repository",
  },
  { re: /(?:^|\s)--[a-z][\w-]+/u, what: "a command line" },
  { re: /(?:^|[\s`])\$ \S+/u, what: "a command line" },
  {
    // A span in backticks that reads as a command: it starts with a
    // program a shell runs, or holds a flag, a pipe, a chain or a path.
    re: /`(?:(?:sudo\s+)?(?:o2b|git|gh|bun|bunx|npm|npx|pnpm|yarn|node|deno|docker|kubectl|cargo|rustc|go|pip|pip3|python|python3|uv|make|curl|wget|ssh|scp|rsync|brew|apt|apt-get|dnf|systemctl|journalctl|tsc|eslint|prettier|pytest|jest|vitest|terraform|helm|aws|gcloud|az)\s[^`]*|[^`]*(?:\s-{1,2}[a-z][\w-]*|\s\||&&|\s>|(?:^|\s)(?:~|\.{1,2})?\/[\w.@-]+\/)[^`]*)`/u,
    what: "a command line",
  },
  { re: VERSION_RE, what: "a version" },
  { re: /(?<![\w.])v\d+\.\d+(?![\w.])/u, what: "a version" },
  {
    re: /(?<![\w/])[\w-]+\.(?:ts|tsx|js|jsx|mjs|cjs|json|md|py|rs|go|java|kt|rb|php|sh|yaml|yml|toml|lock|sql|css|scss|html|cpp|c|h|swift|cs|env)(?![\p{L}\p{N}])/iu,
    what: "a file name",
  },
];

/** Escape `text` for a regular expression. */
function escapeRe(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The text a check reads: compatibility forms folded (NFKC), invisible
 * format characters (zero-width spaces and joiners, the soft hyphen, a
 * byte-order mark) dropped, and white space right after a link's `://`
 * or a path's slash closed up, so a link or a path broken by a line or an
 * invisible character still reads as one.
 */
export function normalizeRuleText(text: string): string {
  return text
    .normalize("NFKC")
    .replaceAll(/[\p{Cf}\u00AD]/gu, "")
    .replaceAll(/(:\/\/|[\w.~-]\/)[ \t]*\r?\n\s*/gu, "$1")
    .replaceAll(/:\s*\/\/\s*/gu, "://");
}

/** The pattern of a project name: its words joined by any run of separators, or none. */
function projectPattern(name: string): string {
  const words = name.split(/[\s_.-]+/u).filter((w) => w !== "");
  return words.map(escapeRe).join("[\\s_.-]*");
}

/**
 * The first known project `text` names, by its whole name in any case and
 * with any separators between its words (`open-second-brain`, `open second
 * brain`, `open_second_brain`); `null` when none. A name shorter than three
 * characters counts only with a capital letter and written in its own
 * case (`UI`, `Go`), so everyday short words are no project.
 */
export function namedProject(text: string, projects: Iterable<string>): string | null {
  const normalized = normalizeRuleText(text);
  const names = [...new Set([...projects].map((p) => normalizeRuleText(p).trim()))].filter(
    (p) => [...p].length >= 3 || ([...p].length === 2 && /\p{Lu}/u.test(p)),
  );
  // The longest names first, so a project whose name holds another's is named whole.
  for (const name of names.toSorted((a, b) => b.length - a.length)) {
    const short = [...name].length < 3;
    const re = new RegExp(
      `(?<![\\p{L}\\p{N}])${short ? escapeRe(name) : projectPattern(name)}(?![\\p{L}\\p{N}])`,
      short ? "u" : "iu",
    );
    if (re.test(normalized)) return name;
  }
  return null;
}

/** Whether every link in `text` is a site or a profile: a host, and at most one path segment. */
function onlyPersonalLinks(text: string): boolean {
  const links =
    text.match(
      /\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.)?[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}(?:\/[^\s]*)?/giu,
    ) ?? [];
  if (links.length !== 1) return false;
  const link = links[0]!.replace(/^[a-z][a-z0-9+.-]*:\/\//iu, "").replace(/[).,;:!?]+$/u, "");
  const path = link
    .split("/")
    .slice(1)
    .filter((p) => p !== "");
  return path.length <= 1 && !/\.git$/iu.test(link);
}

/** Options of {@link personRuleProblem}. */
export interface PersonCheckOptions {
  /**
   * The owner's own sentence the write carries (`raw`), never itself
   * checked: a personal project the store knows stands when the owner's
   * sentence names it too.
   */
  readonly ownerSentence?: string | null;
}

/**
 * Why a rule about the person, with these words, does not belong on
 * `about-me.md`: it names a project the store knows, or holds the shape
 * of machine text. A personal project (facet `personal-project`) may name
 * a known project only when the owner's own sentence names it as well;
 * an identity rule may give the owner's one site or profile link. The
 * text is normalised first ({@link normalizeRuleText}). `null` when it may
 * stand there.
 */
export function personRuleProblem(
  texts: ReadonlyArray<string>,
  facet: PersonFacet | null,
  projects: Iterable<string>,
  options: PersonCheckOptions = {},
): string | null {
  const text = normalizeRuleText(texts.filter((t) => t.trim() !== "").join("\n"));
  const known = [...projects];
  const project = namedProject(text, known);
  if (project !== null) {
    const owner = options.ownerSentence ?? null;
    if (facet !== "personal-project") return `it names the project ${project}`;
    if (owner === null || namedProject(owner, [project]) === null) {
      return (
        `it names the project ${project}; a personal project the store knows stands on About ` +
        "me only with the owner's own sentence naming it in raw"
      );
    }
  }
  const linkAllowed = facet === "identity" && onlyPersonalLinks(text);
  for (const shape of MACHINE_SHAPES) {
    // The one site or profile link of an identity rule; a repository
    // (two path segments, `.git`) never passes `onlyPersonalLinks`.
    if (linkAllowed && (shape.what === "a link" || shape.what === "a repository")) continue;
    if (shape.re.test(text)) return `it holds ${shape.what}`;
  }
  return null;
}

/** The sentence a refusal of a misfiled `person` write ends with. */
export const PERSON_REFUSAL_REMEDY =
  "About me holds only what is about the owner as a person and holds in any project: record a " +
  "rule about a project with about project and the project's name, and a rule about a tool, a " +
  "model, an account or a machine with about environment.";

/** The sentence a refusal of a gated agent's `person` write ends with. */
export function strikeGateRemedy(count: number): string {
  return (
    `${count} of your rules about the person were refused or held back in the last ` +
    `${RULE_STRIKE_WINDOW_DAYS} days, so a rule about the person from you is accepted only with ` +
    "the owner's own sentence in raw. Record it as a project or environment rule, or quote the owner."
  );
}

// ----- Known projects -------------------------------------------------------------

/** The kind of a pulse board project record (`pulse/constants.ts`), spelled to keep this module light. */
const PULSE_PROJECT_KIND = "pulse-project";
/** A topic's project scope prefix (`topics/constants.ts`). */
const TOPIC_PROJECT_SCOPE_PREFIX = "project:";

/**
 * The project names the store knows among `records`: the pulse board's
 * projects, the projects of topics, and the projects named on rules.
 */
export function knownProjects(
  records: ReadonlyArray<StoreRecord>,
  subjects: ReadonlyMap<string, RuleSubject>,
): Set<string> {
  const out = new Set<string>();
  for (const record of records) {
    if (record.kind === PULSE_PROJECT_KIND) {
      const name = textOf(record.body["name"]);
      const key = textOf(record.body["key"]);
      if (name !== null) out.add(name);
      if (key !== null) out.add(key);
      continue;
    }
    const scope = record.body["scope"];
    if (typeof scope === "string" && scope.startsWith(TOPIC_PROJECT_SCOPE_PREFIX)) {
      const name = scope.slice(TOPIC_PROJECT_SCOPE_PREFIX.length).trim();
      if (name !== "") out.add(name);
    }
  }
  for (const subject of subjects.values()) {
    if (subject.project !== null) out.add(subject.project);
  }
  return out;
}

/** A person rule the later check holds back. */
export interface MisfiledRule {
  readonly preference: string;
  /** The subject record judged. */
  readonly subject: string;
  readonly agent: string;
  readonly reason: string;
}

/** What the later check reads of one rule. */
export interface RuleWords {
  readonly principle: string;
  readonly scope: string;
  /** The owner's own words: the rule's principle is held by a human record. */
  readonly ownerWords: boolean;
}

/**
 * The person rules among `subjects` that the check refuses now (a
 * project learned since, a shape it holds), reading the principle and the
 * scope: each with the subject record it judged. The owner's own
 * classification, a rule whose words the owner wrote, a rule already held
 * back, and a rule with no text are left alone.
 */
export function misfiledPersonRules(
  subjects: ReadonlyMap<string, RuleSubject>,
  words: ReadonlyMap<string, RuleWords>,
  projects: Iterable<string>,
): MisfiledRule[] {
  const known = [...projects];
  const out: MisfiledRule[] = [];
  for (const [preference, subject] of subjects) {
    if (subject.about !== "person" || subject.authority === "human") continue;
    if (subject.quarantine !== null) continue;
    const rule = words.get(preference);
    if (rule === undefined || rule.ownerWords) continue;
    const reason = personRuleProblem([rule.principle, rule.scope], subject.facet, known);
    if (reason !== null) {
      out.push({ preference, subject: subject.recordId, agent: subject.agent, reason });
    }
  }
  return out;
}

/**
 * Whether the owner wrote the rule's words: the record that holds its
 * principle register is a human one (the owner's own rule, or the owner's
 * rewording on a page). What the owner wrote is never checked, counted or
 * held back.
 */
export function ownerWordsOf(state: { readonly history: ReadonlyArray<StoreRecord> }): boolean {
  let winner: StoreRecord | null = null;
  for (const record of state.history) {
    if (record.kind !== "preference-set") continue;
    const fields = record.body["fields"];
    if (typeof fields !== "object" || fields === null || !("principle" in fields)) continue;
    if (
      winner === null ||
      winner.body["authority"] !== "human" ||
      record.body["authority"] === "human"
    ) {
      winner = record;
    }
  }
  return winner?.body["authority"] === "human";
}

/**
 * Whether a person rule is held back from About me: its subject's
 * quarantine holds, and the rule's words are not the owner's (the owner's
 * rewording of a held-back rule ends the hold).
 */
export function heldBackFromAboutMe(
  subject: RuleSubject,
  state: { readonly history: ReadonlyArray<StoreRecord> } | undefined,
): boolean {
  return subject.quarantine !== null && !(state !== undefined && ownerWordsOf(state));
}
