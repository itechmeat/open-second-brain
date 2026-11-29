/**
 * What a capture finds already on the board (change task-board, WP9;
 * design D6.4, D26 `capture-match.ts`; closing review part 2 finding 3):
 * the projected-item match and its receipt, the equivalence and the Inbox
 * acceptance, and the steps a retry key already holds. Pure decisions over
 * this device's fold and the caller's projection; the writes they plan
 * are made by `capture.ts`, through `writeBoardRecords` only.
 *
 *  - **Retry identity** (D6.4.1). {@link heldCapture} looks the capture's
 *    retry key up in `BoardFold.retries`, on any record the key wrote (a
 *    create, an evidence record, an acceptance or a receipt): a key that
 *    names a projected identity answers `on-board` with it, whatever the
 *    item's state is now; a key that names a card answers `duplicate` with
 *    the card's current state, except a `request` whose evidence step is
 *    held and whose acceptance is not while the card still waits in Inbox,
 *    which completes the acceptance. A card that left the Inbox is never
 *    accepted by a retry (D29.7). A capture with no session whose key
 *    names a closed card (Done or a history state other than deferred) is
 *    held by the key's successor instead ({@link liveRetryKey}): a recurring
 *    piece of work makes a new card, and that card's resend is a duplicate.
 *  - **Projected items** (D6.4.3). {@link projectedMatch}: a capture whose
 *    normalised title equals an open pledge, obligation occurrence or
 *    milestone the caller's board shows, whatever the capture's project,
 *    or whose `ref` names one, writes no card (a title that normalises
 *    to nothing is compared trimmed, {@link captureTitleKey}); its answer is recorded as a
 *    `board-receipt` holding the identity and no text of the item.
 *  - **Equivalence** (D6.4.2). {@link equivalentCard}: an open card of the
 *    same normalised title, project key (two without a project are equal)
 *    and debtor takes the capture's evidence; a `request` that matches an
 *    Inbox candidate also accepts it, as a second step with its own
 *    `retry` value. Two debtors never share a card.
 */

import { createHash } from "node:crypto";

import type { LocalRead } from "./action-writes.ts";
import {
  CLOSE_REASONS,
  COLUMN_DONE,
  COLUMN_INBOX,
  parseRetryValue,
  STATE_EXPIRED,
  type CaptureStep,
} from "./constants.ts";
import type { BoardCard, BoardFold } from "./fold-types.ts";
import { normaliseTitle } from "./normalise.ts";
import { sameProject } from "./project.ts";
import type { BoardItem } from "./projection.ts";
import { isProjectedIdentity, shortCardId } from "./records.ts";

/**
 * The title a capture is matched by: its normalised form, or, for a title
 * that normalises to nothing (`!!!`), the title trimmed, so two such
 * titles are two items and one of them twice is one (lead ruling 2 on the
 * review of WP9, as the intake's `recordedOn` compares them).
 */
export function captureTitleKey(
  title: string,
): { readonly normal: string } | { readonly raw: string } {
  const normal = normaliseTitle(title);
  return normal === "" ? { raw: title.trim() } : { normal };
}

/** Whether two titles are one by {@link captureTitleKey}. */
export function sameCaptureTitle(a: string, b: string): boolean {
  const x = captureTitleKey(a);
  const y = captureTitleKey(b);
  return "normal" in x ? "normal" in y && x.normal === y.normal : "raw" in y && x.raw === y.raw;
}

/** What a held retry key answers (D6.4.1, D6.4.3). */
export type HeldCapture =
  /** The key names a projected item: `on-board` with it, nothing written. */
  | { readonly kind: "on-board"; readonly identity: string }
  /** The key names a card whose steps are all held, or that left the Inbox: `duplicate`. */
  | { readonly kind: "duplicate"; readonly card: BoardCard | null; readonly id: string }
  /** A request whose evidence is held and whose acceptance is not, its card still in Inbox. */
  | { readonly kind: "accept"; readonly card: BoardCard };

/** The steps of `key` whose records the fold applied to the card `card`. */
export function heldSteps(local: LocalRead, key: string, card: string): Set<CaptureStep> {
  const applied = new Set(
    (local.fold.history.get(card) ?? [])
      .filter((entry) => entry.outcome === "applied")
      .map((entry) => entry.record),
  );
  const steps = new Set<CaptureStep>();
  for (const record of local.records.values()) {
    const retry = parseRetryValue(record.body["retry"]);
    if (retry !== null && retry.key === key && applied.has(record.id)) steps.add(retry.step);
  }
  return steps;
}

