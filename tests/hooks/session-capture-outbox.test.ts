/**
 * What becomes of an event on the real hook: `session-capture` puts it into
 * the outbox of this machine and returns, a worker it started captures it.
 * Each hook here is a process of its own on a scratch machine. The outbox by
 * itself, with a capture that stands in for the real one, is in
 * `tests/core/delivery/capture-outbox.test.ts`.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";

import { anticipatoryCachePath } from "../../src/core/delivery/anticipatory-cache.ts";
import {
  CAPTURE_OUTBOX_MAX_ENTRIES,
  handOverEvent,
} from "../../src/core/delivery/anticipatory-queue.ts";
import { setConfigJsonValue } from "../../src/core/config.ts";
import { holdMigrationGate, releaseMigrationGate } from "../../src/core/migration-gate.ts";
import {
  DECLARED_PATTERNS_SETTING,
  DREAM_RUN_ENV,
  dreamSessionLine,
} from "../../src/core/paths/index.ts";
import { clockFilePath } from "../../src/core/store/clock-store.ts";
import { acquireDirLock, STORE_LOCK_STALE_MS } from "../../src/core/store/local-lock.ts";
import { readPartition } from "../../src/core/store/state-digest.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { bindVaultToStore } from "../../src/core/vault-adapter/vault-binding.ts";
import { lineIds, logLines, signals } from "../core/brain/fixtures/event-capture.ts";
import { parkedIn, put, waitingIn } from "../core/delivery/fixtures/outbox.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { FAKE_VENDOR_KEY } from "../helpers/fake-credentials.ts";
import { CHMOD_CANNOT_DENY, IS_WINDOWS } from "../helpers/platform.ts";
import {
  CAPTURE_HOOK,
  type CaptureMachine,
  holdWorkerLock,
  cleanUpMachines,
  makeCaptureMachine,
  processesEnded,
  outboxText,
  runHook,
  seenByHost,
  settled,
  SILENT,
  waitFor,
} from "./fixtures/capture-machine.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const FIXTURES = join(import.meta.dir, "fixtures");
const CLI = join(import.meta.dir, "..", "..", "src", "cli", "main.ts");
/** Every worker the hook starts is recorded, never run. */
const RECORD_SPAWNS = join(FIXTURES, "record-spawns-preload.ts");
/** No worker can be started. */
const FAIL_SPAWN = join(FIXTURES, "fail-spawn-preload.ts");

const INLINE = { OPEN_SECOND_BRAIN_SESSION_CAPTURE_DEFER: "0" };
const WORKER = { args: ["--worker"] };

/**
 * Run workers until `count` events wait, a few times at most. The hook before
 * may have left a worker behind that a second one gives way to, and macOS does
 * not show it before it has its lock, so each turn waits for the lock's end.
 */
async function workUntilWaiting(
  at: CaptureMachine,
  count: number,
  env: Readonly<Record<string, string>>,
): Promise<void> {
  for (let run = 0; run < 4; run++) {
    // oxlint-disable-next-line no-await-in-loop -- one worker after the other
    await processesEnded(at.env);
    if (waitingIn(at.outbox).length <= count) return;
    // oxlint-disable-next-line no-await-in-loop -- one worker after the other
    await runHook(at, null, { ...WORKER, env });
  }
}
const DAY = 24 * 60 * 60_000;

const machines: CaptureMachine[] = [];
function machine(brain: "store" | "vault" = "store"): CaptureMachine {
  const made = makeCaptureMachine(brain);
  machines.push(made);
  return made;
}
afterEach(() => cleanUpMachines(machines));

const prompt = (text: string, session = "s1"): Record<string, unknown> => ({
  hook_event_name: "UserPromptSubmit",
  session_id: session,
  prompt: text,
});
const marker = (topic: string): string =>
  `@o2b feedback positive topic=${topic} principle=${topic}`;

/** The topics of every signal, one per signal. */
const topics = (at: CaptureMachine): string[] => signals(at).map((signal) => signal.split(" ")[0]!);

