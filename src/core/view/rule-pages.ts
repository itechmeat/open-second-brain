/**
 * The two rule pages of the human view.
 *
 *  - `about-me.md` holds only the rules about the owner as a person
 *    (`rule-subject.ts`: subject `person`, not held back), in sections by
 *    facet with fixed English headings, the strongest first in each
 *    section, at most `view.about_me_limit` rules (default 40), and one
 *    closing line that names how many more there are and where. A rule
 *    about a project or the environment, or one not yet classified, never
 *    stands there.
 *  - `rules.md` holds every confirmed rule: by whom it is about (the
 *    person, each project by name, the environment, not yet classified),
 *    then by subject, with the person rules held back from `about-me.md`
 *    under a fixed heading with the reason. A rule an agent recorded that
 *    no use was recorded for yet carries an honest mark.
 *
 * Strength, strongest first: the owner's own words (a rule written or
 * reworded with human authority), then confidence, then applied count,
 * then the newest confirmation; the id only breaks a full tie.
 *
 * Both pages take the same edits as before (`corrections.ts`): a reworded
 * rule line rewords the rule, a deleted one retires it. The marks the
 * page adds after a rule are not part of the rule and are dropped from a
 * reworded line.
 */

import { compareCodeUnits } from "../store/compare.ts";
import type { PreferenceState } from "../store/fold-preferences.ts";
import type { PersonFacet, RuleSubject } from "../rules/index.ts";
import { VIEW_ABOUT_ME_PAGE, VIEW_RULES_PAGE } from "../paths/index.ts";
import type { ViewStrings } from "./i18n.ts";
import { idLine, type PageLine, type PageModel } from "./pages.ts";
import { plainText } from "../text/index.ts";
import type { ViewRuleOperations } from "./ports.ts";

const BLANK: PageLine = { key: null, text: "" };

function principleOf(state: PreferenceState): string {
  const principle = state.fields["principle"];
  return typeof principle === "string" ? plainText(principle) : "";
}

/** Whether the owner wrote or reworded the rule: a set of it with human authority. */
export function ownerStated(state: PreferenceState): boolean {
  return state.history.some((r) => r.kind === "preference-set" && r.body["authority"] === "human");
}

function numberOf(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : -1;
}

function confirmedAt(state: PreferenceState): number {
  const at = state.fields["confirmed_at"];
  const ms = typeof at === "string" ? Date.parse(at) : Number.NaN;
  return Number.isFinite(ms) ? ms : 0;
}

/** Strongest first: the owner's words, confidence, applied count, newest confirmation, then id. */
export function compareStrength(a: PreferenceState, b: PreferenceState): number {
  const owner = Number(ownerStated(b)) - Number(ownerStated(a));
  if (owner !== 0) return owner;
  const confidence =
    numberOf(b.fields["confidence_value"]) - numberOf(a.fields["confidence_value"]);
  if (confidence !== 0) return confidence;
  const applied = b.counters.applied_count - a.counters.applied_count;
  if (applied !== 0) return applied;
  const newest = confirmedAt(b) - confirmedAt(a);
  if (newest !== 0) return newest;
  return compareCodeUnits(a.id, b.id);
}

/** A rule no use was recorded for, written by an agent. */
function notSeenInUse(state: PreferenceState): boolean {
  return state.counters.applied_count === 0 && !ownerStated(state);
}

/**
 * The subject a rule's heading on `rules.md` shows: the scope folded for
 * the heading only (case, separators, a few synonyms); the rule keeps the
 * scope it was written with.
 */
export function headingSubject(scope: unknown): string {
  if (typeof scope !== "string") return "";
  const folded = plainText(scope)
    .toLowerCase()
    .replaceAll(/[\s_\-/.]+/gu, " ")
    .trim();
  return SUBJECT_SYNONYMS.get(folded) ?? folded;
}

