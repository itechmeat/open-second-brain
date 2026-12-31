/**
 * The capture outbox (`src/core/delivery/anticipatory-queue.ts`): what
 * becomes of an event between the hook that wrote it and its capture. The
 * capture is a function these tests pass in; the one that follows the order
 * of the real one is `fixtures/capture-stand-in.ts`. The kill at every step
 * is in `tests/core/brain/anticipatory-queue.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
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
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ContinuityRecord } from "../../../src/core/audit/continuity/types.ts";
import {
  CAPTURE_ENTRY_MAX_BYTES,
  CAPTURE_OUTBOX_MAX_ENTRIES,
  CAPTURE_WORKER_CEILING_MS,
  captureClaimedEntry,
  captureOutboxDir,
  captureSessionKey,
  type CaptureSteps,
  captureWaitingEntry,
  captureWorkerWanted,
  inspectCaptureOutbox,
  handOverRecord,
  writeCaptureEntry,
} from "../../../src/core/delivery/anticipatory-queue.ts";
import { captureSettingsOf, readCaptureEntry } from "../../../src/core/delivery/capture-entry.ts";
import { processStartIdentity } from "../../../src/core/runtime/index.ts";
import { storesStateDir } from "../../../src/core/store/store-paths.ts";
import { readStoreWriteStatus } from "../../../src/core/store/store-write.ts";
import { sessionKey } from "../../../src/core/text/index.ts";
import { CHMOD_CANNOT_DENY, IS_WINDOWS } from "../../helpers/platform.ts";
import { makeStoreEnv } from "../store/fixtures/store-env.ts";
import { readCaptureEntryOf271 } from "./fixtures/capture-entry-2-7-1.ts";
import { endPartsOf, linesOf, standInSteps } from "./fixtures/capture-stand-in.ts";
import {
  type Attempt,
  DAY,
  drain,
  drainInto,
  drainWith,
  entryOf,
  makeScratch,
  MINUTE,
  OWN,
  parkedIn,
  put,
  type Scratch,
  SECOND,
  stepsOf,
  T0,
  waitingIn,
} from "./fixtures/outbox.ts";

/** Who holds a lock, as its record says. */
const ANOTHER_PROCESS = "another-process";

let scratch: Scratch;
let outbox: string;
beforeEach(() => {
  scratch = makeScratch();
  outbox = scratch.outbox;
});
afterEach(() => scratch.cleanup());

/** A capture that records the prompts it is given and ends as `outcome` says. */
function recording(outcome: Attempt = async () => "done"): {
  readonly prompts: unknown[];
  readonly capture: Attempt;
} {
  const prompts: unknown[] = [];
  return {
    prompts,
    capture: (entry, context) => {
      prompts.push(entry.payload["prompt"]);
      return outcome(entry, context);
    },
  };
}

interface Holder {
  readonly pid: number;
  readonly started: string | null;
  readonly at: number;
}

/** Record this live process as the holder of `lock`: to the outbox, another process that runs. */
function holdLock(lock: string, holder: Partial<Holder> = {}): void {
  mkdirSync(join(outbox, "locks"), { recursive: true });
  writeFileSync(
    join(outbox, "locks", `${lock}.holder`),
    JSON.stringify({
      pid: process.pid,
      started: processStartIdentity(process.pid),
      at: Date.now(),
      token: ANOTHER_PROCESS,
      ...holder,
    }),
  );
}

const done = stepsOf(async () => "done");
const refuse: Attempt = async () => "refused";
const crash = async (): Promise<never> => {
  throw new TypeError("a message that quotes the words of the person");
};
const fail: Attempt = crash;

describe("writing an entry", () => {
  test("leaves one file whose name says time, kind and session, and nothing else", async () => {
    const { entry, name } = await put(outbox, { session: "Session One", prompt: "fix the port" });
    const end = await put(outbox, { event: "SessionEnd", session: null, at: T0 + SECOND });
    expect(name).toBe(`${T0}-event-${captureSessionKey("Session One")}-${entry.id}.json`);
    expect(end.name).toBe(`${T0 + SECOND}-end-none-${end.entry.id}.json`);
    expect(readdirSync(outbox).toSorted()).toEqual([name, end.name]);
    for (const file of [name, end.name]) expect(file).toMatch(/^[a-z0-9-]+\.json$/);
    expect(readCaptureEntry(readFileSync(join(outbox, name), "utf8"))).toEqual({
      kind: "entry",
      entry: { ...entry, payload: entry.payload! },
    });
  });

  test.skipIf(IS_WINDOWS)("the folder and the file are the owner's alone", async () => {
    const { name } = await put(outbox);
    expect(statSync(outbox).mode & 0o777).toBe(0o700);
    expect(statSync(join(outbox, name)).mode & 0o777).toBe(0o600);
  });

  test("a full outbox takes no more and loses none", async () => {
    for (let i = 0; i < CAPTURE_OUTBOX_MAX_ENTRIES; i++) await put(outbox, { at: T0 + i });
    const before = waitingIn(outbox);
    expect(before).toHaveLength(CAPTURE_OUTBOX_MAX_ENTRIES);
    expect(writeCaptureEntry(outbox, await entryOf())).toEqual({ written: false, reason: "full" });
    expect(waitingIn(outbox)).toEqual(before);
  });

  test("an entry past the size limit is not written, one at it is", async () => {
    const small = await entryOf({ prompt: "x" });
    const room = CAPTURE_ENTRY_MAX_BYTES - Buffer.byteLength(JSON.stringify(small));
    const sized = (extra: number) => ({
      ...small,
      payload: { ...small.payload, prompt: "x".repeat(1 + room + extra) },
    });
    expect(writeCaptureEntry(outbox, sized(1))).toEqual({ written: false, reason: "too-large" });
    expect(existsSync(outbox)).toBe(false);
    expect(writeCaptureEntry(outbox, sized(0)).written).toBe(true);
    const { prompts, capture } = recording();
    expect((await drain(outbox, { capture })).captured).toBe(1);
    expect(prompts).toHaveLength(1);
  });

  test("a folder that cannot be made is told, with its error", async () => {
    writeFileSync(outbox, "a file is in the way");
    const write = writeCaptureEntry(outbox, await entryOf());
    expect(write).toMatchObject({ written: false, reason: "failed" });
    expect((write as { error: NodeJS.ErrnoException }).error.code).toBeDefined();
  });

  test("the folder lies beside the stores of this device", () => {
    // Of this system: the path of another one is spelled with this one's separator in part.
    const dirs = { platform: process.platform, home: join(tmpdir(), "x"), env: {} };
    expect(captureOutboxDir(dirs)).toBe(join(storesStateDir(dirs), "capture-outbox"));
  });
});

