/**
 * The end of a session on the real hooks: the host starts one command, and
 * the worker behind it writes the end's line, ends the session's lines on
 * the pulse board and promotes the gaps. Each part counts once, whatever
 * the host does to the hook, however often it fires, and beside an older
 * hooks file that still names three commands.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { RECALL_CHANNEL } from "../../src/core/audit/gate-telemetry.ts";
import { brainGapTasksDir } from "../../src/core/brain/paths.ts";
import { CAPTURE_OUTBOX_MAX_ENTRIES } from "../../src/core/delivery/anticipatory-queue.ts";
import { openPulse } from "../../src/core/pulse/index.ts";
import { openSearch } from "../../src/core/search/index.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import { clockFilePath } from "../../src/core/store/clock-store.ts";
import { acquireDirLock, STORE_LOCK_STALE_MS } from "../../src/core/store/local-lock.ts";
import { listLaneFiles, readLaneText } from "../../src/core/store/lane-pages.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { newUlid } from "../../src/core/store/ulid.ts";
import { sessionKey } from "../../src/core/text/index.ts";
import { bindVaultToStore } from "../../src/core/vault-adapter/vault-binding.ts";
import { logLines } from "../core/brain/fixtures/event-capture.ts";
import { parkedIn, put, waitingIn } from "../core/delivery/fixtures/outbox.ts";
import { END_PART_FLAG } from "../../hooks/lib/session-end-part.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { IS_WINDOWS } from "../helpers/platform.ts";
import { windowsProcesses } from "../helpers/windows-processes.ts";
import {
  CAPTURE_HOOK,
  type CaptureMachine,
  holdWorkerLock,
  cleanUpMachines,
  makeCaptureMachine,
  processesEnded,
  runHook,
  seenByHost,
  settled,
  SILENT,
  waitFor,
} from "./fixtures/capture-machine.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const HOOKS = dirname(CAPTURE_HOOK);
const PULSE_END = join(HOOKS, "pulse-session-end.ts");
const GAP_PROMOTE = join(HOOKS, "gap-promote.ts");
const { foldPulse, PULSE_STATE_DIR, PULSE_STREAM, readPulseRecords } = await openPulse().groups(
  "board",
  "fold",
  "listing",
);
const { emitRecallTelemetry } = await openSearch().recallTelemetry();
/** The lock in the board's folder that ending the lines of a session takes. */
const BOARD_LOCK = "refresh";
const WORKER = { args: ["--worker"] };
/** How long the strictest host lets the hook of an end run. */
const HOST_END_MS = 3_000;
const DEVICE = "dev-a";
const GAP = "tide tables";

const machines: CaptureMachine[] = [];

/** A machine whose project `alpha` shows work lines of two sessions, and whose recalls missed one topic. */
function machine(): CaptureMachine {
  const made = makeCaptureMachine("store");
  // The second part of an end works only when it is switched on.
  const at = { ...made, env: { ...made.env, OPEN_SECOND_BRAIN_GAP_LOOP_ENABLED: "true" } };
  machines.push(at);
  mkdirSync(join(alphaOf(at), ".git"), { recursive: true });
  const project = newUlid(Date.now());
  append(at, "pulse-project", {
    key: "alpha",
    id: project,
    name: "alpha",
    letters: "al",
    origin: "repository",
  });
  for (const session of ["ending", "staying"]) {
    append(at, "pulse-lines-session", {
      project_id: project,
      session: sessionKey(session),
      now: session,
      recent: [],
      next: [],
    });
  }
  for (let hours = 1; hours <= 3; hours++) {
    emitRecallTelemetry(at.vault, {
      host: "test",
      channel: RECALL_CHANNEL.cli,
      mode: "search",
      status: "empty",
      durationMs: 0,
      resultCount: 0,
      gaps: [GAP],
      createdAt: new Date(Date.now() - hours * 3_600_000).toISOString(),
    });
  }
  return at;
}
afterEach(() => cleanUpMachines(machines));

const alphaOf = (at: CaptureMachine): string => join(at.parent, "work", "alpha");
const storeOf = (at: CaptureMachine) => openStore({ root: at.storeRoot, device: DEVICE });

function append(at: CaptureMachine, kind: string, body: Record<string, unknown>): void {
  appendRecord(storeOf(at), {
    partition: "shared",
    stream: PULSE_STREAM,
    kind,
    agent: "seed",
    body: { authority: "agent", ...body },
  });
}