/** Subjects that name the same thing, for headings only. */
const SUBJECT_SYNONYMS: ReadonlyMap<string, string> = new Map([
  ["tools", "tooling"],
  ["tool", "tooling"],
  ["git workflow", "git"],
  ["collaboration", "communication"],
  ["workflow", "process"],
  ["orchestration", "process"],
  ["delegation", "agents"],
  ["agent", "agents"],
  ["docs", "documentation"],
  ["doc", "documentation"],
  ["test", "testing"],
  ["tests", "testing"],
  ["reviews", "review"],
]);

function capitalised(text: string): string {
  return text === "" ? text : `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`;
}

/** The rule line of `state`, with the marks the page adds after it. */
function ruleLine(state: PreferenceState, marks: ReadonlyArray<string>): PageLine {
  const suffix = marks.map((m) => ` _(${m})_`).join("");
  return { key: `pref:${state.id}`, text: `- ${principleOf(state)}${suffix}` };
}

/** The confirmed rules about the person that stand on `about-me.md`. */
function personRules(
  prefs: ReadonlyArray<PreferenceState>,
  subjects: ReadonlyMap<string, RuleSubject>,
  rules: ViewRuleOperations,
): Array<{ state: PreferenceState; facet: PersonFacet }> {
  return prefs.flatMap((state) => {
    const subject = subjects.get(state.id);
    if (
      subject?.about !== "person" ||
      rules.heldBackFromAboutMe(subject, state) ||
      subject.facet === null
    ) {
      return [];
    }
    return [{ state, facet: subject.facet }];
  });
}

/** The `about-me.md` page. */
export function aboutMePage(
  storeId: string,
  prefs: ReadonlyArray<PreferenceState>,
  subjects: ReadonlyMap<string, RuleSubject>,
  rules: ViewRuleOperations,
  strings: ViewStrings,
  limit: number,
): PageModel {
  const lines: PageLine[] = [idLine(storeId, VIEW_ABOUT_ME_PAGE), BLANK];
  lines.push({ key: "h:title", text: `# ${strings.aboutTitle}` }, BLANK);
  lines.push({ key: "p:intro", text: strings.aboutIntro });
  const person = personRules(prefs, subjects, rules).toSorted((a, b) =>
    compareStrength(a.state, b.state),
  );
  const shown = person.slice(0, Math.max(0, limit));
  if (shown.length === 0) lines.push(BLANK, { key: "p:empty", text: strings.aboutEmpty });
  for (const facet of rules.PERSON_FACETS) {
    const inFacet = shown.filter((r) => r.facet === facet);
    if (inFacet.length === 0) continue;
    lines.push(BLANK, { key: `h:facet:${facet}`, text: `## ${strings.facetTitle[facet]}` }, BLANK);
    for (const { state } of inFacet) lines.push(ruleLine(state, []));
  }
  lines.push(BLANK, { key: "p:more", text: strings.aboutMore(person.length - shown.length) });
  return { page: VIEW_ABOUT_ME_PAGE, lines };
}

/** The section of `rules.md` a rule belongs to. */
type Section =
  | { readonly kind: "person" }
  | { readonly kind: "project"; readonly name: string }
  | { readonly kind: "environment" }
  | { readonly kind: "unclassified" }
  | { readonly kind: "held" };

function sectionOf(
  subject: RuleSubject | undefined,
  state: PreferenceState,
  rules: ViewRuleOperations,
): Section {
  if (subject === undefined) return { kind: "unclassified" };
  if (subject.about === "person") {
    return rules.heldBackFromAboutMe(subject, state) ? { kind: "held" } : { kind: "person" };
  }
  if (subject.about === "project") return { kind: "project", name: subject.project ?? "" };
  return { kind: "environment" };
}

function sectionKey(section: Section): string {
  return section.kind === "project" ? `project:${section.name}` : section.kind;
}

