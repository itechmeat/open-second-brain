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
 * `shared`. A name with fewer than two letters and digits (one letter
 * and symbols, symbols only) cannot be told by them: it is looked for as
 * written ({@link exactAlternative}), in every spelling a private source
 * holds, and never left out of the checks.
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
} from "../store/constants.ts";
import type { StorePartition } from "../store-engine/index.ts";
import type { StoreRecord } from "../store-engine/index.ts";
import { foldPreferences, type PreferenceState } from "../store/fold-preferences.ts";
import { REPAIR_UNDO_KIND } from "../store/repair-records.ts";
import { isShownVersion, shownNow } from "./rule-state-place.ts";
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

/** Whether the letters and digits of `name` tell it apart: two or more of them. */
function identifiable(name: string): boolean {
  return [...nameSkeleton(name)].length >= 2;
}

/** The separators of a name's words, as {@link namedProject} reads them. */
const WORD_SEPARATORS = /[\s_.-]+/gu;

/**
 * The forms of a stored name its letters cannot identify that a text is
 * searched for: as written, and with the separators of its words left
 * out (compatibility forms and invisible characters folded).
 */
function storedForms(name: string): string[] {
  const plain = normalizeRuleText(name).trim();
  return [...new Set([plain, plain.replaceAll(WORD_SEPARATORS, "")])].filter((f) => f !== "");
}

/**
 * The forms of an answer its letters cannot identify that private words
 * are searched for: {@link storedForms}, and those of the answer without
 * the punctuation and spaces around it.
 */
function answerForms(name: string): string[] {
  const plain = normalizeRuleText(name).trim();
  const core = plain.replaceAll(/^[\p{P}\p{Z}\p{Sk}]+|[\p{P}\p{Z}\p{Sk}]+$/gu, "");
  return [...new Set([...storedForms(plain), ...storedForms(core)])];
}

/** Whether `c` is a letter, a digit or a mark: an end a neighbouring letter would glue onto. */
function wordy(c: string | undefined): boolean {
  return c !== undefined && /[\p{L}\p{N}\p{M}]/u.test(c);
}

/**
 * The pattern of `form` as written, in a text folded by `NFKD`: its
 * characters in order with only invisible characters between them, and no
 * letter or digit glued to an end that is a letter or a digit (one letter
 * of a name with symbols, `C` of `C++`, is no match). Case is ignored
 * unless the form is one character.
 */
function exactAlternative(form: string): { readonly source: string; readonly cased: boolean } {
  const chars = [...form.normalize("NFKD")];
  return {
    source:
      (wordy(chars[0]) ? "(?<![\\p{L}\\p{N}]\\p{M}*)" : "") +
      chars.map(escapeRe).join("\\p{Cf}*") +
      (wordy(chars.at(-1)) ? "(?![\\p{L}\\p{N}])" : ""),
    cased: [...form].length === 1,
  };
}

/**
 * The patterns of `forms` as written ({@link exactAlternative}): one
 * ignoring case, one keeping it; with `anyCase` (a check that withholds,
 * where finding more only keeps more out of `shared`) all ignore case.
 */
function exactPatterns(forms: ReadonlyArray<string>, anyCase = false): RegExp[] {
  const all = forms
    .toSorted((a, b) => b.length - a.length)
    .map(exactAlternative)
    .map((a) => (anyCase ? { ...a, cased: false } : a));
  const out: RegExp[] = [];
  for (const cased of [false, true]) {
    const sources = all.filter((a) => a.cased === cased).map((a) => a.source);
    if (sources.length > 0) out.push(new RegExp(sources.join("|"), cased ? "gu" : "giu"));
  }
  return out;
}

/**
 * Where `patterns` match `folded` (a text folded by `NFKD`), as ranges
 * sorted and merged, so one pass replaces each once.
 */
