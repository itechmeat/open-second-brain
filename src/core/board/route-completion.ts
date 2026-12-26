/**
 * Completion of a board item through the record that owns it, once
 * (change task-board, WP3; design D5, L8, Limits 22, D26 `completeItem`).
 *
 *  - **Pledge** (`pledge:<slug>`): `fulfillPledge`; a second fulfilment
 *    throws `PledgeAlreadyFulfilledError` under the pledge's lock, answered
 *    `already-done` with nothing written.
 *  - **Obligation occurrence** (`obligation:<slug>@<due>`):
 *    `completeObligation` with that `occurrence`; an occurrence no longer
 *    the page's next due date throws `ObligationOccurrenceDone` under the
 *    obligation's lock, answered `already-done`.
 *  - **Milestone** (`milestone:<owner>/<item>`): the topic's own
 *    `milestone-done` record under the topic rules, addressed by its owner
 *    topic; an agent without evidence only proposes it (`looks-done`). A
 *    milestone the topic fold holds done answers `already-done` before
 *    anything is written.
 *  - **Card**: a `card-close` with the reason `done` through the card
 *    writer. A card already done answers `already-done`; an agent's close
 *    the table only lets propose is written as the card's `looks-done`
 *    proposal; any other refusal of the writer is the answer.
 *
 * A pledge and an obligation are completed through the configured store,
 * as their own functions write (L8); with a `store` handle that no machine
 * config names they are refused `no-configured-store` and nothing is
 * written. The milestone and the board's own records go to `store`. The
 * refusals of release 2.0.5 are answered as `entry-changed`
 * (`LaneEntryChangedError`) and `not-applied` (`LaneWriteNotAppliedError`)
 * with nothing of the board written. After a lifecycle write of a
 * projected item that succeeded, one private `board-done` record holds the
 * identity, the actor, the agent and the evidence or the user's words; the
 * page of the pledge or obligation gains nothing from the board.
 *
 * Only a missing operation of the caller throws after the completion landed
 * (review of WP3 and WP5, finding 5): a `board-done` write that the board writer refuses or that
 * throws leaves the item done, and the answer is
 * `{ done: true, groundsNotRecorded }`, naming why the grounds could not
 * be recorded. A retry answers `already-done`, so the grounds of that
 * completion are not recorded later.
 */

import { resolve } from "node:path";

import {
  completeObligation,
  ObligationError,
  ObligationOccurrenceDone,
} from "../commitments/obligations.ts";
import { fulfillPledge, PledgeAlreadyFulfilledError, PledgeError } from "../commitments/pledges.ts";
import {
  MissingOperationError,
  requireBoardHost,
  requirePolicyOperations,
  type BoardHost,
} from "../paths/index.ts";
import { privateWithheld } from "../store/caller-reach.ts";
import { AUTHORITY_FIELD } from "../store-engine/index.ts";
import type { Authority } from "../store/constants.ts";
import { assertStoreNativeWrite } from "../store/content-write-gates.ts";
import { appendStoreRecords } from "../store/dual-write.ts";
import { laneVaultRoot } from "../store/lane-pages.ts";
import { LaneEntryChangedError, LaneWriteNotAppliedError } from "../store/lane-standing.ts";
import { assertStoreIdentityForWrite } from "../store/store-identity.ts";
import type { StoreHandle } from "../store/store-open.ts";
import type { TopicsGroupsOf } from "../topics/index.ts";
import {
  BOARD_DONE_KIND,
  CARD_CLOSE_KIND,
  CARD_PROPOSAL_KIND,
  COLUMN_DONE,
  GROUP_LIFECYCLE,
  PROPOSAL_LOOKS_DONE,
  REFUSAL_LOCAL_ONLY,
  REFUSAL_LOOKS_DONE,
  REFUSAL_NEEDS_PRIVATE,
  REFUSAL_STORE_INCOMPLETE,
  REFUSAL_UNKNOWN_TARGET,
  TOPIC_MILESTONE_DONE_KIND,
  TOPIC_STREAM,
} from "./constants.ts";
import { foldBoard } from "./fold.ts";
import { groupHeads } from "./heads.ts";
import {
  boardHeld,
  boardShardsUnread,
  configPathOption,
  configuredBoardStore,
  readBoardRecords,
  requireBoardStoreSource,
  type BoardStoreSource,
} from "./read.ts";
import { writeBoardRecords, type BoardWrite } from "./write.ts";