const event = (at: CaptureMachine, name: string, more: object = {}): Record<string, unknown> => ({
  hook_event_name: name,
  session_id: "ending",
  cwd: alphaOf(at),
  ...more,
});
const end = (at: CaptureMachine): Record<string, unknown> =>
  event(at, "SessionEnd", { reason: "exit" });

/** The sessions whose work lines the board shows. */
function shown(at: CaptureMachine): string[] {
  const { records } = readPulseRecords(storeOf(at));
  const group = foldPulse(records, { now: Date.now() }).groups.get("alpha");
  return (group?.sessions ?? []).map(({ lines }) => String(lines.now)).toSorted();
}

const events = (at: CaptureMachine): string[] =>
  logLines(at).map(({ body }) => String(body["event"]));

/** The topic of every gap task of the vault. */
function gaps(at: CaptureMachine): string[] {
  const folder = brainGapTasksDir(at.vault);
  return listLaneFiles(at.vault, folder).map((name) => {
    const [, topic] =
      /^gap_topic: *"?(.*?)"?$/m.exec(readLaneText(at.vault, join(folder, name)) ?? "") ?? [];
    return topic ?? name;
  });
}

/** Everything the three parts of one end leave: the line, the board and the gap task. */
const whole = (at: CaptureMachine): object => ({
  events: events(at),
  shown: shown(at),
  gaps: gaps(at),
});
const ONCE = { events: ["SessionEnd"], shown: ["staying"], gaps: [GAP] };

function hold(lock: string, label: string): () => void {
  mkdirSync(dirname(lock), { recursive: true });
  return acquireDirLock(lock, {
    staleMs: STORE_LOCK_STALE_MS,
    budgetMs: 0,
    label,
    remedy: "-",
  });
}

/** Hold the lock the end of the board's lines takes, and no other part does. */
const holdBoard = (at: CaptureMachine): (() => void) =>
  hold(join(storeOf(at).deviceStateDir, PULSE_STATE_DIR, BOARD_LOCK), "board lock");

const workerPid = (at: CaptureMachine): number =>
  (JSON.parse(readFileSync(join(at.outbox, "locks", "worker.holder"), "utf8")) as { pid: number })
    .pid;

/**
 * Whether the worker `pid` has started a part of the end: it then only waits
 * for that process and holds no lock of the store. The line of the end alone
 * does not say so, since it can be read before its writer gives its locks back.
 */
function waitsForPart(pid: number): boolean {
  if (IS_WINDOWS) {
    return windowsProcesses().some(
      ({ parent, program }) => parent === pid && /^bun/i.test(program),
    );
  }
  const listed = Bun.spawnSync(["ps", "-A", "-o", "ppid=", "-o", "args="]).stdout.toString();
  return listed
    .split("\n")
    .some((line) => Number.parseInt(line, 10) === pid && line.includes(END_PART_FLAG));
}

