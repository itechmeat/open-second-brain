/**
 * Where a rule's subject records live (`rule-subject.ts`): with the rule
 * as the human view shows it.
 *
 * The view lists the rules the `shared` partition holds and folds their
 * subjects from `shared` alone (`view/render.ts`), and a machine without
 * `private` reads nothing else. So a subject, a quarantine and a strike
 * follow one rule, on the write side and the read side alike:
 *
 *  - a rule that `shared` holds (a `preference-set` of it there that
 *    carries no `<private>` region: the version the pages show) has its
 *    records in `shared`, however much private history it has;
 *  - a rule that exists only in `private` keeps them in `private`;
 *  - a rule no record names yet takes the partition of the operation.
 *
 * One exception keeps a private project's name out of `shared`: a
 * project subject of a shared rule stays in `private` when its project's
 * name is held only by private sources (a private topic's project, the
 * subject of a rule that exists only in `private`, a private version of
 * this rule's own words) and nothing in `shared` names it (the pulse
 * board, a shared topic, a shared subject, the rule's shown words). A
 * name no record holds yet (an agent's new project) is no private source.
 * The reason a quarantine or a strike gives is written without such a
 * name.
 *
 * Pure: the caller hands in the records it read and which of them came
 * from `private`. Both the store's subject writers
 * (`rule-subject-store.ts`) and the content repairs that re-home a
 * subject (`repairs/rules/rule-subjects-follow-rules.ts`) decide here.
 */

import {
  PREFERENCE_EVIDENCE_KIND,
  PREFERENCE_REMOVE_KIND,
  PREFERENCE_SET_KIND,
  type StorePartition,
} from "../store/constants.ts";
import type { StoreRecord } from "../store/envelope.ts";
import { foldPreferences, type PreferenceState } from "../store/fold-preferences.ts";
import { valueCarriesPrivateRegion } from "../store/private-region.ts";
import {
  foldRuleSubjects,
  namedProject,
  normalizeRuleText,
  type RuleAbout,
  type RuleSubject,
} from "./rule-subject.ts";

/** The pulse board's project records (`pulse/constants.ts`), spelled to keep this module light. */
const PULSE_PROJECT_KIND = "pulse-project";
/** A topic's project scope prefix (`topics/constants.ts`). */
const TOPIC_PROJECT_SCOPE_PREFIX = "project:";

/** The words that stand for a project's name only private sources hold. */
export const PRIVATE_PROJECT_WORDS = "a project only the private partition names";

/**
 * The key of a project name: its words in lower case joined by `-`, so
 * `Open Second Brain`, `open-second-brain` and `open_second_brain` meet,
 * as {@link namedProject} reads them.
 */
export function projectKey(name: string): string {
  return normalizeRuleText(name)
    .toLowerCase()
    .split(/[\s_.-]+/u)
    .filter((w) => w !== "")
    .join("-");
}

/** Where a rule's subject records live, as one read of the records decides it. */
export interface SubjectPlacement {
  /** Whether `shared` holds a version of the rule the pages can show. */
  shownShared(preference: string): boolean;
  /** The partition of the rule's records; `null` when no record names the rule. */
  partition(preference: string): StorePartition | null;
  /**
   * Whether the project subject `project` of rule `preference` must stay
   * in `private`: only private sources name the project.
   */
  projectWithheld(preference: string, project: string): boolean;
  /**
   * Whether `shared` already names project `project` for rule
   * `preference`: a shared source (the pulse board, a shared topic, a
   * shared subject) or the rule's shown words. A project subject only
   * such a name is carried to `shared` from `private`.
   */
  projectShared(preference: string, project: string): boolean;
  /** The partition of a subject record `subject` of rule `preference`. */
  subjectPartition(
    preference: string,
    subject: { readonly about: RuleAbout; readonly project?: string | null },
  ): StorePartition | null;
  /** `reason` as a record of rule `preference` may carry it: no private project's name in `shared`. */
  reasonFor(preference: string, reason: string): string;
  /** The subjects as `shared` alone folds them: what the pages and a machine without `private` read. */
  readonly sharedSubjects: ReadonlyMap<string, RuleSubject>;
  /** The project names the records hold, readable in `shared` first, each once by its key. */
  readonly projectNames: ReadonlyArray<string>;
}