/** A pledge or an obligation completed on a handle that is not the configured store (L8). */
export const REFUSAL_NO_CONFIGURED_STORE = "no-configured-store";
/** 2.0.5's `LaneEntryChangedError`: the entry changed since it was read, or was not read whole. */
export const REFUSAL_ENTRY_CHANGED = "entry-changed";
/** 2.0.5's `LaneWriteNotAppliedError`: the store kept another record of the entry. */
export const REFUSAL_NOT_APPLIED = "not-applied";
/**
 * An agent's completion of a pledge or an obligation with neither evidence
 * nor the user's words: no record can carry a "looks done" mark for those
 * two kinds, so nothing is written.
 */
export const REFUSAL_NEEDS_EVIDENCE = "needs-evidence";

/** The functions of the topics a milestone is completed with, from the groups `reads` and `writes`. */
export type BoardTopicCompletion = Pick<
  TopicsGroupsOf<"reads" | "writes">,
  "readTopics" | "readTopicsOf" | "topicBodyRejection" | "topicsUnreadable" | "writeTopicEvents"
>;

/** The members of {@link BoardTopicCompletion}, checked by name. */
export const BOARD_TOPIC_COMPLETION = Object.freeze([
  "readTopics",
  "readTopicsOf",
  "topicBodyRejection",
  "topicsUnreadable",
  "writeTopicEvents",
] as const satisfies ReadonlyArray<keyof BoardTopicCompletion>);

export interface CompleteItemOptions {
  /** `human` for the CLI, `agent` for a tool. */
  readonly actor: "human" | "agent";
  readonly evidence?: string;
  /** The user's words that asked for the completion. */
  readonly relay?: string;
  /** The agent's name; the name `boardHost` answers when absent. */
  readonly agent?: string;
  /** The host that names the agent of a caller that names none. */
  readonly boardHost: Pick<BoardHost, "agentName">;
  /** The configured store, and the configuration every record of the completion is written under. */
  readonly source: BoardStoreSource;
  /** What the completion of a milestone reads and writes of the topics. */
  readonly topics: BoardTopicCompletion;
  /** The store handle for the milestone and the board's records; the store of `source` when absent. */
  readonly store?: StoreHandle;
}

export type CompleteItemAnswer =
  | "done"
  | "already-done"
  | "looks-done"
  /** Done, and its `board-done` grounds could not be recorded (finding 5 of the WP3 and WP5 review). */
  | { readonly done: true; readonly groundsNotRecorded: string }
  | { readonly refused: string; readonly message?: string };

/** The start of `groundsNotRecorded`: the completion is done, its grounds are not on the board. */
export const GROUNDS_NOT_RECORDED =
  "the completion is done; its grounds could not be recorded on the board";

function text(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed === "" ? undefined : trimmed;
}

/** Whether the store of the completion is the one its source names. */
function isConfiguredStore({ store, source }: CompleteItemOptions): boolean {
  if (store === undefined) return true;
  const configured = configuredBoardStore(source);
  return configured !== null && resolve(configured.root) === resolve(store.root);
}

/** A 2.0.5 refusal of a lane writer as the answer, or `null` for any other error. */
function laneRefusal(err: unknown): CompleteItemAnswer | null {
  if (err instanceof LaneEntryChangedError) {
    return { refused: REFUSAL_ENTRY_CHANGED, message: err.message };
  }
  if (err instanceof LaneWriteNotAppliedError) {
    return { refused: REFUSAL_NOT_APPLIED, message: err.message };
  }
  return null;
}

