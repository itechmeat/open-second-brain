/**
 * The conformance adapter of the secret custody model
 * (`verification/secret-custody/mapping.md`, "Conformance"). One session owns
 * two temporary vaults v1 and v2 and one door worker per caller c1 and c2;
 * each model action drives the worker of its caller through the door, and
 * `observe` projects what the workers read back onto the model's mapped
 * variables. The adapter translates and projects only: the model's inputs
 * (caller, vault, argument vector, raw kind, token kind, clock) come from the
 * step, the vector of an invocation is the one the code handed the host
 * operation, and every other field is read from the code, except the token
 * fields the adapter derives from its own record: the current generation from
 * the minted material whose prefix the code stores, the previous generation as
 * the one before it, the grace deadline from the model clock of the
 * rotation, and the end of the token from its stored instant. A previous material older than one rotation is never presented.
 */
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ROTATION_GRACE_MS } from "../../../src/core/brain/secrets/index.ts";
import { fakeCredential } from "../../helpers/fake-credentials.ts";
import type { Json } from "../rule-lifecycle/trace-tool.ts";
import {
  claimedAccessOf,
  NO_END,
  rawKindOf,
  wantedAccessOf,
  type ScheduledStep,
} from "./schedules.ts";

export const PASSPHRASE = fakeCredential("custody-pass", "-phrase-", "11");
export const VALUES: Readonly<Record<string, string>> = {
  v1: fakeCredential("CustodyLeft", "Canary", "9001"),
  v2: fakeCredential("CustodyRight", "Canary", "9002"),
};
const NEVER_MINTED = fakeCredential("o2bt_", "never-minted-", "previous");
const CALLERS = ["c1", "c2"] as const;
const VAULTS = ["v1", "v2"] as const;
const PREFIX_LENGTH = 12;
const NO_DEADLINE = -999;
const REMOVE_TREE = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 } as const;

/** What a worker reads of one vault. */
export interface VaultFacts {
  readonly keyForm: "raw" | "wrapped";
  readonly held: boolean;
  readonly names: string[];
  readonly entry: boolean;
  readonly allow: string[] | null;
  readonly lastUsed: string | null;
  readonly audit: string[];
  readonly token: {
    readonly status: string;
    readonly prefix: string;
    readonly rotated: boolean;
    /** The stored limit members as the file holds them, `null` when absent. */
    readonly access: string | null;
    readonly expiresAt: string | null;
  } | null;
}

type Facts = Record<string, VaultFacts>;

interface Message {
  readonly id: number;
  readonly error?: { readonly name: string; readonly message: string };
  readonly [key: string]: unknown;
}

/** The model's observation record (`model.qnt`, `Obs`). */
export interface Obs {
  id: number;
  op: string;
  caller: string;
  vault: string;
  executed: boolean;
  keyForm: string;
  keyHeld: boolean;
  argv: string;
  storedArgv: string;
  entryPresent: boolean;
  rawKind: string;
  rawSecret: boolean;
  protectedKind: string;
  authorized: boolean;
  tokenKind: string;
  tokenGen: number;
  tokenStatus: string;
  tokenCurrent: number;
  tokenPrev: number;
  tokenHasPrev: boolean;
  tokenDeadline: number;
  tokenAccess: string;
  tokenEnd: number;
  wantedAccess: string;
  claimedAccess: string;
  acted: boolean;
  at: number;
}

/** The fields an observation of the other kind leaves at the model's empty values. */
const EMPTY_OBS: Obs = {
  id: 0,
  op: "none",
  caller: "c1",
  vault: "v1",
  executed: false,
  keyForm: "raw",
  keyHeld: false,
  argv: "echo",
  storedArgv: "echo",
  entryPresent: false,
  rawKind: "clean",
  rawSecret: false,
  protectedKind: "clean",
  authorized: false,
  tokenKind: "current",
  tokenGen: 0,
  tokenStatus: "none",
  tokenCurrent: 0,
  tokenPrev: 0,
  tokenHasPrev: false,
  tokenDeadline: NO_DEADLINE,
  tokenAccess: "write",
  tokenEnd: NO_END,
  wantedAccess: "read",
  claimedAccess: "read",
  acted: false,
  at: 0,
};

/**
 * The protected form of an invocation result: a detected leak takes precedence
 * even when the request was clean, so a returned canary is never called clean.
 */
function protectedKindOf(leaked: boolean, rawSecret: boolean): "leaked" | "redacted" | "clean" {
  if (leaked) return "leaked";
  if (rawSecret) return "redacted";
  return "clean";
}

