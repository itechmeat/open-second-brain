/**
 * The three devices of the dream owner model, driven through the door of
 * `core/dream` as `verification/dream-owner/mapping.md` says. Each device
 * has its own folder: home, configuration, store and device-local state. A
 * protocol action is a call of a member of the door; an environment action
 * changes a device's files: it copies the next line of a sender's shard,
 * repeats one, damages a shard or plants a pass lock.
 *
 * Observations run on a throwaway copy of the device, so that looking at a
 * fold raises no clock and settles no claim.
 */
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

import { openPolicy } from "../../../src/core/brain/policy/index.ts";
import { machinePlace } from "../../../src/core/config.ts";
import { openDream, type DreamOptions } from "../../../src/core/dream/index.ts";
import { VIEW_PASS_HOST } from "../../../src/core/maintenance/pulse-operations.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import { collectBetweenSteps } from "../../../src/core/runtime/collect-garbage.ts";
import {
  DREAM_OWNER_STATE_DIR,
  DREAM_PASS_LOCK,
  type PlatformDirsEnv,
} from "../../../src/core/paths/index.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { initStore } from "../../../src/core/store/store-init.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { openTopics } from "../../../src/core/topics/index.ts";
import { openUpkeep } from "../../../src/core/upkeep/index.ts";
import { switchDevice } from "../../core/brain/store-only/fixtures.ts";
import { loadedBoardPageStep } from "../../helpers/board-page-step.ts";
import { TEST_BOARD } from "../../helpers/board-dream.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { VIEW_BOARD, VIEW_PULSE } from "../../helpers/pulse-operations.ts";

const { BOARD_HOST } = await openInstall().boardHost();

const door = await openDream().groups("owner", "creation", "pass", "operations", "replayStatus");
const operations = await door.loadDreamOperations();
const settings = await openPolicy({ vault: null, configPath: "unused" }).dreamSettings();
const topics = await openTopics().groups("questions", "step");
const { dreamPassHost, openDreamPassGroups } = await openUpkeep().dreamSteps();
const host = dreamPassHost(
  TEST_BOARD,
  VIEW_PULSE,
  VIEW_BOARD,
  VIEW_PASS_HOST,
  loadedBoardPageStep(),
  await openDreamPassGroups(),
  topics.topicDreamPassStep(await topics.loadTopicPassOperations()),
  collectBetweenSteps,
);

export const DEVICE_IDS = ["dev-a", "dev-b", "dev-c"] as const;
const REAL_NOW = Date.now;
const DAY_MS = 86_400_000;
/** Noon of window day 0. */
const START_MS = Date.UTC(2026, 4, 11, 12);
const STEP_MS = 1_000;
/** How far from the others a clock runs that writes an early or a late record. */
const SKEW_MS = 3_600_000;
const LOCK_WAIT_MS = "20";
const OWNER_KIND = "dream-owner-";
const RELEASED_KIND = "dream-owner-released";
const ADMISSION_KIND = "dream-admission";
/** The member of the door under whose frame the pass lock is taken. */
const LOCK_FRAME = "withDreamPassLock";
const LOCK_FRAME_DEPTH = 40;
/** A replay line that was cut while it was written. */
const CUT_LINE = '{"v":1,"kind":"dream-cov\n';
/** A process id no process of a test machine has. */
const GONE_PID = 2 ** 31 - 2;
const REMOVE_TREE = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 } as const;
const ENV_KEYS = [
  "O2B_DEVICE_ID",
  STORE_ROOT_ENV,
  "XDG_STATE_HOME",
  "LOCALAPPDATA",
  "HOME",
  "USERPROFILE",
  "OPEN_SECOND_BRAIN_CONFIG",
  "OPEN_SECOND_BRAIN_LOCK_WAIT_MS",
  "VAULT_DIR",
] as const;

