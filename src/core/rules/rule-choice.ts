/**
 * Which rules a receiver gets (change lighter-faster-context, design D13):
 * the rules about the owner, the environment and the session's project, and
 * every rule that says nothing certain of another one.
 *
 * The digests every project of a brain shares hold the rules of all
 * projects. The choice is made when a text is built for one receiver, before
 * that text is fitted into its budget, and it is never written.
 *
 * A rule is left out only for a certain reason:
 *
 *  - it is about another project: its label is a name of exactly one known
 *    project, and the key of that one is not the session's. The names of a
 *    project only find it: one of them may be the key of the session's. In a
 *    session outside every project each known project is another one;
 *  - its receiver has no use for it: a subagent and a declared child do not
 *    speak with the owner, so they get no rule on the owner's identity, tone
 *    or personal projects. How the owner works binds them too.
 *
 * Everything in doubt is delivered: a rule without a subject, a label nobody
 * knows or that fits two projects, a subject held back, a session whose
 * project is not known, and every rule as soon as one record the choice
 * rests on could not be read.
 *
 * A project is known by records that do not come from a rule: the board's
 * project records, the display names the owner sets there, the groups of an
 * older version the owner joined to a project, and the project scopes of
 * topics. The label of a rule never makes a project known, or an invented
 * name would prove itself.
 */

import {
  compareRecords,
  type StoreInspection,
  type StoreRecord,
  type StoreStream,
} from "../store-engine/index.ts";
import { privateWithheld } from "../store/caller-reach.ts";
import { SETTING_PULSE_PROJECT_NAMES } from "../store/constants.ts";
import { projectDisplayNames } from "../store/fold-settings.ts";
import { configuredStore, readEntitiesOf } from "../store/read/store-entities.ts";
import { readStreamRecords } from "../store/read/stream-read.ts";
import { scopedRuleKey } from "../text/index.ts";
import { foldRuleSubjects, type PersonFacet, type RuleSubject } from "./rule-subject.ts";

/**
 * The version of this choice. A kept copy of a chosen text names it, so a
 * copy made by other rules is never given out (`delivery/inject-failopen.ts`).
 * `REGROUND_QUEUE_VERSION` (`hooks/lib/reground-marks.ts`) is raised with it.
 */
export const RULE_CHOICE_VERSION = 2;

/** Who reads the text: the owner's own session, a subagent, or a declared child session. */
export type RuleReceiver = "main" | "subagent" | "child";

/** For whom the rules are chosen. */
export interface RuleReader {
  /**
   * The key of the project the reader works in (`projectKeyOf`), `null`
   * outside every project, `undefined` when that is not known: then no rule
   * is left out for its project.
   */
  readonly project: string | null | undefined;
  readonly receiver: RuleReceiver;
}

/** The projects the store knows without asking a rule. */
export interface ProjectTable {
  /** The names of each project (`scopedRuleKey`) by its own key, which is one of them. */
  readonly projects: ReadonlyMap<string, ReadonlySet<string>>;
  /** Whether every record the choice rests on was read. */
  readonly complete: boolean;
}

/** Each rule in exactly one list, in the order given. */
export interface RuleChoice {
  readonly delivered: ReadonlyArray<string>;
  readonly otherProject: ReadonlyArray<string>;
  readonly role: ReadonlyArray<string>;
}

/** The facets of a rule about the owner that only a session of the owner needs. */
const OWNERS_SESSION_FACETS: ReadonlySet<PersonFacet> = new Set([
  "identity",
  "tone",
  "personal-project",
]);

/** Choose among the rules `ids` for `reader`. */
export function chooseRules(
  ids: Iterable<string>,
  subjects: ReadonlyMap<string, RuleSubject>,
  table: ProjectTable,
  reader: RuleReader,
): RuleChoice {
  const delivered: string[] = [];
  const otherProject: string[] = [];
  const role: string[] = [];
  for (const id of ids) {
    // A retired rule keeps the subject it had, under the id it had.
    const subject = subjects.get(id) ?? subjects.get(id.replace(/^ret-/, "pref-"));
    if (subject === undefined || subject.quarantine !== null || !table.complete) delivered.push(id);
    else if (isAboutAnother(subject, table, reader.project)) otherProject.push(id);
    else if (
      reader.receiver !== "main" &&
      subject.facet !== null &&
      OWNERS_SESSION_FACETS.has(subject.facet)
    ) {
      role.push(id);
    } else delivered.push(id);
  }
  return { delivered, otherProject, role };
}