describe("one command at the end of a session", () => {
  test("the worker writes the line, ends the board's lines and promotes the gaps", async () => {
    const at = machine();
    expect(whole(at)).toEqual({ events: [], shown: ["ending", "staying"], gaps: [] });
    expect(seenByHost(await runHook(at, end(at)))).toEqual(SILENT);
    expect(await waitFor(() => settled(at))).toBe(true);
    expect(whole(at)).toEqual(ONCE);
    expect(parkedIn(at.outbox)).toEqual([]);
  });

  test("a folder that is gone before the end is captured: its session's lines end all the same", async () => {
    const at = machine();
    const release = holdWorkerLock(at);
    await runHook(at, end(at), { cwd: alphaOf(at) });
    release();
    rmSync(alphaOf(at), { recursive: true });
    await runHook(at, null, WORKER);
    expect(whole(at)).toEqual(ONCE);
  });

  test("with the hand-over switched off the hook runs all three parts itself", async () => {
    const at = machine();
    const inline = { env: { OPEN_SECOND_BRAIN_SESSION_CAPTURE_DEFER: "0" } };
    expect(seenByHost(await runHook(at, end(at), inline))).toEqual(SILENT);
    expect(whole(at)).toEqual(ONCE);
  });

  test("a store that is held as long as the hook runs: the hook is back in three seconds, the line follows", async () => {
    const at = machine();
    const release = hold(clockFilePath(storeOf(at).deviceStateDir, DEVICE), "store lock");
    const { ms, ...seen } = await runHook(at, end(at));
    expect(seen).toEqual(SILENT);
    expect(ms).toBeLessThan(HOST_END_MS);
    expect(events(at)).toEqual([]);
    release();
    expect(await waitFor(() => settled(at))).toBe(true);
    expect(whole(at)).toEqual(ONCE);
  });

  test("a worker killed between the parts: the next one does the rest, and the line stays one", async () => {
    const at = machine();
    const release = holdBoard(at);
    await runHook(at, end(at));
    expect(await waitFor(() => events(at).length > 0)).toBe(true);
    const worker = workerPid(at);
    expect(await waitFor(() => waitsForPart(worker))).toBe(true);
    process.kill(worker, "SIGKILL");
    await processesEnded(at.env);
    expect(waitingIn(at.outbox)).toEqual([expect.stringMatching(/-a1\.json$/)]);
    expect(whole(at)).toEqual({ events: ["SessionEnd"], shown: ["ending", "staying"], gaps: [] });
    release();
    await runHook(at, null, WORKER);
    expect(waitingIn(at.outbox)).toEqual([]);
    expect(whole(at)).toEqual(ONCE);
  });

  // A process group and its signal are POSIX; macOS has no `setsid` command.
  test.skipIf(IS_WINDOWS || Bun.which("setsid") === null)(
    "a host that kills the hook's process group after the hand-over loses no part of it",
    async () => {
      const at = machine();
      const release = hold(clockFilePath(storeOf(at).deviceStateDir, DEVICE), "store lock");
      const hook = Bun.spawn(["setsid", process.execPath, "run", CAPTURE_HOOK], {
        cwd: join(at.parent, "work"),
        env: at.env,
        stdin: Buffer.from(JSON.stringify(end(at))),
        stdout: "ignore",
        stderr: "ignore",
      });
      // The worker runs once it has claimed the entry, and cannot write yet.
      const claimed = (): boolean => waitingIn(at.outbox).some((name) => name.endsWith("-a1.json"));
      expect(await waitFor(claimed)).toBe(true);
      try {
        process.kill(-hook.pid, "SIGKILL");
      } catch {
        // It has ended already.
      }
      await hook.exited;
      expect(events(at)).toEqual([]);
      release();
      expect(await waitFor(() => settled(at))).toBe(true);
      expect(whole(at)).toEqual(ONCE);
    },
  );
});

describe("an end that is told more than once, or was none", () => {
  test("two firings of one end leave what one leaves", async () => {
    const at = machine();
    await Promise.all([runHook(at, end(at)), runHook(at, end(at))]);
    expect(await waitFor(() => settled(at))).toBe(true);
    expect(whole(at)).toEqual(ONCE);
  });

  test("a session that was resumed before its end is captured keeps its lines", async () => {
    const at = machine();
    const release = holdWorkerLock(at);
    await runHook(at, end(at));
    await runHook(at, event(at, "SessionStart", { source: "resume" }));
    release();
    await runHook(at, null, WORKER);
    expect(whole(at)).toEqual({
      events: ["SessionEnd", "SessionStart"],
      shown: ["ending", "staying"],
      gaps: [GAP],
    });
    // Its own end comes later, and is another one.
    await runHook(at, end(at));
    expect(await waitFor(() => settled(at))).toBe(true);
    expect(whole(at)).toEqual({ ...ONCE, events: ["SessionEnd", "SessionStart", "SessionEnd"] });
  });

  describe("a session that starts under the launcher's name of the one that ended", () => {
    const NAMED = { OPEN_SECOND_BRAIN_SESSION_ID: "ending" };
    const first = (at: CaptureMachine) => ({ ...end(at), session_id: "first" });
    const next = (at: CaptureMachine) =>
      event(at, "SessionStart", { session_id: "second", source: "clear" });

    test.each([
      ["waits behind the end", {}],
      ["was captured before the end", { OPEN_SECOND_BRAIN_SESSION_CAPTURE_DEFER: "0" }],
    ])("and %s keeps the lines, which are its own by then", async (_, how) => {
      const at = machine();
      const release = holdWorkerLock(at);
      await runHook(at, first(at), { env: NAMED });
      await runHook(at, next(at), { env: { ...NAMED, ...how } });
      release();
      await runHook(at, null, WORKER);
      expect(events(at).toSorted()).toEqual(["SessionEnd", "SessionStart"]);
      expect(shown(at)).toEqual(["ending", "staying"]);
      expect(gaps(at)).toEqual([GAP]);
      expect(waitingIn(at.outbox)).toEqual([]);
    });

    test("does not count when it is a child or has another name", async () => {
      const at = machine();
      const release = holdWorkerLock(at);
      await runHook(at, first(at), { env: NAMED });
      await runHook(at, next(at), { env: { ...NAMED, OPEN_SECOND_BRAIN_SESSION_ROLE: "child" } });
      await runHook(at, next(at), { env: { OPEN_SECOND_BRAIN_SESSION_ID: "another" } });
      release();
      await runHook(at, null, WORKER);
      expect(shown(at)).toEqual(["staying"]);
      expect(waitingIn(at.outbox)).toEqual([]);
    });
  });

  test("an installed hooks file that still names three commands leaves what one leaves", async () => {
    const at = machine();
    const release = holdWorkerLock(at);
    const old = await Promise.all(
      [CAPTURE_HOOK, PULSE_END, GAP_PROMOTE].map((hook) => runHook(at, end(at), { hook })),
    );
    expect(old.map(seenByHost)).toEqual([SILENT, SILENT, SILENT]);
    // The two older commands did their parts; the worker does them again.
    expect(whole(at)).toEqual({ ...ONCE, events: [] });
    release();
    await runHook(at, null, WORKER);
    expect(waitingIn(at.outbox)).toEqual([]);
    expect(whole(at)).toEqual(ONCE);
  });
});