describe("the worker's order", () => {
  test("the oldest event first, whatever order they were written in", async () => {
    for (const minute of [3, 1, 2]) {
      await put(outbox, { at: T0 + minute * MINUTE, prompt: `at ${minute}` });
    }
    const { prompts, capture } = recording();
    expect(await drain(outbox, { capture })).toEqual({
      captured: 3,
      refused: 0,
      failed: 0,
      parked: 0,
      expired: 0,
      faults: [],
    });
    expect(prompts).toEqual(["at 1", "at 2", "at 3"]);
    expect(waitingIn(outbox)).toEqual([]);
    expect(readdirSync(join(outbox, "locks"))).toEqual([]);
  });

  test("an event that arrives during the last capture is taken by the same run", async () => {
    await put(outbox, { prompt: "first" });
    let arrived = false;
    const { prompts, capture } = recording(async () => {
      if (!arrived) await put(outbox, { at: T0 + SECOND, prompt: "late" });
      arrived = true;
      return "done";
    });
    expect((await drain(outbox, { capture })).captured).toBe(2);
    expect(prompts).toEqual(["first", "late"]);
  });

  test("past its deadline the worker takes no further entry", async () => {
    await put(outbox, { prompt: "first" });
    await put(outbox, { at: T0 + SECOND, prompt: "second" });
    let clock = T0 + MINUTE;
    const { prompts, capture } = recording(async () => {
      clock += 10 * MINUTE;
      return "done";
    });
    await drain(outbox, { capture, deadline: T0 + 5 * MINUTE, now: () => clock });
    expect(prompts).toEqual(["first"]);
    expect(waitingIn(outbox)).toHaveLength(1);
    expect(captureWorkerWanted(outbox)).toBe(true);
  });

  test("a second worker leaves at once", async () => {
    await put(outbox);
    holdLock("worker");
    const { prompts, capture } = recording();
    expect((await drain(outbox, { capture })).captured).toBe(0);
    expect(prompts).toEqual([]);
    expect(captureWorkerWanted(outbox)).toBe(false);
  });

  test("an outbox that was never made is left unmade", async () => {
    await drain(outbox, { capture: refuse });
    expect(existsSync(outbox)).toBe(false);
  });
});

describe("the worker's lock", () => {
  const HOUR = 60 * MINUTE;
  const ended = (): number => Bun.spawnSync([process.execPath, "-e", ""]).pid;

  test("a hook starts a worker unless a live one of the last minutes holds the lock", () => {
    expect(captureWorkerWanted(outbox)).toBe(true);
    holdLock("worker");
    expect(captureWorkerWanted(outbox)).toBe(false);
    // Written where no start identity could be read: the pid runs, and nothing says it is another.
    holdLock("worker", { started: null });
    expect(captureWorkerWanted(outbox)).toBe(false);
    holdLock("worker", { pid: ended() });
    expect(captureWorkerWanted(outbox)).toBe(true);
    holdLock("worker", { at: Date.now() - CAPTURE_WORKER_CEILING_MS - MINUTE - 1 });
    expect(captureWorkerWanted(outbox)).toBe(true);
    writeFileSync(join(outbox, "locks", "worker.holder"), "{not a record");
    expect(captureWorkerWanted(outbox)).toBe(true);
  });

  // On Windows the identity is a query too slow for a hook: the pid alone decides there.
  test.skipIf(IS_WINDOWS)("a hook starts one when the holder's pid names another process", () => {
    holdLock("worker", { started: "another-process-entirely" });
    expect(captureWorkerWanted(outbox)).toBe(true);
  });

  test("a live holder is never taken over by age", async () => {
    const { name } = await put(outbox);
    holdLock("worker", { at: Date.now() - HOUR });
    const holder = join(outbox, "locks", "worker.holder");
    const old = new Date(Date.now() - HOUR);
    utimesSync(holder, old, old);
    expect(await drain(outbox, { capture: fail })).toMatchObject({ captured: 0, failed: 0 });
    expect(waitingIn(outbox)).toEqual([name]);
    expect(existsSync(holder)).toBe(true);
  });

  test("a holder that is gone, or whose pid was reused, is taken over", async () => {
    const holders = [
      { pid: ended(), started: null, at: Date.now() },
      { started: "another-process-entirely" },
    ];
    for (const holder of holders) {
      await put(outbox);
      holdLock("worker", holder);
      expect(await drainWith(outbox, done)).toMatchObject({ captured: 1, faults: [] });
      expect(existsSync(join(outbox, "locks", "worker.holder"))).toBe(false);
    }
  });
});

test("a folder of locks that cannot be made is a fault of the outbox, and no other worker", async () => {
  const { name } = await put(outbox);
  writeFileSync(join(outbox, "locks"), "");
  const drained = await drainWith(outbox, done);
  expect(drained).toMatchObject({ captured: 0, faults: [expect.any(Error)] });
  const own = await captureWaitingEntry(outbox, name, done);
  expect(own).toMatchObject({ captured: 0, faults: [expect.any(Error)] });
  expect(waitingIn(outbox)).toEqual([name]);
});

describe("a store that refuses", () => {
  test("ten refused runs spend no attempt, and the next one captures", async () => {
    const { name } = await put(outbox, { prompt: "use tabs" });
    writeFileSync(join(scratch.store, "closed"), "");
    for (let run = 0; run < 10; run++) {
      expect(await drainInto(scratch)).toMatchObject({ refused: 1, failed: 0, parked: 0 });
      expect(waitingIn(outbox)).toEqual([name]);
    }
    rmSync(join(scratch.store, "closed"));
    expect((await drainInto(scratch)).captured).toBe(1);
    expect(linesOf(scratch.store)).toHaveLength(1);
    expect(parkedIn(outbox)).toEqual([]);
  });

  test("only entries of the same settings and folder wait behind it", async () => {
    await put(outbox, { at: T0, prompt: "a1", vault: "/vault/a" });
    await put(outbox, { at: T0 + 1, prompt: "b1", vault: "/vault/b", session: "s2" });
    await put(outbox, { at: T0 + 2, prompt: "a2", vault: "/vault/a" });
    await put(outbox, { at: T0 + 3, prompt: "c1", cwd: "/other", session: "s3" });
    const own = recording(refuse);
    const apart = recording();
    const result = await drain(outbox, { capture: own.capture, captureApart: apart.capture });
    expect(own.prompts).toEqual(["a1"]);
    expect(apart.prompts).toEqual(["b1", "c1"]);
    expect(result).toMatchObject({ refused: 1, captured: 2 });
    expect(waitingIn(outbox).filter((name) => !/-a\d\.json$/.test(name))).toHaveLength(2);
  });

  test("an arrival asks the store again within the same run", async () => {
    await put(outbox, { prompt: "first" });
    let asked = 0;
    const { prompts, capture } = recording(async () => {
      asked += 1;
      if (asked > 1) return "done";
      await put(outbox, { at: T0 + SECOND, prompt: "second" });
      return "refused";
    });
    expect((await drain(outbox, { capture })).captured).toBe(2);
    expect(prompts).toEqual(["first", "first", "second"]);
  });
});