/** What a device says about the role. */
export interface OwnerView {
  readonly readable: boolean;
  /** The number of the owner's device, -1 for none. */
  readonly owner: number;
  readonly pending: number;
  readonly via: string | null;
  readonly forced: boolean;
  /** By device, what became of its latest request. */
  readonly outcomes: Readonly<Record<number, string>>;
  /** Its own claim still waits one look. */
  readonly unsettled: boolean;
}

export interface GateAnswer {
  readonly passed: boolean;
  /** `owner`, `unbound`, `ran`, or the reason of the refusal. */
  readonly why: string;
}

export interface PassAnswer extends GateAnswer {
  /** The replay waits for what the last release names. */
  readonly waits: boolean;
  /** A window stopped at a source that could not be read whole. */
  readonly gap: boolean;
}

/** The loss of a device's process, thrown where the process would stop. */
class ProcessLost extends Error {}

interface Line {
  readonly text: string;
  readonly id: string;
  readonly kind: string;
}

function linesOf(path: string): Line[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((text) => text !== "")
    .map((text) => {
      const record = JSON.parse(text) as { id?: string; kind?: string };
      return { text, id: String(record.id), kind: String(record.kind) };
    });
}

const indexOf = (device: string | null | undefined): number =>
  (DEVICE_IDS as ReadonlyArray<string | null | undefined>).indexOf(device);

/** The last second of window day `day`. */
export const endOfDay = (day: number): Date => {
  const date = new Date(START_MS + day * DAY_MS);
  date.setUTCHours(23, 59, 59, 0);
  return date;
};

const dayIndex = (window: string): number =>
  Math.round((Date.parse(`${window.slice(0, 10)}T12:00:00.000Z`) - START_MS) / DAY_MS);

export class World {
  private readonly root = mkdtempSync(join(tmpdir(), "o2b-dream-owner-"));
  /** The wall clock every device reads; it moves with the machine's own. */
  private offset = START_MS - REAL_NOW();
  private copies = 0;

  constructor() {
    const template = join(this.root, "template", "store");
    mkdirSync(dirname(template), { recursive: true });
    initStore({ root: template, partitions: ["shared"] });
    for (const id of DEVICE_IDS) {
      const dir = this.dir(id);
      mkdirSync(join(dir, "home"), { recursive: true });
      cpSync(template, join(dir, "store"), { recursive: true });
      writeFileSync(join(dir, "config.yaml"), `agent_name: agent-${id}\n`);
      this.as(id, () => switchDevice(join(dir, "store"), id));
    }
  }

  close(): void {
    rmSync(this.root, REMOVE_TREE);
  }

  private dir(id: string): string {
    return join(this.root, id);
  }

  /** Run `fn` as the process of `id`, whose folder is `dir`, on the clock of this world. */
  private as<T>(id: string, fn: () => T, dir = this.dir(id)): T {
    const saved = ENV_KEYS.map((key) => process.env[key]);
    const clock = Date.now;
    process.env["O2B_DEVICE_ID"] = id;
    process.env[STORE_ROOT_ENV] = join(dir, "store");
    process.env["XDG_STATE_HOME"] = join(dir, "state");
    process.env["LOCALAPPDATA"] = join(dir, "state");
    process.env["HOME"] = join(dir, "home");
    process.env["USERPROFILE"] = join(dir, "home");
    process.env["OPEN_SECOND_BRAIN_CONFIG"] = join(dir, "config.yaml");
    process.env["OPEN_SECOND_BRAIN_LOCK_WAIT_MS"] = LOCK_WAIT_MS;
    delete process.env["VAULT_DIR"];
    Date.now = () => REAL_NOW() + this.offset;
    try {
      return fn();
    } finally {
      Date.now = clock;
      ENV_KEYS.forEach((key, index) => {
        const value = saved[index];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      });
    }
  }

  /** Move the clock on, so that what is written next follows what was written before. */
  private tick(): void {
    this.offset += STEP_MS;
  }

