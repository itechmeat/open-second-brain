/**
 * The port rule of the pulse board's web page (design D13, "Port rule"
 * and "Proof that a port's occupant is this product").
 *
 * Candidates, in order: the port this machine remembers from its last
 * start (device-local, `pulse/web-port`), then 7857 and the next nine,
 * each once, then 0, which lets the system choose. The service binds each
 * directly; it never kills, shares or reuses another program's port. A
 * taken port is asked whether its occupant is this product for the same
 * store and the same user: a `GET /health` with a fresh nonce, answered by
 * an HMAC over the store id, the port asked and the nonce under a secret
 * only the owner of the device-local state can read (`pulse/web-secret`, a
 * file of mode 0600 in the board's folder of mode 0700); an answer relayed
 * from a listener on another port does not verify, and a reply longer than
 * 4096 bytes is not read past that. `/health` needs no access token, so
 * the proof works with `pulse_web_token` set too. The start that asks
 * holds the store's claim (the state file), so a proof that holds names a
 * former service of the store, which stops at its next check once it sees
 * the claim is not its own: the port is named in the result and passed
 * over, never deferred to. A reply that merely names the product proves
 * nothing.
 * Any other bind error is `listener-failed`; the watch loop and the
 * Markdown page keep working.
 */

import { randomBytes, timingSafeEqual } from "node:crypto";
import {
  chmodSync,
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { isIP } from "node:net";
import { join } from "node:path";

import { atomicWriteText } from "../../fs-atomic.ts";
import { PULSE_STATE_DIR } from "../../pulse/constants.ts";
import { loadPulseWebApp, PULSE_WEB_ICONS_FOLDER, type PulseWebApp } from "./web-app.ts";
import {
  loadPulseWebShell,
  PULSE_WEB_DIR,
  PULSE_WEB_SHELL_FILE,
  PulseWebFileRefused,
  type PulseWebBoardBody,
  type PulseWebShell,
} from "./web-page.ts";
import {
  PULSE_WEB_CHALLENGE_HEADER,
  PULSE_WEB_NONCE_BYTES,
  PULSE_WEB_PRODUCT,
  pulseHealthProof,
  pulseStoreFingerprint,
  servePulseWeb,
  type PulseWebListener,
  type PulseWebOrderWriter,
  type PulseWebSeenWriter,
  type PulseWebRevision,
} from "./web-server.ts";
import { webAuthority, type PulseWebSettings } from "./web-settings.ts";

/** The page's default port: outside the ranges systems hand out for outgoing connections. */
export const PULSE_WEB_PORT = 7857;

/** How many ports after the default the service moves to before the system chooses. */
export const PULSE_WEB_PORT_MOVES = 9;

/** The remembered port, inside the board's device-local folder. */
export const PULSE_WEB_PORT_FILE = "web-port";

/** The secret of the proof, inside the board's device-local folder. */
export const PULSE_WEB_SECRET_FILE = "web-secret";

/** The bytes of the secret. */
export const PULSE_WEB_SECRET_BYTES = 32;

/** The mode of the secret file. */
export const PULSE_WEB_SECRET_MODE = 0o600;

/** The mode of the board's device-local folder that holds the secret. */
export const PULSE_WEB_STATE_DIR_MODE = 0o700;

/** How long a challenge to a port's occupant may take, in milliseconds. */
export const PULSE_WEB_CHALLENGE_TIMEOUT_MS = 2000;

/** The most bytes of an occupant's reply a challenge reads; a longer reply is not this product. */
export const PULSE_WEB_CHALLENGE_REPLY_BYTES = 4096;

/** The ports to try, in order (design D13, "Port rule"). */
export function pulseWebPortCandidates(
  remembered: number | null,
  base: number = PULSE_WEB_PORT,
): number[] {
  const out: number[] = remembered === null ? [] : [remembered];
  for (let port = base; port <= base + PULSE_WEB_PORT_MOVES; port += 1) {
    if (!out.includes(port)) out.push(port);
  }
  out.push(0);
  return out;
}

/** The port this machine bound last, `null` when none is remembered or the file is unreadable. */
export function readRememberedPort(stateDir: string): number | null {
  try {
    const raw = readFileSync(join(stateDir, PULSE_WEB_PORT_FILE), "utf8").trim();
    const port = /^\d{1,5}$/.test(raw) ? Number(raw) : Number.NaN;
    return port >= 1 && port <= 65_535 ? port : null;
  } catch {
    return null;
  }
}

/** Remember the bound port; a failed write only costs the next start its first try. */
function rememberPort(stateDir: string, port: number): void {
  try {
    mkdirSync(stateDir, { recursive: true });
    atomicWriteText(join(stateDir, PULSE_WEB_PORT_FILE), `${port}\n`);
  } catch {
    // The next start tries the default run first.
  }
}

/** The secret at `path`: its bytes, `null` when absent, `"malformed"` when of another length. */
function readSecret(path: string): Uint8Array | null | "malformed" {
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  return bytes.length === PULSE_WEB_SECRET_BYTES ? new Uint8Array(bytes) : "malformed";
}

/**
 * Hold the secret's file at 0600 and its folder at 0700. A folder another
 * part of the board made earlier with a wider mode is narrowed; a mode
 * that cannot be changed (another owner, a file system without modes)
 * leaves the secret as it is.
 */
function tightenModes(stateDir: string, path: string): void {
  if (process.platform === "win32") return;
  try {
    chmodSync(stateDir, PULSE_WEB_STATE_DIR_MODE);
    chmodSync(path, PULSE_WEB_SECRET_MODE);
  } catch {
    // Kept as found.
  }
}

/**
 * The device-local secret of the proof, created at its first need: 32
 * random bytes written to a file of mode 0600 in the board's folder of
 * mode 0700, put in place whole, so a concurrent start reads either
 * nothing or all of it.
 */
export function readOrCreateWebSecret(stateDir: string): Uint8Array {
  const path = join(stateDir, PULSE_WEB_SECRET_FILE);
  const existing = readSecret(path);
  if (existing instanceof Uint8Array) {
    tightenModes(stateDir, path);
    return existing;
  }
  mkdirSync(stateDir, { recursive: true, mode: PULSE_WEB_STATE_DIR_MODE });
  const tmp = `${path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    writeFileSync(tmp, randomBytes(PULSE_WEB_SECRET_BYTES), {
      flag: "wx",
      mode: PULSE_WEB_SECRET_MODE,
    });
    chmodSync(tmp, PULSE_WEB_SECRET_MODE);
    if (existing === "malformed") {
      renameSync(tmp, path);
    } else {
      try {
        linkSync(tmp, path);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      }
    }
  } finally {
    rmSync(tmp, { force: true });
  }
  const made = readSecret(path);
  if (!(made instanceof Uint8Array)) throw new Error("the page's secret could not be read back");
  tightenModes(stateDir, path);
  return made;
}

/** The address a start connects to when asking the occupant of a wildcard bind. */
function connectAddress(bind: string): string {
  if (bind === "0.0.0.0") return "127.0.0.1";
  if (isIP(bind) === 6 && /^[0:]+$/.test(bind)) return "::1";
  return bind;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * The text of a reply's body when it holds at most `limit` bytes, `null`
 * when it holds more: reading stops at the first byte past the limit and
 * the rest is never taken.
 */
async function boundedText(res: Response, limit: number): Promise<string | null> {
  const body = res.body;
  if (body === null) return "";
  const declared = Number(res.headers.get("content-length") ?? Number.NaN);
  if (declared > limit) {
    await body.cancel().catch(() => undefined);
    return null;
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- one chunk at a time, up to the limit
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) return null;
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/**
 * Whether the occupant of `bind:port` is this product for the same store
 * and the same user: it answers a fresh challenge with the proof this
 * start computes under its own secret. Any other answer, a timeout or a
 * connection error is `false`.
 */
export async function provesSameProduct(options: {
  readonly bind: string;
  readonly port: number;
  readonly storeId: string;
  readonly secret: Uint8Array;
  readonly timeoutMs?: number;
}): Promise<boolean> {
  const { bind, port, storeId, secret } = options;
  const nonce = randomBytes(PULSE_WEB_NONCE_BYTES);
  try {
    const res = await fetch(`http://${webAuthority(connectAddress(bind), port)}/health`, {
      headers: {
        Host: webAuthority(bind, port),
        [PULSE_WEB_CHALLENGE_HEADER]: nonce.toString("base64"),
      },
      redirect: "manual",
      signal: AbortSignal.timeout(options.timeoutMs ?? PULSE_WEB_CHALLENGE_TIMEOUT_MS),
    });
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => undefined);
      return false;
    }
    const text = await boundedText(res, PULSE_WEB_CHALLENGE_REPLY_BYTES);
    if (text === null) return false;
    const body: unknown = JSON.parse(text);
    if (
      !isRecord(body) ||
      body["product"] !== PULSE_WEB_PRODUCT ||
      body["store"] !== pulseStoreFingerprint(storeId)
    ) {
      return false;
    }
    const proof = body["proof"];
    if (typeof proof !== "string") return false;
    const expected = Buffer.from(pulseHealthProof(secret, storeId, port, nonce), "base64");
    const given = Buffer.from(proof, "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  } catch {
    return false;
  }
}