/** Whether `subject` is for certain about a known project other than the reader's. */
function isAboutAnother(
  subject: RuleSubject,
  { projects }: ProjectTable,
  project: string | null | undefined,
): boolean {
  if (project === undefined || subject.project === null) return false;
  const label = scopedRuleKey(subject.project);
  if (label === null || label === project) return false;
  const named = [...projects].filter(([, names]) => names.has(label));
  return named.length === 1 && named[0]![0] !== project;
}

// ----- The table -------------------------------------------------------------------

/** The board's project records (`pulse/constants.ts`), spelled to keep this file light. */
const PULSE_STREAM = "pulse";
const PULSE_PROJECT_KIND = "pulse-project";
const PULSE_ADOPT_KIND = "pulse-adopt";
/** The topics, the record that gives one its scope, and the prefix of a project's scope (`topics/constants.ts`). */
const TOPICS_STREAM = "topics";
const TOPIC_CREATE_KIND = "topic-create";
const TOPIC_PROJECT_SCOPE_PREFIX = "project:";
/** The stream of the shared settings (`store/fold-settings.ts`). */
const SETTINGS_STREAM = "settings";

const keyOf = (value: unknown): string | null =>
  typeof value === "string" ? scopedRuleKey(value) : null;

/**
 * The projects `store` knows from its board, its settings and its topics, one group of
 * names for each project key. The events are asked for their gaps alone:
 * the subjects lie there.
 */
export function readProjectTable(store: StoreInspection): ProjectTable {
  const byKey = new Map<string, Set<string>>();
  const note = (key: string | null, name: string | null): void => {
    if (key === null) return;
    const names = byKey.get(key) ?? new Set([key]);
    if (name !== null) names.add(name);
    byKey.set(key, names);
  };
  let complete = eventsAreWhole(store);
  const read = (stream: StoreStream, keep: (record: StoreRecord) => boolean): StoreRecord[] =>
    partitionsRead(store).flatMap((partition) => {
      const found = readStreamRecords(store.root, partition, { stream }, { keep });
      if (found.unreadable.length > 0 || found.skippedPending) complete = false;
      return [...found.records];
    });
  const keyOfId = new Map<unknown, string>();
  // By the key of the older group; `null` for one put outside. The first joining holds, as on the board.
  const adopted = new Map<string, string | null>();
  const onBoard = read(
    PULSE_STREAM,
    ({ kind }) => kind === PULSE_PROJECT_KIND || kind === PULSE_ADOPT_KIND,
  );
  for (const { kind, body } of onBoard.toSorted(compareRecords)) {
    if (kind === PULSE_PROJECT_KIND) {
      const key = keyOf(body["key"]);
      note(key, keyOf(body["name"]));
      if (key !== null) keyOfId.set(body["id"], key);
      continue;
    }
    const old = keyOf(body["old_key"]);
    const target = body["outside"] === true ? null : keyOfId.get(body["project_id"]);
    if (old !== null && target !== undefined && !adopted.has(old)) adopted.set(old, target);
  }
  for (const { body } of read(TOPICS_STREAM, (r) => r.kind === TOPIC_CREATE_KIND)) {
    const scope = body["scope"];
    if (typeof scope === "string" && scope.startsWith(TOPIC_PROJECT_SCOPE_PREFIX)) {
      note(keyOf(scope.slice(TOPIC_PROJECT_SCOPE_PREFIX.length)), null);
    }
  }
  const named = read(SETTINGS_STREAM, ({ body }) => body["key"] === SETTING_PULSE_PROJECT_NAMES);
  for (const [key, name] of projectDisplayNames(named)) note(key, keyOf(name));
  const projects = new Set(keyOfId.values());
  for (const [old, key] of adopted) {
    if (key === null || key === old) continue;
    note(key, old);
    if (projects.has(old)) continue;
    for (const name of byKey.get(old) ?? []) note(key, name);
    byKey.delete(old);
  }
  return { projects: byKey, complete };
}