/**
 * The `board-done` grounds of a completion that succeeded (design D5.5):
 * `null` when written, else the line that names why they were not. A
 * refusal or a throw of the writer leaves the completion done; a missing
 * operation of the caller is thrown on.
 */
function writeGrounds(
  vault: string | null,
  identity: string,
  options: CompleteItemOptions,
  agent: string,
): string | null {
  const evidence = text(options.evidence);
  const relay = text(options.relay);
  const write: BoardWrite = {
    kind: BOARD_DONE_KIND,
    body: {
      identity,
      actor: options.actor === "human" ? "human" : `agent:${agent}`,
      ...(evidence !== undefined ? { evidence } : {}),
      ...(relay !== undefined ? { relay } : {}),
      seen: {},
    },
  };
  try {
    const written = writeBoardRecords(vault, [write], {
      channel: options.actor === "human" ? "cli" : "mcp",
      agent,
      source: options.source,
      ...(options.store !== undefined ? { store: options.store } : {}),
    });
    if ("written" in written) return null;
    return `${GROUNDS_NOT_RECORDED} (${written.refused}: ${written.message})`;
  } catch (err) {
    // A function the caller did not hand over is no grounds lost: it is refused by name.
    if (err instanceof MissingOperationError) throw err;
    return `${GROUNDS_NOT_RECORDED} (${err instanceof Error ? err.message : String(err)})`;
  }
}

/** `answer`, with the grounds of a completion that is done written after it. */
function withGrounds(
  answer: CompleteItemAnswer,
  vault: string | null,
  identity: string,
  options: CompleteItemOptions,
  agent: string,
): CompleteItemAnswer {
  if (answer !== "done") return answer;
  const lost = writeGrounds(vault, identity, options, agent);
  return lost === null ? "done" : { done: true, groundsNotRecorded: lost };
}

function completePledge(
  vault: string | null,
  slug: string,
  configPath: string | undefined,
): CompleteItemAnswer {
  try {
    fulfillPledge(laneVaultRoot(vault), { slug, ...configPathOption(configPath) });
  } catch (err) {
    if (err instanceof PledgeAlreadyFulfilledError) return "already-done";
    const refusal = laneRefusal(err);
    if (refusal !== null) return refusal;
    if (err instanceof PledgeError)
      return { refused: REFUSAL_UNKNOWN_TARGET, message: err.message };
    throw err;
  }
  return "done";
}

function completeOccurrence(
  vault: string | null,
  slug: string,
  occurrence: string,
  configPath: string | undefined,
): CompleteItemAnswer {
  try {
    completeObligation(laneVaultRoot(vault), {
      slug,
      occurrence,
      ...configPathOption(configPath),
    });
  } catch (err) {
    if (err instanceof ObligationOccurrenceDone) return "already-done";
    const refusal = laneRefusal(err);
    if (refusal !== null) return refusal;
    if (err instanceof ObligationError) {
      return { refused: REFUSAL_UNKNOWN_TARGET, message: err.message };
    }
    throw err;
  }
  return "done";
}