/** The outcome of a start of the page's listener. */
export type PulseWebStart =
  | { readonly kind: "off" }
  | {
      readonly kind: "bound";
      readonly listener: PulseWebListener;
      readonly port: number;
      readonly address: string;
      /**
       * Ports passed over because their occupant proved to be this
       * product's service of the same store: a former service of the
       * store, which stops once it sees the store's claim is not its own.
       */
      readonly proven: ReadonlyArray<number>;
    }
  | { readonly kind: "listener-failed"; readonly message: string };

/** What a start needs. */
export interface PulseWebStartOptions {
  /** The store: its id and this device's state directory. */
  readonly store: { readonly storeId: string; readonly deviceStateDir: string };
  readonly settings: PulseWebSettings;
  readonly board: () => PulseWebBoardBody;
  readonly revision: PulseWebRevision;
  /** The page shell; read from {@link webDir} when absent. */
  readonly shell?: PulseWebShell;
  /**
   * The folder the page shell (`shell.html`) and the icons of the
   * installable page (`icons/`) are read from; the packaged one,
   * {@link PULSE_WEB_DIR}, when absent.
   */
  readonly webDir?: string;
  /** The first port of the run, {@link PULSE_WEB_PORT} when absent. */
  readonly basePort?: number;
  readonly keepAliveMs?: number;
  readonly challengeTimeoutMs?: number;
  /** The writer of the owner's order of the projects (`POST /order`; change pulse-project-order). */
  readonly order?: PulseWebOrderWriter;
  /** The writer of the owner's mark of a notice as seen (`POST /seen`; change pulse-notices, D5). */
  readonly seen?: PulseWebSeenWriter;
}

