/**
 * The record of the quote check on the real hook: the advice is printed, the
 * `reply_presence` record goes into the capture outbox of this device and the
 * worker the hook started writes it (change lighter-faster-context, design
 * D6.5). What the check finds is in `answer-quote-check.test.ts`, which writes
 * its records inside the hook.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { recordRecallInjected } from "../../hooks/lib/injection-ledger.ts";
import {
  continuityRowRecord,
  listContinuityRecords,
} from "../../src/core/audit/continuity/store.ts";
import type { ContinuityRecord } from "../../src/core/audit/continuity/types.ts";
import { partitionDir } from "../../src/core/store-engine/index.ts";
import { bindStoreIdentity } from "../../src/core/store/store-identity.ts";
import { initStore } from "../../src/core/store/store-init.ts";
import { readStoreWriteStatus } from "../../src/core/store/store-write.ts";
import { parkedIn, waitingIn } from "../core/delivery/fixtures/outbox.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { CHMOD_CANNOT_DENY, IS_WINDOWS } from "../helpers/platform.ts";
import {
  type CaptureMachine,
  cleanUpMachines,
  type HookOptions,
  type HookRun,
  holdWorkerLock,
  makeCaptureMachine,
  processesEnded,
  runHook,
  SILENT,
  seenByHost,
  startHook,
} from "./fixtures/capture-machine.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const HOOK = join(import.meta.dir, "..", "..", "hooks", "answer-quote-check.ts");
const FAIL_SPAWN = join(import.meta.dir, "fixtures", "fail-spawn-preload.ts");
const KILL_AT_STEP = join(
  import.meta.dir,
  "..",
  "core",
  "brain",
  "fixtures",
  "kill-step-preload.ts",
);
/** "0" keeps the work of a hook in the hook. */
const DEFER = "OPEN_SECOND_BRAIN_SESSION_CAPTURE_DEFER";
const SESSION = "quoting-session-1";
const NOTE = "Notes/tide.md";
const PRIVATE = "---\nvisibility: private\n---\n";
const WORKER = { args: ["--worker"] };

const machines: CaptureMachine[] = [];
afterEach(() => cleanUpMachines(machines));

/** A machine whose session was handed the note {@link NOTE}, with `front` as its frontmatter. */
function machine(
  brain: "store" | "vault" = "store",
  front = "",
  partitions?: ReadonlyArray<"shared" | "private">,
): CaptureMachine {
  const made = makeCaptureMachine(brain, partitions);
  machines.push(made);
  const note = join(made.vault, NOTE);
  mkdirSync(dirname(note), { recursive: true });
  writeFileSync(note, `${front}The tide turns at noon.\n`);
  expect(recordRecallInjected(made.vault, SESSION, [`local:${NOTE}#L1-L99`])).toBe(true);
  return {
    ...made,
    env: {
      ...made.env,
      OPEN_SECOND_BRAIN_RECALL_INJECT_ENABLED: "true",
      OPEN_SECOND_BRAIN_STOP_ADVISORY_DELIVERY: "sync",
    },
  };
}

const TRUE_ANSWER = 'It says "The tide turns at noon" there.';
const FALSE_ANSWER = 'It says "The tide turns at dusk" there.';

/** What the host hands the hook at the end of a turn that ended with `answer`. */
function stopOf(at: CaptureMachine, answer: string): Record<string, unknown> {
  // Where Claude Code keeps one: the hook tells its host by this path.
  const folder = join(at.parent, ".claude", "projects", "tides");
  mkdirSync(folder, { recursive: true });
  const transcript = join(folder, "transcript.jsonl");
  const line = (role: string, text: string): string =>
    `${JSON.stringify({ type: role, message: { role, content: [{ type: "text", text }] } })}\n`;
  writeFileSync(transcript, line("user", "When does the tide turn?") + line("assistant", answer));
  return {
    hook_event_name: "Stop",
    session_id: SESSION,
    prompt_id: "prompt-1",
    transcript_path: transcript,
    cwd: at.vault,
    stop_hook_active: false,
  };
}