function completeMilestone(
  vault: string | null,
  owner: string,
  item: string,
  options: CompleteItemOptions,
  agent: string,
): CompleteItemAnswer {
  const { readTopics, readTopicsOf, topicBodyRejection, topicsUnreadable, writeTopicEvents } =
    options.topics;
  const read =
    options.store === undefined
      ? readTopics(options.source.configPath)
      : readTopicsOf(options.store);
  const home = read.fold.canonical(owner);
  const topic = home === null ? undefined : read.fold.topics.get(home);
  const found = topic?.items.find(
    (i) => i.id === item && i.owner === owner && i.kind === "milestone",
  );
  if (found?.done !== undefined) return "already-done";
  // A milestone a partial read lacks is not known to be absent, and the
  // privacy of one it holds cannot be judged.
  if (read.unreadable.length > 0) {
    return {
      refused: REFUSAL_STORE_INCOMPLETE,
      message: topicsUnreadable(read.unreadable).message,
    };
  }
  if (found === undefined) return { refused: REFUSAL_UNKNOWN_TARGET };
  const authority: Authority = options.actor === "human" ? "human" : "agent";
  const evidence = text(options.evidence);
  const body = { milestone: item, ...(evidence !== undefined ? { evidence } : {}) };
  const stamped = { vault, ...configPathOption(options.source.configPath) };
  // `topic` is where the owner resolves to: a private one keeps the evidence,
  // also when its merge is undone before the topic writer reads again.
  const isPrivate =
    read.fold.topics.get(owner)?.private === true || topic?.private === true || found.private;
  if (isConfiguredStore(options)) {
    writeTopicEvents([{ kind: TOPIC_MILESTONE_DONE_KIND, topic: owner, authority, body, agent }], {
      ...stamped,
      ...(isPrivate ? { private: true } : {}),
    });
  } else {
    // The topic writer writes to the configured store only: on another
    // handle the same record goes through the same append, private when
    // the topic or the item is.
    const store = options.store!;
    const full = { ...body, [AUTHORITY_FIELD]: authority };
    const rejected = topicBodyRejection(TOPIC_MILESTONE_DONE_KIND, owner, full);
    if (rejected !== null) return { refused: REFUSAL_UNKNOWN_TARGET, message: rejected };
    assertStoreNativeWrite(stamped);
    assertStoreIdentityForWrite(store.root, store.storeId, store.device);
    appendStoreRecords(
      store,
      [
        {
          stream: TOPIC_STREAM,
          kind: TOPIC_MILESTONE_DONE_KIND,
          topic: owner,
          agent,
          body: full,
          private: isPrivate,
        },
      ],
      stamped,
    );
  }
  const after =
    options.store === undefined
      ? readTopics(options.source.configPath)
      : readTopicsOf(options.store);
  const now = after.fold.topics.get(after.fold.canonical(owner) ?? owner);
  const done = now?.items.find((i) => i.id === item && i.owner === owner)?.done !== undefined;
  return done ? "done" : "looks-done";
}

function completeCard(
  vault: string | null,
  identity: string,
  store: StoreHandle,
  options: CompleteItemOptions,
  agent: string,
): CompleteItemAnswer {
  const read = readBoardRecords(store);
  const fold = foldBoard(read.placed, {
    foldTopics: options.source.foldTopics,
    inboxExpiryDays: read.inboxExpiryDays,
    device: store.device,
  });
  const id = fold.aliases.get(identity) ?? identity;
  const card = [...fold.cards.values()].find((c) => c.id === id || c.identity === identity);
  if (card === undefined) {
    // A card the fold lacks while it is not whole is not known to be absent (D29).
    const unread = boardShardsUnread(read.unreadable);
    if (unread.length > 0) {
      return {
        refused: REFUSAL_STORE_INCOMPLETE,
        message: `this device's board is not read in full (${unread.join(", ")})`,
      };
    }
    return { refused: REFUSAL_UNKNOWN_TARGET };
  }
  if (card.state === COLUMN_DONE) return "already-done";
  const applied = new Set(
    (fold.history.get(card.id) ?? []).filter((e) => e.outcome === "applied").map((e) => e.record),
  );
  const heads = groupHeads(
    read.placed.map((p) => p.record).filter((record) => applied.has(record.id)),
    GROUP_LIFECYCLE,
  );
  const evidence = text(options.evidence);
  const relay = text(options.relay);
  const channel = options.actor === "human" ? "cli" : "mcp";
  const writeOptions = {
    channel,
    agent,
    source: options.source,
    ...(options.store !== undefined ? { store: options.store } : {}),
  } as const;
  const closed = writeBoardRecords(
    vault,
    [
      {
        kind: CARD_CLOSE_KIND,
        body: {
          card: card.id,
          reason: COLUMN_DONE,
          ...(evidence !== undefined ? { evidence } : {}),
          ...(relay !== undefined ? { relay } : {}),
          seen: { [GROUP_LIFECYCLE]: heads },
        },
      },
    ],
    writeOptions,
  );
  if ("written" in closed) return "done";
  if (closed.refused !== REFUSAL_LOOKS_DONE) {
    return { refused: closed.refused, message: closed.message };
  }
  const proposed = writeBoardRecords(
    vault,
    [
      {
        kind: CARD_PROPOSAL_KIND,
        body: {
          card: card.id,
          proposal: PROPOSAL_LOOKS_DONE,
          seen: { [GROUP_LIFECYCLE]: heads },
        },
      },
    ],
    writeOptions,
  );
  return "written" in proposed
    ? "looks-done"
    : { refused: proposed.refused, message: proposed.message };
}

