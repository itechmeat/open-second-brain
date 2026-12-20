/**
 * The listener of the pulse board's live web page (design D13), on Bun's
 * HTTP server.
 *
 * Four reads, GET and HEAD only (HEAD answers the headers of GET with an
 * empty body), and two writes:
 *
 *  - `/`            the packaged page shell, `text/html; charset=utf-8`;
 *  - `/board.json`  the board document of a provider function, with the
 *                   revision of the counter this listener is given;
 *  - `/events`      the event stream: one `data: {"revision":<n>}` line at
 *                   once on every connection and one at every raise of the
 *                   counter, a `: keep-alive` comment every 15 seconds, no
 *                   board content ever; at most 32 streams are open at
 *                   once (the next is `503`), and a stream whose reader
 *                   does not take what was written is dropped, so a
 *                   stalled reader holds no more of the process;
 *  - `/health`      `{ product, protocol, version, instance, store, proof }`:
 *                   the product identifier, the protocol version, the
 *                   software version, this listener's instance id, the
 *                   store's opaque fingerprint and the proof answering a
 *                   challenge (design D13, "Proof"), which covers the port
 *                   the challenge was sent to; no board data and no
 *                   address of a file;
 *  - `POST /order`  the owner's order of the projects (change
 *                   pulse-project-order, design D3): a same-origin JSON
 *                   body `{ "order": [ids] }` no larger than the largest
 *                   valid order (64 ids of the longest form), at most ten
 *                   a minute, answered `204`;
 *  - `POST /seen`   the owner's mark of one notice as seen (change
 *                   pulse-notices, design D5): a same-origin JSON body
 *                   `{ "item": <id>, "seen": <change id or null> }` of at
 *                   most 1024 bytes (`web-seen-body.ts`), at most sixty a
 *                   minute, counted apart from the orders; `204` with no
 *                   body for a notice ended now or before, `409` when the
 *                   item's newest change is another one, `422` for an
 *                   item that is no notice, `404` for an unknown id, `503`
 *                   when the store cannot take the mark. Nothing else is
 *                   written through the page: no ask is answered or ended.
 *
 * Both writes pass the same checks in the same order (`web-write-gate.ts`
 * holds those of the body), each with slots and a rate of its own, and
 * the exemption a top-level navigation to the page has never reaches one.
 *
 * Beside them, the files that make the page an installable application
 * (`web-app.ts`), GET and HEAD only: `/manifest.webmanifest` and the icons
 * it names, and `/apple-touch-icon.png`. They pass every check the page
 * passes, before any validator is compared, with one exception: the
 * manifest is not served under the token's address prefix (`404`), so
 * an install from the manifest never takes an address that carries the
 * token as its start address, which Chrome on Android sends to its WebAPK
 * service. That keeps the token out of no other saved address: Safari's
 * "Add to Home Screen" needs no manifest, and Chromium's manual install
 * ("Install Page as App", a shortcut) falls back to the page's address
 * without one; both keep the address the page was opened at, as a
 * bookmark does (`docs/pulse-web.md`).
 * They are cached only by the browser and checked again on every use
 * (`private, no-cache` with an `ETag`, `304` when it matches), so a new
 * version is seen at once, and a shared cache stores none of them.
 *
 * With an access token every route is served under the prefix `/<token>`
 * as well, and the token in `Authorization: Bearer <token>` is accepted on
 * the unprefixed routes; `/health` alone needs no token, so that a second
 * start proves the first with a token set too. Before anything is served,
 * in this order: a method other than GET or HEAD is `405` with
 * `Allow: GET, HEAD` (on a write, any method but POST is `405` with
 * `Allow: POST`); with a token, a request with neither the prefix nor
 * the header is `401`, `/health` aside; a
 * `Host` that is neither the bound authority (the loopback names included
 * on a loopback bind and on a wildcard bind, which listens on loopback
 * too) nor a listed host name is `403`; a request that
 * `Sec-Fetch-Site` names as other than `same-origin` or `none`, or whose
 * `Origin` is not its own, is `403`, and a write needs an `Origin` that
 * is its own and a `Sec-Fetch-Site`, when sent, of `same-origin`. Any
 * other path is `404`. Every answer
 * carries the protective headers exactly; no `Access-Control-Allow-*`
 * header is ever sent.
 *
 * The access token and the host names can change while the listener
 * runs ({@link PulseWebListener.configure}): a request is judged by the
 * values of that moment, and every open stream is ended.
 *
 * The listener knows nothing of how the board is folded: the watch loop
 * gives it the provider and the counter.
 */

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { isPulseOrderId, PULSE_PROJECT_ORDER_MAX } from "../../store/fold-settings.ts";
import { OPEN_SECOND_BRAIN_VERSION } from "../../version.ts";
import { matchesEtag, type PulseWebApp } from "./web-app.ts";
import type { PulseWebBoardBody, PulseWebShell } from "./web-page.ts";
import {
  PULSE_WEB_SEEN_BODY_MS,
  PULSE_WEB_SEEN_FAILED,
  PULSE_WEB_SEEN_MAX_BYTES,
  PULSE_WEB_SEEN_MAX_MARKS,
  PULSE_WEB_SEEN_READS_MAX,
  PULSE_WEB_SEEN_WINDOW_MS,
  seenMarkOf,
  seenRefusalOf,
  type PulseWebSeenResult,
  type PulseWebSeenWriter,
} from "./web-seen-body.ts";
import { isLoopbackAddress, isWildcardAddress, pulseBrowserAddress } from "./web-settings.ts";
import {
  admitWriteBody,
  newPulseWebWriteGate,
  writeRefusalAnswer,
  type PulseWebWriteGate,
  type PulseWebWriteLimits,
} from "./web-write-gate.ts";