/** One turn of the session that ended with `answer`, on the real hook. */
function turn(at: CaptureMachine, answer: string, options: HookOptions = {}): Promise<HookRun> {
  return runHook(at, stopOf(at, answer), { hook: HOOK, ...options });
}

const records = (at: CaptureMachine): ReadonlyArray<ContinuityRecord> =>
  listContinuityRecords(at.vault, { kind: "reply_presence" });

const verdicts = (at: CaptureMachine): unknown[] =>
  records(at).map(({ payload }) => (payload["per_note"] as { verdict: string }[])[0]!.verdict);

/** The lines of `partition` of the store that hold a record of the check. */
function linesIn(at: CaptureMachine, partition: "private" | "shared"): string[] {
  const root = partitionDir(at.storeRoot, partition);
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".jsonl"))
    .flatMap((name) => readFileSync(join(root, name), "utf8").split("\n"))
    .filter((line) => line.includes('"reply_presence"'));
}

/** Resolve once the worker the hook started has gone. */
const worked = (at: CaptureMachine): Promise<void> => processesEnded(at.env);

describe("the record of a checked turn", () => {
  for (const brain of ["store", "vault"] as const) {
    test(`is handed over beside the advice, and a worker writes it (${brain})`, async () => {
      const at = machine(brain);
      const release = holdWorkerLock(at);
      const run = await turn(at, FALSE_ANSWER);
      expect({ exit: run.exit, stderr: run.stderr }).toEqual({ exit: 0, stderr: "" });
      expect(run.stdout).toContain("[source-truncated]");
      expect(records(at)).toEqual([]);
      const [name] = waitingIn(at.outbox);
      const entry = JSON.parse(readFileSync(join(at.outbox, name!), "utf8")) as {
        version: number;
        record: ContinuityRecord;
      };
      expect(entry.version).toBe(2);
      expect(JSON.stringify(entry)).not.toContain("tide turns");
      release();
      expect(seenByHost(await runHook(at, null, WORKER))).toEqual(SILENT);
      expect(records(at)).toEqual([entry.record]);
      expect([waitingIn(at.outbox), parkedIn(at.outbox)]).toEqual([[], []]);
    });
  }

  test("is the one the hook writes itself with the hand-over switched off, but for its id and its second", async () => {
    const at = machine();
    expect((await turn(at, FALSE_ANSWER)).stderr).toBe("");
    await worked(at);
    const off = { env: { [DEFER]: "0" } };
    expect((await turn(at, FALSE_ANSWER, off)).stderr).toBe("");
    expect(waitingIn(at.outbox)).toEqual([]);
    const [handed, own] = records(at).map(({ id: _id, createdAt: _at, ...rest }) => rest);
    expect(handed).toEqual(own!);
    expect(handed!.payload).toMatchObject({ session_id: SESSION, checked: 1 });
  });

  test("the hook starts the worker itself, and each turn leaves one record", async () => {
    const at = machine();
    await turn(at, TRUE_ANSWER);
    await worked(at);
    expect(verdicts(at)).toEqual(["verified"]);
    await turn(at, FALSE_ANSWER);
    await worked(at);
    expect(verdicts(at)).toEqual(["verified", "source-truncated"]);
    expect(waitingIn(at.outbox)).toEqual([]);
  });

  test("two turns with the same answer leave two records, also when one worker takes both", async () => {
    const at = machine();
    const release = holdWorkerLock(at);
    await turn(at, TRUE_ANSWER);
    await turn(at, TRUE_ANSWER);
    expect(waitingIn(at.outbox)).toHaveLength(2);
    release();
    await runHook(at, null, WORKER);
    expect(verdicts(at)).toEqual(["verified", "verified"]);
    expect(new Set(records(at).map(({ id }) => id)).size).toBe(2);
  });

  test("two turns that end alike in one second are two records, and one turn is one", async () => {
    const at = machine();
    const { stageCheckedTurn } = await import("../../hooks/lib/quote-check-record.ts");
    const T0 = Date.parse("2026-05-01T10:00:00.100Z");
    const one = {
      vault: at.vault,
      hasVault: true,
      session: SESSION,
      prompt: "prompt-1",
      at: T0,
      checked: 0,
      perNote: [],
      messages: ["The same answer."],
    };
    const before = process.env[DEFER];
    process.env[DEFER] = "0";
    try {
      for (const other of [{}, { at: T0 + 1 }, { prompt: "prompt-2" }, { prompt: undefined }]) {
        // oxlint-disable-next-line no-await-in-loop -- one store, one write at a time
        await (
          await stageCheckedTurn({ ...one, ...other })
        )();
      }
    } finally {
      if (before === undefined) delete process.env[DEFER];
      else process.env[DEFER] = before;
    }
    expect(new Set(records(at).map(({ id }) => id)).size).toBe(4);
    expect(new Set(records(at).map(({ payload }) => JSON.stringify(payload))).size).toBe(1);
  });

  test("a turn with nothing to record leaves the outbox alone", async () => {
    const at = machine();
    const other = { session_id: "a-session-without-notes", hook_event_name: "Stop" };
    await runHook(at, { ...other, transcript_path: join(at.vault, NOTE) }, { hook: HOOK });
    expect(waitingIn(at.outbox)).toEqual([]);
  });
});

