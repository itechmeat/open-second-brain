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

import { compareRecords, type StoreRecord } from "../store/envelope.ts";
import { prepareRecords, recordAuthority, RegisterSet } from "../store/fold.ts";
import { PRODUCT_AUTHORITY, withoutVoidedRepairs } from "../repairs/records.ts";
import { DAY_MS } from "../store/constants.ts";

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
  for (const record of records) {
    // The product ranks below every authority of the format; `model` is
    // the weakest the register knows, and no model writes subjects.
    const authority =
      record.body["authority"] === PRODUCT_AUTHORITY && record.kind === RULE_SUBJECT_KIND
        ? "model"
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
    const authority = String(record.body["authority"]);
    out.set(preference, {
      about,
      facet: about === "person" ? (record.body["facet"] as PersonFacet) : null,
      project: about === "project" ? textOf(record.body["project"]) : null,
      recordId: record.id,
      authority,
      agent: record.agent,
      // The owner's own classification is never held back.
      quarantine:
        about === "person" && authority !== "human" ? (quarantined.get(record.id) ?? null) : null,
    });
  }
  return out;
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

/** Whether `raw` holds the owner's own sentence: a few words, not a token. */
export function holdsOwnerSentence(raw: string | null | undefined): boolean {
  if (typeof raw !== "string") return false;
  const text = raw.trim();
  return text.length >= OWNER_SENTENCE_MIN && /\s/u.test(text);
}

// ----- The deterministic check of a rule about the person -----------------------

/**
 * Shapes of machine text a rule about the person never holds. Each is
 * matched on the rule's own words, never on a list of a language's words.
 */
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
    re: /`[^`\s]+\s+[^`]*`/u,
    what: "a command line",
  },
  { re: /(?<![\w.])v?\d+\.\d+\.\d+(?:[-+][\w.]+)?(?![\w.])/u, what: "a version" },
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

/** The first known project `text` names, by its whole name in any case; `null` when none. */
export function namedProject(text: string, projects: Iterable<string>): string | null {
  const names = [...new Set([...projects].map((p) => p.trim()).filter((p) => p.length >= 2))];
  // The longest names first, so a project whose name holds another's is named whole.
  for (const name of names.toSorted((a, b) => b.length - a.length)) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(name)}(?![\\p{L}\\p{N}])`, "iu");
    if (re.test(text)) return name;
  }
  return null;
}

/**
 * Why a rule about the person, with these words, does not belong on
 * `about-me.md`: it names a project the store knows (a personal project
 * named as part of the owner's life is the exception), or holds the shape
 * of machine text. `null` when it may stand there.
 */
export function personRuleProblem(
  texts: ReadonlyArray<string>,
  facet: PersonFacet | null,
  projects: Iterable<string>,
): string | null {
  const text = texts.filter((t) => t.trim() !== "").join("\n");
  if (facet !== "personal-project") {
    const project = namedProject(text, projects);
    if (project !== null) return `it names the project ${project}`;
  }
  for (const shape of MACHINE_SHAPES) {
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

/**
 * The person rules among `subjects` that the check refuses now (a
 * project learned since, a shape it holds): each with the subject record
 * it judged. The owner's own classification, a rule already held back,
 * and a rule with no text are left alone.
 */
export function misfiledPersonRules(
  subjects: ReadonlyMap<string, RuleSubject>,
  principles: ReadonlyMap<string, string>,
  projects: Iterable<string>,
): MisfiledRule[] {
  const known = [...projects];
  const out: MisfiledRule[] = [];
  for (const [preference, subject] of subjects) {
    if (subject.about !== "person" || subject.authority === "human") continue;
    if (subject.quarantine !== null) continue;
    const principle = principles.get(preference);
    if (principle === undefined) continue;
    const reason = personRuleProblem([principle], subject.facet, known);
    if (reason !== null) {
      out.push({ preference, subject: subject.recordId, agent: subject.agent, reason });
    }
  }
  return out;
}
