/**
 * Inbox expiry (change task-board, WP8; design D7.4, D29 "Readers of a
 * fold", D26 `expireInbox`): an Inbox card with no record for
 * `board.inbox_expiry_days` goes to history as `expired`, by the rule.
 *
 * Below local reach it answers `local-only` before anything is read; on a
 * machine without the private partition `needs-private` after the held
 * check alone; a store that cannot be inspected throws its own error.
 *
 * The deterministic dream step calls it (WP12). It reads this device's
 * board once; while a `board` shard of this device is not read whole (a
 * card's later record may be in it), it writes nothing and names the
 * shards (deferred), and the first call after they read again decides.
 * A card is past the threshold when more than the setting's days lie
 * between its last record and `nowMs`, as the fold judges the record
 * (`permitExpire`), so a card at exactly the threshold stays. An accepted
 * card is never expired; an undo or an accept brings an expired card back.
 * Every expiry is one `card-expire` with `rule: expiry`, written through
 * `writeBoardRecords` on the channel `rule`; nothing is deleted.
 */

import { privateWithheld } from "../store/caller-reach.ts";
import { DAY_MS } from "../store/constants.ts";
import { readLocal, seenFor } from "./action-writes.ts";
import {
  CARD_EXPIRE_KIND,
  COLUMN_INBOX,
  GROUP_LIFECYCLE,
  REFUSAL_LOCAL_ONLY,
  REFUSAL_NEEDS_PRIVATE,
  RULE_EXPIRY,
  STATE_EXPIRED,
} from "./constants.ts";
import { requireBoardHost, type BoardHost } from "../paths/index.ts";
import {
  boardHeld,
  boardShardsUnread,
  boardStoreOf,
  boardTopicFoldOf,
  boardTargetOf,
  readBoardRecords,
  requireBoardStoreTarget,
  type BoardStoreTarget,
} from "./read.ts";
import { writeBoardRecords, type BoardWrite } from "./write.ts";

export type ExpireInboxOptions = BoardStoreTarget & {
  /** The host that names the agent of the records. */
  readonly boardHost: Pick<BoardHost, "agentName">;
};

export interface ExpireInboxAnswer {
  /** The short identities of the cards expired, in fold order. */
  readonly expired: ReadonlyArray<string>;
  /** The shards of this device's board not read whole: nothing was expired (deferred). */
  readonly deferred: ReadonlyArray<string>;
  /** `local-only`, `needs-private`, or the writer's reason; `null` when not refused. */
  readonly refused: string | null;
}

const answer = (
  expired: ReadonlyArray<string>,
  deferred: ReadonlyArray<string>,
  refused: string | null,
): ExpireInboxAnswer => ({ expired, deferred, refused });

/** Expire the Inbox cards past `board.inbox_expiry_days` at `nowMs` (see the module docblock). */
export function expireInbox(
  vault: string | null,
  nowMs: number,
  options: ExpireInboxOptions,
): ExpireInboxAnswer {
  const boardHost = requireBoardHost(options.boardHost, "expireInbox", ["agentName"]);
  requireBoardStoreTarget(options, "expireInbox", ["look", "openWriter"]);
  if (privateWithheld()) return answer([], [], REFUSAL_LOCAL_ONLY);
  // The held check before any board record or setting is read (L2); a store
  // that exists and cannot be inspected throws its own error, never the
  // needs-private answer (lead ruling on the review of WP2, finding 3).
  const store = boardStoreOf(options);
  const foldTopics = boardTopicFoldOf(options);
  if (store === null || !boardHeld(store)) return answer([], [], REFUSAL_NEEDS_PRIVATE);
  const read = readBoardRecords(store);
  const unread = boardShardsUnread(read.unreadable);
  if (unread.length > 0) return answer([], unread, null);
  const local = readLocal(store, foldTopics);
  // The fold of the second read may have met a shard the first read whole.
  if (local.incomplete.length > 0) return answer([], local.incomplete, null);
  const threshold = read.inboxExpiryDays * DAY_MS;
  const writes: BoardWrite[] = [];
  const expired: Array<{ readonly id: string; readonly identity: string }> = [];
  for (const card of local.fold.cards.values()) {
    if (card.state !== COLUMN_INBOX || nowMs - card.updatedMs <= threshold) continue;
    expired.push({ id: card.id, identity: card.identity });
    writes.push({
      kind: CARD_EXPIRE_KIND,
      body: { card: card.id, rule: RULE_EXPIRY, seen: seenFor(local, card, [GROUP_LIFECYCLE]) },
    });
  }
  if (writes.length === 0) return answer([], [], null);
  const written = writeBoardRecords(vault, writes, {
    ...boardTargetOf(options),
    channel: "rule",
    boardHost,
  });
  if ("refused" in written) return answer([], [], written.refused);
  // What was done is read from the fold after the write, never from the
  // list of records this call meant to write (lead ruling 2 on the review
  // of the WP8 fixes): a record the appender stamped behind a later one is
  // written and not applied, and its card is not named.
  const after = readLocal(store, foldTopics).fold;
  return answer(
    expired.filter(({ id }) => after.cards.get(id)?.state === STATE_EXPIRED).map((c) => c.identity),
    [],
    null,
  );
}