// The mark and the writer of the seen route, named here for the listener's importers.
export type { PulseWebSeenMark, PulseWebSeenResult, PulseWebSeenWriter } from "./web-seen-body.ts";

/** The product's name in `/health`. */
export const PULSE_WEB_PRODUCT = "open-second-brain";

/** The version of the `/health` document and of its proof rule. */
export const PULSE_WEB_PROTOCOL = 2;

/** The header of a challenge to `/health` (design D13, "Proof"). */
export const PULSE_WEB_CHALLENGE_HEADER = "X-Open-Second-Brain-Challenge";

/** The bytes of a challenge nonce. */
export const PULSE_WEB_NONCE_BYTES = 16;

/**
 * How long the listener keeps a connection that neither sends nor receives
 * anything, in seconds (the runtime's idle timeout, checked in ticks of
 * about four seconds).
 */
export const PULSE_WEB_IDLE_TIMEOUT_S = 60;

/**
 * How often the event streams write their keep-alive comment, in
 * milliseconds: the only bytes sent while nothing changes. As rare as is
 * safe: under the listener's own idle timeout and under the 60 seconds a
 * common reverse proxy allows an idle response (nginx's default read
 * timeout, a cloud load balancer's idle timeout), with a margin of more
 * than two of the runtime's ticks. One timer serves every open stream, and
 * it runs only while a stream is open.
 */
export const PULSE_WEB_KEEP_ALIVE_MS = 45_000;

/** The most event streams one listener holds open at once. */
export const PULSE_WEB_MAX_STREAMS = 32;

/**
 * The longest id of the order in a JSON body, in bytes: `old:` and a key
 * of 64 UTF-16 code units, each of its 68 characters sent as a six-byte
 * `\uXXXX` escape (the longest way JSON may write one, and it may write
 * any character that way), within its quotes.
 */
const ORDER_ID_MAX_BYTES = 2 + ("old:".length + 64) * 6;

