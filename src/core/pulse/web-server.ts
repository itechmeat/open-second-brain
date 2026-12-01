/**
 * The listener of the pulse board's live web page (design D13), on Bun's
 * HTTP server.
 *
 * Exactly four routes, GET and HEAD only (HEAD answers the headers of GET
 * with an empty body):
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
 *                   address of a file.
 *
 * With an access token every route is served under the prefix `/<token>`
 * as well, and the token in `Authorization: Bearer <token>` is accepted on
 * the unprefixed routes; `/health` alone needs no token, so that a second
 * start proves the first with a token set too. Before anything is served,
 * in this order: a method other than GET or HEAD is `405` with
 * `Allow: GET, HEAD`; with a token, a request with neither the prefix nor
 * the header is `401`, `/health` aside; a
 * `Host` that is neither the bound authority (the loopback names included
 * on a loopback bind and on a wildcard bind, which listens on loopback
 * too) nor a listed host name is `403`; a request that
 * `Sec-Fetch-Site` names as other than `same-origin` or `none`, or whose
 * `Origin` is not its own, is `403`. Any other path is `404`. Every answer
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

import { OPEN_SECOND_BRAIN_VERSION } from "../version.ts";
import type { PulseWebBoardBody, PulseWebShell } from "./web-page.ts";
import { isLoopbackAddress, isWildcardAddress, pulseBrowserAddress } from "./web-settings.ts";

/** The product's name in `/health`. */
export const PULSE_WEB_PRODUCT = "open-second-brain";

/** The version of the `/health` document and of its proof rule. */
export const PULSE_WEB_PROTOCOL = 2;

/** The header of a challenge to `/health` (design D13, "Proof"). */
export const PULSE_WEB_CHALLENGE_HEADER = "X-Open-Second-Brain-Challenge";

/** The bytes of a challenge nonce. */
export const PULSE_WEB_NONCE_BYTES = 16;

/** How often the event stream writes its keep-alive comment, in milliseconds. */
export const PULSE_WEB_KEEP_ALIVE_MS = 15_000;

/** The most event streams one listener holds open at once. */
export const PULSE_WEB_MAX_STREAMS = 32;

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
 * The route path of a request under the token rule (refusal 2): the path
 * without the prefix, or the path itself with the right header; `null`
 * when the request carries neither.
 */
function tokenPath(
  path: string,
  authorization: string | null,
  token: string | null,
): string | null {
  if (token === null) return path;
  const segment = path.split("/")[1] ?? "";
  if (sameSecret(segment, token)) return path.slice(token.length + 1) || "/";
  const bearer = /^Bearer ([^\s]+)$/i.exec(authorization?.trim() ?? "")?.[1];
  return bearer !== undefined && sameSecret(bearer, token) ? path : null;
}

/** The event stream's line naming a revision. */
const revisionLine = (revision: number): string => `data: {"revision":${revision}}\n\n`;

/** Bind the listener at `options.port`; throws the runtime's error when it cannot bind. */
export function servePulseWeb(options: PulseWebServeOptions): PulseWebListener {
  const { bind, shell, revision } = options;
  let { hosts, token } = options;
  const keepAliveMs = options.keepAliveMs ?? PULSE_WEB_KEEP_ALIVE_MS;
  const streams = new Set<() => void>();
  const instance = randomBytes(12).toString("base64url");
  const fingerprint = pulseStoreFingerprint(options.storeId);
  let boundPort = options.port;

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
          clearInterval(timer);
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
        const timer = setInterval(() => send(": keep-alive\n\n"), keepAliveMs);
        send(revisionLine(revision.current));
      },
      cancel() {
        stop();
      },
    });
  };

  const server = Bun.serve({
    hostname: bind,
    port: options.port,
    idleTimeout: 60,
    // Never the runtime's development error page: it names files and lines.
    development: false,
    // Never share a port: without development the runtime shares by default.
    reusePort: false,
    error() {
      return plain(500, "internal error");
    },
    fetch(req, srv) {
      // 1. GET and HEAD only, on every path.
      if (req.method !== "GET" && req.method !== "HEAD") {
        return plain(405, "method not allowed", { Allow: "GET, HEAD" });
      }
      const head = req.method === "HEAD";
      // A `Host` the runtime cannot build an address from is a foreign host.
      let url: URL;
      try {
        url = new URL(req.url);
      } catch {
        return plain(403, "forbidden host");
      }
      // 2. The token, as a prefix or as the header; `/health` needs none.
      const path =
        url.pathname === "/health"
          ? "/health"
          : tokenPath(url.pathname, req.headers.get("authorization"), token);
      if (path === null) return plain(401, "unauthorized");
      // 3. The host: the bound authority or a listed name.
      const host = req.headers.get("host");
      if (!hostAllowed(host, bind, boundPort, hosts)) return plain(403, "forbidden host");
      // 4. The browser's own marks of a cross-origin request.
      if (!originAllowed(req.headers.get("sec-fetch-site"), req.headers.get("origin"), host)) {
        return plain(403, "forbidden origin");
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
