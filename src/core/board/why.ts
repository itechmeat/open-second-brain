/**
 * Why an item is on the board (change task-board, WP5; design D9.4, D3.1,
 * D5.5, Limits 4, 5 and 16, D26 `explainItem`; spec board-views "Why is
 * this on the board").
 *
 *  - **A card**: its project and how it was resolved (`linked`,
 *    `repository`, `explicit`, or none), its source pointer, every
 *    evidence quote with role, session, turn, lineage root and whether it
 *    was checked and generated, its history with authority, agent, time,
 *    reason and whether each record was applied, refused or undone, its
 *    conflicts with their heads, its notes, claims and aliases.
 *  - **A pledge**: its record and the rule that put it in its column; that
 *    completions made on two machines while apart keep one (its own lane
 *    register, Limits 4); the grounds of a completion made through the
 *    board (`board-done`, D5.5).
 *  - **An obligation occurrence**: the obligation, its cadence, the due
 *    date of the occurrence, the lead rule that shows it, the completions
 *    on its page, and for a row completed before 2.1.0 that it is
 *    identified by its completion date (Limits 5).
 *  - **A milestone**: its topic, the topic's scope and the project board
 *    that scope puts it on, or none (D4, Limits 16).
 *
 * Every board record read here is this device's (the fold the caller
 * passes holds no other device's records, L1).
 */

import { listObligations, obligationStemRel } from "../commitments/obligations.ts";
import { listPledges } from "../commitments/pledges.ts";
import { laneVaultRoot } from "../store/lane-pages.ts";
import type { TopicFold } from "../topics/index.ts";
import type { BoardCard, BoardFold } from "./fold-types.ts";
import { normaliseTitle } from "./normalise.ts";
import type { BoardItem } from "./projection.ts";
import { scopeProject, type ProjectionWindows } from "./projection-rows.ts";
import { configPathOption } from "./read.ts";
import type { BoardEvidenceEntry } from "./records.ts";

/** What `explainItem` reads: the fold, the projection and the topics of one read. */
export interface ExplainSource {
  readonly fold: BoardFold;
  readonly items: ReadonlyArray<BoardItem>;
  readonly topics: TopicFold;
  readonly windows: ProjectionWindows;
  readonly readable: (rel: string) => boolean;
  readonly now: Date;
  /** The configuration the pledges and obligations are read under. */
  readonly configPath: string | undefined;
}

/** The `why` answer; `found: false` when the board holds no such item. */
export type WhyAnswer = Readonly<Record<string, unknown>> & { readonly found: boolean };

/** The sentence `why` of a pledge gives about two machines (Limits 4). */
export const PLEDGE_TWO_MACHINES =
  "completions made on two machines while they were apart keep one: a pledge is completed in its own lane register";

/** The grounds of the completions made through the board (D5.5), in record order. */
function groundsOf(fold: BoardFold, identity: string): Array<Record<string, unknown>> {
  return (fold.completions.get(identity) ?? []).map((record) => ({
    record: record.id,
    actor: record.body["actor"] ?? null,
    agent: record.agent,
    evidence: record.body["evidence"] ?? null,
    relay: record.body["relay"] ?? null,
    atMs: Number.parseInt(record.hlc.split(".")[0] ?? "0", 10),
  }));
}

function columnOf(items: ReadonlyArray<BoardItem>, identity: string): string | null {
  return items.find((item) => item.identity === identity)?.column ?? null;
}

/**
 * The closed cards of the same normalised title closed before `card` was
 * created: the user asked again for work closed earlier (design D7.2).
 */
function earlierClosed(card: BoardCard, fold: BoardFold): string[] {
  const title = normaliseTitle(card.title);
  return [...fold.cards.values()]
    .filter(
      (other) =>
        other.id !== card.id &&
        other.column === null &&
        other.closeReason !== null &&
        other.updatedMs <= card.createdMs &&
        normaliseTitle(other.title) === title,
    )
    .map((other) => other.identity);
}

function explainCard(card: BoardCard, source: ExplainSource): WhyAnswer {
  const history = (source.fold.history.get(card.id) ?? []).map((entry) => ({
    record: entry.record,
    kind: entry.kind,
    authority: entry.authority,
    actor: entry.actor,
    agent: entry.agent,
    atMs: entry.atMs,
    reason: entry.reason,
    field: entry.field,
    names: entry.names,
    outcome: entry.outcome,
  }));
  const evidence = card.evidence.map(({ record, card: on, entry }) => {
    const e = entry as BoardEvidenceEntry & Record<string, unknown>;
    return {
      record,
      card: on,
      quote: e["quote"] ?? null,
      role: e["role"] ?? null,
      session: e["session"] ?? null,
      turn: e["turn"] ?? null,
      lineageRoot: e["lineage_root"] ?? null,
      checked: e["checked"] === true,
      generated: e["generated"] === true,
    };
  });
  return {
    found: true,
    identity: card.identity,
    id: card.id,
    kind: "card",
    title: card.title,
    state: card.state,
    column: columnOf(source.items, card.identity) ?? card.column,
    project: card.project === null ? null : { key: card.project, via: card.projectVia },
    topic: card.topic,
    source: card.source,
    origin: card.origin,
    debtor: card.debtor,
    evidence,
    history,
    conflicts: card.conflicts.map((c) => ({
      kind: c.kind,
      group: c.group,
      heads: c.heads,
      names: c.names,
    })),
    notes: card.notes,
    claims: card.claims,
    earlier: earlierClosed(card, source.fold),
    aliases: card.aliases.map((a) => ({
      identity: a.identity,
      project: a.project,
      via: a.projectVia,
    })),
  };
}