describe("an event that cannot be captured", () => {
  test("is set aside after its third failure, with the error's class and the time alone", async () => {
    const { name } = await put(outbox, { prompt: "a prompt nobody else may read" });
    const now = (): number => T0 + 60 * MINUTE;
    expect(await drain(outbox, { capture: fail, now })).toMatchObject({ failed: 1, parked: 0 });
    // One attempt a run: a fault that passes is given time to pass.
    expect(waitingIn(outbox)).toEqual([name.replace(".json", "-a1.json")]);
    expect(await drain(outbox, { capture: fail, now })).toMatchObject({ failed: 1, parked: 0 });
    expect(await drain(outbox, { capture: fail, now })).toMatchObject({ failed: 0, parked: 1 });
    expect(waitingIn(outbox)).toEqual([]);
    const note = name.replace(".json", ".note");
    expect(parkedIn(outbox)).toEqual([name, note].toSorted());
    expect(JSON.parse(readFileSync(join(outbox, "parked", note), "utf8"))).toEqual({
      error: "TypeError",
      at: new Date(now()).toISOString(),
    });
    const { prompts, capture } = recording();
    await drain(outbox, { capture });
    expect(prompts).toEqual([]);
  });

  test("a system error is named by its code", async () => {
    const { name } = await put(outbox);
    const broken: Attempt = async () => {
      throw Object.assign(new Error("/vault/a/secret-plan.md"), { code: "ENOTDIR" });
    };
    for (let run = 0; run < 3; run++) await drain(outbox, { capture: broken });
    const note = readFileSync(join(outbox, "parked", name.replace(".json", ".note")), "utf8");
    expect(JSON.parse(note)).toMatchObject({ error: "ENOTDIR" });
    expect(note).not.toContain("secret-plan");
  });

  // The settings are read before the capture begins, so what they throw
  // never reaches the result of a capture.
  test("an error of a cause that passes is a refusal, thrown by either step", async () => {
    const readOnly = async (): Promise<never> => {
      throw new Error("the settings", {
        cause: Object.assign(new Error("read-only"), { code: "EROFS" }),
      });
    };
    const { name } = await put(outbox, { event: "SessionEnd" });
    for (let run = 0; run < 4; run++) {
      expect(await drain(outbox, { capture: readOnly })).toMatchObject({ refused: 1, failed: 0 });
      const parts = { ...done, endParts: readOnly };
      expect(await drainWith(outbox, parts)).toMatchObject({ refused: 1, failed: 0 });
      expect(waitingIn(outbox)).toEqual([name]);
    }
  });

  test("a refusal between two failures gives back its own attempt only", async () => {
    await put(outbox);
    await drain(outbox, { capture: fail });
    await drain(outbox, { capture: refuse });
    expect(waitingIn(outbox)[0]).toEndWith("-a1.json");
    await drain(outbox, { capture: fail });
    expect(await drain(outbox, { capture: fail })).toMatchObject({ parked: 1 });
  });

  test("one that ended three workers is set aside unread by a capture", async () => {
    const { entry, name } = await put(outbox);
    rmSync(join(outbox, name));
    writeFileSync(join(outbox, name.replace(".json", "-a3.json")), JSON.stringify(entry));
    const { prompts, capture } = recording();
    expect(await drain(outbox, { capture })).toMatchObject({ parked: 1, captured: 0 });
    expect(prompts).toEqual([]);
    const note = readFileSync(join(outbox, "parked", name.replace(".json", ".note")), "utf8");
    expect(JSON.parse(note)).toMatchObject({ error: "CaptureCrashed" });
  });

  test("a malformed one is set aside at once, and a newer valid one is captured", async () => {
    const valid = await entryOf({ prompt: "valid", at: T0 + MINUTE });
    const bad: Record<string, string> = {
      "no json": "{not json",
      null: "null",
      "a number": "42",
      "an array": "[]",
      "no payload": JSON.stringify({ ...valid, payload: null }),
      "a text as payload": JSON.stringify({ ...valid, payload: "x" }),
      "no version": JSON.stringify({ ...valid, version: undefined }),
      "a version as text": JSON.stringify({ ...valid, version: "2" }),
      "no time": JSON.stringify({ ...valid, at: "yesterday" }),
      "a foreign id": JSON.stringify({ ...valid, id: "../up" }),
      "an unknown kind": JSON.stringify({ ...valid, kind: "start" }),
      "no folder": JSON.stringify({ ...valid, cwd: 7 }),
      "a setting that is no text": JSON.stringify({ ...valid, settings: { HOME: 7 } }),
      "a size below zero": JSON.stringify({ ...valid, transcriptBytes: -1 }),
      "too large": "x".repeat(CAPTURE_ENTRY_MAX_BYTES + 1),
    };
    mkdirSync(outbox);
    Object.values(bad).forEach((text, i) => {
      writeFileSync(join(outbox, `${T0 + i}-event-none-${valid.id}.json`), text);
    });
    writeCaptureEntry(outbox, valid);
    const { prompts, capture } = recording();
    const result = await drain(outbox, { capture });
    expect(result).toMatchObject({ captured: 1, parked: Object.keys(bad).length, faults: [] });
    expect(prompts).toEqual(["valid"]);
    const [note] = parkedIn(outbox).filter((name) => name.endsWith(".note"));
    expect(JSON.parse(readFileSync(join(outbox, "parked", note!), "utf8"))).toMatchObject({
      error: "MalformedEntry",
    });
  });

  test("an entry of a later version is left alone, not set aside, and holds nothing up", async () => {
    const { entry, name } = await put(outbox);
    const later = JSON.stringify({ version: 3, shape: "unknown to this version" });
    writeFileSync(join(outbox, name), later);
    await put(outbox, { at: T0 + SECOND, prompt: "ours" });
    const { prompts, capture } = recording();
    for (let run = 0; run < 4; run++) {
      expect((await drain(outbox, { capture })).faults).toEqual([]);
    }
    expect(prompts).toEqual(["ours"]);
    expect(waitingIn(outbox)).toEqual([name]);
    expect(readFileSync(join(outbox, name), "utf8")).toBe(later);
    expect(parkedIn(outbox)).toEqual([]);
    expect(entry.version).toBe(1);
  });

  test("a file that cannot be read is reported and holds nothing up", async () => {
    const { name } = await put(outbox);
    rmSync(join(outbox, name));
    mkdirSync(join(outbox, name));
    await put(outbox, { at: T0 + SECOND, prompt: "ours" });
    const { prompts, capture } = recording();
    const result = await drain(outbox, { capture });
    expect(prompts).toEqual(["ours"]);
    expect(result.faults).toHaveLength(1);
  });
});