/** The states a card has left the board for: Done and every history state but deferred. */
const CLOSED_STATES: ReadonlySet<string> = new Set<string>([...CLOSE_REASONS, STATE_EXPIRED]);

/** The successor of the retry key `key` past its closed card `card`. */
export function successorRetryKey(key: string, card: string): string {
  const digest = createHash("sha256")
    .update(JSON.stringify([key, card]))
    .digest("hex");
  return `capture-${digest.slice(0, 40)}`;
}

/**
 * The retry key a capture is held by (D6.4.1). A capture with a session
 * keeps `key`: the same key is the same session's resend, a duplicate
 * whatever its card's state. A capture with no session cannot tell a
 * resend from a new request, so while `key` names a closed card it moves
 * to the successor of `key` past that card, and on along the chain: the
 * first key that names no card, or an open one, is the capture's. A new
 * card is created under that successor, so its own resend finds it there.
 */
export function liveRetryKey(local: LocalRead, key: string, session: string | null): string {
  if (session !== null) return key;
  let current = key;
  for (;;) {
    const held = local.fold.retries.get(current);
    if (held === undefined || isProjectedIdentity(held)) return current;
    const card = local.fold.cards.get(local.fold.aliases.get(held) ?? held);
    if (card === undefined || !CLOSED_STATES.has(card.state)) return current;
    current = successorRetryKey(current, card.id);
  }
}

/** What the fold holds for the retry key `key`, or `null` when no record holds it. */
export function heldCapture(local: LocalRead, key: string, request: boolean): HeldCapture | null {
  const held = local.fold.retries.get(key);
  if (held === undefined) return null;
  if (isProjectedIdentity(held)) return { kind: "on-board", identity: held };
  const id = local.fold.aliases.get(held) ?? held;
  const card = local.fold.cards.get(id) ?? null;
  if (card === null || !request || card.state !== COLUMN_INBOX) {
    return { kind: "duplicate", card, id };
  }
  const steps = heldSteps(local, key, id);
  return steps.has("evidence") && !steps.has("accept") && !steps.has("create")
    ? { kind: "accept", card }
    : { kind: "duplicate", card, id };
}

/** Whether `item` is an open projected item: a pledge, an obligation occurrence or a milestone not done. */
const openProjected = (item: BoardItem): boolean =>
  item.kind !== "card" && item.column !== COLUMN_DONE;

/**
 * The projected item a capture restates (D6.4.3): the item `ref` names
 * when it is on the caller's board, else the first open item whose
 * normalised title equals the capture's; `null` when none. A `ref` the
 * board does not show answers `{ unknown: ref }`.
 */
export function projectedMatch(
  items: ReadonlyArray<BoardItem>,
  title: string,
  ref: string | undefined,
): { readonly identity: string } | { readonly unknown: string } | null {
  if (ref !== undefined) {
    const named = items.find((item) => item.kind !== "card" && item.identity === ref);
    return named === undefined ? { unknown: ref } : { identity: named.identity };
  }
  const found = items.find((item) => openProjected(item) && sameCaptureTitle(item.title, title));
  return found === undefined ? null : { identity: found.identity };
}

/** Whether `card` is open: on the board in a column other than Done, and not merged away. */
const isOpenCard = (card: BoardCard): boolean =>
  card.column !== null && card.column !== COLUMN_DONE && card.into === null;

/**
 * The open card a capture is equivalent to (D6.4.2): the same title
 * ({@link sameCaptureTitle}: normalised, or trimmed for a title that
 * normalises to nothing), project key and debtor; the first in fold order,
 * else `null`.
 */
export function equivalentCard(
  fold: BoardFold,
  title: string,
  project: string | null,
  debtor: string,
): BoardCard | null {
  for (const card of fold.cards.values()) {
    if (!isOpenCard(card) || card.debtor !== debtor) continue;
    if (!sameProject(card.project, project)) continue;
    if (sameCaptureTitle(card.title, title)) return card;
  }
  return null;
}

/** A card's short identity, or `null`. */
export const identityOf = (card: BoardCard | null, id: string | null = null): string | null =>
  card !== null ? card.identity : id === null ? null : shortCardId(id);