/**
 * The largest body the order route reads, in bytes (design D3): the
 * largest valid order, {@link PULSE_PROJECT_ORDER_MAX} ids of the longest
 * form, in `{"order":[...]}` with a separator between them and room for
 * white space around them (closure review of change pulse-project-order,
 * finding 4).
 */
export const PULSE_WEB_ORDER_MAX_BYTES =
  '{"order":[]}'.length + PULSE_PROJECT_ORDER_MAX * (ORDER_ID_MAX_BYTES + 1) + 1024;

/** The most order writes one listener takes in {@link PULSE_WEB_ORDER_WINDOW_MS}. */
export const PULSE_WEB_ORDER_MAX_WRITES = 10;

/** The window of the order route's rate, in milliseconds. */
export const PULSE_WEB_ORDER_WINDOW_MS = 60_000;

/** How long the body of one order may take to arrive whole, in milliseconds. */
export const PULSE_WEB_ORDER_BODY_MS = 5000;

/** The most order bodies one listener reads at once. */
export const PULSE_WEB_ORDER_READS_MAX = 2;

/** The path of a write, bare or after one segment (the token prefix): its method rule needs no token. */
const WRITE_PATH_RE = /^\/(?:[^/]+\/)?(?:order|seen)$/;

/**
 * The writer of the order: the ids as sent (repeats dropped), the known
 * ones kept by the writer; `saved`, or `empty` when none named a project.
 * A throw is answered `503`.
 */
export type PulseWebOrderWriter = (
  ids: ReadonlyArray<string>,
) => PulseWebOrderResult | Promise<PulseWebOrderResult>;

/**
 * What a write of the order did: saved; no id named a project (nothing
 * written); the board could not be read whole, or the configuration names
 * another store now (both refused, nothing written).
 */
export type PulseWebOrderResult = "saved" | "empty" | "incomplete" | "other-store";

/** How long a close waits for answers in flight before it drops their connections. */
const CLOSE_GRACE_MS = 250;

/** The loopback names a request may carry on a loopback bind. */
const LOOPBACK_NAMES: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "::1"]);

/**
 * The service's revision counter (design D13, "Revision and live update"):
 * a whole number from 0 at the service's start, raised by the watch loop
 * on every snapshot rebuild that wrote a new snapshot. Not persisted.
 */
export class PulseWebRevision {
  #value = 0;
  readonly #listeners = new Set<(revision: number) => void>();

  /** The current revision. */
  get current(): number {
    return this.#value;
  }

