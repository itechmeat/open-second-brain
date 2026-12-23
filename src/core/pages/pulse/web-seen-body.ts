/**
 * The body and the answers of the page's second write, `POST /seen`
 * (change pulse-notices, design D5; spec `pulse-web` "The seen route
 * takes only one item id and one change id", "The seen route has a rate
 * of its own", "The seen route ends one open notice", "The seen route
 * ends nothing but a notice the owner was shown", "The seen route refuses
 * when the store cannot take the mark").
 *
 * The body is one JSON object with exactly two keys: `item`, the
 * immutable id of the notice, and `seen`, the id of the newest change the
 * page showed for it, or `null` when it showed none. Both are record
 * identifiers of 26 characters. Nothing else is taken: no token of an
 * item, which can be renumbered and can name several items, and no list.
 *
 * The limits are the route's own, apart from those of `POST /order`: a
 * morning backlog of notices is cleared one mark at a time, so the rate
 * is sixty a minute where the order has ten.
 *
 * A leaf of the listener (`web-server.ts`): it knows nothing of the
 * store. The watch service gives the listener the writer.
 */

import { isUlid } from "../../store-engine/index.ts";

/** The largest body the seen route reads, in bytes: the largest valid one is under 400. */
export const PULSE_WEB_SEEN_MAX_BYTES = 1024;

/** The most marks one listener takes in {@link PULSE_WEB_SEEN_WINDOW_MS}. */
export const PULSE_WEB_SEEN_MAX_MARKS = 60;

/** The window of the seen route's rate, in milliseconds. */
export const PULSE_WEB_SEEN_WINDOW_MS = 60_000;

/** How long the body of one mark may take to arrive whole, in milliseconds. */
export const PULSE_WEB_SEEN_BODY_MS = 5000;

/** The most mark bodies one listener reads at once. */
export const PULSE_WEB_SEEN_READS_MAX = 2;

/** The seconds a mark refused for a busy board lock is told to wait. */
export const PULSE_WEB_SEEN_BUSY_RETRY_S = 1;

/** The owner's mark as the page sends it. */
export interface PulseWebSeenMark {
  /** The immutable id of the item. */
  readonly item: string;
  /** The id of the newest change the page showed for it; `null` when it showed none. */
  readonly seen: string | null;
}

/**
 * What a mark did, as the writer answers it: the notice was ended
 * (`seen`) or had been ended before (`ended`, nothing written); the
 * item's newest change is another one (`changed`); the item is no notice
 * (`not-notice`); no item has the id (`unknown`); the board could not be
 * read whole (`incomplete`); the configuration names another store than
 * the service's (`other-store`); the board's lock is busy (`busy`).
 * Nothing but `seen` writes a record.
 */
export type PulseWebSeenResult =
  | "seen"
  | "ended"
  | "changed"
  | "not-notice"
  | "unknown"
  | "incomplete"
  | "other-store"
  | "busy";

/** The writer of a mark. A throw is answered `503`. */
export type PulseWebSeenWriter = (
  mark: PulseWebSeenMark,
) => PulseWebSeenResult | Promise<PulseWebSeenResult>;

/** The mark of a body, or `null` when the body has another shape. */
export function seenMarkOf(text: string): PulseWebSeenMark | null {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
  const keys = Object.keys(body);
  if (keys.length !== 2 || !keys.includes("item") || !keys.includes("seen")) return null;
  const { item, seen } = body as Record<string, unknown>;
  if (!isUlid(item)) return null;
  if (seen !== null && !isUlid(seen)) return null;
  return { item, seen };
}

/** The answer of a refused mark: its status, its one fixed line and the wait it names. */
export interface PulseWebSeenRefusal {
  readonly status: number;
  /** A fixed line: it never holds board text, an id or a path. */
  readonly line: string;
  /** The seconds of `Retry-After`; absent for none. */
  readonly retryAfter?: number;
}

/** The fixed line of a writer that threw. */
export const PULSE_WEB_SEEN_FAILED: PulseWebSeenRefusal = Object.freeze({
  status: 503,
  line: "the mark could not be saved",
});

/** How a mark the writer answered is answered: `null` for `204` with no body. */
export function seenRefusalOf(result: PulseWebSeenResult): PulseWebSeenRefusal | null {
  switch (result) {
    case "seen":
    case "ended":
      return null;
    case "changed":
      return {
        status: 409,
        line: "the notice changed since the page showed it; it was not marked",
      };
    case "not-notice":
      return { status: 422, line: "the item is not a notice; nothing was marked" };
    case "unknown":
      return { status: 404, line: "no item of the board has this id" };
    case "incomplete":
      return {
        status: 503,
        line: "the board could not be read whole; the notice was not marked",
      };
    case "other-store":
      return {
        status: 503,
        line: "the service no longer serves the store its configuration names; the notice was not marked",
      };
    case "busy":
      return {
        status: 503,
        line: "the board is busy; the notice was not marked",
        retryAfter: PULSE_WEB_SEEN_BUSY_RETRY_S,
      };
    default:
      // A result this release does not know is no success.
      return PULSE_WEB_SEEN_FAILED;
  }
}