const errorCode = (err: unknown): string | undefined =>
  isRecord(err) && typeof err["code"] === "string" ? err["code"] : undefined;

/**
 * Start the listener by the port rule. Never throws: every failure is
 * `listener-failed` with a message that names no path.
 */
export async function startPulseWeb(options: PulseWebStartOptions): Promise<PulseWebStart> {
  const { settings } = options;
  if (!settings.enabled) return { kind: "off" };
  if (settings.refusal !== null) return { kind: "listener-failed", message: settings.refusal };
  const stateDir = join(options.store.deviceStateDir, PULSE_STATE_DIR);
  // Each packaged file is read only when the file itself is a regular
  // file of a bounded size, not a link, with no wait: a file that is itself
  // a link, a FIFO or oversized ends the start here with the reason, never
  // holds it. The folders above it are taken as they are.
  const webDir = options.webDir ?? PULSE_WEB_DIR;
  let shell: PulseWebShell;
  try {
    shell = options.shell ?? loadPulseWebShell(join(webDir, PULSE_WEB_SHELL_FILE));
  } catch (err) {
    return {
      kind: "listener-failed",
      message:
        err instanceof PulseWebFileRefused ? err.message : "the packaged page shell is malformed",
    };
  }
  let app: PulseWebApp;
  try {
    app = loadPulseWebApp(join(webDir, PULSE_WEB_ICONS_FOLDER));
  } catch (err) {
    return {
      kind: "listener-failed",
      message:
        err instanceof PulseWebFileRefused ? err.message : "the packaged page icons cannot be read",
    };
  }
  let secret: Uint8Array;
  try {
    secret = readOrCreateWebSecret(stateDir);
  } catch {
    return { kind: "listener-failed", message: "the page's device-local secret cannot be read" };
  }
  const candidates = pulseWebPortCandidates(readRememberedPort(stateDir), options.basePort);
  const proven: number[] = [];
  for (const port of candidates) {
    try {
      const listener = servePulseWeb({
        bind: settings.bind,
        port,
        hosts: settings.hosts,
        token: settings.token,
        storeId: options.store.storeId,
        secret,
        shell,
        app,
        board: options.board,
        revision: options.revision,
        ...(options.keepAliveMs === undefined ? {} : { keepAliveMs: options.keepAliveMs }),
        ...(options.order === undefined ? {} : { order: options.order }),
        ...(options.seen === undefined ? {} : { seen: options.seen }),
      });
      rememberPort(stateDir, listener.port);
      return { kind: "bound", listener, port: listener.port, address: listener.address, proven };
    } catch (err) {
      if (errorCode(err) !== "EADDRINUSE" || port === 0) {
        const code = errorCode(err);
        return {
          kind: "listener-failed",
          message:
            `the page cannot listen on ${webAuthority(settings.bind, port)}` +
            (code === undefined ? "" : ` (${code})`),
        };
      }
      // oxlint-disable-next-line no-await-in-loop -- one port at a time, in the rule's order
      const sameProduct = await provesSameProduct({
        bind: settings.bind,
        port,
        storeId: options.store.storeId,
        secret,
        ...(options.challengeTimeoutMs === undefined
          ? {}
          : { timeoutMs: options.challengeTimeoutMs }),
      });
      // The start that calls this holds the store's claim: it never defers to
      // a port's occupant, even one that proves to be this product for this
      // store; the port is named and passed over.
      if (sameProduct) proven.push(port);
    }
  }
  return { kind: "listener-failed", message: "no port could be bound" };
}
