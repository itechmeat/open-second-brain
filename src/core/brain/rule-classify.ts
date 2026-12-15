/**
 * Classifying existing rules: whom each confirmed rule is about
 * (`rule-subject.ts`), set in batches, without deleting or retiring
 * anything. A rule with no subject record is `unclassified`; this is how
 * the owner's existing rules reach `about-me.md` or `rules.md`.
 *
 * `listUnclassified` names the confirmed rules no subject classifies yet,
 * oldest id first, a page at a time. `classifyRules` writes one subject
 * record per item with the writer's authority:
 *
 *  - the owner's classification (human authority: `o2b brain rules
 *    classify`, which the pulse gate keeps from agents) is written as it
 *    is and always wins;
 *  - an agent's classification of a rule the owner already classified is
 *    not written (`owner-holds`): it could never win;
 *  - an agent's `person` classification is checked as a feedback write is
 *    (`rule-subject-write.ts`): the strike gate first, then the rule's own
 *    words; a refusal writes the strike and is reported for that item, the
 *    other items of the batch go on.
 */

import { privateWithheld } from "../store/caller-reach.ts";
import { valueCarriesPrivateRegion } from "../store/private-region.ts";
import type { PreferenceState } from "../store/fold-preferences.ts";
import {
  activeStrikes,
  holdsOwnerSentence,
  misfiledPersonRules,
  personRuleProblem,
  RULE_QUARANTINE_KIND,
  RULE_STRIKE_KIND,
  RULE_SUBJECT_KIND,
  ruleSubjectBody,
  strikeGateRemedy,
  subjectInputProblem,
  PERSON_REFUSAL_REMEDY,
  ownerWordsOf,
  type RuleSubjectInput,
  type RuleWords,
} from "./rule-subject.ts";

export { ownerWordsOf };
import {
  readRuleSubjects,
  rulePartition,
  subjectPartition,
  writeRuleSubjectRecords,
  type RuleSubjectRead,
  type RuleSubjectWrite,
} from "./rule-subject-store.ts";
import { strikeLimitOf } from "./rule-subject-write.ts";
import { foldRepairUndos } from "../store/repair-records.ts";
import { isExempt, repairKey } from "./gates/repair-key.ts";

/** The repair rule whose pending work the unclassified rules are (`repairs/rules/rules-without-subject.ts`). */
const SUBJECT_REPAIR_RULE = "rules-without-subject";

/** At most this many rules per classification call. */
export const CLASSIFY_BATCH_MAX = 100;

/** One confirmed rule no subject classifies yet. */
export interface UnclassifiedRule {
  readonly preference: string;
  readonly principle: string;
  readonly scope: string | null;
}

function isConfirmed(state: PreferenceState): boolean {
  return state.exists && state.fields["status"] === "confirmed";
}

function principleOf(state: PreferenceState): string {
  const principle = state.fields["principle"];
  return typeof principle === "string" ? principle : "";
}

/** Whether a caller below local reach may see the rule. */
function visible(read: RuleSubjectRead, preference: string): boolean {
  return !privateWithheld() || rulePartition(read, preference) !== "private";
}