/** The `rules.md` page: every confirmed rule, by whom it is about, then by subject. */
export function rulesPage(
  storeId: string,
  prefs: ReadonlyArray<PreferenceState>,
  subjects: ReadonlyMap<string, RuleSubject>,
  rules: ViewRuleOperations,
  strings: ViewStrings,
): PageModel {
  const lines: PageLine[] = [idLine(storeId, VIEW_RULES_PAGE), BLANK];
  lines.push({ key: "h:title", text: `# ${strings.rulesTitle}` }, BLANK);
  lines.push({ key: "p:intro", text: strings.rulesIntro });
  if (prefs.length === 0) lines.push(BLANK, { key: "p:empty", text: strings.rulesEmpty });
  const bySection = new Map<string, { section: Section; rules: PreferenceState[] }>();
  for (const state of prefs) {
    const section = sectionOf(subjects.get(state.id), state, rules);
    const key = sectionKey(section);
    const entry = bySection.get(key) ?? { section, rules: [] };
    entry.rules.push(state);
    bySection.set(key, entry);
  }
  const projects = [...bySection.values()]
    .flatMap((e) => (e.section.kind === "project" ? [e.section.name] : []))
    .toSorted(
      (a, b) => compareCodeUnits(a.toLowerCase(), b.toLowerCase()) || compareCodeUnits(a, b),
    );
  const order = [
    "person",
    ...projects.map((name) => `project:${name}`),
    "environment",
    "unclassified",
    "held",
  ];
  for (const key of order) {
    const entry = bySection.get(key);
    if (entry === undefined) continue;
    const section = entry.section;
    const title =
      section.kind === "project"
        ? strings.rulesProject(section.name)
        : strings.rulesSection[section.kind];
    lines.push(BLANK, { key: `h:section:${key}`, text: `## ${title}` });
    if (section.kind === "held") {
      lines.push(BLANK, { key: "p:held", text: strings.rulesHeldIntro }, BLANK);
      for (const state of entry.rules.toSorted(compareStrength)) {
        const reason = subjects.get(state.id)?.quarantine ?? "";
        lines.push(ruleLine(state, [strings.heldBack(reason)]));
      }
      continue;
    }
    const bySubject = new Map<string, PreferenceState[]>();
    for (const state of entry.rules) {
      const subject = headingSubject(state.fields["scope"]);
      bySubject.set(subject, [...(bySubject.get(subject) ?? []), state]);
    }
    const subjectsHere = [...bySubject.keys()].toSorted((a, b) =>
      a === "" ? 1 : b === "" ? -1 : compareCodeUnits(a, b),
    );
    for (const subject of subjectsHere) {
      const heading = subject === "" ? strings.generalSubject : capitalised(subject);
      lines.push(BLANK, { key: `h:subject:${key}:${subject}`, text: `### ${heading}` }, BLANK);
      for (const state of bySubject.get(subject)!.toSorted(compareStrength)) {
        lines.push(ruleLine(state, notSeenInUse(state) ? [strings.notSeenInUse] : []));
      }
    }
  }
  return { page: VIEW_RULES_PAGE, lines };
}

/**
 * A rule line's text without the marks a rule page adds after it
 * (`_(not yet seen in use)_`, `_(held back: ...)_`), for a reworded line.
 */
export function withoutRuleMarks(text: string, strings: ViewStrings): string {
  let out = text.trimEnd();
  const escape = (t: string): string => t.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Only a mark that is the line's very end: ` _(<mark>)_`, the held-back
  // reason holding no `)_` of its own.
  const marks = [
    new RegExp(` _\\(${escape(strings.notSeenInUse)}\\)_$`, "u"),
    new RegExp(` _\\(${escape(strings.heldBack(""))}(?:(?!\\)_).)*\\)_$`, "u"),
  ];
  for (;;) {
    const before = out;
    for (const mark of marks) out = out.replace(mark, "").trimEnd();
    if (out === before) return out;
  }
}