/** The parts of a projected identity, or `null` for a card's. */
function projectedOf(
  identity: string,
):
  | { readonly kind: "pledge"; readonly slug: string }
  | { readonly kind: "obligation"; readonly slug: string; readonly occurrence: string }
  | { readonly kind: "milestone"; readonly owner: string; readonly item: string }
  | null {
  if (identity.startsWith("pledge:")) return { kind: "pledge", slug: identity.slice(7) };
  if (identity.startsWith("obligation:")) {
    const rest = identity.slice(11);
    const at = rest.lastIndexOf("@");
    return { kind: "obligation", slug: rest.slice(0, at), occurrence: rest.slice(at + 1) };
  }
  if (identity.startsWith("milestone:")) {
    const rest = identity.slice(10);
    const slash = rest.indexOf("/");
    return { kind: "milestone", owner: rest.slice(0, slash), item: rest.slice(slash + 1) };
  }
  return null;
}

/**
 * Complete the board item `identity` through its own record, once (see the
 * module docblock). `vault` may be `null`.
 */
export function completeItem(
  vault: string | null,
  identity: string,
  options: CompleteItemOptions,
): CompleteItemAnswer {
  const host = requireBoardHost(options.boardHost, "completeItem", ["agentName"]);
  const source = requireBoardStoreSource(options.source, "completeItem", ["look", "openWriter"]);
  requirePolicyOperations(options.topics, BOARD_TOPIC_COMPLETION, "completeItem");
  if (privateWithheld()) return { refused: REFUSAL_LOCAL_ONLY };
  const store = options.store ?? configuredBoardStore(source);
  if (store === null || !boardHeld(store)) return { refused: REFUSAL_NEEDS_PRIVATE };
  const agent = text(options.agent) ?? host.agentName(source.configPath);
  const projected = projectedOf(identity);
  if (projected === null) return completeCard(vault, identity, store, options, agent);
  if (projected.kind === "milestone") {
    if (projected.owner === "" || projected.item === "") return { refused: REFUSAL_UNKNOWN_TARGET };
    const answer = completeMilestone(vault, projected.owner, projected.item, options, agent);
    return withGrounds(answer, vault, identity, options, agent);
  }
  if (!isConfiguredStore(options)) return { refused: REFUSAL_NO_CONFIGURED_STORE };
  if (
    options.actor === "agent" &&
    text(options.evidence) === undefined &&
    text(options.relay) === undefined
  ) {
    return { refused: REFUSAL_NEEDS_EVIDENCE };
  }
  const answer =
    projected.kind === "pledge"
      ? completePledge(vault, projected.slug, source.configPath)
      : completeOccurrence(vault, projected.slug, projected.occurrence, source.configPath);
  return withGrounds(answer, vault, identity, options, agent);
}