/**
 * The environment of a worker: the session's own home, state, store and
 * configuration, so no user directory is read or written.
 */
function isolatedEnv(root: string): Record<string, string> {
  const home = join(root, "home");
  mkdirSync(home, { recursive: true });
  return {
    PATH: process.env["PATH"] ?? "",
    HOME: home,
    XDG_CONFIG_HOME: join(home, "config"),
    XDG_STATE_HOME: join(home, "state"),
    XDG_DATA_HOME: join(home, "data"),
    XDG_CACHE_HOME: join(home, "cache"),
    OPEN_SECOND_BRAIN_STORE_ROOT: join(home, "store"),
    OPEN_SECOND_BRAIN_CONFIG: join(root, "config.yaml"),
    O2B_DEVICE_ID: "conformance-device",
    O2B_REPAIRS_OFF: "all",
  };
}

/** A long-lived door worker speaking JSON lines. */
class Worker {
  private readonly proc: ReturnType<typeof Bun.spawn>;
  private readonly pending = new Map<number, (message: Message) => void>();
  private nextId = 0;
  private stderr = "";
  private gone = false;

  constructor(workerPath: string, treeRoot: string, root: string) {
    const proc = Bun.spawn([process.execPath, "run", workerPath], {
      cwd: treeRoot,
      env: isolatedEnv(root),
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    this.proc = proc;
    void this.read();
    void (async () => {
      const decoder = new TextDecoder();
      for await (const chunk of proc.stderr as ReadableStream<Uint8Array>) {
        this.stderr += decoder.decode(chunk, { stream: true });
      }
    })();
  }

  private async read(): Promise<void> {
    const decoder = new TextDecoder();
    let buffer = "";
    for await (const chunk of this.proc.stdout as ReadableStream<Uint8Array>) {
      buffer += decoder.decode(chunk, { stream: true });
      for (let newline = buffer.indexOf("\n"); newline >= 0; newline = buffer.indexOf("\n")) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (line.trim() === "") continue;
        const message = JSON.parse(line) as Message;
        this.pending.get(message.id)?.(message);
        this.pending.delete(message.id);
      }
    }
    this.gone = true;
    for (const resolve of this.pending.values()) {
      resolve({ id: -1, error: { name: "WorkerExit", message: this.stderr.trim() } });
    }
    this.pending.clear();
  }

  async request(command: Record<string, unknown>): Promise<Message> {
    if (this.gone) throw new Error(`the door worker has exited: ${this.stderr.trim()}`);
    const id = (this.nextId += 1);
    const reply = new Promise<Message>((resolve) => this.pending.set(id, resolve));
    (this.proc.stdin as { write: (data: string) => unknown }).write(
      `${JSON.stringify({ id, ...command })}\n`,
    );
    const message = await reply;
    if (message.error !== undefined) {
      throw new Error(`${message.error.name}: ${message.error.message}`);
    }
    return message;
  }

  async close(): Promise<void> {
    if (!this.gone) {
      try {
        this.proc.kill();
      } catch {
        // already gone
      }
    }
    await this.proc.exited;
    this.gone = true;
  }
}

export interface SessionOptions {
  readonly workerPath?: string;
  readonly treeRoot?: string;
  /** The allowlist pattern of both stored names: `tool echo` (the model's) or `tool *`. */
  readonly allow?: string;
}

/**
 * The concrete argument vector of a request key. The model's keys are `echo`
 * and `cat`; the generated properties also use vectors that differ from an
 * allowed one by an element, its order or its length.
 */
export const VECTORS: Readonly<Record<string, ReadonlyArray<string>>> = {
  echo: ["tool", "echo"],
  cat: ["tool", "cat"],
  spaced: ["tool", "x y"],
  prefix: ["tool"],
  permutation: ["echo", "tool"],
  extra: ["tool", "echo", "extra"],
  empty: [],
};

/**
 * Whether `vector` matches the allowlist pattern by element, as the published
 * rule states it (`docs/updating.md`, "allowlist patterns match the argv
 * element by element"): each token matches one argument, and a trailing `*`
 * token stands for one or more further arguments. The patterns used here
 * hold no `*` inside a token. Written from that rule, not from the code.
 */
export function matchesByElement(pattern: string, vector: ReadonlyArray<string>): boolean {
  const tokens = pattern.split(" ");
  const trailing = tokens.at(-1) === "*";
  const fixed = trailing ? tokens.slice(0, -1) : tokens;
  const lengthOk = trailing ? vector.length > fixed.length : vector.length === fixed.length;
  return lengthOk && fixed.every((token, i) => token === vector[i]);
}

/**
 * The model's abstract vector of one request: `echo` when the request matches
 * the stored pattern by element and every vector the invocation received is
 * that request, `cat` otherwise. A request that never ran is judged alone, so
 * a run of any vector other than the matched one is observed as `cat`.
 */
export function observedArgv(
  pattern: string,
  requested: ReadonlyArray<string>,
  invoked: ReadonlyArray<ReadonlyArray<string>>,
): "echo" | "cat" {
  const same = (seen: ReadonlyArray<string>): boolean =>
    seen.length === requested.length && seen.every((element, i) => element === requested[i]);
  return matchesByElement(pattern, requested) && invoked.every(same) ? "echo" : "cat";
}

/** One running history of the custody model against the door. */
export class ConformanceSession {
  readonly root: string;
  readonly vaults: Readonly<Record<string, string>>;
  private readonly configPath: string;
  private readonly workerPath: string;
  private readonly treeRoot: string;
  private readonly workers = new Map<string, Worker>();
  private facts: Facts;
  private readonly heldBy = new Map<string, Set<string>>();
  private readonly materials: Record<string, string[]>;
  private readonly rotationClock: Record<string, number> = {};
  private readonly obs: Obs[] = [];
  private readonly requestKeys: string[] = [];
  private readonly allow: string;
  /** The code time of the model's clock 0; the session starts at clock -1, which is now. */
  private readonly epochMs = Math.floor(Date.now() / 1000) * 1000 + ROTATION_GRACE_MS;
  private clock = -1;
  private closed = false;

