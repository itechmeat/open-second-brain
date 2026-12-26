/**
 * Morning brief / day-close summary (Brain lifecycle suite, Feature 4).
 *
 * A read-only, budgeted session-start bundle composed from three
 * existing sources: the highest-confidence confirmed preferences, the
 * open questions the recent reconcile phase raised, and recent narrative
 * notes. It complements the on-demand `brain_digest` by giving a host
 * runtime one compact thing to surface at session start.
 *
 * Deterministic given the vault + injected clock: preference ordering is
 * confidence -> recency -> id; the log lookback iterates a fixed day
 * range; nothing calls the wall clock. Bounded by the shared
 * recall-budget primitive so one oversized entry cannot dominate.
 */

import type { BoardStoreSource, QuietQuestion, QuietReader } from "../../board/index.ts";
import { requireBoardStoreSource } from "../../board/read.ts";
import { quietCardQuestions, renderQuietQuestions } from "../../board/dream-step.ts";
import { TRANSPORT_REACH } from "../../paths/index.ts";
import { posix } from "node:path";

import { type ArtifactRefView, readerRefView } from "../artifact-ref-view.ts";
import { BRAIN_PREFERENCES_REL } from "../path-constants.ts";
import { brainDirs } from "../paths.ts";
import type { RuleShown } from "../../rules/index.ts";
import { collectPreferences, resolveOwnerScopeDelivery } from "../../rules/preferences-collect.ts";
import { applyCharBudget } from "../../audit/receipts/char-budget.ts";
import { logDayReader } from "../../audit/log-days.ts";
import { logEntryAtReach } from "../log-events-at-reach.ts";
import { reconcileTopicPreferenceId } from "../log.ts";
import { renderActivityTimeline, type ActivityItem } from "./render/activity-line.ts";
import { isoDate, relativeAge } from "../../paths/index.ts";
import { BRAIN_LOG_EVENT_KIND } from "../../paths/index.ts";
import { BRAIN_PREFERENCE_STATUS } from "../types.ts";

export interface MorningBriefPreference {
  readonly id: string;
  readonly principle: string;
  readonly trimmed: boolean;
  /** Short relative-age label ("2d ago") of the preference's creation. */
  readonly ageLabel?: string;
}

export interface MorningBriefOpenQuestion {
  readonly topic: string;
  readonly domain: string;
  /** Short relative-age label of the reconcile event that raised it. */
  readonly ageLabel?: string;
}

export interface MorningBrief {
  /** Rendered Markdown summary (empty string when nothing fits). */
  readonly text: string;
  readonly preferences: ReadonlyArray<MorningBriefPreference>;
  readonly openQuestions: ReadonlyArray<MorningBriefOpenQuestion>;
  readonly recentNotes: ReadonlyArray<string>;
  readonly totalChars: number;
  /**
   * The board's pending quiet questions (change task-board, design L4.4):
   * present only under {@link MorningBriefOptions.privateBoard}.
   */
  readonly board?: ReadonlyArray<QuietQuestion>;
}

export interface MorningBriefOptions {
  /** The policy operations the module reads from its caller. */
  readonly policy: import("../../brain/policy/index.ts").RulePolicyPort;
  readonly now: Date;
  /** Max confirmed preferences to consider (highest-confidence first). */
  readonly topK: number;
  /** Days of log history to scan for open questions + notes. Default 7. */
  readonly lookbackDays?: number;
  /** Per-entry character cap (code points); <= 0 / undefined disables. */
  readonly maxCharsPerMemory?: number;
  /** Total character cap across the brief; <= 0 / undefined disables. */
  readonly maxTotalChars?: number;
  /**
   * Owner scope for delivery isolation (context-integrity-gates, Unit
   * A). Enforced only when `integrity.owner_scope_delivery` is `fail`;
   * omitted, or under the default `off`, nothing is filtered and the
   * output is byte-identical to a vault without the gate.
   */
  readonly agentScope?: string;
  /**
   * The caller's reach rule over vault-relative paths. A preference it
   * answers false for is left out, as if it were not on disk; omitted,
   * every preference is a candidate.
   */
  readonly readable?: (rel: string) => boolean;
  /** Gives a rule as this reader may see it: its words, its state and its confidence. */
  readonly ruleShown?: RuleShown;
  /**
   * The caller is below local reach: log events of the store's `private`
   * partition are left out of the open questions and the notes.
   */
  readonly withholdsPrivate?: boolean;
  /**
   * The store whose board's quiet questions are listed after the other
   * sections. Handed over only by a caller at local reach (the CLI verb, and
   * `brain_brief view=morning` at local reach); the callers that write a page
   * (the profile document, idea discovery) never do, and `null` or no store
   * lists none (change task-board, design L4.4).
   */
  readonly privateBoard?: BoardStoreSource | null;
  /**
   * Who reads those questions: `person` for the CLI's text; absent, an
   * agent (their titles inside an untrusted-content fence; review of
   * WP12, ruling 4).
   */
  readonly boardReader?: QuietReader;
}