describe("an entry that holds a built record", () => {
  const RECORD: ContinuityRecord = {
    schema: "o2b.continuity.v1",
    id: "ctn_20261225100000_0123456789abcdef",
    originChannel: "unset",
    kind: "reply_presence",
    createdAt: "2026-12-25T10:00:00Z",
    sourceRefs: [],
    payload: { session_id: "s1", checked: 1, per_note: [{ path: "a.md", verdict: "absent" }] },
    private: false,
    redacted: false,
  };
  const hand = (record: ContinuityRecord = RECORD, at = T0, env: NodeJS.ProcessEnv = {}) =>
    handOverRecord(outbox, {
      record,
      session: "s1",
      cwd: OWN.cwd,
      env: { VAULT_DIR: "/vault/a", ...env },
      now: new Date(at),
    });

  test("is written, claimed and finished here, under the settings of its session", async () => {
    const write = await hand();
    expect(write.written).toBe(true);
    const [name] = waitingIn(outbox);
    expect(name).toStartWith(`${T0}-event-none-`);
    const seen: unknown[] = [];
    const result = await drain(outbox, {
      capture: async (entry, context) => {
        seen.push([entry.version, entry.record, entry.settings["VAULT_DIR"], context.name]);
        return "done";
      },
    });
    expect(seen).toEqual([[2, RECORD, "/vault/a", name!.replace(".json", "-a1.json")]]);
    expect(result).toMatchObject({ captured: 1, parked: 0, faults: [] });
    expect(waitingIn(outbox)).toEqual([]);
  });

  test("waits while the store refuses it, and spends no attempt", async () => {
    await hand();
    const before = waitingIn(outbox);
    expect(await drain(outbox, { capture: refuse })).toMatchObject({ refused: 1 });
    expect(waitingIn(outbox)).toEqual(before);
  });

  test("is no sign that its session went on, waiting or set aside", async () => {
    const env = { OPEN_SECOND_BRAIN_SESSION_ID: "launched-1" };
    const end = await put(outbox, { event: "SessionEnd", env });
    await hand(RECORD, T0 + SECOND, env);
    await hand(RECORD, T0 + 2 * SECOND, env);
    const [, aside] = waitingIn(outbox);
    mkdirSync(join(outbox, "parked"));
    renameSync(join(outbox, aside!), join(outbox, "parked", aside!));
    expect(inspectCaptureOutbox(outbox).ends).toEqual([
      { session: captureSessionKey("s1"), at: T0 },
    ]);
    const looks: unknown[] = [];
    const look: Attempt = async (_, context) => {
      if (context.name.startsWith(end.name.slice(0, 20))) {
        looks.push(context.othersAt(), context.resumed(), context.relaunched());
      }
      return "done";
    };
    await drain(outbox, { capture: look, captureApart: look });
    expect(looks).toEqual([[], false, false]);
  });

  test("a worker of 2.7.1 takes it for one of a later version, and every other entry for its own", async () => {
    await hand();
    const [name] = waitingIn(outbox);
    expect(readCaptureEntryOf271(readFileSync(join(outbox, name!), "utf8"))).toEqual({
      kind: "newer",
    });
    for (const event of ["UserPromptSubmit", "PostToolUse", "Stop", "SubagentStop", "SessionEnd"]) {
      // oxlint-disable-next-line no-await-in-loop -- one outbox
      const { entry, name: own } = await put(outbox, { event });
      const text = readFileSync(join(outbox, own), "utf8");
      expect(JSON.parse(text)).toMatchObject({ version: 1 });
      expect(readCaptureEntryOf271(text)).toEqual({
        kind: "entry",
        entry: { ...entry, payload: entry.payload! },
      });
    }
  });

  test("one whose record is none is set aside, and a version 1 entry holds no record", async () => {
    await hand();
    const [name] = waitingIn(outbox);
    const valid = JSON.parse(readFileSync(join(outbox, name!), "utf8")) as Record<string, unknown>;
    expect(readCaptureEntry(JSON.stringify(valid)).kind).toBe("entry");
    const bad: ReadonlyArray<Record<string, unknown>> = [
      { record: undefined },
      { record: "x" },
      { record: { ...RECORD, id: "../up" } },
      { record: { ...RECORD, kind: "recall" } },
      { record: { ...RECORD, createdAt: "yesterday" } },
      { record: { ...RECORD, payload: [] } },
      { record: { ...RECORD, sourceRefs: null } },
      { record: { ...RECORD, private: "no" } },
      { record: { ...RECORD, redacted: undefined } },
      { payload: null },
      { version: 1 },
    ];
    for (const change of bad) {
      expect([change, readCaptureEntry(JSON.stringify({ ...valid, ...change }))]).toEqual([
        change,
        { kind: "malformed" },
      ]);
    }
  });
});

