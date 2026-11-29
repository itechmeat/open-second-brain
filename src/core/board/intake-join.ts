/**
 * Where the intake's candidates land, and when the corroboration rule
 * promotes a card (change task-board, WP8 8.2b; design D7.1, D7.2, D7.3,
 * D29 I2; the review of WP8). Pure functions over this device's board
 * fold: nothing here reads a file or writes a record.
 *
 *  - **Echo.** A candidate whose normalised title equals a closed card's
 *    and that holds no quote of the user's own turn is an echo of that card
 *    ({@link echoedClosedCard}); the user asking again is a new candidate.
 *    Under a model's authority only a checked quote of the user's turn
 *    exempts it; an agent's or a person's capture keeps the rule it had,
 *    where a relayed user quote exempts it too (design D7.2 names no other).
 *    A title that normalises to nothing is never an echo.
 *  - **Same capture** ({@link placeCandidates}). A candidate whose retry
 *    key the fold holds was recorded by an earlier run of the same apply:
 *    nothing is written for it. A candidate joins an open card of its own
 *    debtor when exactly that card holds a quote of the same session and
 *    turn whose span overlaps the candidate's (each quote located in the
 *    turn with the pledge intake's normalisation, a relayed quote too) and
 *    no other candidate of the same answer overlaps that quote. Any other
 *    overlap is ambiguous and leaves the candidate separate.
 *  - **One answer** (lead ruling 3 on the review of the WP8 fixes). The
 *    candidates of one answer are compared among themselves first: two of
 *    one debtor with a quote of the same session and turn whose spans
 *    overlap, or of the same words, are one card: the first is placed, a
 *    later one joins its card with the entries it adds, or is recorded
 *    there when it adds none ({@link placeCandidates}, kind `with`). A
 *    later candidate follows only a lead it overlaps itself, never a
 *    candidate that follows another (lead ruling 2 on the review of WP10),
 *    and a candidate placed on a card of another title is marked
 *    `titleDiffers` ({@link settlePlacements}).
 *  - **Already recorded** (review of WP8, finding 6). A join writes only
 *    the entries the card does not hold yet (the same session, turn, role
 *    and span; a relayed quote is held by an entry of the same words, and
 *    a checked one is not held by a relayed one, lead ruling 5), so a rerun with
 *    any retry key adds nothing; and a candidate whose every entry a card
 *    of its title, project and debtor already holds is recorded on that
 *    card, not created again, so a candidate an ambiguous overlap keeps
 *    separate creates no second card on a rerun. By the fold alone: no
 *    record field is added.
 *  - **Exact repeat.** With no overlap, a candidate joins the one Inbox
 *    card of its normalised title, project and debtor whose quotes all come
 *    from sessions other than the candidate's own (lead ruling on the
 *    report of WP11: sessions, not lineage roots). A card of another
 *    debtor, an accepted card, two such cards, a card holding a quote of the
 *    candidate's own session or a quote of no session, or a source of no
 *    session leaves it separate, and so does a title that normalises to
 *    nothing (review of WP8, finding 9). A card the fold lacks (a shard not
 *    read whole) leaves it separate too. The join never promotes: only the
 *    corroboration below does.
 *  - **Corroboration** ({@link corroboratingRecords}). A record counts by
 *    its entries (`corroboratingRoots`, the fold's own rule): the first
 *    record of the card holding a checked, not generated quote of the
 *    user's own turn of a known root, and the first later one holding such
 *    a quote of another root, are the references of the rule's move to To
 *    do. The fold checks the same condition again.
 */

import { CARD_CREATE_KIND, CARD_EVIDENCE_KIND, COLUMN_INBOX, retryValue } from "./constants.ts";
import type { BoardCard, BoardFold, BoardHistoryEntry } from "./fold-types.ts";
import { normaliseTitle } from "./normalise.ts";
import { corroboratingRoots, rootsDiffer } from "./permissions.ts";
import { sameProject } from "./project.ts";
import { locateQuote, type QuoteLocation, type SourceTurn } from "./provenance.ts";
import { newCardId, type BoardEvidenceEntry } from "./records.ts";
import type { BoardWrite } from "./write.ts";

/** One verified candidate, as the intake hands it here. */
export interface JoinCandidate {
  readonly title: string;
  readonly debtor: string;
  /** Its project key; `null` for none. */
  readonly project: string | null;
  /** The capture's retry key, when it has one. */
  readonly retry: string | undefined;
  readonly evidence: ReadonlyArray<BoardEvidenceEntry>;
}