describe.skipIf(IS_WINDOWS)("a worker killed over the record", () => {
  /** Run a worker that dies right before its change of number `killAt`, or to its end for 0. */
  async function work(at: CaptureMachine, killAt = 0): Promise<string[]> {
    const steps = join(at.parent, "steps");
    const env = { STEPS_TO: steps, KILL_AT: String(killAt) };
    const proc = startHook(at, null, { ...WORKER, preloads: [KILL_AT_STEP], env });
    await proc.exited;
    expect(proc.signalCode === "SIGKILL").toBe(killAt > 0);
    return readFileSync(steps, "utf8").trimEnd().split("\n");
  }

  /** A machine whose one entry waits for a worker. */
  async function waiting(): Promise<CaptureMachine> {
    const at = machine();
    const release = holdWorkerLock(at);
    await turn(at, TRUE_ANSWER);
    release();
    expect(waitingIn(at.outbox)).toHaveLength(1);
    return at;
  }

  /** What a killed process leaves of a lock counts as abandoned after a minute. */
  function letTheLocksAge(at: CaptureMachine): void {
    const old = new Date(Date.now() - 2 * 60_000);
    for (const root of [at.storeRoot, join(at.parent, "state")]) {
      for (const name of readdirSync(root, { recursive: true, encoding: "utf8" })) {
        if (/\.(?:lock|holder)$/.test(name)) utimesSync(join(root, name), old, old);
      }
    }
  }

  test("before the write or after it, the next worker leaves one record for the turn", async () => {
    const steps = await work(await waiting());
    const claim = steps.findIndex((step) => step.startsWith("renameSync capture-outbox/")) + 1;
    const remove = steps.findIndex((step) => /^unlinkSync capture-outbox\/.*-a1\.json$/.test(step));
    const write = steps.findLastIndex((step) => step === "writeSync an open file") + 1;
    expect([claim, write, remove + 1].every((at) => at > 0)).toBe(true);
    // Right before the write, and right before the entry of the written record goes.
    for (const [killAt, before] of [
      [claim + 1, 0],
      [remove + 1, 1],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop -- the machines set the variables of this process
      const at = await waiting();
      // oxlint-disable-next-line no-await-in-loop
      await work(at, killAt);
      expect(records(at)).toHaveLength(before);
      expect(waitingIn(at.outbox)).toHaveLength(1);
      letTheLocksAge(at);
      // oxlint-disable-next-line no-await-in-loop
      expect(seenByHost(await runHook(at, null, WORKER))).toEqual(SILENT);
      expect(verdicts(at)).toEqual(["verified"]);
      expect([waitingIn(at.outbox), parkedIn(at.outbox)]).toEqual([[], []]);
    }
  });
});

describe("a record the store refuses", () => {
  test.skipIf(CHMOD_CANNOT_DENY)(
    "waits without an attempt, and is written once later",
    async () => {
      const at = machine();
      const release = holdWorkerLock(at);
      await turn(at, TRUE_ANSWER);
      release();
      const waits = waitingIn(at.outbox);
      const root = partitionDir(at.storeRoot, "shared");
      const folders = [
        root,
        ...readdirSync(root, { recursive: true, encoding: "utf8" }).map((name) => join(root, name)),
      ].filter((path) => statSync(path).isDirectory());
      for (const path of folders) chmodSync(path, 0o500);
      try {
        expect(seenByHost(await runHook(at, null, WORKER))).toEqual(SILENT);
      } finally {
        for (const path of folders) chmodSync(path, 0o700);
      }
      expect(records(at)).toEqual([]);
      expect([waitingIn(at.outbox), parkedIn(at.outbox)]).toEqual([waits, []]);
      await runHook(at, null, WORKER);
      expect(verdicts(at)).toEqual(["verified"]);
      expect(waitingIn(at.outbox)).toEqual([]);
    },
  );

  test("waits when the private partition it belongs to is lost, and goes nowhere else", async () => {
    const at = machine("store", PRIVATE);
    const release = holdWorkerLock(at);
    await turn(at, TRUE_ANSWER);
    release();
    const waits = waitingIn(at.outbox);
    rmSync(partitionDir(at.storeRoot, "private"), { recursive: true });
    await runHook(at, null, WORKER);
    expect(linesIn(at, "shared")).toEqual([]);
    expect([waitingIn(at.outbox), parkedIn(at.outbox)]).toEqual([waits, []]);
  });

  test("on a machine that never held the private partition it is counted, and is done", async () => {
    const at = machine("store", PRIVATE, ["shared"]);
    await turn(at, TRUE_ANSWER);
    await worked(at);
    expect(linesIn(at, "shared")).toEqual([]);
    expect([waitingIn(at.outbox), parkedIn(at.outbox)]).toEqual([[], []]);
    expect(readStoreWriteStatus()).toMatchObject({
      failures: 1,
      last_reason: "partition-unavailable",
    });
  });
});

describe("when the record cannot be handed over", () => {
  test("the hook writes it itself without an outbox", async () => {
    const at = machine();
    mkdirSync(dirname(at.outbox), { recursive: true });
    writeFileSync(at.outbox, "a file where the folder should be");
    const run = await turn(at, FALSE_ANSWER);
    expect({ exit: run.exit, stderr: run.stderr }).toEqual({ exit: 0, stderr: "" });
    expect(run.stdout).toContain("[source-truncated]");
    expect(verdicts(at)).toEqual(["source-truncated"]);
  });

  test("the hook writes its entry itself when no worker can be started", async () => {
    const at = machine();
    const run = await turn(at, TRUE_ANSWER, { preloads: [FAIL_SPAWN] });
    expect(seenByHost(run)).toEqual(SILENT);
    expect(verdicts(at)).toEqual(["verified"]);
    expect(waitingIn(at.outbox)).toEqual([]);
  });
});

describe("a hook that is killed once its advice is out", () => {
  test("has its record in the outbox when the first of the advice is read", async () => {
    const at = machine();
    const release = holdWorkerLock(at);
    const proc = startHook(at, stopOf(at, FALSE_ANSWER), { hook: HOOK });
    const first = await proc.stdout.getReader().read();
    proc.kill("SIGKILL");
    await proc.exited;
    expect(new TextDecoder().decode(first.value)).toContain("[source-truncated]");
    expect(waitingIn(at.outbox)).toHaveLength(1);
    release();
    await runHook(at, null, WORKER);
    expect(verdicts(at)).toEqual(["source-truncated"]);
  });

  test("has it there before the advice is handed to the hook that delivers it", async () => {
    const at = machine();
    const release = holdWorkerLock(at);
    const steps = join(at.parent, "steps");
    const env = {
      STEPS_TO: steps,
      OPEN_SECOND_BRAIN_STOP_ADVISORY_DELIVERY: "async",
    };
    const run = await turn(at, FALSE_ANSWER, { env, preloads: [KILL_AT_STEP] });
    expect(seenByHost(run)).toEqual(SILENT);
    const made = readFileSync(steps, "utf8").trimEnd().split("\n");
    const entry = made.findIndex((step) => step.startsWith("renameSync capture-outbox/"));
    const advice = made.findIndex((step) => step.includes("-answer-quote-check.json"));
    expect([entry >= 0, advice >= 0, entry < advice]).toEqual([true, true, true]);
    release();
  });
});

describe("a hook that hands nothing over", () => {
  const refusing = (at: CaptureMachine): void => {
    mkdirSync(dirname(at.outbox), { recursive: true });
    writeFileSync(at.outbox, "a file where the folder should be");
  };

  for (const [way, env, prepare] of [
    ["switched off", { [DEFER]: "0" }, () => undefined],
    ["refused by the outbox", {}, refusing],
  ] as const) {
    test(`has written its record when the first of the advice is read (${way})`, async () => {
      const at = machine();
      prepare(at);
      const proc = startHook(at, stopOf(at, FALSE_ANSWER), { hook: HOOK, env });
      const first = await proc.stdout.getReader().read();
      proc.kill("SIGKILL");
      await proc.exited;
      expect(new TextDecoder().decode(first.value)).toContain("[source-truncated]");
      expect(verdicts(at)).toEqual(["source-truncated"]);
    });

    test(`has written it before the advice is handed to the hook that delivers it (${way})`, async () => {
      const at = machine();
      prepare(at);
      const steps = join(at.parent, "steps");
      const async = { STEPS_TO: steps, OPEN_SECOND_BRAIN_STOP_ADVISORY_DELIVERY: "async" };
      await turn(at, FALSE_ANSWER, { env: { ...env, ...async }, preloads: [KILL_AT_STEP] });
      const made = readFileSync(steps, "utf8").trimEnd().split("\n");
      const record = made.findIndex((step) => step === "writeSync an open file");
      const advice = made.findIndex((step) => step.includes("-answer-quote-check.json"));
      expect([record >= 0, advice >= 0, record < advice]).toEqual([true, true, true]);
      expect(verdicts(at)).toEqual(["source-truncated"]);
    });

    test(`gives its advice though the record cannot be written (${way})`, async () => {
      const at = machine("store", PRIVATE, ["shared"]);
      prepare(at);
      const run = await turn(at, FALSE_ANSWER, { env });
      expect(run.exit).toBe(0);
      expect(run.stdout).toContain("[source-truncated]");
      expect(run.stderr).not.toBe("");
      expect(records(at)).toEqual([]);
    });
  }
});

describe("the brain of a record", () => {
  /** A machine whose one record waits, made while the config named its vault. */
  async function waiting(brain: "store" | "vault"): Promise<CaptureMachine> {
    const at = machine(brain);
    const release = holdWorkerLock(at);
    await turn(at, TRUE_ANSWER);
    release();
    expect(waitingIn(at.outbox)).toHaveLength(1);
    return at;
  }

  /** Make a second vault and set the machine to it. */
  function changeVault(at: CaptureMachine): string {
    const other = join(at.parent, "other-vault");
    cpSync(at.vault, other, { recursive: true });
    writeFileSync(at.configPath, `vault: ${other}\n`);
    return other;
  }

  test("a record goes into the vault it was made in, though the machine is set to another one by now", async () => {
    const at = await waiting("vault");
    const other = changeVault(at);
    await runHook(at, null, WORKER);
    expect(listContinuityRecords(other, { kind: "reply_presence" })).toEqual([]);
    expect(verdicts(at)).toEqual(["verified"]);
    expect([waitingIn(at.outbox), parkedIn(at.outbox)]).toEqual([[], []]);
  });

  test("a record whose vault is away waits without an attempt, and is written when it is back", async () => {
    const at = await waiting("vault");
    const waits = waitingIn(at.outbox);
    const other = changeVault(at);
    renameSync(at.vault, `${at.vault}-away`);
    for (let run = 0; run < 4; run += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one worker after the other
      expect(seenByHost(await runHook(at, null, WORKER))).toEqual(SILENT);
    }
    expect(listContinuityRecords(other, { kind: "reply_presence" })).toEqual([]);
    expect([waitingIn(at.outbox), parkedIn(at.outbox)]).toEqual([waits, []]);
    renameSync(`${at.vault}-away`, at.vault);
    await runHook(at, null, WORKER);
    expect(verdicts(at)).toEqual(["verified"]);
    expect(waitingIn(at.outbox)).toEqual([]);
  });

  test("a record made in another store waits for that one, and holds up no record of the store in use", async () => {
    const at = await waiting("store");
    const waits = waitingIn(at.outbox);
    renameSync(at.storeRoot, `${at.storeRoot}-away`);
    const other = initStore({ root: at.storeRoot, partitions: ["shared", "private"] });
    // What `o2b init` does for a store that was changed on purpose.
    bindStoreIdentity(at.storeRoot, other.storeId, "dev-a");
    expect(recordRecallInjected(at.vault, SESSION, [`local:${NOTE}#L1-L99`])).toBe(true);
    await turn(at, FALSE_ANSWER);
    await worked(at);
    expect(verdicts(at)).toEqual(["source-truncated"]);
    expect([waitingIn(at.outbox), parkedIn(at.outbox)]).toEqual([waits, []]);
    rmSync(at.storeRoot, { recursive: true });
    renameSync(`${at.storeRoot}-away`, at.storeRoot);
    const { store } = JSON.parse(readFileSync(join(at.outbox, waits[0]!), "utf8"));
    bindStoreIdentity(at.storeRoot, store, "dev-a");
    await runHook(at, null, WORKER);
    expect(verdicts(at)).toEqual(["verified"]);
    expect(waitingIn(at.outbox)).toEqual([]);
  });

  test("an entry that names no brain and no verdict is written as before", async () => {
    const at = await waiting("store");
    const file = join(at.outbox, waitingIn(at.outbox)[0]!);
    const { vault, store, ...earlier } = JSON.parse(readFileSync(file, "utf8"));
    expect([vault, typeof store, earlier.private]).toEqual([at.vault, "string", undefined]);
    writeFileSync(file, JSON.stringify(earlier));
    await runHook(at, null, WORKER);
    expect(verdicts(at)).toEqual(["verified"]);
    expect(waitingIn(at.outbox)).toEqual([]);
  });
});

describe("where a record belongs", () => {
  test("one that rests on a private note lies in the private partition alone", async () => {
    const at = machine("store", PRIVATE);
    await turn(at, TRUE_ANSWER);
    await worked(at);
    expect(linesIn(at, "private")).toHaveLength(1);
    expect(linesIn(at, "shared")).toEqual([]);
  });

  for (const [change, before, after] of [
    ["opened", PRIVATE, ""],
    ["made private", "", PRIVATE],
  ] as const) {
    test(`a note that is ${change} while the record waits leaves it private`, async () => {
      const at = machine("store", before);
      const release = holdWorkerLock(at);
      await turn(at, TRUE_ANSWER);
      release();
      writeFileSync(join(at.vault, NOTE), `${after}The tide turns at noon.\n`);
      await runHook(at, null, WORKER);
      expect(waitingIn(at.outbox)).toEqual([]);
      expect(linesIn(at, "shared")).toEqual([]);
      expect(linesIn(at, "private")).toHaveLength(1);
      expect(verdicts(at)).toEqual(["verified"]);
    });
  }

  /** Whether each record of the log of `at` goes to the private partition when its vault is migrated as it stands now. */
  const migrated = (at: CaptureMachine): unknown[] =>
    records(at).map((record) => continuityRowRecord(at.vault, record).private === true);
  const rewriteNote = (at: CaptureMachine, front: string): void =>
    writeFileSync(join(at.vault, NOTE), `${front}The tide turns at noon.\n`);

  for (const [way, options, prepare] of [
    ["written by a worker", {}, undefined],
    ["written by the hook with the hand-over off", { env: { [DEFER]: "0" } }, undefined],
    [
      "written by the hook without an outbox",
      {},
      (at: CaptureMachine) => {
        mkdirSync(dirname(at.outbox), { recursive: true });
        writeFileSync(at.outbox, "a file where the folder should be");
      },
    ],
  ] as const) {
    test(`a record of the log stays private when its note is opened before a migration (${way})`, async () => {
      const at = machine("vault", PRIVATE);
      prepare?.(at);
      await turn(at, TRUE_ANSWER, options);
      await worked(at);
      expect(records(at).map((record) => record.private)).toEqual([true]);
      rewriteNote(at, "");
      expect(migrated(at)).toEqual([true]);
    });
  }

  for (const [state, front, asEarlier] of [
    ["opened before the worker came", PRIVATE, false],
    ["opened before the worker came, its verdict beside the record", PRIVATE, true],
    ["private for as long as the worker wrote", "", false],
  ] as const) {
    test(`a record of the log stays private when its note was ${state}`, async () => {
      const at = machine("vault", front);
      const release = holdWorkerLock(at);
      await turn(at, TRUE_ANSWER);
      release();
      const file = join(at.outbox, waitingIn(at.outbox)[0]!);
      const entry = JSON.parse(readFileSync(file, "utf8")) as { record: ContinuityRecord };
      expect(entry.record.private).toBe(front === PRIVATE);
      if (asEarlier) {
        const record = { ...entry.record, private: false };
        writeFileSync(file, JSON.stringify({ ...entry, record, private: true }));
      }
      rewriteNote(at, front === PRIVATE ? "" : PRIVATE);
      await runHook(at, null, WORKER);
      rewriteNote(at, "");
      expect(records(at).map((record) => record.private)).toEqual([true]);
      expect(migrated(at)).toEqual([true]);
    });
  }

  test("one of an open note lies in the shared partition alone", async () => {
    const at = machine();
    await turn(at, TRUE_ANSWER);
    await worked(at);
    expect(linesIn(at, "shared")).toHaveLength(1);
    expect(linesIn(at, "private")).toEqual([]);
  });

  test("the log line of an enforced finding is there when the hook ends, before any worker ran", async () => {
    const at = machine("vault");
    const brain = join(at.vault, "Brain", "_brain.yaml");
    writeFileSync(brain, "schema_version: 2\n\nquote_check:\n  recall: enforce\n");
    const release = holdWorkerLock(at);
    await turn(at, FALSE_ANSWER);
    const days = join(at.vault, "Brain", "log");
    const lines = readdirSync(days)
      .filter((name) => name.endsWith(".jsonl"))
      .flatMap((name) => readFileSync(join(days, name), "utf8").split("\n"))
      .filter((line) => line.includes("answer-quote-check"));
    expect(lines).toHaveLength(1);
    expect(records(at)).toEqual([]);
    expect(waitingIn(at.outbox)).toHaveLength(1);
    release();
    await runHook(at, null, WORKER);
    expect(records(at)).toHaveLength(1);
  });
});
