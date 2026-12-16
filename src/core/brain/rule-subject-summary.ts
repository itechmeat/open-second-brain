/**
 * A small device-local summary of the rule subjects (`rule-subject.ts`)
 * for the surfaces that must stay light: the session start hook tells an
 * agent how many rules await classification and how many strikes it has,
 * from this file, never from a read of the whole store.
 *
 * It also holds the session digest's order on a machine whose rules come
 * from the vault (`active.ts`): the person rules and the owner's own
 * rules, each also as a reader below local reach would fold them from
 * `shared` only, so the digest never reads the store for them.
 *
 * The nightly pass writes it after its check of the person rules
 * (`view/dream-view-step.ts`), and so do `o2b brain rules classify` and `check` and
 * the repair worker. It is computed with nothing withheld (it is this
 * machine's own file). A missing or unreadable file reads as nothing to
 * say.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { atomicWriteFileSync } from "../fs-atomic.ts";
import { deviceStateDirFor } from "../store/store-paths.ts";
import { withPrivateShown } from "../store/caller-reach.ts";
import { PREFERENCE_SET_KIND } from "../store/constants.ts";
import {
  activeStrikes,
  foldRuleSubjects,
  heldBackFromAboutMe,
  RULE_STRIKE_LIMIT_DEFAULT,
  type RuleSubject,
} from "./rule-subject.ts";
import { strikeLimitOf } from "./rule-subject-write.ts";
import { listUnclassified } from "./rule-classify.ts";
import { readRuleSubjects, type RuleSubjectRead } from "./rule-subject-store.ts";

const SUMMARY_FILE = "rules-summary.json";

/** What the summary holds. */
export interface RuleSummary {
  /** When it was computed, ISO-8601. */
  readonly at: string;
  /** Confirmed rules no subject classifies. */
  readonly unclassified: number;
  /** Person rules held back from About me. */
  readonly held_back: number;
  /** Strikes within the window, per agent. */
  readonly strikes: Readonly<Record<string, number>>;
  /** The strike limit in force (`rules.strike_limit`). */
  readonly limit: number;
  /** Rules about the person, not held back. */
  readonly person: ReadonlyArray<string>;
  /** {@link person} from the records of `shared` only. */
  readonly person_shared: ReadonlyArray<string>;
  /** Rules the owner wrote or reworded. */
  readonly owner: ReadonlyArray<string>;
  /** {@link owner} from the records of `shared` only. */
  readonly owner_shared: ReadonlyArray<string>;
}

function personOf(
  subjects: ReadonlyMap<string, RuleSubject>,
  prefs: RuleSubjectRead["prefs"],
): string[] {
  return [...subjects]
    .filter(([id, s]) => s.about === "person" && !heldBackFromAboutMe(s, prefs.get(id)))
    .map(([id]) => id)
    .toSorted();
}

function ownerOf(read: RuleSubjectRead, sharedOnly: boolean): string[] {
  return [...read.prefs]
    .filter(([, state]) =>
      state.history.some(
        (r) =>
          r.kind === PREFERENCE_SET_KIND &&
          r.body["authority"] === "human" &&
          !(sharedOnly && read.privateIds.has(r.id)),
      ),
    )
    .map(([id]) => id)
    .toSorted();
}

/** The summary of a read at `now`. */
export function ruleSummaryOf(read: RuleSubjectRead, now: Date): RuleSummary {
  const at = now.getTime();
  const strikes: Record<string, number> = {};
  for (const agent of new Set(read.strikes.map((s) => s.agent))) {
    const count = activeStrikes(read.strikes, agent, at).length;
    if (count > 0) strikes[agent] = count;
  }
  let held = 0;
  for (const [id, subject] of read.subjects) {
    if (subject.about === "person" && heldBackFromAboutMe(subject, read.prefs.get(id))) held++;
  }
  return {
    at: now.toISOString(),
    unclassified: listUnclassified(read, { limit: 1 }).total,
    held_back: held,
    strikes,
    limit: strikeLimitOf(read),
    person: personOf(read.subjects, read.prefs),
    person_shared: personOf(
      foldRuleSubjects(read.records.filter((r) => !read.privateIds.has(r.id))),
      read.prefs,
    ),
    owner: ownerOf(read, false),
    owner_shared: ownerOf(read, true),
  };
}

/** Compute and keep the summary of the configured store; `null` without one. Never throws. */
export function writeRuleSummary(now: Date, configPath?: string): RuleSummary | null {
  try {
    // This machine's own file: read with nothing withheld.
    const read = withPrivateShown(() => readRuleSubjects(configPath));
    if (read === null) return null;
    const summary = ruleSummaryOf(read, now);
    atomicWriteFileSync(
      join(deviceStateDirFor(read.store.storeId), SUMMARY_FILE),
      `${JSON.stringify(summary)}\n`,
    );
    return summary;
  } catch {
    return null;
  }
}

function ids(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

/** The kept summary of store `storeId`, or `null`. */
export function readRuleSummary(storeId: string): RuleSummary | null {
  try {
    const parsed = JSON.parse(
      readFileSync(join(deviceStateDirFor(storeId), SUMMARY_FILE), "utf8"),
    ) as Partial<RuleSummary>;
    if (typeof parsed.unclassified !== "number" || typeof parsed.at !== "string") return null;
    return {
      at: parsed.at,
      unclassified: parsed.unclassified,
      held_back: typeof parsed.held_back === "number" ? parsed.held_back : 0,
      strikes: typeof parsed.strikes === "object" && parsed.strikes !== null ? parsed.strikes : {},
      limit: typeof parsed.limit === "number" ? parsed.limit : RULE_STRIKE_LIMIT_DEFAULT,
      person: ids(parsed.person),
      person_shared: ids(parsed.person_shared),
      owner: ids(parsed.owner),
      owner_shared: ids(parsed.owner_shared),
    };
  } catch {
    return null;
  }
}

/**
 * The lines the session start shows an agent, from a kept summary: how
 * many rules await classification and the action that classifies them,
 * and the agent's own strikes. Empty when there is nothing to say.
 */
export function ruleSessionLines(summary: RuleSummary | null, agent: string): string[] {
  if (summary === null) return [];
  const limit = summary.limit;
  const lines: string[] = [];
  if (summary.unclassified > 0) {
    lines.push(
      `${summary.unclassified} confirmed rule(s) await classification. At a pause in the user's ` +
        "work, never in the middle of a task, take one batch with brain_rules action batch and " +
        "answer it with action classify and its batch id (person with a facet, project with its " +
        "name, environment, or uncertain).",
    );
  }
  const strikes = summary.strikes[agent] ?? 0;
  if (strikes > 0) {
    lines.push(
      `Your rules about the person were refused or held back ${strikes} time(s) in 30 days` +
        (strikes >= limit
          ? "; until that ages out, a rule about the person from you needs the owner's own sentence in raw."
          : `; from ${limit}, they need the owner's own sentence in raw.`),
    );
  }
  return lines;
}