  private place(dir: string) {
    return machinePlace(join(dir, "config.yaml"));
  }

  /** The device's store, opened as its process. */
  private open(id: string, dir = this.dir(id)) {
    const dirs: PlatformDirsEnv = processDirsEnv();
    return openStore({ root: join(dir, "store"), device: id, dirs });
  }

  /** `fn` on a copy of the device, to look at or to write on, gone afterwards. */
  private onCopy<T>(id: string, fn: (dir: string) => T): T {
    this.copies += 1;
    const dir = join(this.root, `copy-${this.copies}`);
    cpSync(this.dir(id), dir, { recursive: true });
    try {
      return this.as(id, () => fn(dir), dir);
    } finally {
      rmSync(dir, REMOVE_TREE);
    }
  }

  // The shards of the settings stream.

  private settingsDir(holder: string, sender: string, dir = this.dir(holder)): string {
    return join(dir, "store", "shared", "settings", sender);
  }

  private shard(holder: string, sender: string, dir = this.dir(holder)): string | null {
    const folder = this.settingsDir(holder, sender, dir);
    const names = existsSync(folder) ? readdirSync(folder) : [];
    if (names.length > 1) throw new Error(`${sender} wrote more than one settings shard`);
    return names.length === 0 ? null : join(folder, names[0]!);
  }

  /** The owner records of `sender` that `holder` holds, each once. */
  private owned(holder: string, sender: string): Line[] {
    const path = this.shard(holder, sender);
    const seen = new Set<string>();
    return (path === null ? [] : linesOf(path)).filter((line) => {
      if (!line.kind.startsWith(OWNER_KIND) || seen.has(line.id)) return false;
      seen.add(line.id);
      return true;
    });
  }

  private put(holder: string, sender: string, name: string, text: string): void {
    const folder = this.settingsDir(holder, sender);
    mkdirSync(folder, { recursive: true });
    appendFileSync(join(folder, name), `${text}\n`);
  }

  /** How many owner records of `sender` `holder` holds. */
  held(holder: number, sender: number): number {
    return this.owned(DEVICE_IDS[holder]!, DEVICE_IDS[sender]!).length;
  }

  /** The next record of the sender's shard reaches the holder. */
  deliver(holder: number, sender: number): void {
    const to = DEVICE_IDS[holder]!;
    const from = DEVICE_IDS[sender]!;
    const next = this.owned(from, from)[this.held(holder, sender)];
    if (next === undefined) throw new Error(`${from} wrote nothing more`);
    this.put(to, from, basename(this.shard(from, from)!), next.text);
  }

  /** The record of that sender that reached the holder last reaches it again. */
  repeat(holder: number, sender: number): void {
    const to = DEVICE_IDS[holder]!;
    const from = DEVICE_IDS[sender]!;
    const last = this.owned(to, from).at(-1);
    if (last === undefined) throw new Error(`${to} holds nothing of ${from}`);
    this.put(to, from, basename(this.shard(to, from)!), last.text);
  }

  // Protocol actions.

  /** The device that creates the brain claims it. */
  create(device: number): void {
    const id = DEVICE_IDS[device]!;
    this.tick();
    const claim = this.as(id, () =>
      door.claimDreamOwnerOnCreate(join(this.dir(id), "store"), this.place(this.dir(id))),
    );
    if (!claim.claimed) throw new Error(claim.message);
  }