const partitionsRead = (store: StoreInspection) =>
  [...store.partitions].filter((partition) => !(privateWithheld() && partition === "private"));

function eventsAreWhole(store: StoreInspection): boolean {
  const { unreadable, skippedPending } = readEntitiesOf(store);
  return unreadable.length === 0 && !skippedPending;
}

// ----- A digest text ----------------------------------------------------------------

/** What the choice needs to know of the rules of one text. */
interface RuleFacts {
  readonly subjects: ReadonlyMap<string, RuleSubject>;
  readonly table: ProjectTable;
}

const UNKNOWN: RuleFacts = { subjects: new Map(), table: { projects: new Map(), complete: false } };

/**
 * What the configured store says of the rules `ids`. The board and the topics
 * are read only when one of them is about a project. Without a store, or when
 * it cannot be read, nothing is known and every rule is delivered.
 */
function factsOf(ids: ReadonlySet<string>, configPath: string | undefined): RuleFacts {
  try {
    const store = configuredStore(configPath);
    if (store === null) return UNKNOWN;
    const withheld = privateWithheld();
    const subjects = foldRuleSubjects(
      readEntitiesOf(store)
        .ruleSubjectRecords.filter((e) => !(withheld && e.partition === "private"))
        .map((e) => e.record),
    );
    const namesProject = [...ids].some((id) => (subjects.get(id)?.project ?? null) !== null);
    const table = namesProject
      ? readProjectTable(store)
      : { projects: new Map(), complete: eventsAreWhole(store) };
    return { subjects, table };
  } catch {
    return UNKNOWN;
  }
}

/**
 * The first line of an entry of `active.md` and `lessons.md` as their renderers
 * write it: the id of a rule, a retired rule or a dead end, or any other id
 * with what follows one there. A list item in the text of a rule is no entry.
 */
const RULE_LINE_RE = /^- `((?:pref|ret|de)-[^`]+|[^`]+(?=` (?:\(|— )))`/;
/** The sections of the two digests that hold entries, each in the order its renderer writes them. */
const SECTIONS = [
  "Confirmed",
  "Most-applied",
  "Quarantine",
  "Recently retired",
  "Preferred",
  "Tentative",
  "Contested",
  "Avoid",
];
/** The headings of these sections, with their count. */
const SECTION_RE = new RegExp(
  String.raw`^## (${SECTIONS.join("|")})(?: \(\d+d\))? \((?:last )?(\d+)\)$`,
);
const COUNT_RE = /\d+(?=\)$)/;
/** What stands between a heading and its first entry. */
const LEAD_RE = /^(?:_.*_)?$/;
/** A line that says itself that it continues an entry (`digestEntry`, `active.ts`). */
const CONTINUED_RE = /^(?: {2}|$)/;

/**
 * Whether `body` says for certain where each entry ends. A digest rendered now
 * does. One an earlier version compiled held the text of a rule as it was
 * written, so a heading or an entry in it may be that text: each section must
 * stand once, in the order of the renderer, with as many entries as it counts,
 * and after the first one no entry may have a line nothing marks as its own.
 */
function bordersAreCertain(body: string): boolean {
  let place = -1;
  let first = -1;
  let due = 0;
  let inEntry = false;
  for (const line of body.split("\n")) {
    const heading = SECTION_RE.exec(line);
    if (heading !== null) {
      const next = SECTIONS.indexOf(heading[1]!);
      if (due !== 0 || next <= place) return false;
      if (first === -1) first = next;
      place = next;
      due = Number(heading[2]);
      inEntry = false;
    } else if (RULE_LINE_RE.test(line)) {
      due--;
      inEntry = true;
    } else if (place !== -1) {
      const isKnown = inEntry ? place === first || CONTINUED_RE.test(line) : LEAD_RE.test(line);
      if (!isKnown) return false;
    }
  }
  return due === 0;
}