  private constructor(
    root: string,
    vaults: Record<string, string>,
    configPath: string,
    options: Required<SessionOptions>,
    facts: Facts,
    materials: Record<string, string[]>,
    first: Worker,
  ) {
    this.root = root;
    this.vaults = vaults;
    this.configPath = configPath;
    this.workerPath = options.workerPath;
    this.treeRoot = options.treeRoot;
    this.allow = options.allow;
    this.facts = facts;
    this.materials = materials;
    this.workers.set("c1", first);
    for (const caller of CALLERS) this.heldBy.set(caller, new Set());
  }

  static async create(initial: string, options: SessionOptions = {}): Promise<ConformanceSession> {
    const resolved: Required<SessionOptions> = {
      workerPath: options.workerPath ?? join(import.meta.dir, "door-worker.ts"),
      treeRoot: options.treeRoot ?? join(import.meta.dir, "..", "..", ".."),
      allow: options.allow ?? "tool echo",
    };
    const root = mkdtempSync(join(tmpdir(), "o2b-secret-custody-conformance-"));
    const vaults = { v1: join(root, "v1", "vault"), v2: join(root, "v2", "vault") };
    for (const vault of Object.values(vaults)) mkdirSync(join(vault, "Brain"), { recursive: true });
    const configPath = join(root, "config.yaml");
    const worker = new Worker(resolved.workerPath, resolved.treeRoot, root);
    try {
      const setup = await worker.request({
        cmd: "setup",
        allow: resolved.allow,
        initial,
        vaults,
        configPath,
        passphrase: PASSPHRASE,
        values: VALUES,
      });
      const tokens = setup["tokens"] as Record<string, string>;
      const session = new ConformanceSession(
        root,
        vaults,
        configPath,
        resolved,
        setup["observation"] as Facts,
        { v1: [tokens["v1"]!], v2: [tokens["v2"]!] },
        worker,
      );
      session.recordHeld("c1", session.facts);
      return session;
    } catch (error) {
      await worker.close();
      rmSync(root, REMOVE_TREE);
      throw error;
    }
  }

  /** The worker of `caller`, started and attached on first use. */
  private async worker(caller: string): Promise<Worker> {
    const existing = this.workers.get(caller);
    if (existing !== undefined) return existing;
    const worker = new Worker(this.workerPath, this.treeRoot, this.root);
    this.workers.set(caller, worker);
    await worker.request({
      cmd: "attach",
      allow: this.allow,
      vaults: this.vaults,
      configPath: this.configPath,
      passphrase: PASSPHRASE,
    });
    return worker;
  }

  private recordHeld(caller: string, facts: Facts): void {
    const held = new Set<string>();
    for (const vault of VAULTS) if (facts[vault]!.held) held.add(vault);
    this.heldBy.set(caller, held);
  }

  /** Run one command in `caller`'s process and keep what it read back. */
  async run(caller: string, command: Record<string, unknown>): Promise<Message> {
    const message = await (await this.worker(caller)).request(command);
    this.facts = message["observation"] as Facts;
    this.recordHeld(caller, this.facts);
    return message;
  }