/** Every confirmed rule id with no subject the caller may see, oldest id first. */
export function unclassifiedIds(read: RuleSubjectRead): string[] {
  const undos = foldRepairUndos(read.records);
  return [...read.prefs.values()]
    .filter((s) => isConfirmed(s) && !read.subjects.has(s.id) && visible(read, s.id))
    .filter((s) => !isExempt(undos, SUBJECT_REPAIR_RULE, `pref:${s.id}`))
    .map((s) => s.id)
    .toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** The confirmed rules with no subject, by id, and how many there are in all. */
export function listUnclassified(
  read: RuleSubjectRead,
  options: { readonly limit?: number; readonly after?: string } = {},
): { readonly total: number; readonly rules: ReadonlyArray<UnclassifiedRule> } {
  // A rule the owner exempted from the subject repair (an undo) is not offered again.
  const undos = foldRepairUndos(read.records);
  const all = [...read.prefs.values()]
    .filter((s) => isConfirmed(s) && !read.subjects.has(s.id) && visible(read, s.id))
    .filter((s) => !isExempt(undos, SUBJECT_REPAIR_RULE, `pref:${s.id}`))
    .toSorted((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const from = options.after === undefined ? all : all.filter((s) => s.id > options.after!);
  const limit = Math.max(1, Math.min(options.limit ?? 50, CLASSIFY_BATCH_MAX));
  return {
    total: all.length,
    rules: from.slice(0, limit).map((s) => ({
      preference: s.id,
      principle: principleOf(s),
      scope: typeof s.fields["scope"] === "string" ? (s.fields["scope"] as string) : null,
    })),
  };
}

/** The number of confirmed rules no subject classifies yet, or `null` with no store. */
export function unclassifiedCount(configPath?: string): number | null {
  const read = readRuleSubjects(configPath);
  return read === null ? null : listUnclassified(read, { limit: 1 }).total;
}

/** One rule to classify. */
export interface ClassifyItem extends RuleSubjectInput {
  readonly preference: string;
}

export type ClassifyStatus = "classified" | "unchanged" | "owner-holds" | "unknown" | "refused";

export interface ClassifyOutcome {
  readonly preference: string;
  readonly status: ClassifyStatus;
  readonly reason?: string;
}

/** Who classifies, and where. */
export interface ClassifyContext {
  readonly agent: string;
  readonly authority: "human" | "agent";
  readonly now: Date;
  /** The owner's own sentence a gated agent quotes, if any. */
  readonly raw?: string | null;
  /**
   * The identity strikes count against and the gate answers for: the
   * server's own, never a name the call states (`rule-subject-write.ts`
   * `SubjectWrite.strikeAgent`). Defaults to {@link agent}.
   */
  readonly strikeAgent?: string;
  /**
   * Why `raw` is no owner's turn of the calling session, where its log
   * could be read; absent where none could (`SubjectWrite.ownerQuote`).
   */
  readonly ownerQuote?: string | null;
  /**
   * The repair provenance the written subjects carry: a batch of the
   * subject repair (`repairs/batches.ts`), so the owner's undo of the
   * repair takes them back.
   */
  readonly repair?: { readonly rule: string; readonly version: string; readonly run: string };
  readonly vault?: string | null;
  readonly configPath?: string;
}

/** Thrown for a batch the call itself gets wrong (too many items, a malformed item). */
export class ClassifyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClassifyError";
  }
}

/**
 * Classify `items`: one subject record per accepted item, one strike per
 * refused agent `person` item, every write in one batch. Nothing is
 * deleted or retired.
 */
export function classifyRules(
  items: ReadonlyArray<ClassifyItem>,
  context: ClassifyContext,
): ClassifyOutcome[] {
  if (items.length === 0) throw new ClassifyError("classify needs at least one item");
  if (items.length > CLASSIFY_BATCH_MAX) {
    throw new ClassifyError(`classify takes at most ${CLASSIFY_BATCH_MAX} items per call`);
  }
  for (const item of items) {
    const problem = subjectInputProblem(item);
    if (typeof item.preference !== "string" || item.preference.trim() === "") {
      throw new ClassifyError("every item needs the preference id it classifies");
    }
    if (problem !== null) throw new ClassifyError(`${item.preference}: ${problem}`);
  }
  const read = readRuleSubjects(context.configPath);
  if (read === null) throw new ClassifyError("no brain store on this machine to classify in");
  const at = context.now.getTime();
  const strikeAgent = context.strikeAgent ?? context.agent;
  const strikes = activeStrikes(read.strikes, strikeAgent, at).length;
  const overLimit = context.authority === "agent" && strikes >= strikeLimitOf(read);
  /** The owner's sentence the call carries for a rule with `principle`, or `null`. */
  const ownerSentence = (principle: string): string | null => {
    const raw = context.raw ?? null;
    if (raw === null || !holdsOwnerSentence(raw, principle)) return null;
    if (context.ownerQuote !== undefined && context.ownerQuote !== null) return null;
    return raw;
  };
  const writes: RuleSubjectWrite[] = [];
  const out: ClassifyOutcome[] = [];
  for (const item of items) {
    const state = read.prefs.get(item.preference);
    if (state === undefined || !isConfirmed(state) || !visible(read, item.preference)) {
      out.push({ preference: item.preference, status: "unknown", reason: "no confirmed rule" });
      continue;
    }
    // The owner's classification wins wherever it was written.
    const current = read.subjects.get(item.preference);
    if (context.authority === "agent" && current?.authority === "human") {
      out.push({ preference: item.preference, status: "owner-holds" });
      continue;
    }
    // The subject goes where the rule is shown (`rule-subject-place.ts`);
    // it is unchanged only when that partition already folds it and the
    // whole store folds it too: a classification an earlier release left
    // in `private` for a shared rule is written again where the pages read
    // it, and an older answer in `shared` does not hide a later one in
    // `private` that the re-home repair would carry over it.
    const partition = subjectPartition(read, item.preference, item);
    const there =
      partition === "shared" ? read.placement.sharedSubjects.get(item.preference) : current;
    const same = (subject: typeof current): boolean =>
      subject !== undefined &&
      subject.about === item.about &&
      (subject.facet ?? null) === (item.facet ?? null) &&
      (subject.project ?? null) === ((item.project ?? "").trim() || null) &&
      subject.quarantine === null &&
      (context.authority === "agent" || subject.authority === "human");
    if (same(there) && same(current)) {
      out.push({ preference: item.preference, status: "unchanged" });
      continue;
    }
    const principle = principleOf(state);
    // A rule the read holds is placed by its partition; the region of its
    // words raises only a rule no partition places yet.
    const isPrivate = partition === null && valueCarriesPrivateRegion(principle);
    // The words the owner wrote are never checked or counted.
    if (context.authority === "agent" && item.about === "person" && !ownerWordsOf(state)) {
      const owner = ownerSentence(principle);
      if (overLimit && owner === null) {
        out.push({
          preference: item.preference,
          status: "refused",
          reason: strikeGateRemedy(strikes),
        });
        continue;
      }
      const scope = typeof state.fields["scope"] === "string" ? String(state.fields["scope"]) : "";
      const problem = personRuleProblem([principle, scope], item.facet ?? null, read.projects, {
        ownerSentence: owner,
      });
      if (problem !== null) {
        writes.push({
          kind: RULE_STRIKE_KIND,
          agent: context.agent,
          body: {
            authority: "agent",
            agent: strikeAgent,
            preference: item.preference,
            reason: read.placement.reasonFor(item.preference, `refused: ${problem}`),
            at: context.now.toISOString(),
          },
          partition: rulePartition(read, item.preference),
          private: isPrivate,
        });
        out.push({
          preference: item.preference,
          status: "refused",
          reason: `${problem}. ${PERSON_REFUSAL_REMEDY}`,
        });
        continue;
      }
    }
    const target = `pref:${item.preference}`;
    writes.push({
      kind: RULE_SUBJECT_KIND,
      agent: context.agent,
      body: {
        ...ruleSubjectBody(item.preference, item, context.authority),
        ...(context.repair !== undefined
          ? {
              repair: {
                ...context.repair,
                key: repairKey(context.repair.rule, target),
                target,
              },
            }
          : {}),
      },
      partition,
      private: isPrivate,
    });
    out.push({ preference: item.preference, status: "classified" });
  }
  writeRuleSubjectRecords(writes, {
    ...(context.vault !== undefined ? { vault: context.vault } : {}),
    ...(context.configPath !== undefined ? { configPath: context.configPath } : {}),
  });
  return out;
}

/** A person rule the later check held back. */
export interface HeldBack {
  readonly preference: string;
  readonly agent: string;
  readonly reason: string;
}

/**
 * The later check of the person rules (a detector that runs with the
 * nightly pass and on demand): every agent-classified person rule that
 * now names a project the store knows, or holds machine text, is held
 * back from `about-me.md` by a `rule-subject-quarantine` record naming
 * the subject record it judged, and counted as a strike against the agent
 * that classified it. The rule stays confirmed and followed; nothing is
 * deleted. Returns what it held back (nothing written with `dryRun`).
 */
export function holdBackMisfiled(context: {
  readonly now: Date;
  readonly configPath?: string;
  readonly dryRun?: boolean;
}): HeldBack[] {
  const read = readRuleSubjects(context.configPath);
  if (read === null) return [];
  const principles = new Map<string, string>();
  const words = new Map<string, RuleWords>();
  for (const state of read.prefs.values()) {
    if (!isConfirmed(state)) continue;
    principles.set(state.id, principleOf(state));
    words.set(state.id, {
      principle: principleOf(state),
      scope: typeof state.fields["scope"] === "string" ? String(state.fields["scope"]) : "",
      ownerWords: ownerWordsOf(state),
    });
  }
  const found = misfiledPersonRules(read.subjects, words, read.projects);
  if (found.length === 0 || context.dryRun === true) {
    return found.map((f) => ({ preference: f.preference, agent: f.agent, reason: f.reason }));
  }
  const writes: RuleSubjectWrite[] = [];
  for (const f of found) {
    // The quarantine names the subject record it judged, so it sits where
    // that record does: a shared record never names a private one (an
    // earlier release left the subject of a shared rule in `private`; the
    // re-home repair carries both to `shared`).
    const partition = read.privateIds.has(f.subject)
      ? "private"
      : rulePartition(read, f.preference);
    const isPrivate =
      partition === null && valueCarriesPrivateRegion(principles.get(f.preference) ?? "");
    // Only a record headed for `private` keeps a private project's name.
    const reason =
      partition === "private" || isPrivate
        ? f.reason
        : read.placement.reasonFor(f.preference, f.reason);
    writes.push(
      {
        kind: RULE_QUARANTINE_KIND,
        body: {
          authority: "agent",
          preference: f.preference,
          subject: f.subject,
          reason,
        },
        partition,
        private: isPrivate,
      },
      {
        kind: RULE_STRIKE_KIND,
        body: {
          authority: "agent",
          agent: f.agent,
          preference: f.preference,
          reason: `held back: ${reason}`,
          at: context.now.toISOString(),
        },
        partition,
        private: isPrivate,
      },
    );
  }
  writeRuleSubjectRecords(writes, {
    ...(context.configPath !== undefined ? { configPath: context.configPath } : {}),
  });
  return found.map((f) => ({ preference: f.preference, agent: f.agent, reason: f.reason }));
}