/** Where a candidate lands. */
export type Placement =
  /** A new Inbox card. */
  | { readonly kind: "new" }
  /** Evidence on an existing card: the entries it does not hold yet. */
  | {
      readonly kind: "join";
      readonly card: BoardCard;
      readonly evidence: ReadonlyArray<BoardEvidenceEntry>;
    }
  /** Recorded on this card already (an earlier run, or the same quotes): nothing to write. */
  | { readonly kind: "recorded"; readonly card: string }
  /**
   * On the card the earlier candidate `lead` of the same answer creates:
   * the entries it adds, none when it is recorded there (lead ruling 3 on
   * the review of the WP8 fixes).
   */
  | {
      readonly kind: "with";
      readonly lead: number;
      readonly evidence: ReadonlyArray<BoardEvidenceEntry>;
    };

/** What the candidates of one intake come from. */
export interface JoinSource {
  /** The session; `null` for a note. */
  readonly session: string | null;
  /** The session's turns by index; `null` when they could not be read. */
  readonly turns: ReadonlyMap<number, SourceTurn> | null;
}

/** Whether `card` is closed: in history by a close (done, cancelled, dismissed, superseded, merged). */
export function isClosedCard(card: BoardCard): boolean {
  return card.column === null && card.closeReason !== null;
}

/** What exempts a candidate from the echo rule: a checked user quote (a model's intake), or any. */
export interface EchoRule {
  readonly checkedUserOnly: boolean;
}

/** The closed card whose normalised title a candidate with no user quote repeats, else `null`. */
export function echoedClosedCard(
  fold: BoardFold,
  candidate: JoinCandidate,
  rule: EchoRule,
): BoardCard | null {
  const exempt = candidate.evidence.some(
    (entry) =>
      entry.role === "user" &&
      (!rule.checkedUserOnly || (entry.checked === true && entry.generated === false)),
  );
  if (exempt) return null;
  const title = normaliseTitle(candidate.title);
  if (title === "") return null;
  for (const card of fold.cards.values()) {
    if (isClosedCard(card) && normaliseTitle(card.title) === title) return card;
  }
  return null;
}

const overlaps = (a: QuoteLocation, b: QuoteLocation): boolean =>
  a.start < b.end && b.start < a.end;

/**
 * The quote locations of `card` in the turns of `source`: `${record}#${n}`
 * to its span and turn. A relayed quote names no turn (a live capture
 * cannot read the session): it is located in the turn of its role that
 * holds it, when exactly one does (WP14 14.1d, design D7.1 "a card's
 * relayed quote is located the same way"); held by none or several, it
 * has no location.
 */
function cardQuotesIn(
  card: BoardCard,
  source: JoinSource,
): Map<string, { readonly turn: number; readonly span: QuoteLocation }> {
  const out = new Map<string, { turn: number; span: QuoteLocation }>();
  if (source.session === null || source.turns === null) return out;
  for (const [n, item] of card.evidence.entries()) {
    const entry = item.entry;
    if (entry.session !== source.session) continue;
    const located = entry.turn === null ? relayedIn(entry, source.turns) : null;
    if (located !== null) {
      out.set(`${item.record}#${n}`, located);
      continue;
    }
    if (entry.turn === null) continue;
    const turn = source.turns.get(entry.turn);
    if (turn === undefined) continue;
    const span = locateQuote(entry.quote, turn.text);
    if (span !== null) out.set(`${item.record}#${n}`, { turn: entry.turn, span });
  }
  return out;
}

/** The one turn of its role among `turns` that holds the relayed quote `entry`, with its span; else `null`. */
function relayedIn(
  entry: { readonly quote: string; readonly role: string },
  turns: ReadonlyMap<number, SourceTurn>,
): { readonly turn: number; readonly span: QuoteLocation } | null {
  const found: Array<{ turn: number; span: QuoteLocation }> = [];
  for (const turn of turns.values()) {
    if (turn.role !== entry.role) continue;
    const span = locateQuote(entry.quote, turn.text);
    if (span !== null) found.push({ turn: turn.index, span });
  }
  return found.length === 1 ? found[0]! : null;
}

/** The card quotes `candidate` overlaps, by card id. */
function overlapsOf(
  candidate: JoinCandidate,
  cards: ReadonlyArray<{ card: BoardCard; quotes: ReturnType<typeof cardQuotesIn> }>,
  session: string | null,
): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const { card, quotes } of cards) {
    if (card.debtor !== candidate.debtor) continue;
    for (const [key, located] of quotes) {
      const hit = candidate.evidence.some(
        (entry) =>
          entry.session === session &&
          entry.turn === located.turn &&
          entry.span !== null &&
          overlaps(entry.span, located.span),
      );
      if (!hit) continue;
      const keys = out.get(card.id) ?? new Set<string>();
      keys.add(key);
      out.set(card.id, keys);
    }
  }
  return out;
}