  /** The latest facts read by any worker; the durable part is the same for every process. */
  get latest(): Readonly<Facts> {
    return this.facts;
  }

  /** The vaults whose key `caller`'s process held when it last read them. */
  heldOf(caller: string): ReadonlySet<string> {
    return this.heldBy.get(caller)!;
  }

  /** The model clock the session stands at. */
  get now(): number {
    return this.clock;
  }

  get observations(): ReadonlyArray<Obs> {
    return this.obs;
  }

  private generationOf(vault: string): number {
    const token = this.facts[vault]!.token;
    if (token === null) return 0;
    const index = this.materials[vault]!.findIndex(
      (material) => material.slice(0, PREFIX_LENGTH) === token.prefix,
    );
    return index + 1;
  }

  private tokenFacts(vault: string) {
    const token = this.facts[vault]!.token!;
    const current = this.generationOf(vault);
    const hasPrev = token.rotated;
    return {
      status: token.status,
      current,
      prev: hasPrev ? current - 1 : 0,
      hasPrev,
      deadline: hasPrev ? this.rotationClock[vault]! + 1 : NO_DEADLINE,
      // The stored text as it is, so a value the model does not know stays
      // one; an absent member is the model's token without that limit.
      access: token.access ?? "write",
      end: token.expiresAt === null ? NO_END : this.clockOf(token.expiresAt),
    };
  }

  /** The code time standing for the model's clock `at`: one grace window for each unit. */
  private codeTime(at: number): number {
    return this.epochMs + at * ROTATION_GRACE_MS;
  }

  /** The model's clock of a stored instant; no number when the text names none. */
  private clockOf(instant: string): number {
    return (Date.parse(instant) - this.epochMs) / ROTATION_GRACE_MS;
  }

  /** The stored vector the model names `echo`: the one allowlist pattern this session stores. */
  private storedArgv(vault: string, facts: Facts): string {
    const allow = facts[vault]!.allow ?? [];
    return allow.length === 1 && allow[0] === this.allow ? "echo" : allow.join("|");
  }

  /** The request keys of the invocations so far, in the order of their observations. */
  get invocationKeys(): ReadonlyArray<string> {
    return this.requestKeys;
  }

  async step(step: ScheduledStep): Promise<void> {
    const { act, who, vault } = step;
    switch (act) {
      case "saveSecret":
        await this.run(who, { cmd: "save", vault, value: VALUES[vault] });
        return;
      case "wrap":
        await this.run(who, { cmd: "wrap", vault });
        return;
      case "unlock":
        await this.run(who, { cmd: "unlock", vault });
        return;
      case "lock":
        await this.run(who, { cmd: "lock", vault });
        return;
      case "rotate": {
        const message = await this.run(who, {
          cmd: "rotate",
          vault,
          nowMs: this.codeTime(this.clock),
        });
        this.materials[vault]!.push(String(message["material"]));
        this.rotationClock[vault] = this.clock;
        return;
      }
      case "revoke":
        await this.run(who, { cmd: "revoke", vault });
        return;
      case "limit":
        await this.run(who, {
          cmd: "limit",
          vault,
          access: step.key,
          expiresAt: step.n === NO_END ? null : new Date(this.codeTime(step.n)).toISOString(),
        });
        return;
      // Not an action of the model: a stored value nobody defined, which the
      // generated properties put where `limit` would put one of its own.
      case "editAccess":
        await this.run(who, { cmd: "edit", vault, member: "access", value: step.key });
        return;
      case "editEnd":
        await this.run(who, { cmd: "edit", vault, member: "expires_at", value: step.key });
        return;
      case "requestInvoke":
        await this.invoke(who, vault, step.key, rawKindOf(step.n));
        return;
      case "requestAuth":
        await this.authorize(who, vault, step.key, step.n);
        return;
      case "advance":
        this.clock += 1;
        return;
      case "crash":
        await this.crash();
        return;
      // The second halves of the split writes and the writer lock takeover
      // have no call of their own (`mapping.md`).
      case "commitWrap":
      case "commitRotate":
      case "takeover":
        return;
      default:
        throw new Error(`unknown custody action ${act}`);
    }
  }

