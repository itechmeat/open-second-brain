/**
 * A small device-local summary of the rule subjects (`rule-subject.ts`)
 * for the surfaces that must stay light: the session start hook tells an
 * agent how many rules await classification and how many strikes it has,
 * from this file, never from a read of the whole store.
 *
 * The nightly pass writes it after its check of the person rules
 * (`dream-tail.ts`), and so does `o2b brain rules check`. A missing or
 * unreadable file reads as nothing to say.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { atomicWriteFileSync } from "../fs-atomic.ts";
import { deviceStateDirFor } from "../store/store-paths.ts";
import { activeStrikes, RULE_STRIKE_LIMIT_DEFAULT } from "./rule-subject.ts";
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
  for (const subject of read.subjects.values()) if (subject.quarantine !== null) held++;
  return {
    at: now.toISOString(),
    unclassified: listUnclassified(read, { limit: 1 }).total,
    held_back: held,
    strikes,
    limit: strikeLimitOf(read),
  };
}

/** Compute and keep the summary of the configured store; `null` without one. Never throws. */
export function writeRuleSummary(now: Date, configPath?: string): RuleSummary | null {
  try {
    const read = readRuleSubjects(configPath);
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