  /** Raise the revision by one and tell every open stream; returns the new revision. */
  raise(): number {
    this.#value += 1;
    for (const listener of this.#listeners) listener(this.#value);
    return this.#value;
  }

  /** Hear every raise; returns the unsubscribe. */
  subscribe(listener: (revision: number) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
}

/** What the listener serves and how. */
export interface PulseWebServeOptions {
  /** The address to bind. */
  readonly bind: string;
  /** The port to bind; 0 lets the system choose. */
  readonly port: number;
  /** Host names a request may carry beside the bound authority. */
  readonly hosts: ReadonlyArray<string>;
  /** The access token, `null` for none. */
  readonly token: string | null;
  /** The store id: the proof covers it; `/health` names only its fingerprint. */
  readonly storeId: string;
  /** The device-local secret of the proof. */
  readonly secret: Uint8Array;
  /** The packaged page shell. */
  readonly shell: PulseWebShell;
  /** The board document of this machine's snapshot, without its revision. */
  readonly board: () => PulseWebBoardBody;
  /** The revision counter the watch loop raises. */
  readonly revision: PulseWebRevision;
  /** The keep-alive period, default {@link PULSE_WEB_KEEP_ALIVE_MS}. */
  readonly keepAliveMs?: number;
  /** The writer of the owner's order of the projects; without one `POST /order` is `404`. */
  readonly order?: PulseWebOrderWriter | undefined;
  /** How long an order's body may take, default {@link PULSE_WEB_ORDER_BODY_MS}. */
  readonly orderBodyMs?: number;
  /**
   * The writer of the owner's mark of a notice as seen (change
   * pulse-notices, design D5); without one `POST /seen` is `404`.
   */
  readonly seen?: PulseWebSeenWriter | undefined;
  /** How long a mark's body may take, default {@link PULSE_WEB_SEEN_BODY_MS}. */
  readonly seenBodyMs?: number;
  /** The manifest and the icons of the installable page; without them their routes are `404`. */
  readonly app?: PulseWebApp | undefined;
}

/** A bound listener. */
export interface PulseWebListener {
  readonly bind: string;
  readonly port: number;
  /** The page's address, without the token. */
  readonly address: string;
  /**
   * Take a new access token and host names: from now on every request is
   * judged by them, and every open stream is ended (its page reconnects
   * under the new values).
   */
  configure(next: { readonly hosts: ReadonlyArray<string>; readonly token: string | null }): void;
  /** Stop listening and end every open stream. */
  close(): Promise<void>;
}

/**
 * The proof of a challenge: HMAC-SHA256 over `store id || port || nonce`
 * with the device-local secret, base64; the port, two bytes big-endian, is
 * the one the challenge was sent to, so an answer relayed from a listener
 * on another port does not verify.
 */
export function pulseHealthProof(
  secret: Uint8Array,
  storeId: string,
  port: number,
  nonce: Uint8Array,
): string {
  const portBytes = Buffer.alloc(2);
  portBytes.writeUInt16BE(port);
  return createHmac("sha256", secret)
    .update(Buffer.from(storeId, "utf8"))
    .update(portBytes)
    .update(nonce)
    .digest("base64");
}

/**
 * The store's opaque fingerprint in `/health`: a hash of the store id that
 * tells two stores apart and names neither.
 */
export function pulseStoreFingerprint(storeId: string): string {
  return createHash("sha256")
    .update(`open-second-brain pulse web store\n${storeId}`, "utf8")
    .digest("base64url")
    .slice(0, 22);
}

/** Equality of two secrets that takes the same time whatever their contents. */
function sameSecret(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a, "utf8").digest();
  const hb = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(ha, hb) && a.length === b.length;
}

/** The nonce of a challenge header, or `null` when it is not base64 of 16 bytes. */
function challengeNonce(value: string | null): Uint8Array | null {
  if (value === null) return null;
  const text = value.trim();
  if (text.length > 64) return null;
  const bytes = Buffer.from(text, "base64");
  if (bytes.length !== PULSE_WEB_NONCE_BYTES || bytes.toString("base64") !== text) return null;
  return bytes;
}

/** A `Host` header split into its name and port, or `null` when malformed. */
function parseHost(value: string | null): { name: string; port: number | null } | null {
  if (value === null) return null;
  const match = /^(?:\[([0-9a-f:.]+)\]|([a-z0-9.-]+))(?::(\d{1,5}))?$/.exec(
    value.trim().toLowerCase(),
  );
  if (match === null) return null;
  const name = match[1] ?? match[2] ?? "";
  return { name, port: match[3] === undefined ? null : Number(match[3]) };
}

/** Whether a request's `Host` may be served (refusal 3). */
function hostAllowed(
  value: string | null,
  bind: string,
  port: number,
  hosts: ReadonlyArray<string>,
): boolean {
  const host = parseHost(value);
  if (host === null) return false;
  if (hosts.includes(host.name)) return true;
  if (host.port !== port) return false;
  if (host.name === bind.toLowerCase()) return true;
  // A wildcard bind listens on the loopback addresses too.
  return (isLoopbackAddress(bind) || isWildcardAddress(bind)) && LOOPBACK_NAMES.has(host.name);
}

/**
 * Whether a request's own browser marks let it be served (refusal 4). The
 * request's own origin is its `Host` under `http` or `https`: a proxy in
 * front of the listener may end TLS.
 */
function originAllowed(
  fetchSite: string | null,
  origin: string | null,
  host: string | null,
): boolean {
  if (fetchSite !== null && fetchSite !== "same-origin" && fetchSite !== "none") return false;
  if (origin === null) return true;
  if (host === null) return false;
  try {
    const from = new URL(origin);
    if (from.protocol !== "http:" && from.protocol !== "https:") return false;
    return from.host === new URL(`${from.protocol}//${host}`).host;
  } catch {
    return false;
  }
}

/**
 * Whether a write's own browser marks prove it same-origin (design D3
 * step 4): an `Origin` is required and must be the request's own, and a
 * `Sec-Fetch-Site`, when sent, must be `same-origin`.
 */
function sameOriginWrite(
  fetchSite: string | null,
  origin: string | null,
  host: string | null,
): boolean {
  if (fetchSite !== null && fetchSite !== "same-origin") return false;
  return origin !== null && originAllowed(null, origin, host);
}

/** The ids of an order body, repeats dropped, or `null` when the body has another shape. */
function orderIds(text: string): string[] | null {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
  const keys = Object.keys(body);
  const order = (body as Record<string, unknown>)["order"];
  if (keys.length !== 1 || keys[0] !== "order" || !Array.isArray(order)) return null;
  if (order.length > PULSE_PROJECT_ORDER_MAX) return null;
  if (!order.every(isPulseOrderId)) {
    return null;
  }
  return [...new Set(order as string[])];
}

/**
 * The route path of a request under the token rule (refusal 2): the path
 * without the prefix (`prefixed`), or the path itself with the right
 * header or without a token; `null` when the request carries neither.
 */
function tokenPath(
  path: string,
  authorization: string | null,
  token: string | null,
): { readonly path: string; readonly prefixed: boolean } | null {
  if (token === null) return { path, prefixed: false };
  const segment = path.split("/")[1] ?? "";
  if (sameSecret(segment, token)) {
    return { path: path.slice(token.length + 1) || "/", prefixed: true };
  }
  const bearer = /^Bearer ([^\s]+)$/i.exec(authorization?.trim() ?? "")?.[1];
  return bearer !== undefined && sameSecret(bearer, token) ? { path, prefixed: false } : null;
}

/** The event stream's line naming a revision. */
const revisionLine = (revision: number): string => `data: {"revision":${revision}}\n\n`;

/** Bind the listener at `options.port`; throws the runtime's error when it cannot bind. */
export function servePulseWeb(options: PulseWebServeOptions): PulseWebListener {
  const { bind, shell, revision } = options;
  let { hosts, token } = options;
  const keepAliveMs = options.keepAliveMs ?? PULSE_WEB_KEEP_ALIVE_MS;
  const streams = new Set<() => void>();
  // The keep-alive of every open stream, sent by one timer that runs only
  // while a stream is open: no stream, no timer.
  const beats = new Set<() => void>();
  let beat: ReturnType<typeof setInterval> | null = null;
  const keepAlive = (send: () => void): (() => void) => {
    beats.add(send);
    beat ??= setInterval(() => {
      for (const one of beats) one();
    }, keepAliveMs);
    return () => {
      beats.delete(send);
      if (beats.size === 0 && beat !== null) {
        clearInterval(beat);
        beat = null;
      }
    };
  };
  const instance = randomBytes(12).toString("base64url");
  const fingerprint = pulseStoreFingerprint(options.storeId);
  let boundPort = options.port;
  // Each write has slots and a rate of its own: a slow order refuses no
  // mark, and neither rate charges the other.
  const orderGate = newPulseWebWriteGate();
  const orderLimits: PulseWebWriteLimits = {
    reads: PULSE_WEB_ORDER_READS_MAX,
    writes: PULSE_WEB_ORDER_MAX_WRITES,
    windowMs: PULSE_WEB_ORDER_WINDOW_MS,
    maxBytes: PULSE_WEB_ORDER_MAX_BYTES,
    bodyMs: options.orderBodyMs ?? PULSE_WEB_ORDER_BODY_MS,
  };
  const seenGate = newPulseWebWriteGate();
  const seenLimits: PulseWebWriteLimits = {
    reads: PULSE_WEB_SEEN_READS_MAX,
    writes: PULSE_WEB_SEEN_MAX_MARKS,
    windowMs: PULSE_WEB_SEEN_WINDOW_MS,
    maxBytes: PULSE_WEB_SEEN_MAX_BYTES,
    bodyMs: options.seenBodyMs ?? PULSE_WEB_SEEN_BODY_MS,
  };

  const protective = (type: string, extra: Record<string, string> = {}): Headers =>
    new Headers({
      "Content-Security-Policy": shell.csp,
      "X-Frame-Options": "DENY",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Cache-Control": "no-store",
      "Content-Type": type,
      ...extra,
    });

  const plain = (status: number, text: string, extra: Record<string, string> = {}) =>
    new Response(text, { status, headers: protective("text/plain; charset=utf-8", extra) });

  const json = (head: boolean, body: unknown, status = 200) =>
    new Response(head ? null : JSON.stringify(body), {
      status,
      headers: protective("application/json; charset=utf-8"),
    });

  /**
   * The stream of one connection, written straight to the connection with
   * nothing queued on this side. It holds its place among the open streams
   * from the moment it is answered, before the runtime starts its body. A
   * line the runtime can take only by reporting its buffer full (the reader
   * has not taken what was written before) drops the stream at once: the
   * connection is cut and nothing it held stays, and the page's own
   * reconnect brings an honest tab back.
   */
  const eventStream = (signal: AbortSignal): ReadableStream<Uint8Array> => {
    let ended = false;
    /** Let go of its place among the open streams. */
    const forget = (): void => {
      streams.delete(stop);
      signal.removeEventListener("abort", stop);
    };
    // Before the body starts there is nothing to close but the place.
    let end = (_drop: boolean): void => {
      if (ended) return;
      ended = true;
      forget();
    };
    const stop = (): void => end(false);
    streams.add(stop);
    signal.addEventListener("abort", stop);
    return new ReadableStream<Uint8Array>({
      type: "direct",
      pull(controller) {
        if (ended) {
          controller.close();
          return;
        }
        /** End the stream: closed after what it holds, or dropped with it. */
        end = (drop: boolean): void => {
          if (ended) return;
          ended = true;
          unsubscribe();
          stopKeepAlive();
          forget();
          try {
            if (drop) controller.close(new Error("the reader takes nothing"));
            else controller.close();
          } catch {
            // Already closed by the reader.
          }
        };
        const send = (text: string): void => {
          if (ended) return;
          let written: number | Promise<number>;
          try {
            written = controller.write(text);
            if (typeof written === "number" && written > 0) controller.flush();
          } catch {
            end(false);
            return;
          }
          // A pending write is a reader that does not take what was written;
          // nothing written is a reader that is gone.
          if (typeof written !== "number") end(true);
          else if (written === 0) end(false);
        };
        const unsubscribe = revision.subscribe((n) => send(revisionLine(n)));
        const stopKeepAlive = keepAlive(() => send(": keep-alive\n\n"));
        send(revisionLine(revision.current));
      },
      cancel() {
        stop();
      },
    });
  };

  /** A `204` with no body: a write that was taken. */
  const taken = (): Response =>
    new Response(null, { status: 204, headers: protective("text/plain; charset=utf-8") });

  /**
   * Steps 5 to 8 of a write, after method, token, host and origin
   * (`web-write-gate.ts`): the body's text, or the refusal with the fixed
   * line of the route. A request turned away because two bodies are being
   * read spends none of the allowance (closure review of change
   * pulse-project-order, finding 8).
   */
  const writeBody = async (
    req: Request,
    route: "order" | "seen",
    gate: PulseWebWriteGate,
    limits: PulseWebWriteLimits,
  ): Promise<string | Response> => {
    const admitted = await admitWriteBody(req, gate, limits);
    if ("text" in admitted) return admitted.text;
    const { status, line, retryAfter } = writeRefusalAnswer(route, admitted.refusal);
    return plain(status, line, retryAfter === undefined ? {} : { "Retry-After": `${retryAfter}` });
  };

  /** Steps 5 to 9 of the order (design D3), after method, token, host and origin. */
  const writeOrder = async (req: Request): Promise<Response> => {
    const writer = options.order;
    if (writer === undefined) return plain(404, "not found");
    const text = await writeBody(req, "order", orderGate, orderLimits);
    if (typeof text !== "string") return text;
    const ids = orderIds(text);
    if (ids === null) return plain(400, "the order is one object with a list of project ids");
    let done: PulseWebOrderResult;
    try {
      done = await writer(ids);
    } catch {
      return plain(503, "the order could not be saved", { "Retry-After": "1" });
    }
    if (done === "incomplete") {
      return plain(503, "the board could not be read whole; the order was not saved");
    }
    if (done === "other-store") {
      return plain(
        503,
        "the service no longer serves the store its configuration names; the order was not saved",
      );
    }
    return taken();
  };

  /**
   * Checks 5 to 9 of the mark and its outcome (change pulse-notices,
   * design D5), after method, token, host and origin. Every refusal is one
   * fixed line: no answer carries board text, an id or a path.
   */
  const writeSeen = async (req: Request): Promise<Response> => {
    const writer = options.seen;
    if (writer === undefined) return plain(404, "not found");
    const text = await writeBody(req, "seen", seenGate, seenLimits);
    if (typeof text !== "string") return text;
    const mark = seenMarkOf(text);
    if (mark === null) return plain(400, "the mark is one object with an item id and a change id");
    let done: PulseWebSeenResult;
    try {
      done = await writer(mark);
    } catch {
      return plain(PULSE_WEB_SEEN_FAILED.status, PULSE_WEB_SEEN_FAILED.line);
    }
    const refusal = seenRefusalOf(done);
    if (refusal === null) return taken();
    return plain(
      refusal.status,
      refusal.line,
      refusal.retryAfter === undefined ? {} : { "Retry-After": String(refusal.retryAfter) },
    );
  };

  const server = Bun.serve({
    hostname: bind,
    port: options.port,
    idleTimeout: PULSE_WEB_IDLE_TIMEOUT_S,
    // Never the runtime's development error page: it names files and lines.
    development: false,
    // Never share a port: without development the runtime shares by default.
    reusePort: false,
    error() {
      return plain(500, "internal error");
    },
    fetch(req, srv) {
      // A `Host` the runtime cannot build an address from is a foreign host.
      let url: URL | null;
      try {
        url = new URL(req.url);
      } catch {
        url = null;
      }
      // 1. POST on the two writes only (each path, bare or under one
      // segment); GET and HEAD on every other path.
      const write = url !== null && WRITE_PATH_RE.test(url.pathname);
      if (write && req.method !== "POST") {
        return plain(405, "method not allowed", { Allow: "POST" });
      }
      if (!write && req.method !== "GET" && req.method !== "HEAD") {
        return plain(405, "method not allowed", { Allow: "GET, HEAD" });
      }
      if (url === null) return plain(403, "forbidden host");
      const head = req.method === "HEAD";
      // 2. The token, as a prefix or as the header; `/health` needs none.
      const route =
        url.pathname === "/health"
          ? { path: "/health", prefixed: false }
          : tokenPath(url.pathname, req.headers.get("authorization"), token);
      if (route === null) return plain(401, "unauthorized");
      const { path } = route;
      // 3. The host: the bound authority or a listed name.
      const host = req.headers.get("host");
      if (!hostAllowed(host, bind, boundPort, hosts)) return plain(403, "forbidden host");
      // 4. The browser's own marks of a cross-origin request; a write must
      // prove it is same-origin. A top-level GET navigation to the shell
      // skips only Sec-Fetch-Site: the shell is a static packaged file with
      // no board data, and a foreign site cannot read a navigation response.
      // CSP and X-Frame-Options still refuse framing. Data routes and writes
      // keep the full rule.
      const fetchSite = req.headers.get("sec-fetch-site");
      const origin = req.headers.get("origin");
      const shellNavigation =
        !write &&
        req.method === "GET" &&
        path === "/" &&
        req.headers.get("sec-fetch-mode") === "navigate" &&
        req.headers.get("sec-fetch-dest") === "document";
      if (
        write
          ? !sameOriginWrite(fetchSite, origin, host)
          : shellNavigation
            ? !originAllowed(null, origin, host)
            : !originAllowed(fetchSite, origin, host)
      ) {
        return plain(403, "forbidden origin");
      }
      // The write branch of step 4 above: the navigation exemption is for GET on `/` alone.
      if (write) {
        if (path === "/order") return writeOrder(req);
        return path === "/seen" ? writeSeen(req) : plain(404, "not found");
      }
      const file = options.app?.files.get(path);
      if (file !== undefined) {
        // The manifest's start address is the address it is fetched from:
        // an install from the manifest never starts at one that carries the token.
        if (file.manifest && route.prefixed) return plain(404, "not found");
        const headers = protective(file.type, {
          "Cache-Control": "private, no-cache",
          ETag: file.etag,
        });
        if (matchesEtag(req.headers.get("if-none-match"), file.etag)) {
          return new Response(null, { status: 304, headers });
        }
        return new Response(head ? null : file.body, { headers });
      }
      switch (path) {
        case "/":
          return new Response(head ? null : shell.html, {
            headers: protective("text/html; charset=utf-8", { "Content-Language": "en" }),
          });
        case "/board.json": {
          if (head) return json(true, null);
          try {
            return json(false, { ...options.board(), revision: revision.current });
          } catch {
            return json(false, { error: "the board is not available" }, 503);
          }
        }
        case "/events": {
          const headers = protective("text/event-stream; charset=utf-8", {
            "X-Accel-Buffering": "no",
          });
          if (head) return new Response(null, { headers });
          if (streams.size >= PULSE_WEB_MAX_STREAMS) {
            return plain(503, "too many open event streams");
          }
          srv.timeout(req, 0);
          return new Response(eventStream(req.signal), { headers });
        }
        case "/health": {
          const nonce = challengeNonce(req.headers.get(PULSE_WEB_CHALLENGE_HEADER));
          return json(head, {
            product: PULSE_WEB_PRODUCT,
            protocol: PULSE_WEB_PROTOCOL,
            version: OPEN_SECOND_BRAIN_VERSION,
            instance,
            store: fingerprint,
            proof:
              nonce === null
                ? null
                : pulseHealthProof(options.secret, options.storeId, boundPort, nonce),
          });
        }
        default:
          return plain(404, "not found");
      }
    },
  });

  const port = server.port;
  if (typeof port !== "number") {
    server.stop(true);
    throw new Error("the pulse web listener bound without a TCP port");
  }
  boundPort = port;
  return {
    bind,
    port,
    address: pulseBrowserAddress(bind, port),
    configure: (next) => {
      hosts = [...next.hosts];
      token = next.token;
      for (const stop of streams) stop();
    },
    close: async () => {
      // End every stream cleanly, let the answers in flight finish for a
      // moment, then drop whatever connection is left.
      for (const stop of streams) stop();
      await Promise.race([server.stop(false), Bun.sleep(CLOSE_GRACE_MS)]);
      await server.stop(true);
    },
  };
}
