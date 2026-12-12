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
 * name is held only by private sources (a private topic's project, any
 * subject record in `private`, a private version of this rule's own
 * words) and nothing in `shared` names it (the pulse board, a shared
 * topic, a shared subject, the rule's shown words). A name no record
 * holds yet (an agent's new project) is no private source. The reason a
 * quarantine or a strike gives is written without such a name, in any
 * spelling a private source holds it.
 *
 * Two spellings are one name to these checks when their letters and
 * digits are ({@link nameSkeleton}): case, width, accents, separators and
 * the punctuation around a name do not tell them apart. Names that differ
 * only in those meet too, which errs toward keeping a name out of
 * `shared`.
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
  RULE_SUBJECT_KIND,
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

/**
 * The letters and digits of a name, in lower case, with every mark,
 * width form, separator and punctuation folded away: `Hidden Lab`,
 * `hidden-lab`, `(HiddenLab)`, a full-width or an unaccented spelling all
 * give `hiddenlab`. What the privacy checks compare.
 */
export function nameSkeleton(name: string): string {
  return name
    .normalize("NFKD")
    .toLowerCase()
    .normalize("NFKD")
    .replaceAll(/[^\p{L}\p{N}]+/gu, "");
}

/** Escape `text` for a regular expression. */
function escapeRe(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The pattern of a skeleton in a text folded by `NFKD`: its letters in
 * order, any run of other characters (a space, a separator, a mark, an
 * invisible character, punctuation) between them, and no letter or digit
 * on either side, so a short name inside an ordinary word is no match.
 */
function skeletonPattern(skeletons: ReadonlyArray<string>): RegExp {
  const alternatives = skeletons
    .toSorted((a, b) => b.length - a.length)
    .map((s) => [...s].map(escapeRe).join("[^\\p{L}\\p{N}]*"));
  return new RegExp(
    `(?<![\\p{L}\\p{N}]\\p{M}*)(?:${alternatives.join("|")})(?![\\p{L}\\p{N}])`,
    "giu",
  );
}

/** Whether `text` spells the name of `skeleton` anywhere ({@link skeletonPattern}). */
function spellsName(text: string, skeleton: string): boolean {
  return skeletonPattern([skeleton]).test(text.normalize("NFKD"));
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

  // Project names by key: those `shared` holds, and those private sources hold.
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
  // Every spelling a private source holds: a private topic's project, and
  // the project of every subject record in `private`, whatever rule it
  // classifies. A subject of a shared rule may sit there because the
  // write marked its name private, which the record does not tell; a
  // subject an earlier release misplaced there is carried to `shared` by
  // the re-home repair only once `shared` names its project anyway.
  const privateSpellings: string[] = [];
  for (const record of privateRecords) {
    privateSpellings.push(...namesOf(record));
    if (record.kind === RULE_SUBJECT_KIND) {
      const project = textOf(record.body["project"]);
      if (project !== null) privateSpellings.push(project);
    }
  }
  for (const name of privateSpellings) add(privateNames, name);
  // The private names `shared` does not hold, in every spelling held: a
  // short name a source holds as `ui` and another as `UI` is masked in both.
  const privateOnly = new Set(
    privateSpellings
      .filter((name) => !sharedNames.has(projectKey(name)))
      .map(nameSkeleton)
      .filter((s) => s !== ""),
  );
  // A one-letter name is never named as a project (`namedProject`), and
  // masking it would rewrite a reason's own words.
  const maskable = [...privateOnly].filter((s) => [...s].length >= 2);
  const mask = maskable.length === 0 ? null : skeletonPattern(maskable);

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
    const skeleton = nameSkeleton(project);
    if (skeleton === "" || projectShared(preference, project)) return false;
    if (privateOnly.has(skeleton)) return true;
    // The rule's private words, in any spelling, a short name in any case too.
    return historyOf(preference)
      .filter((r) => r.kind === PREFERENCE_SET_KIND && privateIds.has(r.id))
      .some((r) => spellsName(wordsOf(r), skeleton));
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
      // Only a record of a rule only `private` holds keeps the name: a
      // shared rule's, and one of a rule no record names yet (the
      // operation's partition, `shared` unless the write is private), drop it.
      if (mask === null || partition(preference) === "private") return reason;
      // Found and replaced in one pass over one spelling (compatibility
      // forms and accents taken apart), so the words put in are never read
      // again; the result is composed back.
      let masked = false;
      const out = reason.normalize("NFKD").replace(mask, () => {
        masked = true;
        return PRIVATE_PROJECT_WORDS;
      });
      return masked ? out.normalize("NFC") : reason;
    },
    sharedSubjects,
    projectNames: [
      ...sharedNames.values(),
      ...[...privateNames].filter(([key]) => !sharedNames.has(key)).map(([, name]) => name),
    ],
  };
}