describe("an entry of other settings or another folder", () => {
  test("is captured apart, under the lock the child takes", async () => {
    const { entry } = await put(outbox, { vault: "/vault/b", prompt: "theirs" });
    const own = recording();
    const seen: unknown[] = [];
    const result = await drain(outbox, {
      capture: own.capture,
      captureApart: async (given, context) => {
        expect(given).toEqual(entry as typeof given);
        expect(context.name).toEndWith("-a1.json");
        const child: Attempt = async (read) => {
          // While the child captures, the session is locked to everyone else.
          seen.push(await captureClaimedEntry(outbox, context.name, done));
          expect(read).toEqual(given);
          return "done";
        };
        return captureClaimedEntry(outbox, context.name, stepsOf(child));
      },
    });
    expect(result.captured).toBe(1);
    expect(seen).toEqual(["gone"]);
    expect(own.prompts).toEqual([]);
    expect(waitingIn(outbox)).toEqual([]);
  });

  test("a refusal, a failure and an entry that is gone are settled as the child answers", async () => {
    const { name } = await put(outbox, { vault: "/vault/b" });
    await drain(outbox, { capture: refuse, captureApart: refuse });
    expect(waitingIn(outbox)).toEqual([name]);
    await drain(outbox, { capture: refuse, captureApart: async () => "gone" });
    expect(waitingIn(outbox)).toEqual([name]);
    for (const attempt of [1, 2]) {
      // oxlint-disable-next-line no-await-in-loop -- one run after the other
      await drain(outbox, { capture: refuse, captureApart: fail });
      expect(waitingIn(outbox)).toEqual([name.replace(".json", `-a${attempt}.json`)]);
    }
    expect(await drain(outbox, { capture: refuse, captureApart: fail })).toMatchObject({
      parked: 1,
    });
  });

  // A hook that captures its own entry can take the session's lock in the
  // moment the worker hands it to a child, or right after the child let go.
  test("a capture that could not begin spends no attempt, however often", async () => {
    const { name } = await put(outbox, { vault: "/vault/b" });
    const lock = join(outbox, "locks", `${captureSessionKey("s1")}.holder`);
    for (let run = 0; run < 4; run++) {
      // oxlint-disable-next-line no-await-in-loop -- one run after the other
      const result = await drain(outbox, {
        capture: refuse,
        captureApart: async (_entry, context) => {
          holdLock(captureSessionKey("s1"));
          return captureClaimedEntry(outbox, context.name, done);
        },
      });
      expect(result).toMatchObject({ captured: 0, failed: 0, parked: 0, faults: [] });
      expect(waitingIn(outbox)).toEqual([name]);
      rmSync(lock);
    }
  });

  test.each([
    ["", false],
    [", nor when the session cannot be locked again", true],
  ])("a child that cannot be started for now spends no attempt%s", async (_case, locked) => {
    const { name } = await put(outbox, { vault: "/vault/b" });
    for (let run = 0; run < 4; run++) {
      // oxlint-disable-next-line no-await-in-loop -- one run after the other
      const result = await drain(outbox, {
        capture: refuse,
        captureApart: async () => {
          if (locked) holdLock(captureSessionKey("s1"));
          throw Object.assign(new Error("no file handle is left"), { code: "EMFILE" });
        },
      });
      expect(result).toMatchObject({ failed: 0, parked: 0, faults: [{ code: "EMFILE" }] });
      expect(waitingIn(outbox)).toEqual([name]);
      if (locked) rmSync(join(outbox, "locks", `${captureSessionKey("s1")}.holder`));
    }
  });

  test("a refusal gives its attempt back though the session is locked again", async () => {
    const { name } = await put(outbox, { vault: "/vault/b" });
    for (let run = 0; run < 4; run++) {
      // oxlint-disable-next-line no-await-in-loop -- one run after the other
      await drain(outbox, {
        capture: refuse,
        captureApart: async () => {
          holdLock(captureSessionKey("s1"));
          return "refused";
        },
      });
      expect(waitingIn(outbox)).toEqual([name]);
      rmSync(join(outbox, "locks", `${captureSessionKey("s1")}.holder`));
    }
  });

  // A folder without write permission stands for every lock that cannot be made for now.
  test.skipIf(CHMOD_CANNOT_DENY)(
    "locks that cannot be made drop no answer of a child and spend no attempt",
    async () => {
      const locks = join(outbox, "locks");
      for (const answer of ["refused", "gone", "done", "asked"] as const) {
        // oxlint-disable-next-line no-await-in-loop -- one run after the other
        const { name } = await put(outbox, { vault: "/vault/b" });
        const child = recording();
        // oxlint-disable-next-line no-await-in-loop -- one run after the other
        const result = await drainWith(
          outbox,
          { ...done, afterwards: async () => chmodSync(locks, 0o700) },
          {
            captureApart: (_entry, context) => {
              chmodSync(locks, 0o500);
              return answer === "asked"
                ? captureClaimedEntry(outbox, context.name, stepsOf(child.capture))
                : Promise.resolve(answer);
            },
          },
        );
        expect([answer, waitingIn(outbox)]).toEqual([answer, answer === "done" ? [] : [name]]);
        expect(result.faults).toEqual([expect.objectContaining({ code: "EACCES" })]);
        expect(child.prompts).toEqual([]);
        rmSync(outbox, { recursive: true });
      }
    },
  );

  test("a claim that another process renamed is gone for the child", async () => {
    const { name } = await put(outbox);
    const claimed = name.replace(".json", "-a1.json");
    expect(await captureClaimedEntry(outbox, claimed, done)).toBe("gone");
    await expect(captureClaimedEntry(outbox, name, done)).rejects.toThrow("claimed");
  });

  test("a child that outlives the worker keeps the whole session to itself", async () => {
    const { name } = await put(outbox, { vault: "/vault/b", session: "s1" });
    await put(outbox, { at: T0 + 1, session: "s1", prompt: "same session" });
    await put(outbox, { at: T0 + 2, session: "s2", prompt: "another session" });
    const { prompts, capture } = recording();
    const result = await drain(outbox, {
      capture,
      captureApart: async () => {
        holdLock(captureSessionKey("s1"));
        throw new Error("the worker stopped waiting");
      },
    });
    expect(prompts).toEqual(["another session"]);
    expect(result).toMatchObject({ captured: 1, failed: 0, parked: 0 });
    expect(waitingIn(outbox)[0]).toBe(name.replace(".json", "-a1.json"));
    // Nor does a further worker touch them while the child lives.
    const next = recording();
    await drain(outbox, { capture: next.capture, captureApart: next.capture });
    expect(next.prompts).toEqual([]);
    expect(waitingIn(outbox)).toHaveLength(2);
  });
});