/** Hold the lock every store write takes first, as a live writer would. */
function holdStoreLock(at: CaptureMachine): () => void {
  const { deviceStateDir } = openStore({ root: at.storeRoot, device: "dev-a" });
  const clock = clockFilePath(deviceStateDir, "dev-a");
  mkdirSync(dirname(clock), { recursive: true });
  return acquireDirLock(clock, {
    staleMs: STORE_LOCK_STALE_MS,
    budgetMs: 0,
    label: "store lock",
    remedy: "-",
  });
}

/** Take the write permission from every folder and file below `root`; returns its end. */
function readOnly(root: string): () => void {
  const paths = [
    root,
    ...readdirSync(root, { recursive: true }).map((name) => join(root, `${name}`)),
  ];
  const isDir = (path: string): boolean => statSync(path).isDirectory();
  for (const path of paths.toReversed()) chmodSync(path, isDir(path) ? 0o500 : 0o400);
  return () => {
    for (const path of paths) chmodSync(path, isDir(path) ? 0o700 : 0o600);
  };
}

describe("the hand-over", () => {
  for (const brain of ["store", "vault"] as const) {
    test(`a prompt on a machine with a ${brain} is stored once, and nothing is left behind`, async () => {
      const at = machine(brain);
      expect(seenByHost(await runHook(at, prompt(marker("tabs"))))).toEqual(SILENT);
      expect(await waitFor(() => settled(at))).toBe(true);
      expect(topics(at)).toEqual(["tabs"]);
      expect(lineIds(at)).toEqual([expect.stringMatching(/^[0-9a-f]{32}: UserPromptSubmit$/)]);
      expect(parkedIn(at.outbox)).toEqual([]);
      expect(readdirSync(at.temp)).toEqual([]);
    });
  }

  test("a word the owner declared stays in the rule a prompt sets, and in no row beside it", async () => {
    const at = machine("vault");
    setConfigJsonValue(DECLARED_PATTERNS_SETTING, [{ pattern: "acme*" }], at.configPath);
    expect(seenByHost(await runHook(at, prompt(`call Acme now\n${marker("acme")}`)))).toEqual(
      SILENT,
    );
    expect(await waitFor(() => settled(at))).toBe(true);
    expect(topics(at)).toEqual(["acme"]);
    expect(outboxText(at)).toBe("");
    const files = readdirSync(at.vault, { recursive: true, withFileTypes: true })
      .filter((file) => file.isFile())
      .map((file) => join(file.parentPath, file.name));
    const holding = (word: RegExp) =>
      files.filter((file) => word.test(readFileSync(file, "utf8"))).map((file) => basename(file));
    expect(holding(/UserPromptSubmit/)).not.toEqual([]);
    expect(holding(/"signal"/)).toEqual([expect.stringMatching(/^s1-/)]);
    // The signal the rule is made from is the only file with the word.
    expect(holding(/acme/i)).toEqual([expect.stringMatching(/^sig-/)]);
  });

  test("the hook writes the entry and starts one worker, and captures nothing itself", async () => {
    const at = machine();
    const spawns = join(at.parent, "spawns");
    const options = { preloads: [RECORD_SPAWNS], env: { RECORD_SPAWNS_TO: spawns } };
    expect(seenByHost(await runHook(at, prompt(marker("tabs")), options))).toEqual(SILENT);
    const started = readFileSync(spawns, "utf8").trimEnd().split("\n");
    expect(started).toHaveLength(1);
    expect(JSON.parse(started[0]!)).toContain("--worker");
    expect(waitingIn(at.outbox)).toHaveLength(1);
    expect(logLines(at)).toEqual([]);

    // The worker, as the hook started it: the capture, and the context cache.
    expect(seenByHost(await runHook(at, null, WORKER))).toEqual(SILENT);
    expect(topics(at)).toEqual(["tabs"]);
    expect(existsSync(anticipatoryCachePath(at.vault, at.configPath, "s1"))).toBe(true);
    expect(waitingIn(at.outbox)).toEqual([]);
  });

  test("no worker is started beside one that runs", async () => {
    const at = machine();
    const release = holdWorkerLock(at);
    const spawns = join(at.parent, "spawns");
    const options = { preloads: [RECORD_SPAWNS], env: { RECORD_SPAWNS_TO: spawns } };
    await runHook(at, prompt("fix the port"), options);
    expect(existsSync(spawns)).toBe(false);
    expect(waitingIn(at.outbox)).toHaveLength(1);
    release();
  });

  test("the hook does not wait for a store whose lock is held for five seconds", async () => {
    const at = machine();
    const release = holdStoreLock(at);
    const { ms, ...seen } = await runHook(at, prompt(marker("tabs")));
    expect(seen).toEqual(SILENT);
    expect(ms).toBeLessThan(4_000);
    expect(topics(at)).toEqual([]);
    await Bun.sleep(5_000 - ms);
    release();
    // Taken by the waiting worker, or refused and taken by the next hook run.
    await processesEnded(at.env);
    await runHook(at, prompt("fix the port"));
    expect(await waitFor(() => settled(at))).toBe(true);
    expect(topics(at)).toEqual(["tabs"]);
    expect(logLines(at)).toHaveLength(2);
    expect(parkedIn(at.outbox)).toEqual([]);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a prompt during a read-only hour is captured by the first run after it, once",
    async () => {
      const at = machine();
      await runHook(at, prompt("fix the port", "s0"));
      expect(await waitFor(() => settled(at))).toBe(true);
      const writable = readOnly(at.storeRoot);
      try {
        for (const topic of ["one", "two"]) {
          expect(seenByHost(await runHook(at, prompt(marker(topic))))).toEqual(SILENT);
          await processesEnded(at.env);
        }
        for (let run = 0; run < 3; run++) await runHook(at, null, WORKER);
        expect(waitingIn(at.outbox).filter((name) => /-a\d\.json$/.test(name))).toEqual([]);
        expect(waitingIn(at.outbox)).toHaveLength(2);
        expect(parkedIn(at.outbox)).toEqual([]);
      } finally {
        writable();
      }
      await runHook(at, prompt(marker("three")));
      expect(await waitFor(() => settled(at))).toBe(true);
      expect(topics(at)).toEqual(["one", "three", "two"]);
      expect(logLines(at)).toHaveLength(4);
    },
  );

  // A process group and its signal are POSIX; macOS has no `setsid` command.
  test.skipIf(IS_WINDOWS || Bun.which("setsid") === null)(
    "the hook's process group killed right after the hand-over loses nothing",
    async () => {
      const at = machine();
      // Two of these are killed before a worker can have started, the rest later.
      for (let nth = 0; nth < 6; nth++) {
        const hook = Bun.spawn(["setsid", process.execPath, "run", CAPTURE_HOOK], {
          cwd: join(at.parent, "work"),
          env: at.env,
          stdin: "pipe",
          stdout: "ignore",
          stderr: "ignore",
        });
        hook.stdin.write(JSON.stringify(prompt(marker(`nth-${nth}`), `s${nth}`)));
        void hook.stdin.end();
        const handed = await waitFor(
          () => waitingIn(at.outbox).length > 0 || logLines(at).length > nth,
          10_000,
        );
        expect(handed).toBe(true);
        await Bun.sleep(nth * 8);
        try {
          process.kill(-hook.pid, "SIGKILL");
        } catch {
          // It has ended already.
        }
        await hook.exited;
        await processesEnded(at.env);
        await runHook(at, null, WORKER);
      }
      expect(await waitFor(() => settled(at))).toBe(true);
      expect(topics(at)).toEqual(["nth-0", "nth-1", "nth-2", "nth-3", "nth-4", "nth-5"]);
      expect(logLines(at)).toHaveLength(6);
    },
  );
});

describe("an event the outbox cannot take, or a worker that cannot start", () => {
  test("a full outbox: the hook captures the event itself and removes no entry", async () => {
    const at = machine();
    const release = holdWorkerLock(at);
    for (let i = 0; i < CAPTURE_OUTBOX_MAX_ENTRIES; i++) await put(at.outbox, { at: 1 + i });
    const before = waitingIn(at.outbox);
    expect(seenByHost(await runHook(at, prompt(marker("tabs"))))).toEqual(SILENT);
    expect(topics(at)).toEqual(["tabs"]);
    expect(waitingIn(at.outbox)).toEqual(before);
    release();
  });

  test("a folder that cannot be made: the hook captures the event itself", async () => {
    const at = machine();
    mkdirSync(dirname(at.outbox), { recursive: true });
    writeFileSync(at.outbox, "a file is in the way");
    expect(seenByHost(await runHook(at, prompt(marker("tabs"))))).toEqual(SILENT);
    expect(topics(at)).toEqual(["tabs"]);
  });

  test("a worker that cannot start: the hook captures its own entry, once", async () => {
    const at = machine();
    const older = await put(at.outbox, { prompt: "older" });
    const run = await runHook(at, prompt(marker("tabs")), { preloads: [FAIL_SPAWN] });
    expect(seenByHost(run)).toEqual(SILENT);
    expect(topics(at)).toEqual(["tabs"]);
    expect(waitingIn(at.outbox)).toEqual([older.name]);
    expect(lineIds(at)).toEqual([expect.stringMatching(/^[0-9a-f]{32}: UserPromptSubmit$/)]);
  });

  test("the hand-over switched off: the hook captures, and leaves no entry and no worker", async () => {
    const at = machine();
    const spawns = join(at.parent, "spawns");
    const run = await runHook(at, prompt(marker("tabs")), {
      preloads: [RECORD_SPAWNS],
      env: { ...INLINE, RECORD_SPAWNS_TO: spawns },
    });
    expect(seenByHost(run)).toEqual(SILENT);
    expect(topics(at)).toEqual(["tabs"]);
    expect(existsSync(at.outbox)).toBe(false);
    expect(existsSync(spawns)).toBe(false);
    // Never held by the outbox: its line carries no id.
    expect(lineIds(at)).toEqual(["-: UserPromptSubmit"]);
  });
});

describe("whose event it is", () => {
  test("a payload that is no object is set aside, and a newer event is captured", async () => {
    const at = machine();
    for (const raw of ["null", "[1]", "{torn"]) {
      expect(seenByHost(await runHook(at, null, { raw }))).toEqual(SILENT);
    }
    await runHook(at, prompt(marker("tabs")));
    expect(await waitFor(() => settled(at))).toBe(true);
    expect(parkedIn(at.outbox)).toHaveLength(6);
    expect(topics(at)).toEqual(["tabs"]);
  });

  test("an event of another vault and agent is captured there, under that agent's name", async () => {
    const b = machine("vault");
    const a = machine("vault");
    // One device: both sessions share the outbox of `a`.
    const shared = {
      XDG_STATE_HOME: a.env["XDG_STATE_HOME"]!,
      LOCALAPPDATA: a.env["LOCALAPPDATA"]!,
    };
    const asB = { env: { ...b.env, ...shared, VAULT_AGENT_NAME: "agent-b" } };
    const release = holdWorkerLock(a);
    await runHook(b, prompt(marker("theirs")), asB);
    release();
    await runHook(a, prompt(marker("ours")), { env: { VAULT_AGENT_NAME: "agent-a" } });
    expect(await waitFor(() => settled(a))).toBe(true);
    const agentsOf = (at: CaptureMachine): string[] =>
      logLines(at).map(({ body }) => String(body["agent"]));
    expect(topics(a)).toEqual(["ours"]);
    expect(topics(b)).toEqual(["theirs"]);
    expect(agentsOf(a)).toEqual(["agent-a"]);
    expect(agentsOf(b)).toEqual(["agent-b"]);
  });

  test("a folder that is gone by the time of the capture holds nothing up", async () => {
    const at = machine();
    const gone = join(at.parent, "gone", "deeper");
    const { name } = await put(at.outbox, { prompt: "written there", cwd: gone });
    await writeSettings(at, name, gone);
    expect(seenByHost(await runHook(at, null, WORKER))).toEqual(SILENT);
    expect(logLines(at)).toHaveLength(1);
    expect(waitingIn(at.outbox)).toEqual([]);
  });

  test("a dream session leaves no entry, told by its variable or by its first line", async () => {
    const at = machine();
    const env = { [DREAM_RUN_ENV]: "run-1" };
    await runHook(at, prompt("fix the port"), { env });
    await runHook(at, prompt(`${dreamSessionLine("run-1")}\nfix the port`));
    expect(existsSync(at.outbox)).toBe(false);
  });

  test("a worker of a dream session captures an ordinary session's event as that session's", async () => {
    const at = machine();
    const release = holdWorkerLock(at);
    await runHook(at, prompt(marker("tabs")));
    release();
    await runHook(at, null, { ...WORKER, env: { [DREAM_RUN_ENV]: "run-1" } });
    expect(topics(at)).toEqual(["tabs"]);
    expect(logLines(at)).toHaveLength(1);
  });

  test("settings that cannot be read keep the event, and it is captured once they can", async () => {
    const at = machine();
    const release = holdWorkerLock(at);
    await runHook(at, prompt(marker("tabs")));
    release();
    const config = readFileSync(at.configPath, "utf8");
    // A folder in the place of the file: not to be read, on every system.
    rmSync(at.configPath);
    mkdirSync(at.configPath);
    for (let run = 0; run < 4; run++) await runHook(at, null, WORKER);
    expect(waitingIn(at.outbox)).toEqual([expect.not.stringMatching(/-a\d\.json$/)]);
    expect(parkedIn(at.outbox)).toEqual([]);
    rmSync(at.configPath, { recursive: true });
    writeFileSync(at.configPath, config);
    await runHook(at, null, WORKER);
    expect(waitingIn(at.outbox)).toEqual([]);
    expect(topics(at)).toEqual(["tabs"]);
  });

  test("a vault its migration holds: nothing is written into it, and the event is captured afterwards", async () => {
    const at = machine("vault");
    const before = filesBelow(at.vault);
    const release = holdMigration(at);
    await runHook(at, prompt(marker("tabs")));
    await processesEnded(at.env);
    for (let run = 0; run < 3; run++) await runHook(at, null, WORKER);
    // No attempt is spent, however long the migration takes.
    expect(waitingIn(at.outbox)).toEqual([expect.not.stringMatching(/-a\d\.json$/)]);
    // The hook that captures by itself has nowhere to keep the event, and says so nowhere.
    await runHook(at, prompt(marker("spaces")), { env: INLINE });
    expect(filesBelow(at.vault)).toEqual(before);
    release();
    await runHook(at, null, WORKER);
    expect(waitingIn(at.outbox)).toEqual([]);
    expect(topics(at)).toEqual(["tabs"]);
  });

  test("a vault that is not the bound one: the event waits, and is captured once it is bound", async () => {
    const at = machine("store");
    const bound = join(at.parent, "bound-before");
    mkdirSync(bound);
    bindVaultToStore(bound, { configPath: at.configPath });
    const release = holdWorkerLock(at);
    await runHook(at, prompt(marker("tabs")));
    release();
    for (let run = 0; run < 4; run++) await runHook(at, null, WORKER);
    // No attempt is spent: what is wrong is for the owner to put right.
    expect(waitingIn(at.outbox)).toEqual([expect.not.stringMatching(/-a\d\.json$/)]);
    expect(parkedIn(at.outbox)).toEqual([]);
    expect(topics(at)).toEqual([]);
    bindVaultToStore(at.vault, { configPath: at.configPath });
    await runHook(at, null, WORKER);
    expect(waitingIn(at.outbox)).toEqual([]);
    expect(topics(at)).toEqual(["tabs"]);
  });

  test("the events of a vault that is not bound leave half of the outbox to the bound one", async () => {
    const at = machine("store");
    const bound = join(at.parent, "bound");
    mkdirSync(bound);
    bindVaultToStore(bound, { configPath: at.configPath });
    const boundConfig = join(at.parent, "bound.yaml");
    writeFileSync(boundConfig, `vault: ${bound}\n`);
    const env = { OPEN_SECOND_BRAIN_CONFIG: boundConfig };
    for (let i = 0; i < CAPTURE_OUTBOX_MAX_ENTRIES; i++) {
      // oxlint-disable-next-line no-await-in-loop -- the entries keep their order
      const write = await handOverEvent(at.outbox, prompt(`words ${i}`, `other-${i % 8}`), {
        cwd: join(at.parent, "work"),
        env: at.env,
        now: new Date(Date.now() - 10 * 60_000 + i),
        suppressed: () => false,
      });
      expect(write?.written).toBe(true);
    }
    for (let run = 0; run < 4; run++) await runHook(at, null, WORKER);
    // The newest wait for the owner to bind the vault, as before; the others are set aside.
    const free = CAPTURE_OUTBOX_MAX_ENTRIES / 2;
    expect(waitingIn(at.outbox)).toHaveLength(free - 1);
    expect(parkedIn(at.outbox).filter((name) => name.endsWith(".json"))).toHaveLength(free + 1);

    const release = holdStoreLock(at);
    await runHook(at, prompt(marker("tabs"), "good"), { env });
    release();
    // With the event of the bound vault half was taken again: one more made room.
    await workUntilWaiting(at, free - 2, env);
    expect(topics(at)).toEqual(["tabs"]);
    expect(waitingIn(at.outbox)).toHaveLength(free - 2);
  });

  test(
    "events of an unbound vault from other folders leave room to the bound one as well",
    async () => {
      const at = machine("store");
      const bound = join(at.parent, "bound");
      mkdirSync(bound);
      bindVaultToStore(bound, { configPath: at.configPath });
      const boundConfig = join(at.parent, "bound.yaml");
      writeFileSync(boundConfig, `vault: ${bound}\n`);
      const env = { OPEN_SECOND_BRAIN_CONFIG: boundConfig };
      const last = CAPTURE_OUTBOX_MAX_ENTRIES - 1;
      for (let i = 0; i <= last; i++) {
        const cwd = i === last ? join(at.parent, "work") : join(at.parent, `folder-${i % 8}`);
        mkdirSync(cwd, { recursive: true });
        // The last one is of the bound vault, in a session the unbound one took part in.
        const event = prompt(i === last ? marker("shared") : `words ${i}`, `other-${i % 8}`);
        // oxlint-disable-next-line no-await-in-loop -- the entries keep their order
        const write = await handOverEvent(at.outbox, i === last ? { ...event, cwd } : event, {
          cwd,
          env: i === last ? { ...at.env, ...env } : at.env,
          now: new Date(Date.now() - 10 * 60_000 + i),
          suppressed: () => false,
        });
        expect(write?.written).toBe(true);
      }
      // Two runs have failed before: what this one sets aside has no attempt left.
      for (const name of waitingIn(at.outbox)) {
        const spent = name.replace(/\.json$/, "-a2.json");
        renameSync(join(at.outbox, name), join(at.outbox, spent));
      }
      await runHook(at, null, { ...WORKER, env });
      const free = CAPTURE_OUTBOX_MAX_ENTRIES / 2;
      expect(topics(at)).toEqual(["shared"]);
      expect(parkedIn(at.outbox).filter((name) => name.endsWith(".json"))).toHaveLength(free + 1);
      expect(waitingIn(at.outbox)).toHaveLength(free - 2);

      const release = holdStoreLock(at);
      await runHook(at, prompt(marker("tabs"), "good"), { env });
      release();
      await workUntilWaiting(at, free - 2, env);
      expect(topics(at)).toEqual(["shared", "tabs"]);
      expect(waitingIn(at.outbox)).toHaveLength(free - 2);
      // Each event of another folder is captured in a process of its own.
    },
    4 * CLI_SPAWN_BUDGET_MS,
  );

  test("a vault that is gone: the event goes to the store, and without one it is set aside", async () => {
    const at = machine("vault");
    renameSync(at.vault, `${at.vault}-away`);
    await runHook(at, prompt(marker("tabs")));
    expect(await waitFor(() => settled(at))).toBe(true);
    expect(storedKinds(at.storeRoot).filter((kind) => kind === "signal")).toHaveLength(1);

    renameSync(at.storeRoot, `${at.storeRoot}-away`);
    await runHook(at, prompt(marker("spaces")));
    await processesEnded(at.env);
    for (let run = 0; run < 3; run++) await runHook(at, null, WORKER);
    expect(waitingIn(at.outbox)).toEqual([]);
    expect(parkedIn(at.outbox)).toHaveLength(2);
    // No folder is made where the vault was, or the store.
    expect([existsSync(at.vault), existsSync(at.storeRoot)]).toEqual([false, false]);
  });

  test("with neither a vault nor a store the event is let go", async () => {
    const at = machine();
    const nowhere = {
      env: {
        OPEN_SECOND_BRAIN_STORE_ROOT: join(at.parent, "no-store"),
        OPEN_SECOND_BRAIN_CONFIG: join(at.parent, "no-config.yaml"),
      },
    };
    await runHook(at, prompt("fix the port"), nowhere);
    expect(await waitFor(() => settled(at))).toBe(true);
    expect(parkedIn(at.outbox)).toEqual([]);
    expect(existsSync(join(at.parent, "no-store"))).toBe(false);
  });
});

/** Every file and folder below `root`, by its path. */
const filesBelow = (root: string): string[] =>
  readdirSync(root, { recursive: true }).map(String).toSorted();

/** Hold the machine's migration gate over its vault, as a run of `migrate-store` does; returns its end. */
function holdMigration(at: CaptureMachine): () => void {
  const run = "migrate-1";
  const dirs = { platform: process.platform, home: at.env["HOME"]!, env: at.env };
  holdMigrationGate(at.vault, run, null, { dirs });
  return () => releaseMigrationGate(at.vault, run, dirs);
}

/** The kinds of the records of the shared part of the store `root`. */
function storedKinds(root: string): string[] {
  return readPartition(join(root, "shared")).flatMap((shard) => shard.all.map(({ kind }) => kind));
}

/** Record the entry `name` under the settings of the machine's processes, in the folder `cwd`. */
async function writeSettings(at: CaptureMachine, name: string, cwd: string): Promise<void> {
  const path = join(at.outbox, name);
  const { captureSettingsOf } = await import("../../src/core/delivery/capture-entry.ts");
  const entry = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  writeFileSync(path, JSON.stringify({ ...entry, cwd, settings: captureSettingsOf(at.env) }));
}

describe("what a file of the outbox holds", () => {
  test("no credential, no code, no variable off the list and no written file, at any moment", async () => {
    const at = machine();
    const key = FAKE_VENDOR_KEY;
    const code = "482913";
    const content = "the content of a written file";
    const release = holdWorkerLock(at);
    const seen: string[] = [];
    // Every state of the folder while the hooks run, the temporary names included.
    let watching = true;
    const watch = (async () => {
      while (watching) {
        try {
          seen.push(outboxText(at));
        } catch {
          // A name that was renamed between the listing and the read.
        }
        await Bun.sleep(0);
      }
    })();
    const env = {
      OPEN_SECOND_BRAIN_EMBEDDING_KEY: key,
      OPEN_SECOND_BRAIN_ANY_TOKEN: key,
      ANTHROPIC_API_KEY: key,
    };
    await runHook(at, prompt(`the key is ${key} and your verification code is ${code}, use tabs`), {
      env,
    });
    const tool = {
      hook_event_name: "PostToolUse",
      session_id: "s1",
      tool_name: "Write",
      tool_input: { file_path: "/work/a.txt", content: `${content} ${key}` },
      tool_response: { filePath: "/work/a.txt", content },
    };
    await runHook(at, tool, { env });
    watching = false;
    await watch;
    const all = [...seen, outboxText(at)].join("\n");
    expect(waitingIn(at.outbox)).toHaveLength(2);
    expect(all).toContain("use tabs");
    expect(all).not.toContain(key);
    expect(all).not.toContain(code);
    expect(all).not.toContain(content);
    release();
    // Nor does anything of it reach the brain.
    await runHook(at, null, WORKER);
    expect(JSON.stringify(logLines(at))).not.toContain(key);
  });

  test("a message the person suppressed stays suppressed when its pattern was hidden", async () => {
    const at = machine("vault");
    // The pattern names the credential, which no entry holds.
    appendFileSync(at.configPath, `sessions_ignore_message_patterns: "${FAKE_VENDOR_KEY}"\n`);
    await runHook(at, prompt(`${FAKE_VENDOR_KEY}\n${marker("tabs")}`));
    expect(await waitFor(() => settled(at))).toBe(true);
    expect(topics(at)).toEqual([]);
    expect(logLines(at)).toHaveLength(1);
  });
});

describe("a call of the feedback tool", () => {
  test.each(["store", "vault"] as const)(
    "whose text looks like a credential is one signal beside its replay on a machine with a %s",
    async (brain) => {
      const at = machine(brain);
      const input = {
        topic: "rotation",
        signal: "positive",
        principle: "Keep token: refresh rotation switched on",
        about: "project",
        project: "demo",
      };
      const args = Object.entries(input).flatMap(([key, value]) => [
        "--tool-arg",
        `${key}=${value}`,
      ]);
      if (brain === "vault") args.push("--vault", at.vault);
      const call = Bun.spawn(
        [process.execPath, "run", CLI, "tool-call", "brain_feedback", ...args],
        {
          cwd: join(at.parent, "work"),
          env: at.env,
          stdout: "ignore",
          stderr: "ignore",
        },
      );
      expect(await call.exited).toBe(0);
      const stored = signals(at);
      expect(stored).toHaveLength(1);
      await runHook(at, {
        hook_event_name: "PostToolUse",
        session_id: "s1",
        tool_name: "mcp__o2b__brain_feedback",
        tool_input: input,
        tool_response: {},
      });
      expect(await waitFor(() => settled(at))).toBe(true);
      expect(logLines(at)).toHaveLength(1);
      expect(signals(at)).toEqual(stored);
    },
  );
});

describe("what an older version left", () => {
  const old = new Date(Date.now() - 2 * DAY);
  const aged = (path: string, text = "{}"): string => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    utimesSync(path, old, old);
    return path;
  };

  test("its spool files go after a day, by their exact name", async () => {
    const at = machine();
    const gone = [
      aged(join(at.temp, "o2b-capture-4711-0123456789ab.json")),
      aged(join(at.temp, "o2b-capture-0123456789abcdef.lock")),
    ];
    const kept = [
      aged(join(at.temp, "o2b-capture-notes.json")),
      aged(join(at.temp, "o2b-capture-4711-0123456789ab.json.bak")),
      aged(join(at.temp, "mine", "o2b-capture-4711-0123456789ab.json")),
    ];
    const young = join(at.temp, "o2b-capture-4712-0123456789ab.json");
    writeFileSync(young, "{}");
    await runHook(at, prompt("fix the port"));
    expect(await waitFor(() => settled(at) && gone.every((path) => !existsSync(path)))).toBe(true);
    for (const path of [...kept, young]) expect(existsSync(path)).toBe(true);
  });

  test("the queue of the context cache goes, and only what it wrote", async () => {
    const at = machine();
    const queues = join(dirname(at.outbox), "anticipatory-queue");
    const emptied = join(queues, "0123456789abcdef");
    aged(join(emptied, "1767225600000-4711-0123456789ab.json"));
    aged(join(emptied, "1767225600001-4711-0123456789ab.a2.json"));
    aged(join(emptied, "1767225600002-4711-0123456789ab.json.tmp"));
    aged(join(emptied, "refresh-worker.holder"));
    mkdirSync(join(emptied, "refresh-worker.lock"));
    utimesSync(join(emptied, "refresh-worker.lock"), old, old);
    const other = aged(join(queues, "fedcba9876543210", "notes.json"));
    await runHook(at, prompt("fix the port"));
    expect(await waitFor(() => settled(at) && !existsSync(emptied))).toBe(true);
    expect(existsSync(other)).toBe(true);
  });
});