  /**
   * A record the device wrote while it held only the first record of each
   * device in `saw`: a claim of a brain without an owner, or a forced claim
   * or a request against the owner it saw. `early` writes it on a clock
   * behind every record of the others.
   */
  write(
    device: number,
    what: "claim" | "force" | "request",
    saw: ReadonlyArray<number>,
    options: { readonly early?: boolean; readonly agent?: string } = {},
  ): void {
    const id = DEVICE_IDS[device]!;
    const before = this.offset;
    if (options.early === true) this.offset -= SKEW_MS;
    else this.tick();
    const written = this.onCopy(id, (dir) => {
      rmSync(join(dir, "store", "shared", "settings"), REMOVE_TREE);
      for (const other of saw) {
        const from = DEVICE_IDS[other]!;
        const folder = this.settingsDir(id, from, dir);
        mkdirSync(folder, { recursive: true });
        const first = this.owned(from, from)[0]!;
        writeFileSync(join(folder, basename(this.shard(from, from)!)), `${first.text}\n`);
      }
      const taken = door.takeDreamOwner(this.open(id, dir), options.agent ?? `agent-${id}`, {
        writer: "tester",
        authority: "human",
        force: what === "force",
      });
      const wanted = { claim: "taken", force: "forced", request: "requested" }[what];
      if (taken.status !== wanted) throw new Error(`${id}: the ${what} was ${taken.status}`);
      const shard = this.shard(id, id, dir)!;
      return { name: basename(shard), text: linesOf(shard).at(-1)!.text };
    });
    if (options.early === true) this.offset = before;
    this.put(id, id, written.name, written.text);
  }

  /** The owner gives the role up to nobody. */
  relinquish(device: number, options: { readonly late?: boolean } = {}): string {
    const id = DEVICE_IDS[device]!;
    const skew = options.late === true ? SKEW_MS : 0;
    this.tick();
    this.offset += skew;
    const { status } = this.as(id, () =>
      door.releaseDreamOwner(this.open(id), { writer: "tester" }),
    );
    this.offset -= skew;
    return status;
  }

  /** The look of the background maintenance; the device the role went to, or -1. */
  look(device: number, underLock?: () => void): number {
    const id = DEVICE_IDS[device]!;
    this.tick();
    return this.as(id, () =>
      indexOf(
        this.atPassLock(underLock, () => door.maintainDreamOwner(null, this.place(this.dir(id)))),
      ),
    );
  }

  /** A look whose process is lost where `underLock` ends: after its first read, before its append. */
  lookAndCrash(device: number, underLock: () => void): void {
    try {
      this.look(device, () => {
        underLock();
        throw new ProcessLost("the process is gone");
      });
    } catch (err) {
      if (!(err instanceof ProcessLost)) throw err;
      this.crash(device);
      return;
    }
    throw new Error("the look outlived its process");
  }

  /** The live gate. */
  gate(device: number): GateAnswer {
    const id = DEVICE_IDS[device]!;
    this.tick();
    return this.as(id, () => {
      try {
        const gate = door.assertDreamOwner(null, { live: true, place: this.place(this.dir(id)) });
        return { passed: true, why: gate.status };
      } catch (err) {
        if (!(err instanceof door.DreamNotOwnerError)) throw err;
        return { passed: false, why: err.reason };
      }
    });
  }

  /**
   * A live pass of the device at the end of window day `day`. `underLock`
   * runs after its gate answered and before it looks again under the lock.
   */
  pass(device: number, day: number, underLock?: () => void): PassAnswer {
    const id = DEVICE_IDS[device]!;
    this.tick();
    return this.as(id, () => {
      const options = {
        operations,
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        place: this.place(this.dir(id)),
        now: endOfDay(day),
      } as DreamOptions;
      try {
        const summary = this.atPassLock(underLock, () => door.dream(null, options, host));
        const warned = (code: string): boolean => summary.warnings.some((w) => w.code === code);
        return {
          passed: true,
          why: "ran",
          waits: warned("dream-replay-waiting-sync"),
          gap: warned("dream-replay-gap"),
        };
      } catch (err) {
        if (!(err instanceof door.DreamNotOwnerError)) throw err;
        return { passed: false, why: err.reason, waits: false, gap: false };
      }
    });
  }

