/**
 * The check before "all done" (change task-board, WP5; design D9.8, D26
 * `checkTask`; spec board-views "A check before all done").
 *
 * It lists the open cards of a task and never closes or moves anything:
 *
 *  - the open cards whose source session shares the checked session's
 *    lineage root: the session's root comes from `resolveSessionLineage`
 *    over the vault's lineage ledger (a compacted continuation or a
 *    sub-agent counts), a card's from the `lineage_root` of its evidence
 *    and from no other source;
 *  - the open cards this agent holds a claim on or wrote a note to in that
 *    lineage: a `card-claim` and a `card-note` record carry the session the
 *    caller's context named (design D2), whose lineage root is resolved the
 *    same way; a claim or a note with no session (a caller with no session
 *    id) counts for any lineage, and the card says so in `withoutSession`;
 *    work handed over from another session enters the list once the agent
 *    claims it (D6.1);
 *  - and the open children of every card listed.
 *
 * It answers `ok: false` with that list when any card is open, `ok: true`
 * otherwise. Inside a caller's scope below local reach it answers the
 * refusal `local-only` before any read, and on a machine without the
 * private partition `needs-private` (L2, L3).
 */

import { readLineageLedger } from "../brain/lineage/ledger.ts";
import { resolveSessionLineage } from "../brain/lineage/resolve.ts";
import { privateWithheld } from "../store/caller-reach.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { REFUSAL_LOCAL_ONLY, REFUSAL_NEEDS_PRIVATE } from "./constants.ts";
import { isOpen } from "./fold-card.ts";
import type { BoardCard } from "./fold-types.ts";
import { boardHeld, lookAtConfiguredBoardStore, readBoardFold } from "./read.ts";

export interface CheckOptions {
  /** The session checked. */
  readonly session: string;
  /** The agent whose claims and notes count. */
  readonly agent: string;
  /** The store handle to read instead of the configured store (design D26). */
  readonly store?: StoreHandle;
  /** The machine config the configured store is resolved from. */
  readonly configPath?: string;
}

/** One open card of the task, with its column and its open children. */
export interface CheckedCard {
  readonly identity: string;
  readonly title: string;
  readonly column: string;
  /** Why it is listed: `lineage`, `claimed`, `noted` or `child`. */
  readonly why: ReadonlyArray<string>;
  /**
   * The reasons of `why` (`claimed`, `noted`) that rest only on records with
   * no session: they count for any lineage (design D9.8).
   */
  readonly withoutSession: ReadonlyArray<string>;
  readonly children: ReadonlyArray<string>;
}

export interface CheckAnswer {
  readonly ok: boolean;
  /** The lineage root of the checked session. */
  readonly root: string;
  readonly session: string;
  readonly cards: ReadonlyArray<CheckedCard>;
  /** The shards not read whole: a card there may be open and missing from the list. */
  readonly unreadable: ReadonlyArray<string>;
}

export type CheckTaskAnswer =
  | CheckAnswer
  | { readonly refused: typeof REFUSAL_LOCAL_ONLY | typeof REFUSAL_NEEDS_PRIVATE };

/** The lineage roots a card's evidence names. */
function rootsOf(card: BoardCard): Set<string> {
  const roots = new Set<string>();
  for (const { entry } of card.evidence) {
    const root = (entry as unknown as Record<string, unknown>)["lineage_root"];
    if (typeof root === "string" && root !== "") roots.add(root);
  }
  return roots;
}

/** The lineage root of `session`: the ledger's, else the session itself. */
function rootOfSession(vault: string | null, session: string): string {
  if (vault === null) return session;
  return resolveSessionLineage({ sessionId: session }, { ledger: readLineageLedger(vault) }).rootId;
}

/**
 * The open cards of the task of `options.session` on this device's board
 * (see the module docblock). `vault` may be `null`: then the session is
 * its own root.
 */
export function checkTask(vault: string | null, options: CheckOptions): CheckTaskAnswer {
  if (privateWithheld()) return { refused: REFUSAL_LOCAL_ONLY };
  let store = options.store ?? null;
  if (options.store === undefined) {
    const look = lookAtConfiguredBoardStore(options.configPath);
    if ("error" in look) throw look.error;
    store = look.store;
  }
  if (store === null || !boardHeld(store)) return { refused: REFUSAL_NEEDS_PRIVATE };
  const read = readBoardFold(vault, { store });
  if ("refused" in read) return { refused: REFUSAL_LOCAL_ONLY };
  const cards = [...read.fold.cards.values()];
  const root = rootOfSession(vault, options.session);
  const roots = new Map<string, string>();
  const inLineage = (session: string): boolean => {
    if (!roots.has(session)) roots.set(session, rootOfSession(vault, session));
    return roots.get(session) === root;
  };
  const why = new Map<string, string[]>();
  const unscoped = new Map<string, string[]>();
  const add = (card: BoardCard, reason: string): void => {
    why.set(card.id, [...(why.get(card.id) ?? []), reason]);
  };
  // A claim or a note of this agent: in the lineage, or with no session (any lineage).
  const byAgent = (
    card: BoardCard,
    reason: string,
    records: ReadonlyArray<{ readonly agent: string; readonly session: string | null }>,
  ): void => {
    const mine = records.filter((r) => r.agent === options.agent);
    if (mine.some((r) => r.session !== null && inLineage(r.session))) add(card, reason);
    else if (mine.some((r) => r.session === null)) {
      add(card, reason);
      unscoped.set(card.id, [...(unscoped.get(card.id) ?? []), reason]);
    }
  };
  for (const card of cards) {
    if (!isOpen(card.state)) continue;
    if (rootsOf(card).has(root)) add(card, "lineage");
    byAgent(card, "claimed", card.claims);
    byAgent(card, "noted", card.notes);
  }
  const byId = new Map(cards.map((card) => [card.id, card]));
  // The cards listed before their children are added: a child of a child is not looked up.
  const parents = Array.from(why.keys());
  for (const id of parents) {
    for (const child of byId.get(id)?.openChildren ?? []) {
      const card = byId.get(child);
      if (card !== undefined && !why.has(child)) add(card, "child");
    }
  }
  const listed = cards
    .filter((card) => why.has(card.id))
    .map((card) => ({
      identity: card.identity,
      title: card.title,
      column: card.state,
      why: why.get(card.id)!,
      withoutSession: unscoped.get(card.id) ?? [],
      children: card.openChildren.map((child) => byId.get(child)?.identity ?? child),
    }));
  return {
    ok: listed.length === 0,
    root,
    session: options.session,
    cards: listed,
    unreadable: read.unreadable,
  };
}