interface ConfirmedPref {
  readonly id: string;
  readonly principle: string;
  readonly confidence: number;
  readonly createdAt: string;
}

function collectConfirmed(
  vault: string,
  agentScope: string | undefined,
  readable: ((rel: string) => boolean) | undefined,
  configPath: string,
  policy: import("../../brain/policy/index.ts").RulePolicyPort,
  ruleShown: RuleShown | undefined,
): ConfirmedPref[] {
  const dir = brainDirs(vault).preferences;
  const out: ConfirmedPref[] = [];
  // Listing and parse come from the shared delivery-path walk
  // (context-integrity-gates, Unit A); the confirmed-status filter is
  // this surface's own and stays here.
  for (const { name, pref: stored } of collectPreferences(dir, {
    ownerScope: resolveOwnerScopeDelivery(vault, agentScope, configPath, policy),
  }).entries) {
    const pref = ruleShown?.(stored) ?? stored;
    if (pref.status !== BRAIN_PREFERENCE_STATUS.confirmed) continue;
    if (readable !== undefined && !readable(posix.join(BRAIN_PREFERENCES_REL, name))) continue;
    out.push({
      id: pref.id,
      principle: pref.principle,
      confidence: pref.confidence_value ?? Number.NEGATIVE_INFINITY,
      createdAt: pref.created_at,
    });
  }
  return out;
}

interface ScannedOpenQuestion {
  readonly topic: string;
  readonly domain: string;
  readonly ts: string;
}

interface ScannedNote {
  readonly text: string;
  readonly ts: string;
}

interface LogScan {
  readonly openQuestions: ScannedOpenQuestion[];
  readonly notes: ScannedNote[];
}

function scanRecentLog(
  vault: string,
  now: Date,
  lookbackDays: number,
  refs: ArtifactRefView,
): LogScan {
  const openQuestions: ScannedOpenQuestion[] = [];
  const notes: ScannedNote[] = [];
  const seenTopics = new Set<string>();
  const dayMs = 24 * 60 * 60 * 1000;
  // Newest day and newest same-day entries first so dedup keeps the most recent
  // open question per topic.
  const log = logDayReader(vault, {
    from: isoDate(new Date(now.getTime() - lookbackDays * dayMs)),
    to: isoDate(now),
  });
  for (let i = 0; i <= lookbackDays; i++) {
    const date = isoDate(new Date(now.getTime() - i * dayMs));
    const entries = log.day(date).entries;
    for (let j = entries.length - 1; j >= 0; j--) {
      const e = entries[j]!;
      // The reference rule every sibling reader applies: an event this
      // caller may not see (a private one, or one naming an unreadable
      // record) is neither an open question nor a note.
      if (logEntryAtReach(refs, e) === null) continue;
      const ts = typeof e.timestamp === "string" ? e.timestamp : "";
      if (e.eventType === BRAIN_LOG_EVENT_KIND.reconcile) {
        // Auto-resolutions carry a `resolution` field; only open
        // questions (no resolution) are surfaced to the operator.
        if (typeof e.body["resolution"] === "string") continue;
        // An open question is about the preference its topic names. The
        // subject is asked as an id, so a topic with no preference file on
        // disk names nothing that could be hidden.
        const subject = reconcileTopicPreferenceId(e);
        if (subject !== undefined && !refs.visible(subject)) continue;
        const topic = typeof e.body["topic"] === "string" ? e.body["topic"] : "";
        const domain = typeof e.body["domain"] === "string" ? e.body["domain"] : "";
        if (topic && !seenTopics.has(topic)) {
          seenTopics.add(topic);
          openQuestions.push({ topic, domain, ts });
        }
      } else if (e.eventType === BRAIN_LOG_EVENT_KIND.note) {
        const text = typeof e.body["text"] === "string" ? e.body["text"] : "";
        if (text) notes.push({ text, ts });
      }
    }
  }
  return { openQuestions, notes };
}

const PREF_PREFIX = "pref:";
const OQ_PREFIX = "oq:";
const NOTE_PREFIX = "note:";

// Section header for the single chronological, typed, age-labeled
// session-start timeline (t_4adb0b8b). All kept items - preferences, open
// questions, notes - render into one time-ordered feed rather than three
// per-kind sections, so an operator reads recent activity in the order it
// happened.
const TIMELINE_HEADER = "## Recent activity";