test("a session whose lock frees during a pass is not taken from its middle", async () => {
  await put(outbox, { session: "s1", prompt: "first" });
  await put(outbox, { at: T0 + 1, session: "s2", prompt: "another session" });
  await put(outbox, { at: T0 + 2, session: "s1", prompt: "second" });
  const lock = captureSessionKey("s1");
  holdLock(lock);
  const { prompts, capture } = recording(async () => {
    rmSync(join(outbox, "locks", `${lock}.holder`), { force: true });
    return "done";
  });
  await drain(outbox, { capture });
  expect(prompts).toEqual(["another session"]);
  await drain(outbox, { capture });
  expect(prompts).toEqual(["another session", "first", "second"]);
});

describe("the parts of a session end", () => {
  /** Steps that note their order; the capture answers `result`. */
  const noting = (
    result: { readonly refused: boolean; readonly resumed: boolean },
    endOutcome: () => Promise<"done" | "refused"> = async () => "done",
  ) => {
    const calls: unknown[] = [];
    const steps: CaptureSteps = {
      capture: async (_entry, context) => {
        calls.push({ capture: context.resumed() });
        return result;
      },
      endParts: async (_entry, given) => {
        calls.push({ endParts: given });
        expect(waitingIn(outbox)).toHaveLength(1);
        return endOutcome();
      },
    };
    return { calls, steps };
  };

  test("run after the capture, with its result, before the entry leaves", async () => {
    await put(outbox, { event: "SessionEnd" });
    // The log knows of a later event the outbox no longer holds.
    const result = { refused: false, resumed: true };
    const { calls, steps } = noting(result);
    expect((await drainWith(outbox, steps)).captured).toBe(1);
    expect(calls).toEqual([{ capture: false }, { endParts: result }]);
    expect(waitingIn(outbox)).toEqual([]);
  });

  test("do not run behind a refused capture, nor for another event", async () => {
    const { name } = await put(outbox, { event: "SessionEnd" });
    const refused = noting({ refused: true, resumed: false });
    expect((await drainWith(outbox, refused.steps)).refused).toBe(1);
    expect(refused.calls).toHaveLength(1);
    expect(waitingIn(outbox)).toEqual([name]);
    rmSync(join(outbox, name));
    await put(outbox, { event: "Stop" });
    const other = noting({ refused: false, resumed: false });
    expect((await drainWith(outbox, other.steps)).captured).toBe(1);
    expect(other.calls).toHaveLength(1);
  });

  test("hold the entry when they are refused, and spend an attempt when they fail", async () => {
    const { name } = await put(outbox, { event: "SessionEnd" });
    const captured = { refused: false, resumed: false };
    await drainWith(outbox, noting(captured, async () => "refused").steps);
    expect(waitingIn(outbox)).toEqual([name]);
    await drainWith(outbox, noting(captured, crash).steps);
    expect(waitingIn(outbox)).toEqual([name.replace(".json", "-a1.json")]);
  });

  test.each([
    ["the worker itself", OWN.settings],
    ["a child", captureSettingsOf({ VAULT_DIR: "/vault/other" })],
  ])("hold back no later event of the place when they are refused in %s", async (_, settings) => {
    const { name } = await put(outbox, { event: "SessionEnd" });
    await put(outbox, { at: T0 + SECOND, prompt: "later", session: "s2" });
    const steps: CaptureSteps = { ...done, endParts: async () => "refused" };
    const result = await drainWith(outbox, steps, {
      own: { ...OWN, settings },
      captureApart: (_entry, context) => captureClaimedEntry(outbox, context.name, steps),
    });
    expect(result).toMatchObject({ refused: 1, captured: 1 });
    expect(waitingIn(outbox)).toEqual([name]);
  });

  test("run in the child that captures an entry of other settings", async () => {
    await put(outbox, { event: "SessionEnd", vault: "/vault/b" });
    const child = noting({ refused: false, resumed: false });
    await drainWith(outbox, done, {
      captureApart: (_entry, { name }) => captureClaimedEntry(outbox, name, child.steps),
    });
    expect(child.calls).toHaveLength(2);
    expect(waitingIn(outbox)).toEqual([]);
  });
});

describe("the hook that captures its own entry", () => {
  test("takes that entry alone, whatever settings it runs under", async () => {
    await put(outbox, { prompt: "older" });
    const { name } = await put(outbox, { at: T0 + 1, prompt: "own", vault: "/vault/b" });
    const { prompts, capture } = recording();
    expect((await captureWaitingEntry(outbox, name, stepsOf(capture))).captured).toBe(1);
    expect(prompts).toEqual(["own"]);
    expect(waitingIn(outbox)).toHaveLength(1);
  });

  test("leaves it when a worker has it, and counts a failure as a worker does", async () => {
    const { name } = await put(outbox);
    holdLock(captureSessionKey("s1"));
    const { prompts, capture } = recording();
    await captureWaitingEntry(outbox, name, stepsOf(capture));
    expect(prompts).toEqual([]);
    rmSync(join(outbox, "locks"), { recursive: true });
    expect((await captureWaitingEntry(outbox, name, stepsOf(fail))).failed).toBe(1);
    expect(waitingIn(outbox)).toEqual([name.replace(".json", "-a1.json")]);
  });
});