function textOf(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/** The words of a `preference-set` record: its principle and scope. */
function wordsOf(record: StoreRecord): string {
  const fields = record.body["fields"];
  if (typeof fields !== "object" || fields === null) return "";
  const f = fields as Record<string, unknown>;
  return [f["principle"], f["scope"]].filter((t) => typeof t === "string").join("\n");
}

function isShownSet(record: StoreRecord, privateIds: ReadonlySet<string>): boolean {
  return (
    record.kind === PREFERENCE_SET_KIND &&
    !privateIds.has(record.id) &&
    !valueCarriesPrivateRegion(record.body)
  );
}

/** The project names a record names: a pulse board project, a topic's project scope. */
function namesOf(record: StoreRecord): string[] {
  if (record.kind === PULSE_PROJECT_KIND) {
    return [textOf(record.body["name"]), textOf(record.body["key"])].filter(
      (n): n is string => n !== null,
    );
  }
  const scope = record.body["scope"];
  if (typeof scope === "string" && scope.startsWith(TOPIC_PROJECT_SCOPE_PREFIX)) {
    const name = scope.slice(TOPIC_PROJECT_SCOPE_PREFIX.length).trim();
    return name === "" ? [] : [name];
  }
  return [];
}

/**
 * The placement of `records` (every record read, from every partition
 * the machine holds; `privateIds` names those read from `private`).
 * `prefs` is their preference fold when the caller has it already.
 */
export function subjectPlacement(
  records: ReadonlyArray<StoreRecord>,
  privateIds: ReadonlySet<string>,
  prefs?: ReadonlyMap<string, PreferenceState>,
): SubjectPlacement {
  const folded =
    prefs ??
    foldPreferences(
      records.filter(
        (r) =>
          r.kind === PREFERENCE_SET_KIND ||
          r.kind === PREFERENCE_REMOVE_KIND ||
          r.kind === PREFERENCE_EVIDENCE_KIND,
      ),
    ).preferences;
  const shown = new Set<string>();
  for (const state of folded.values()) {
    if (state.history.some((r) => isShownSet(r, privateIds))) shown.add(state.id);
  }
  const sharedRecords = records.filter((r) => !privateIds.has(r.id));
  const privateRecords = records.filter((r) => privateIds.has(r.id));
  const sharedSubjects = foldRuleSubjects(sharedRecords);
  const privateSubjects = foldRuleSubjects(privateRecords);

  // Project names by key: those `shared` holds, and those only private sources hold.
  const sharedNames = new Map<string, string>();
  const privateNames = new Map<string, string>();
  const add = (into: Map<string, string>, name: string): void => {
    const key = projectKey(name);
    if (key !== "" && !into.has(key)) into.set(key, name);
  };
  for (const record of sharedRecords) for (const name of namesOf(record)) add(sharedNames, name);
  for (const subject of sharedSubjects.values()) {
    if (subject.project !== null) add(sharedNames, subject.project);
  }
  for (const record of privateRecords) for (const name of namesOf(record)) add(privateNames, name);
  // The subject of a rule that exists only in `private` is a private
  // source; the subject of a shared rule that sits in `private` (an
  // earlier release put it there) is not: it is what gets re-homed.
  for (const [preference, subject] of privateSubjects) {
    if (subject.project !== null && !shown.has(preference)) add(privateNames, subject.project);
  }
  const privateOnly = [...privateNames].filter(([key]) => !sharedNames.has(key));

  const historyOf = (preference: string): ReadonlyArray<StoreRecord> =>
    folded.get(preference)?.history ?? [];
  const names = (texts: ReadonlyArray<string>, project: string): boolean =>
    texts.some((t) => t.trim() !== "" && namedProject(t, [project]) !== null);

  const partition = (preference: string): StorePartition | null => {
    const state = folded.get(preference);
    if (state === undefined) return null;
    if (shown.has(preference)) return "shared";
    return state.history.some((r) => r.kind === PREFERENCE_SET_KIND && privateIds.has(r.id))
      ? "private"
      : "shared";
  };

  const projectShared = (preference: string, project: string): boolean => {
    const key = projectKey(project);
    if (key === "") return false;
    if (sharedNames.has(key)) return true;
    // The words the pages show for the rule name it: nothing new reaches `shared`.
    const shownWords = historyOf(preference)
      .filter((r) => isShownSet(r, privateIds))
      .map(wordsOf);
    return names(shownWords, project);
  };

  const projectWithheld = (preference: string, project: string): boolean => {
    const key = projectKey(project);
    if (key === "" || projectShared(preference, project)) return false;
    const history = historyOf(preference);
    if (privateNames.has(key)) return true;
    const privateWords = history
      .filter((r) => r.kind === PREFERENCE_SET_KIND && privateIds.has(r.id))
      .map(wordsOf);
    return names(privateWords, project);
  };

  return {
    shownShared: (preference) => shown.has(preference),
    partition,
    projectWithheld,
    projectShared,
    subjectPartition(preference, subject) {
      const at = partition(preference);
      if (at !== "shared" || subject.about !== "project") return at;
      const project = textOf(subject.project);
      return project !== null && projectWithheld(preference, project) ? "private" : at;
    },
    reasonFor(preference, reason) {
      if (partition(preference) !== "shared" || privateOnly.length === 0) return reason;
      // Found and replaced in one spelling: the normalised one `namedProject`
      // matches and names (a full-width or a joined name meets its plain form).
      let out = normalizeRuleText(reason);
      let masked = false;
      const plain = privateOnly.map(([, name]) => normalizeRuleText(name).trim());
      for (const name of plain.toSorted((a, b) => b.length - a.length)) {
        if (namedProject(out, [name]) === null) continue;
        masked = true;
        const words = name.split(/[\s_.-]+/u).filter((w) => w !== "");
        const pattern = words.map((w) => w.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&"));
        out = out.replace(
          new RegExp(`(?<![\\p{L}\\p{N}])${pattern.join("[\\s_.-]*")}(?![\\p{L}\\p{N}])`, "giu"),
          PRIVATE_PROJECT_WORDS,
        );
      }
      return masked ? out : reason;
    },
    sharedSubjects,
    projectNames: [
      ...sharedNames.values(),
      ...[...privateNames].filter(([key]) => !sharedNames.has(key)).map(([, name]) => name),
    ],
  };
}