/** The one Inbox card `candidate` repeats from another session, else `null` (design D7.1). */
function exactRepeat(
  fold: BoardFold,
  candidate: JoinCandidate,
  session: string | null,
): BoardCard | null {
  if (session === null) return null;
  const title = normaliseTitle(candidate.title);
  if (title === "") return null;
  const found = [...fold.cards.values()].filter(
    (card) =>
      card.column === COLUMN_INBOX &&
      card.debtor === candidate.debtor &&
      sameProject(card.project, candidate.project) &&
      normaliseTitle(card.title) === title &&
      card.evidence.length > 0 &&
      card.evidence.every((item) => {
        const other = item.entry.session;
        return other !== null && other !== session;
      }),
  );
  return found.length === 1 ? found[0]! : null;
}

/**
 * Whether `incoming` is a quote `held` already records: the same session,
 * turn and role, and the same span. A relayed `incoming` (no span) is held
 * by any entry of the same words, so it is not written beside the checked
 * one; a checked `incoming` is not held by a relayed one, since it adds the
 * check (lead ruling 5 on the review of the WP8 fixes). Without a session
 * (a note) the words tell quotes apart too.
 */
function sameEntry(held: BoardEvidenceEntry, incoming: BoardEvidenceEntry): boolean {
  if (held.session !== incoming.session || held.turn !== incoming.turn) return false;
  if (held.role !== incoming.role) return false;
  if (incoming.span === null) return held.quote === incoming.quote;
  if (held.span === null) return false;
  if (held.span.start !== incoming.span.start || held.span.end !== incoming.span.end) return false;
  return held.session !== null || held.quote === incoming.quote;
}

/** Whether `entries` already hold `entry`. */
const holdsIn = (entries: ReadonlyArray<BoardEvidenceEntry>, entry: BoardEvidenceEntry): boolean =>
  entries.some((held) => sameEntry(held, entry));

/** Whether `card` already holds `entry`. */
const holds = (card: BoardCard, entry: BoardEvidenceEntry): boolean =>
  holdsIn(
    card.evidence.map((item) => item.entry),
    entry,
  );

/**
 * Whether two candidates of one answer are one card (lead ruling 3 on the
 * review of the WP8 fixes): the same debtor, and a quote of each in the
 * same session and turn whose spans overlap, or the same words.
 */
function sameCandidate(a: JoinCandidate, b: JoinCandidate): boolean {
  if (a.debtor !== b.debtor) return false;
  return a.evidence.some((x) =>
    b.evidence.some(
      (y) =>
        x.session === y.session &&
        x.turn === y.turn &&
        (x.quote === y.quote || (x.span !== null && y.span !== null && overlaps(x.span, y.span))),
    ),
  );
}

/** A join of `candidate` to `card`: the entries the card lacks, or recorded when it holds them all. */
function joinTo(card: BoardCard, candidate: JoinCandidate): Placement {
  const fresh = candidate.evidence.filter((entry) => !holds(card, entry));
  return fresh.length === 0
    ? { kind: "recorded", card: card.id }
    : { kind: "join", card, evidence: fresh };
}

/** The card of the candidate's title, project and debtor that holds every one of its quotes, else `null`. */
function recordedOn(fold: BoardFold, candidate: JoinCandidate): BoardCard | null {
  const title = normaliseTitle(candidate.title);
  for (const card of fold.cards.values()) {
    // A card merged into another shows its quotes on the card it went into.
    if (card.into !== null) continue;
    if (card.debtor !== candidate.debtor || !sameProject(card.project, candidate.project)) continue;
    const sameTitle =
      title === "" ? card.title === candidate.title : normaliseTitle(card.title) === title;
    if (sameTitle && candidate.evidence.every((entry) => holds(card, entry))) return card;
  }
  return null;
}