describe("limits", () => {
  /** What expired is counted in this machine's own status file: a scratch one. */
  async function counted(run: () => Promise<void>): Promise<number> {
    const env = makeStoreEnv("o2b-outbox-expiry-", { legacyTree: false, partitions: [] });
    try {
      await run();
      return readStoreWriteStatus().failures;
    } finally {
      env.cleanup();
    }
  }

  test("a waiting and a parked entry go after 14 days and are counted, younger ones stay", async () => {
    const now = T0 + 20 * DAY;
    const old = now - 14 * DAY - 1;
    await put(outbox, { at: old, prompt: "old" });
    const young = await put(outbox, { at: now - 14 * DAY, prompt: "young" });
    for (const at of [old + 1, now - DAY]) {
      const { entry, name } = await put(outbox, { at });
      mkdirSync(join(outbox, "parked"), { recursive: true });
      rmSync(join(outbox, name));
      writeFileSync(join(outbox, "parked", name), JSON.stringify(entry));
      writeFileSync(join(outbox, "parked", name.replace(".json", ".note")), "{}");
    }
    const failures = await counted(async () => {
      // `old + 1` is exactly 14 days old at `now` and expires one millisecond later.
      const result = await drain(outbox, { capture: refuse, now: () => now });
      expect(result.expired).toBe(1);
      expect(waitingIn(outbox)).toEqual([young.name]);
      const later = await drain(outbox, { capture: refuse, now: () => now + 1 });
      expect(later).toMatchObject({ expired: 2, faults: [] });
    });
    expect(failures).toBe(3);
    expect(waitingIn(outbox)).toEqual([]);
    expect(parkedIn(outbox)).toHaveLength(2);
    expect(inspectCaptureOutbox(outbox)).toMatchObject({ parked: 1, oldestParkedAt: now - DAY });
  });

  test("an entry that is set aside while a run ends keeps its reason", async () => {
    const parked = join(outbox, "parked");
    mkdirSync(parked, { recursive: true });
    const before = await put(outbox, { at: T0 });
    renameSync(join(outbox, before.name), join(parked, before.name));
    const { name } = await put(outbox, { at: T0 + 1 });
    const note = name.replace(".json", ".note");
    // Another worker, once this one has given its lock back and has listed what is parked:
    // the clock is asked behind the round, for the entry that waits, and for the parked one.
    let tried = false;
    let looks = 0;
    const now = (): number => {
      if (tried && !existsSync(join(outbox, "locks", "worker.holder")) && ++looks === 3) {
        writeFileSync(join(parked, note), "{}");
        renameSync(join(outbox, name), join(parked, name));
      }
      return T0 + 2;
    };
    const capture: Attempt = async () => {
      tried = true;
      return "refused";
    };
    await drain(outbox, { capture, now });
    expect(waitingIn(outbox)).toEqual([]);
    expect(parkedIn(outbox)).toEqual([before.name, name, note].toSorted());
  });

  test("an old entry the store takes now is captured, not expired", async () => {
    await put(outbox, { at: T0, prompt: "old" });
    const { prompts, capture } = recording();
    const result = await drain(outbox, { capture, now: () => T0 + 30 * DAY });
    expect(prompts).toEqual(["old"]);
    expect(result).toMatchObject({ captured: 1, expired: 0 });
  });

  test("an old entry the deadline keeps a run from stays for the next one", async () => {
    let now = T0 + 30 * DAY;
    const left = await put(outbox, { at: T0 + 1, prompt: "left", session: "s2" });
    await put(outbox, { at: T0, prompt: "refused" });
    const capture: Attempt = async () => {
      now += MINUTE;
      return "refused";
    };
    const result = await drain(outbox, { capture, now: () => now, deadline: now + MINUTE });
    // The one the store refused has waited too long; the other was never tried.
    expect(result).toMatchObject({ refused: 1, expired: 1 });
    expect(waitingIn(outbox)).toEqual([left.name]);
  });

  test("a clock that was moved back expires nothing and keeps the order", async () => {
    await put(outbox, { at: T0 + 30 * DAY, prompt: "before the clock moved" });
    await put(outbox, { at: T0, prompt: "after" });
    await drain(outbox, { capture: refuse, now: () => T0 });
    expect(waitingIn(outbox)).toHaveLength(2);
    const { prompts, capture } = recording();
    await drain(outbox, { capture, now: () => T0 });
    expect(prompts).toEqual(["after", "before the clock moved"]);
  });

  test("the oldest parked entries go past the limit, and are counted", async () => {
    mkdirSync(join(outbox, "parked"), { recursive: true });
    const id = (await entryOf()).id;
    for (let i = 0; i < CAPTURE_OUTBOX_MAX_ENTRIES + 2; i++) {
      writeFileSync(join(outbox, "parked", `${T0 + i}-event-none-${id}.json`), "{}");
    }
    const failures = await counted(async () => {
      expect((await drain(outbox, { capture: refuse })).expired).toBe(2);
    });
    expect(failures).toBe(2);
    expect(inspectCaptureOutbox(outbox)).toMatchObject({
      parked: CAPTURE_OUTBOX_MAX_ENTRIES,
      oldestParkedAt: T0 + 2,
    });
  });

  test("a temporary file is swept after ten minutes and not before", async () => {
    await put(outbox);
    const [left, fresh] = ["left", "fresh"].map((name) => join(outbox, `${name}.json.tmp`));
    for (const path of [left!, fresh!]) writeFileSync(path, "{");
    const ago = (ms: number): Date => new Date(Date.now() - ms);
    utimesSync(left!, ago(11 * MINUTE), ago(11 * MINUTE));
    utimesSync(fresh!, ago(9 * MINUTE), ago(9 * MINUTE));
    await drain(outbox, { capture: async () => "done" });
    expect([existsSync(left!), existsSync(fresh!)]).toEqual([false, true]);
  });
});

test("the outbox is described by its listing alone", async () => {
  expect(inspectCaptureOutbox(outbox)).toEqual({
    waiting: 0,
    parked: 0,
    oldestWaitingAt: null,
    oldestParkedAt: null,
    ends: [],
  });
  const end = await put(outbox, { at: T0 + 5, event: "SessionEnd", session: "s1" });
  await put(outbox, { at: T0 + 7, session: "s2" });
  await put(outbox, { at: T0 + 9, event: "SessionEnd", session: null });
  // Neither text nor attempt matters to a reader.
  rmSync(join(outbox, end.name));
  writeFileSync(join(outbox, end.name.replace(".json", "-a2.json")), "not read");
  writeFileSync(join(outbox, "a-foreign-file.json"), "not counted");
  expect(inspectCaptureOutbox(outbox)).toEqual({
    waiting: 3,
    parked: 0,
    oldestWaitingAt: T0 + 5,
    oldestParkedAt: null,
    ends: [
      { session: captureSessionKey("s1"), at: T0 + 5 },
      { session: null, at: T0 + 9 },
    ],
  });
});

test("a session whose start was set aside counts as resumed all the same", async () => {
  await put(outbox, { at: T0, event: "SessionEnd", session: "s1" });
  const start = await put(outbox, { at: T0 + 1, session: "s1" });
  mkdirSync(join(outbox, "parked"), { recursive: true });
  renameSync(join(outbox, start.name), join(outbox, "parked", start.name));
  expect(inspectCaptureOutbox(outbox)).toMatchObject({ waiting: 1, parked: 1, ends: [] });
});

test("a waiting end is named by the stamp its session has in the log, and a resumed session has none", async () => {
  await put(outbox, { at: T0, event: "SessionEnd", session: " s1 " });
  const [end] = inspectCaptureOutbox(outbox).ends;
  expect(sessionKey("s1")).toStartWith(end!.session!);
  await put(outbox, { at: T0 + 1, session: "s1" });
  expect(inspectCaptureOutbox(outbox)).toMatchObject({ waiting: 2, ends: [] });
  await put(outbox, { at: T0 + 2, event: "SessionEnd", session: "s1" });
  expect(inspectCaptureOutbox(outbox).ends).toEqual([
    { session: captureSessionKey("s1"), at: T0 + 2 },
  ]);
});