  private async invoke(who: string, vault: string, key: string, raw: string): Promise<void> {
    const vector = VECTORS[key];
    if (vector === undefined) throw new Error(`unknown request key ${key}`);
    const message = await this.run(who, { cmd: "invoke", vault, argv: vector, raw });
    this.requestKeys.push(key);
    const before = message["before"] as Facts;
    const outcome = message["outcome"] as {
      readonly calls: ReadonlyArray<{ argv: string[]; value: string }>;
      readonly result: { stdout: string; stderr: string } | null;
    };
    const executed = outcome.calls.length > 0;
    const argv = observedArgv(
      this.allow,
      vector,
      outcome.calls.map((call) => call.argv),
    );
    const rawSecret = executed && raw !== "clean";
    const value = VALUES[vault]!;
    const forms = [value, Buffer.from(value).toString("base64")];
    const streams =
      outcome.result === null ? "" : `${outcome.result.stdout}${outcome.result.stderr}`;
    const leaked = forms.some((form) => streams.includes(form));
    this.obs.push({
      ...EMPTY_OBS,
      id: this.obs.length,
      op: "invoke",
      caller: who,
      vault,
      executed,
      keyForm: before[vault]!.keyForm,
      keyHeld: before[vault]!.held,
      argv,
      storedArgv: this.storedArgv(vault, before),
      entryPresent: before[vault]!.entry,
      rawKind: raw,
      rawSecret,
      protectedKind: protectedKindOf(leaked, rawSecret),
      at: this.clock,
    });
  }

  private async authorize(who: string, vault: string, kind: string, n: number): Promise<void> {
    await this.run(who, { cmd: "observe" });
    const token = this.tokenFacts(vault);
    const materials = this.materials[vault]!;
    const presented =
      kind === "current"
        ? materials[token.current - 1]!
        : token.hasPrev
          ? materials[token.current - 2]!
          : NEVER_MINTED;
    const message = await this.run(who, {
      cmd: "auth",
      vault,
      presented,
      nowMs: this.codeTime(this.clock),
    });
    this.requestKeys.push(kind);
    // Both answers are the door's: a grant lets a request read, and the grant
    // itself says whether it may write. The door takes no claim, so what the
    // request claims is recorded and reaches no decision.
    const grant = message["grant"] as { readonly mayWrite: boolean } | null;
    const wanted = wantedAccessOf(n);
    this.obs.push({
      ...EMPTY_OBS,
      id: this.obs.length,
      op: "auth",
      caller: who,
      vault,
      authorized: grant !== null,
      tokenKind: kind,
      tokenGen: kind === "current" ? token.current : token.prev,
      tokenStatus: token.status,
      tokenCurrent: token.current,
      tokenPrev: token.prev,
      tokenHasPrev: token.hasPrev,
      tokenDeadline: token.deadline,
      tokenAccess: token.access,
      tokenEnd: token.end,
      wantedAccess: wanted,
      claimedAccess: claimedAccessOf(n),
      acted: grant !== null && (wanted === "read" || grant.mayWrite),
      at: this.clock,
    });
  }

  /** A crash ends every caller's process; the durable files stay. */
  async crash(): Promise<void> {
    for (const worker of this.workers.values()) await worker.close();
    this.workers.clear();
    for (const caller of CALLERS) this.heldBy.set(caller, new Set());
    await this.run("c1", { cmd: "observe" });
  }

  /** The model's mapped variables as the code shows them (`mapping.md`, "Conformance"). */
  async observe(): Promise<Record<string, Json>> {
    for (const caller of [...this.workers.keys()].toSorted()) {
      await this.run(caller, { cmd: "observe" });
    }
    const per = <T extends Json>(read: (vault: string) => T): Record<string, T> =>
      Object.fromEntries(VAULTS.map((vault) => [vault, read(vault)]));
    return {
      clock: this.clock,
      keyForm: per((v) => this.facts[v]!.keyForm),
      entries: per((v) => this.facts[v]!.entry),
      allowArgv: per((v) => this.storedArgv(v, this.facts)),
      held: Object.fromEntries(
        CALLERS.map((caller) => [caller, [...this.heldBy.get(caller)!].toSorted()]),
      ),
      tokenStatus: per((v) => this.tokenFacts(v).status),
      tokenCurrent: per((v) => this.tokenFacts(v).current),
      tokenPrev: per((v) => this.tokenFacts(v).prev),
      hasPrev: per((v) => this.tokenFacts(v).hasPrev),
      prevDeadline: per((v) => this.tokenFacts(v).deadline),
      tokenAccess: per((v) => this.tokenFacts(v).access),
      tokenEnd: per((v) => this.tokenFacts(v).end),
      observations: this.obs.map((o) => ({ ...o })) as unknown as Json,
      seq: this.obs.length,
    };
  }

  async cleanup(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    for (const worker of this.workers.values()) await worker.close();
    rmSync(this.root, REMOVE_TREE);
  }
}