  /**
   * `fn`, with `between` run once when the device first reads its clock to
   * take its pass lock: after every read made before the lock, and before
   * the first one made under it.
   */
  private atPassLock<T>(between: (() => void) | undefined, fn: () => T): T {
    if (between === undefined) return fn();
    const clock = Date.now;
    const depth = Error.stackTraceLimit;
    let due = true;
    Error.stackTraceLimit = LOCK_FRAME_DEPTH;
    Date.now = () => {
      if (due && new Error("where the clock is read").stack?.includes(LOCK_FRAME) === true) {
        due = false;
        between();
      }
      return clock();
    };
    try {
      const answer = fn();
      if (due) throw new Error("the call never took the pass lock");
      return answer;
    } finally {
      Error.stackTraceLimit = depth;
      Date.now = clock;
    }
  }

  // Environment actions.

  /** Plant the pass lock of a process that runs (`live`) or is gone, or remove it. */
  setLock(device: number, holder: "none" | "live" | "gone"): void {
    const id = DEVICE_IDS[device]!;
    const state = this.as(id, () => this.open(id).deviceStateDir);
    const path = join(state, DREAM_OWNER_STATE_DIR, `${DREAM_PASS_LOCK}.holder`);
    rmSync(path, { force: true });
    if (holder === "none") return;
    mkdirSync(dirname(path), { recursive: true });
    const pid = holder === "live" ? process.pid : GONE_PID;
    const at = REAL_NOW() + this.offset;
    writeFileSync(path, JSON.stringify({ pid, started: null, at, token: "planted" }));
  }

  /** The device's process stops: a process that is gone leaves its pass lock behind. */
  crash(device: number): void {
    this.setLock(device, "gone");
  }

  /** Put a link under the name of the device's own settings shard, or put the shard back. */
  setSettingsUnreadable(device: number, unreadable: boolean): void {
    const id = DEVICE_IDS[device]!;
    const aside = join(this.dir(id), "settings-aside");
    if (unreadable === existsSync(aside)) return;
    const path = this.shard(id, id)!;
    if (unreadable) {
      renameSync(path, aside);
      symlinkSync(aside, path);
    } else {
      rmSync(path);
      renameSync(aside, path);
    }
  }

  // The replay.

  private replayShard(id: string): string {
    const folder = join(this.dir(id), "store", "shared", "dream-replay", id);
    const names = existsSync(folder) ? readdirSync(folder) : [];
    if (names.length !== 1) throw new Error(`${id} has ${names.length} replay shards, not one`);
    return join(folder, names[0]!);
  }

  /** An event of the device, so that the admission of its first window names a shard. */
  writeSource(device: number): void {
    const id = DEVICE_IDS[device]!;
    this.tick();
    this.as(id, () =>
      appendRecord(this.open(id), {
        partition: "shared",
        stream: "events",
        kind: "signal",
        agent: "tester",
        body: {
          id: `sig-2026-05-11-${id}`,
          path: `Brain/inbox/sig-2026-05-11-${id}.md`,
          staged: false,
          frontmatter: {
            kind: "brain-signal",
            id: `sig-2026-05-11-${id}`,
            created_at: "2026-05-11T10:00:00.000Z",
            tags: ["brain/signal"],
            topic: "naming",
            signal: "positive",
            agent: "tester",
            principle: "Name a file after what it holds.",
            scope: "writing",
            source: [],
          },
          raw: "Name a file after what it holds.",
          raw_shape: "bare",
        },
      }),
    );
  }

  /** The sender's replay records reach the holder, with or without the admissions among them. */
  deliverReplay(holder: number, sender: number, admissions: boolean): void {
    const from = DEVICE_IDS[sender]!;
    const path = this.replayShard(from);
    const folder = join(this.dir(DEVICE_IDS[holder]!), "store", "shared", "dream-replay", from);
    mkdirSync(folder, { recursive: true });
    const lines = linesOf(path).filter((line) => admissions || line.kind !== ADMISSION_KIND);
    writeFileSync(join(folder, basename(path)), lines.map((line) => `${line.text}\n`).join(""));
  }