/** Where each candidate lands, in the order given (see the module docblock). */
export function placeCandidates(
  fold: BoardFold,
  source: JoinSource,
  candidates: ReadonlyArray<JoinCandidate>,
): Placement[] {
  const open = [...fold.cards.values()]
    .filter((card) => card.column !== null)
    .map((card) => ({ card, quotes: cardQuotesIn(card, source) }))
    .filter(({ quotes }) => quotes.size > 0);
  const hits = candidates.map((candidate) => overlapsOf(candidate, open, source.session));
  // The candidates of this answer compared among themselves first: each
  // one's lead is the first earlier lead it is one card with itself, so the
  // grouping is not transitive (lead ruling 2 on the review of WP10).
  const leads = candidates.map((_, i) => i);
  for (const [i, candidate] of candidates.entries()) {
    const j = candidates.findIndex(
      (other, k) => k < i && leads[k] === k && sameCandidate(other, candidate),
    );
    if (j >= 0) leads[i] = j;
  }
  // Which groups of this answer overlap each card quote.
  const claims = new Map<string, Set<number>>();
  for (const [i, found] of hits.entries()) {
    for (const keys of found.values()) {
      for (const key of keys) claims.set(key, (claims.get(key) ?? new Set()).add(leads[i]!));
    }
  }
  const placements: Placement[] = [];
  // The entries each group's card holds or this answer gives it, by lead.
  const grouped = new Map<number, BoardEvidenceEntry[]>();
  for (const [i, candidate] of candidates.entries()) {
    const lead = leads[i]!;
    const placed =
      lead === i ? placeOne(i, candidate) : withLead(lead, placements[lead]!, candidate);
    placements.push(placed);
    const entries = grouped.get(lead) ?? [];
    if (lead === i && (placed.kind === "join" || placed.kind === "recorded")) {
      const card = fold.cards.get(placed.kind === "join" ? placed.card.id : placed.card);
      entries.push(...(card?.evidence.map((item) => item.entry) ?? []));
    }
    entries.push(...candidate.evidence);
    grouped.set(lead, entries);
  }
  return placements;

  function withLead(lead: number, base: Placement, candidate: JoinCandidate): Placement {
    const fresh = candidate.evidence.filter((entry) => !holdsIn(grouped.get(lead) ?? [], entry));
    if (base.kind === "new" || base.kind === "with") return { kind: "with", lead, evidence: fresh };
    const id = base.kind === "join" ? base.card.id : base.card;
    const card = fold.cards.get(id);
    return fresh.length === 0 || card === undefined
      ? { kind: "recorded", card: id }
      : { kind: "join", card, evidence: fresh };
  }

  function placeOne(i: number, candidate: JoinCandidate): Placement {
    const held = candidate.retry === undefined ? undefined : fold.retries.get(candidate.retry);
    if (held !== undefined) return { kind: "recorded", card: fold.aliases.get(held) ?? held };
    const found = hits[i]!;
    if (found.size === 1) {
      const [cardId, keys] = [...found.entries()][0]!;
      const card = fold.cards.get(cardId);
      if (card !== undefined && [...keys].every((key) => claims.get(key)?.size === 1)) {
        return joinTo(card, candidate);
      }
    }
    const recorded = recordedOn(fold, candidate);
    if (recorded !== null) return { kind: "recorded", card: recorded.id };
    // An overlap claimed by more than one card or group of candidates is ambiguous: separate.
    if (found.size > 0) return { kind: "new" };
    const repeat = exactRepeat(fold, candidate, source.session);
    return repeat === null ? { kind: "new" } : joinTo(repeat, candidate);
  }
}

/**
 * The two evidence records of `card` that corroborate it: the first record
 * that counts (by its entries, `corroboratingRoots`), and the first later
 * one that counts for another known root, in fold order; `null` when there
 * are no such two. Only the card's own records count (a merged card's
 * evidence is shown on it, but the fold judges the card's own).
 */
export function corroboratingRecords(card: BoardCard): readonly [string, string] | null {
  const byRecord = new Map<string, BoardEvidenceEntry[]>();
  for (const item of card.evidence) {
    if (item.card !== card.id) continue;
    const entries = byRecord.get(item.record) ?? [];
    entries.push(item.entry);
    byRecord.set(item.record, entries);
  }
  let first: { readonly record: string; readonly roots: ReadonlySet<string> } | null = null;
  for (const [record, entries] of byRecord) {
    const roots = corroboratingRoots(entries);
    if (roots.size === 0) continue;
    if (first === null) first = { record, roots };
    else if (rootsDiffer(first.roots, roots)) return [first.record, record];
  }
  return null;
}

/** A candidate placed before the write: the card it lands on, how, and its record's index in the batch. */
export interface PendingPlacement<T> {
  readonly item: T;
  readonly card: string;
  readonly how: "created" | "joined" | "recorded";
  /** The index of the record it wrote in the batch; `null` when it wrote none. */
  readonly write: number | null;
}