describe("a part the store refuses", () => {
  test("the end waits for it, spends no attempt and is written once", async () => {
    const at = machine();
    const release = holdBoard(at);
    await runHook(at, end(at));
    await processesEnded(at.env);
    for (let run = 0; run < 3; run++) {
      // oxlint-disable-next-line no-await-in-loop -- one worker after the other
      await runHook(at, null, WORKER);
    }
    // One part refused stops neither the line nor the other part.
    expect(whole(at)).toEqual({ ...ONCE, shown: ["ending", "staying"] });
    expect(waitingIn(at.outbox)).toEqual([expect.not.stringMatching(/-a\d\.json$/)]);
    release();
    await runHook(at, null, WORKER);
    expect(waitingIn(at.outbox)).toEqual([]);
    expect(whole(at)).toEqual(ONCE);
  });

  test("a part answers the worker with an exit code, and a host with none", async () => {
    const at = machine();
    const release = holdBoard(at);
    const part = { hook: PULSE_END, args: ["--end-part"] };
    expect(await runHook(at, end(at), part)).toMatchObject({ stdout: "", exit: 75 });
    expect(await runHook(at, end(at), { hook: PULSE_END })).toMatchObject({ exit: 0 });
    release();
    expect(await runHook(at, end(at), part)).toMatchObject({ stdout: "", exit: 0 });
  });

  test("for a vault that is not the bound one, only while half of the outbox is free", async () => {
    const at = machine();
    // Of an ignored session nothing is written, so its end passes and the gaps are refused.
    appendFileSync(at.configPath, 'sessions_ignore_patterns: "ending"\n');
    const bound = join(at.parent, "bound");
    mkdirSync(bound);
    bindVaultToStore(bound, { configPath: at.configPath });
    const release = holdWorkerLock(at);
    await runHook(at, end(at));
    release();
    await runHook(at, null, WORKER);
    expect(waitingIn(at.outbox)).toEqual([expect.not.stringMatching(/-a\d\.json$/)]);
    expect(events(at)).toEqual([]);
    // Entries of a later version take room, and no worker of this one tries them.
    for (let i = 1; i < CAPTURE_OUTBOX_MAX_ENTRIES / 2; i++) {
      // oxlint-disable-next-line no-await-in-loop -- the entries keep their order
      const { name, entry } = await put(at.outbox, { at: Date.now() + i, session: "other" });
      writeFileSync(join(at.outbox, name), JSON.stringify({ ...entry, version: 99 }));
    }
    await runHook(at, null, WORKER);
    const ends = waitingIn(at.outbox).filter((name) => name.includes("-end-"));
    expect(ends).toEqual([expect.stringMatching(/-a1\.json$/)]);
  });

  test("a part that fails for good spends the attempts of its end, and the end is set aside", async () => {
    const at = machine();
    // A file where the board keeps its folder on this device.
    writeFileSync(join(storeOf(at).deviceStateDir, PULSE_STATE_DIR), "a file is in the way");
    await runHook(at, end(at));
    await processesEnded(at.env);
    for (let run = 0; run < 2; run++) {
      // oxlint-disable-next-line no-await-in-loop -- one worker after the other
      await runHook(at, null, WORKER);
    }
    expect(waitingIn(at.outbox)).toEqual([]);
    expect(parkedIn(at.outbox)).toHaveLength(2);
    expect(events(at)).toEqual(["SessionEnd"]);
    expect(gaps(at)).toEqual([GAP]);
  });
});