/** The ids of the rules `bodies` hold, each once, in their order. */
export function rulesIn(...bodies: ReadonlyArray<string>): string[] {
  const ids = bodies.flatMap((body) =>
    body.split("\n").flatMap((line) => RULE_LINE_RE.exec(line)?.[1] ?? []),
  );
  return [...new Set(ids)];
}

/** The digest texts of a brain, chosen for one receiver. */
export interface ChosenDigests {
  /** Each text given, in its order, without the rules left out; "" for one that held no other rule. */
  readonly bodies: ReadonlyArray<string>;
  /** How many rules are about another project. */
  readonly otherProject: number;
  /** How many rules the receiver's role has no use for. */
  readonly role: number;
}

/** The choice among the rules `ids`, by what the configured store says of them. */
function choiceAmong(
  ids: ReadonlyArray<string>,
  reader: RuleReader,
  configPath: string | undefined,
): RuleChoice {
  const { subjects, table } = factsOf(new Set(ids), configPath);
  return chooseRules(ids, subjects, table, reader);
}

/** The rules among `ids` that `reader` does not get, for a text that takes rules one by one. */
export function rulesLeftOut(
  ids: ReadonlyArray<string>,
  reader: RuleReader,
  configPath?: string,
): ReadonlySet<string> {
  const { otherProject, role } = choiceAmong(ids, reader, configPath);
  return new Set([...otherProject, ...role]);
}

/**
 * The digest texts `bodies` (their Markdown, without frontmatter) as `reader`
 * gets them. A text that loses nothing is returned as it is, and so is each
 * when one does not say for certain which text belongs to which rule.
 */
export function chooseDigestRules(
  bodies: ReadonlyArray<string>,
  reader: RuleReader,
  configPath?: string,
): ChosenDigests {
  if (!bodies.every(bordersAreCertain)) return { bodies, otherProject: 0, role: 0 };
  const { otherProject, role } = choiceAmong(rulesIn(...bodies), reader, configPath);
  const gone = new Set([...otherProject, ...role]);
  return {
    bodies: gone.size === 0 ? bodies : bodies.map((body) => withoutRules(body, gone)),
    otherProject: otherProject.length,
    role: role.length,
  };
}

/**
 * `body` without the entries of the rules `gone`: a section counts what is left
 * of it, and one that held nothing else goes with its heading. The text of a
 * rule may have several paragraphs, headings and lists, so an entry ends only
 * where the next one or a section of the digest starts.
 */
function withoutRules(body: string, gone: ReadonlySet<string>): string {
  if (!rulesIn(body).some((id) => gone.has(id))) return body;
  interface Section {
    readonly lines: string[];
    readonly counted: number | null;
    entries: number;
    removed: number;
  }
  const open = (counted: number | null): Section => ({
    lines: [],
    counted,
    entries: 0,
    removed: 0,
  });
  const sections: Section[] = [open(null)];
  let leavingOut = false;
  /** Blank lines after a rule left out: they part what follows unless its text goes on. */
  let blanks = 0;
  for (const line of body.split("\n")) {
    const count = SECTION_RE.exec(line)?.[2];
    const id = RULE_LINE_RE.exec(line)?.[1];
    if (leavingOut && count === undefined && id === undefined) {
      blanks = line === "" ? blanks + 1 : 0;
      continue;
    }
    for (; blanks > 0; blanks--) sections.at(-1)!.lines.push("");
    if (count !== undefined) sections.push(open(Number(count)));
    const section = sections.at(-1)!;
    leavingOut = id !== undefined && gone.has(id);
    if (id !== undefined) section.entries++;
    if (leavingOut) section.removed++;
    else section.lines.push(line);
  }
  let rulesLeft = 0;
  const kept = sections.flatMap(({ lines, counted, entries, removed }) => {
    const left = Math.max(0, (counted ?? entries) - removed);
    rulesLeft += left;
    if (removed === 0) return lines;
    if (left === 0) return [];
    return counted === null
      ? lines
      : [lines[0]!.replace(COUNT_RE, String(left)), ...lines.slice(1)];
  });
  return rulesLeft === 0 ? "" : kept.join("\n").trimEnd() + "\n";
}