/**
 * What was done, read from `fold`, the fold after the write (lead rulings 2
 * and 4 on the review of the WP8 fixes): each placement whose record the
 * fold applied, or that wrote none, with the card's state; the others, whose
 * record was written and is not applied (stamped behind a later record),
 * with the fold's reason. `records` holds the ids the batch wrote, in order.
 */
export function settlePlacements<T extends { readonly title: string }>(
  fold: BoardFold,
  pending: ReadonlyArray<PendingPlacement<T>>,
  records: ReadonlyArray<string>,
): {
  readonly placed: Array<{
    item: T;
    identity: string;
    how: PendingPlacement<T>["how"];
    state: string | null;
    titleDiffers?: true;
  }>;
  readonly notApplied: Array<{ item: T; reason: string }>;
} {
  const outcomes = new Map<string, BoardHistoryEntry>();
  for (const entries of fold.history.values()) {
    for (const entry of entries) outcomes.set(entry.record, entry);
  }
  const placed: ReturnType<typeof settlePlacements<T>>["placed"] = [];
  const notApplied: Array<{ item: T; reason: string }> = [];
  for (const p of pending) {
    const entry = p.write === null ? null : outcomes.get(records[p.write] ?? "");
    if (entry !== null && entry?.outcome !== "applied") {
      notApplied.push({ item: p.item, reason: entry?.reason ?? "not-applied" });
      continue;
    }
    // A create the fold took as an alias answers the card it went into
    // (lead ruling 3 on the review of WP10); a card the fold lacks is not
    // applied, never named by an identity no card has.
    const card = fold.cards.get(fold.aliases.get(p.card) ?? p.card);
    if (card === undefined) {
      notApplied.push({ item: p.item, reason: "not-applied" });
      continue;
    }
    const differs = normaliseTitle(card.title) !== normaliseTitle(p.item.title);
    placed.push({
      item: p.item,
      identity: card.identity,
      how: p.how,
      state: card.state,
      ...(differs ? { titleDiffers: true as const } : {}),
    });
  }
  return { placed, notApplied };
}

/** The fields of an intake item its writes carry. */
export interface PlacedItem {
  readonly title: string;
  readonly debtor: string;
  readonly origin?: string;
  readonly due?: string;
  readonly project?: string;
  readonly projectVia?: string;
  readonly retry?: string;
}

/**
 * The writes of the placed candidates, in order: a create for a new card,
 * an evidence record for a join or for a later candidate of the same
 * answer that adds entries to its lead's card, nothing for one recorded;
 * with the card each landed on and its pending placement. `pointer` is the
 * source a create names.
 */
export function placementWrites<T extends PlacedItem>(
  kept: ReadonlyArray<{ readonly item: T; readonly evidence: ReadonlyArray<BoardEvidenceEntry> }>,
  placements: ReadonlyArray<Placement>,
  pointer: string,
): {
  readonly writes: BoardWrite[];
  readonly writeItems: T[];
  readonly landed: string[];
  readonly pending: Array<PendingPlacement<T>>;
} {
  const writes: BoardWrite[] = [];
  const writeItems: T[] = [];
  const landed: string[] = [];
  const pending: Array<PendingPlacement<T>> = [];
  for (const [i, { item, evidence: own }] of kept.entries()) {
    const place = placements[i]!;
    const card =
      place.kind === "recorded"
        ? place.card
        : place.kind === "join"
          ? place.card.id
          : place.kind === "with"
            ? landed[place.lead]!
            : newCardId(Date.now());
    landed.push(card);
    const evidence = place.kind === "join" || place.kind === "with" ? place.evidence : null;
    if (place.kind === "recorded" || evidence?.length === 0) {
      pending.push({ item, card, how: "recorded", write: null });
      continue;
    }
    const how = evidence === null ? "created" : "joined";
    pending.push({ item, card, how, write: writes.length });
    writeItems.push(item);
    const retry = (step: "create" | "evidence") =>
      item.retry !== undefined ? { retry: retryValue(item.retry, step) } : {};
    writes.push(
      evidence !== null
        ? { kind: CARD_EVIDENCE_KIND, body: { card, evidence, ...retry("evidence"), seen: {} } }
        : {
            kind: CARD_CREATE_KIND,
            body: {
              card,
              title: item.title,
              column: COLUMN_INBOX,
              origin: item.origin ?? "candidate",
              source: pointer,
              evidence: own,
              debtor: item.debtor,
              ...(item.due !== undefined ? { due: item.due } : {}),
              ...(item.project !== undefined
                ? { project: item.project, project_via: item.projectVia ?? "explicit" }
                : {}),
              ...retry("create"),
            },
          },
    );
  }
  return { writes, writeItems, landed, pending };
}