function matchedRanges(
  folded: string,
  patterns: ReadonlyArray<RegExp>,
): Array<readonly [number, number]> {
  const found: Array<readonly [number, number]> = [];
  for (const pattern of patterns) {
    for (const m of folded.matchAll(pattern)) {
      if (m[0] !== "") found.push([m.index, m.index + m[0].length]);
    }
  }
  const merged: Array<[number, number]> = [];
  for (const [from, to] of found.toSorted((a, b) => a[0] - b[0] || b[1] - a[1])) {
    const last = merged.at(-1);
    if (last !== undefined && from < last[1]) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }
  return merged;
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
          r.kind === PREFERENCE_EVIDENCE_KIND ||
          r.kind === REPAIR_UNDO_KIND,
      ),
    ).preferences;
  // The rule as it exists now: an earlier rule a removal ended, whose id a
  // rule only `private` holds reuses, is not what the pages show.
  const shown = new Set<string>();
  for (const state of folded.values()) {
    if (shownNow(state, privateIds)) shown.add(state.id);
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
  const privateOnlySpellings = privateSpellings.filter(
    (name) => !sharedNames.has(projectKey(name)),
  );
  const privateOnly = new Set(privateOnlySpellings.map(nameSkeleton).filter((s) => s !== ""));
  // A name its letters identify is found by them; any other (one letter
  // and symbols, symbols only) as written, in every form stored, so a
  // lone letter of it is never masked and the name is never left out.
  const identified = [...new Set(privateOnlySpellings.filter(identifiable).map(nameSkeleton))];
  const masks = [
    ...(identified.length === 0 ? [] : [skeletonPattern(identified)]),
    ...exactPatterns([
      ...new Set(privateOnlySpellings.filter((n) => !identifiable(n)).flatMap(storedForms)),
    ]),
  ];
  /** Whether `text` holds a private-only name, also with its words' separators left out. */
  const holdsPrivate = (text: string): boolean => {
    const plain = normalizeRuleText(text);
    return [plain, plain.replaceAll(WORD_SEPARATORS, "")].some(
      (t) => matchedRanges(t.normalize("NFKD"), masks).length > 0,
    );
  };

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
      .filter((r) => isShownVersion(r, privateIds))
      .map(wordsOf);
    return names(shownWords, project);
  };

  const projectWithheld = (preference: string, project: string): boolean => {
    if (projectShared(preference, project)) return false;
    const skeleton = nameSkeleton(project);
    if (skeleton !== "" && privateOnly.has(skeleton)) return true;
    // The answer holds a private-only name, however it is written around it.
    if (holdsPrivate(project)) return true;
    // The rule's private words, in any spelling, a short name in any case
    // too; a name its letters cannot identify, as written, in any case.
    const privateWords = historyOf(preference)
      .filter((r) => r.kind === PREFERENCE_SET_KIND && privateIds.has(r.id))
      .map(wordsOf);
    if (identifiable(project)) return privateWords.some((t) => spellsName(t, skeleton));
    const forms = answerForms(project);
    if (forms.length === 0) return false;
    const patterns = exactPatterns(forms, true);
    return privateWords.some((t) => {
      const plain = normalizeRuleText(t);
      return [plain, plain.replaceAll(WORD_SEPARATORS, "")].some(
        (w) => matchedRanges(w.normalize("NFKD"), patterns).length > 0,
      );
    });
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
      if (masks.length === 0 || partition(preference) === "private") return reason;
      // Found in one spelling (compatibility forms and accents taken apart)
      // and replaced in one pass, so the words put in are never read again;
      // the result is composed back.
      const apart = reason.normalize("NFKD");
      const ranges = matchedRanges(apart, masks);
      if (ranges.length === 0) return reason;
      let out = "";
      let at = 0;
      for (const [from, to] of ranges) {
        out += apart.slice(at, from) + PRIVATE_PROJECT_WORDS;
        at = to;
      }
      return (out + apart.slice(at)).normalize("NFC");
    },
    sharedSubjects,
    projectNames: [
      ...sharedNames.values(),
      ...[...privateNames].filter(([key]) => !sharedNames.has(key)).map(([, name]) => name),
    ],
  };
}