  /** The shards the sender's newest admission names and how far it read each. */
  private sources(sender: number): Array<{ readonly parts: string[]; readonly offset: number }> {
    const admission = linesOf(this.replayShard(DEVICE_IDS[sender]!)).findLast(
      (line) => line.kind === ADMISSION_KIND,
    );
    if (admission === undefined) return [];
    const { body } = JSON.parse(admission.text) as {
      body: { positions: Array<{ partition: string; shard: string; offset: number }> };
    };
    return body.positions.map(({ partition, shard, offset }) => ({
      parts: [partition, ...shard.split("/")],
      offset,
    }));
  }

  /** The shards that admission names reach the holder, whole or short of the last line it read. */
  deliverSources(holder: number, sender: number, options: { readonly short?: boolean } = {}): void {
    for (const { parts, offset } of this.sources(sender)) {
      const target = join(this.dir(DEVICE_IDS[holder]!), "store", ...parts);
      mkdirSync(dirname(target), { recursive: true });
      const bytes = readFileSync(join(this.dir(DEVICE_IDS[sender]!), "store", ...parts));
      const end = options.short === true ? bytes.lastIndexOf("\n", offset - 2) + 1 : bytes.length;
      writeFileSync(target, bytes.subarray(0, end));
    }
  }

  /** Cut a line at the end of the device's own replay shard, or mend it. */
  setCoverageUnreadable(device: number, unreadable: boolean): void {
    const path = this.replayShard(DEVICE_IDS[device]!);
    const text = readFileSync(path, "utf8");
    const cut = text.endsWith(CUT_LINE);
    if (unreadable && !cut) appendFileSync(path, CUT_LINE);
    if (!unreadable && cut) writeFileSync(path, text.slice(0, -CUT_LINE.length));
  }

  // Observations.

  /** The role as the device sees it. */
  view(device: number): OwnerView {
    const id = DEVICE_IDS[device]!;
    return this.onCopy(id, (dir) => {
      const status = door.dreamOwnerStatus(null, { look: false, settings }, this.place(dir));
      if (status.reason === "unreadable-settings") {
        return {
          readable: false,
          owner: -1,
          pending: -1,
          via: null,
          forced: false,
          outcomes: {},
          unsettled: false,
        };
      }
      const state = door.readDreamOwner(this.open(id, dir));
      return {
        readable: true,
        owner: indexOf(state.owner?.device),
        pending: indexOf(state.pending?.device),
        via: state.via,
        forced: state.forced,
        outcomes: Object.fromEntries(
          [...state.requests].map(([who, request]) => [indexOf(who), request.outcome]),
        ),
        unsettled: status.unsettled,
      };
    });
  }

  /** The newest window day the device holds the coverage of (-1 for none), and whether it waits. */
  replay(device: number): { readonly covered: number; readonly waits: boolean } {
    return this.onCopy(DEVICE_IDS[device]!, (dir) => {
      const status = door.replayStatus(null, { place: this.place(dir), now: endOfDay(9) });
      if (!status.available) throw new Error(status.message);
      return {
        covered: status.lastCovered === null ? -1 : dayIndex(status.lastCovered),
        waits: status.waitingForSync !== null,
      };
    });
  }

  /** The releases the device wrote: the successor (-1 for none) and the window day each names. */
  releases(device: number): Array<{ readonly to: number; readonly covered: number }> {
    const id = DEVICE_IDS[device]!;
    return this.owned(id, id)
      .filter((line) => line.kind === RELEASED_KIND)
      .map((line) => {
        const { body } = JSON.parse(line.text) as {
          body: { to: string | null; covered: { window: string } | null };
        };
        return {
          to: indexOf(body.to),
          covered: body.covered === null ? -1 : dayIndex(body.covered.window),
        };
      });
  }
}