/**
 * Build the morning brief for a vault. Read-only; deterministic given
 * the vault and `opts.now`.
 */
export function buildMorningBrief(
  vault: string,
  opts: MorningBriefOptions,
  configPath: string,
): MorningBrief {
  const lookbackDays = opts.lookbackDays ?? 7;
  const privateBoard = opts.privateBoard ?? null;
  if (privateBoard !== null) requireBoardStoreSource(privateBoard, "buildMorningBrief", ["look"]);

  const ranked = collectConfirmed(
    vault,
    opts.agentScope,
    opts.readable,
    configPath,
    opts.policy,
    opts.ruleShown,
  ).toSorted((a, b) => {
    if (b.confidence !== a.confidence) return b.confidence - a.confidence;
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  const topPrefs = ranked.slice(0, Math.max(0, opts.topK));

  const { openQuestions, notes } = scanRecentLog(
    vault,
    opts.now,
    lookbackDays,
    readerRefView(vault, opts.readable, opts.withholdsPrivate === true),
  );

  // Budget all variable-length entries together so one oversized entry
  // cannot crowd out the rest. Items are tagged by kind so the result
  // can be partitioned back.
  const entries: Array<{ item: string; text: string }> = [];
  for (const p of topPrefs) entries.push({ item: `${PREF_PREFIX}${p.id}`, text: p.principle });
  for (const q of openQuestions) {
    entries.push({ item: `${OQ_PREFIX}${q.topic}`, text: `${q.topic} (${q.domain})` });
  }
  for (let i = 0; i < notes.length; i++) {
    entries.push({ item: `${NOTE_PREFIX}${i}`, text: notes[i]!.text });
  }

  const budgeted = applyCharBudget(entries, {
    maxCharsPerEntry: opts.maxCharsPerMemory,
    maxTotalChars: opts.maxTotalChars,
  });

  // Lookups for relative-age labels: preferences by id, open questions
  // by topic, notes by their original (pre-budget) index. The budget
  // primitive preserves the `item` key, so each kept entry resolves
  // back to its source timestamp.
  const prefCreatedAtById = new Map(topPrefs.map((p) => [p.id, p.createdAt] as const));
  const oqByTopic = new Map(openQuestions.map((q) => [q.topic, q] as const));

  const preferences: MorningBriefPreference[] = [];
  const keptQuestions: MorningBriefOpenQuestion[] = [];
  const keptNotes: string[] = [];
  // Every kept item also becomes one timeline entry, tagged by kind and
  // carrying its source timestamp, so the shared helper can render them as
  // a single chronological, typed, age-labeled feed.
  const timeline: ActivityItem[] = [];
  for (const kept of budgeted.kept) {
    if (kept.item.startsWith(PREF_PREFIX)) {
      const id = kept.item.slice(PREF_PREFIX.length);
      const createdAt = prefCreatedAtById.get(id) ?? "";
      const ageLabel = relativeAge(createdAt, opts.now) || undefined;
      preferences.push({ id, principle: kept.text, trimmed: kept.trimmed, ageLabel });
      timeline.push({ kind: "preference", text: kept.text, timestamp: createdAt });
    } else if (kept.item.startsWith(OQ_PREFIX)) {
      const topic = kept.item.slice(OQ_PREFIX.length);
      const found = oqByTopic.get(topic);
      const ageLabel = relativeAge(found?.ts ?? "", opts.now) || undefined;
      keptQuestions.push({ topic, domain: found?.domain ?? "", ageLabel });
      timeline.push({
        kind: "openQuestion",
        text: kept.text,
        timestamp: found?.ts ?? "",
      });
    } else if (kept.item.startsWith(NOTE_PREFIX)) {
      const idx = Number(kept.item.slice(NOTE_PREFIX.length));
      keptNotes.push(kept.text);
      timeline.push({ kind: "note", text: kept.text, timestamp: notes[idx]?.ts ?? "" });
    }
  }

  const timelineText = renderActivityTimeline(timeline, opts.now);
  const brief = timelineText === "" ? "" : `${TIMELINE_HEADER}\n${timelineText}`;
  const board =
    privateBoard !== null
      ? quietCardQuestions(vault, {
          reach: TRANSPORT_REACH.local,
          now: opts.now,
          source: privateBoard,
        })
      : null;
  const boardText = board === null ? "" : renderQuietQuestions(board, opts.boardReader);
  const text = [brief, boardText].filter((part) => part !== "").join("\n\n");

  return Object.freeze({
    text,
    preferences: Object.freeze(preferences),
    openQuestions: Object.freeze(keptQuestions),
    recentNotes: Object.freeze(keptNotes),
    totalChars: budgeted.totalChars,
    ...(board !== null ? { board: Object.freeze(board) } : {}),
  });
}