function explainPledge(identity: string, source: ExplainSource, vault: string | null): WhyAnswer {
  const slug = identity.slice("pledge:".length);
  const pledge = listPledges(laneVaultRoot(vault), {
    now: source.now,
    readable: source.readable,
    includeFulfilled: true,
    ...configPathOption(source.configPath),
  }).find((p) => p.slug === slug);
  if (pledge === undefined) return { found: false, identity };
  return {
    found: true,
    identity,
    kind: "pledge",
    title: pledge.title,
    due: pledge.due === "" ? null : pledge.due,
    fulfilled: pledge.fulfilled,
    counterparties: pledge.counterparties,
    source: pledge.source,
    column: columnOf(source.items, identity),
    rule:
      pledge.fulfilled === null
        ? "an open pledge is in To do"
        : `a fulfilled pledge stays in Done ${source.windows.doneDays} days after its fulfilment`,
    completionsNote: PLEDGE_TWO_MACHINES,
    grounds: groundsOf(source.fold, identity),
    placement: source.fold.placements.get(identity) ?? null,
  };
}

function explainObligation(
  identity: string,
  source: ExplainSource,
  vault: string | null,
): WhyAnswer {
  const rest = identity.slice("obligation:".length);
  const at = rest.lastIndexOf("@");
  const slug = rest.slice(0, at);
  const due = rest.slice(at + 1);
  // The caller's predicate, as the projection applies it (review of WP3 and WP5, finding 2).
  const page = listObligations(laneVaultRoot(vault), {
    now: source.now,
    ...configPathOption(source.configPath),
  })
    .filter((o) => source.readable(obligationStemRel(o.slug)))
    .find((o) => o.slug === slug);
  if (page === undefined) return { found: false, identity };
  const byCompletionDate = page.lastDue === null && page.lastDone === due;
  return {
    found: true,
    identity,
    kind: "obligation",
    title: page.title,
    cadence: page.cadence,
    due,
    column: columnOf(source.items, identity),
    rule:
      due === page.nextDue
        ? `the next occurrence is shown from ${source.windows.leadDays} days before it is due`
        : `a completed occurrence stays in Done ${source.windows.doneDays} days after its completion`,
    completions: page.completions,
    ...(byCompletionDate
      ? { identifiedBy: "completed before 2.1.0: this row is identified by its completion date" }
      : {}),
    grounds: groundsOf(source.fold, identity),
    placement: source.fold.placements.get(identity) ?? null,
  };
}

function explainMilestone(identity: string, source: ExplainSource): WhyAnswer {
  const rest = identity.slice("milestone:".length);
  const slash = rest.indexOf("/");
  const owner = rest.slice(0, slash);
  const item = rest.slice(slash + 1);
  const topic = source.topics.topics.get(source.topics.canonical(owner) ?? owner);
  const milestone = source.topics.topics.get(owner)?.items.find((i) => i.id === item);
  if (topic === undefined || milestone === undefined) return { found: false, identity };
  return {
    found: true,
    identity,
    kind: "milestone",
    title: milestone.text,
    topic: topic.id,
    scope: topic.scope,
    projectBoard: scopeProject(topic.scope),
    column: columnOf(source.items, identity),
    grounds: groundsOf(source.fold, identity),
    placement: source.fold.placements.get(identity) ?? null,
  };
}

/**
 * Why the item `identity` (a card's id or identity, or a projected item's
 * identity) is on this device's board (see the module docblock).
 */
export function explainItem(
  vault: string | null,
  identity: string,
  source: ExplainSource,
): WhyAnswer {
  const card = [...source.fold.cards.values()].find(
    (c) => c.id === identity || c.identity === identity,
  );
  if (card !== undefined) return explainCard(card, source);
  if (identity.startsWith("pledge:")) return explainPledge(identity, source, vault);
  if (identity.startsWith("obligation:")) return explainObligation(identity, source, vault);
  if (identity.startsWith("milestone:")) return explainMilestone(identity, source);
  return { found: false, identity };
}