/*
 * What the model of the protocol (`verification/capture-outbox`) found:
 * each trace of a weakened rule, played on the real drain. The events are
 * the model's: an end, its second firing, the start of the resumed
 * session, and its own end.
 */
describe("the traces of the protocol model", () => {
  const events = (transcript?: string) => {
    const session = "s1";
    const file = transcript === undefined ? {} : { transcript };
    return {
      end: { at: T0, event: "SessionEnd", session, ...file },
      echo: { at: T0 + SECOND, event: "SessionEnd", session, ...file },
      resume: { at: T0 + MINUTE, event: "SessionStart", session },
      end2: { at: T0 + 2 * MINUTE, event: "SessionEnd", session, ...file },
    } as const;
  };
  const ids = (): string[] => linesOf(scratch.store).map((line) => line.id);

  test("an end and its second firing are never captured at the same time", async () => {
    const { end, echo } = events();
    const first = await put(outbox, { ...end, vault: "/vault/b" });
    const second = await put(outbox, { ...echo, vault: "/vault/b" });
    let running: Promise<unknown> = Promise.resolve();
    let finish = (): void => undefined;
    const gate = new Promise<void>((resolve) => (finish = resolve));
    // The worker stops waiting for its child, which goes on capturing.
    await drain(outbox, {
      capture: fail,
      captureApart: async (_entry, { name }) => {
        const { capture, endParts } = standInSteps(scratch.store);
        const slow: typeof capture = async (entry, context) => {
          await gate;
          return capture(entry, context);
        };
        running = captureClaimedEntry(outbox, name, { capture: slow, endParts });
        throw new Error("the worker was stopped");
      },
    });
    const next = recording();
    await drain(outbox, { capture: next.capture, captureApart: next.capture });
    expect(next.prompts).toEqual([]);
    finish();
    await running;
    await drainInto(scratch, {
      captureApart: (_entry, { name }) =>
        captureClaimedEntry(outbox, name, standInSteps(scratch.store)),
    });
    expect(ids()).toEqual([first.entry.id]);
    expect(waitingIn(outbox)).toEqual([]);
    // The second firing ends the session's lines and promotes its gaps all the same.
    expect(endPartsOf(scratch.store, "gaps")).toContain(second.entry.id);
  });

  test("a refusal behind the line leaves one line, though no attempt is counted", async () => {
    const { entry, name } = await put(outbox, events().end);
    writeFileSync(join(scratch.store, "parts-closed"), "");
    await drainInto(scratch);
    expect(waitingIn(outbox)).toEqual([name]);
    expect(ids()).toEqual([entry.id]);
    rmSync(join(scratch.store, "parts-closed"));
    await drainInto(scratch);
    expect(ids()).toEqual([entry.id]);
    expect(endPartsOf(scratch.store, "pulse")).toEqual([entry.id]);
    expect(endPartsOf(scratch.store, "gaps")).toEqual([entry.id]);
  });

  test("a start that was set aside still tells two ends apart", async () => {
    const { end, resume, end2 } = events();
    const first = await put(outbox, end);
    await drainInto(scratch);
    const start = await put(outbox, resume);
    for (let run = 0; run < 3; run++) await drain(outbox, { capture: fail });
    expect(parkedIn(outbox)).toContain(start.name);
    const second = await put(outbox, end2);
    await drainInto(scratch);
    expect(ids()).toEqual([first.entry.id, second.entry.id]);
  });

  test("the later firing captured first still leaves one line", async () => {
    const { end, echo } = events();
    const later = await put(outbox, echo);
    await drainInto(scratch);
    const earlier = await put(outbox, end);
    await drainInto(scratch);
    expect(ids()).toEqual([later.entry.id]);
    expect(endPartsOf(scratch.store, "gaps")).toEqual([later.entry.id, earlier.entry.id]);
  });

  test("a later firing is no resume: the session's lines end", async () => {
    const { end, echo } = events();
    const first = await put(outbox, end);
    const seen: boolean[] = [];
    await put(outbox, echo);
    const { capture, endParts } = standInSteps(scratch.store);
    await drainWith(outbox, {
      capture: (entry, context) => {
        seen.push(context.resumed());
        return capture(entry, context);
      },
      endParts,
    });
    expect(seen).toEqual([false, false]);
    expect(endPartsOf(scratch.store, "pulse")).toContain(first.entry.id);
  });

  test("a waiting or parked later event is a resume: the running session keeps its lines", async () => {
    for (const parked of [false, true]) {
      const place = makeScratch();
      try {
        if (parked) {
          await put(place.outbox, events().resume);
          for (let run = 0; run < 3; run++) await drain(place.outbox, { capture: fail });
        }
        const first = await put(place.outbox, events().end);
        if (!parked) await put(place.outbox, events().resume);
        await drainInto(place);
        expect(endPartsOf(place.store, "pulse")).toEqual([]);
        expect(endPartsOf(place.store, "gaps")).toEqual([first.entry.id]);
      } finally {
        place.cleanup();
      }
    }
  });

  test("a resume between the line of an end and its other parts keeps the running session", async () => {
    const { end, resume } = events();
    const first = await put(outbox, end);
    const { capture, endParts } = standInSteps(scratch.store);
    let later: string | undefined;
    await drainWith(outbox, {
      capture: async (entry, context) => {
        const result = await capture(entry, context);
        if (later === undefined) {
          later = (await put(outbox, resume)).entry.id;
          expect(result.resumed).toBe(false);
        }
        return result;
      },
      endParts,
    });
    expect(ids()).toEqual([first.entry.id, later!]);
    expect(endPartsOf(scratch.store, "pulse")).toEqual([]);
    expect(endPartsOf(scratch.store, "gaps")).toEqual([first.entry.id]);
  });

  test("two ends whose resume was lost are told apart by the transcript's size", async () => {
    const transcript = join(scratch.root, "transcript.jsonl");
    writeFileSync(transcript, "one\n");
    const { end, echo, end2 } = events(transcript);
    const first = await put(outbox, end);
    await put(outbox, echo);
    writeFileSync(transcript, "one\ntwo\n");
    const second = await put(outbox, end2);
    expect([first.entry.transcriptBytes, second.entry.transcriptBytes]).toEqual([4, 8]);
    await drainInto(scratch);
    expect(ids()).toEqual([first.entry.id, second.entry.id]);
  });
});
