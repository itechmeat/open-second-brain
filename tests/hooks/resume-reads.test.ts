/**
 * What the session-resume hook reads of earlier sessions
 * (`hooks/lib/resume-reads.ts`, change session-start-context, design D5)
 * where a part of it cannot be known: a page that was removed, a file that
 * cannot be read. What the hook makes of whole reads is in
 * `session-resume.test.ts`.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { appendFileSync, chmodSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { RESUME_EVENTS_TAIL_BYTES, readResumeFacts } from "../../hooks/lib/resume-reads.ts";
import { openNotes } from "../../src/core/brain/notes/index.ts";
import { writeHandoffNote } from "../../src/core/delivery/handoff.ts";
import { openProjectHistory } from "../../src/core/project-history/index.ts";
import { processDirsEnv } from "../../src/core/runtime/index.ts";
import { bodyChecksum, partitionDir } from "../../src/core/store-engine/index.ts";
import {
  lanePageExists,
  parseLanePage,
  removeLanePage,
  writeLanePage,
} from "../../src/core/store/lane-pages.ts";
import { sessionKey } from "../../src/core/text/index.ts";
import { newUlid } from "../../src/core/store/ulid.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { SNAPSHOT_GATE } from "../helpers/destructive-effects.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";

const parse = await openProjectHistory().resume();
const DEVICE = "dev-a";
const OTHER = "dev-b";
const DAY_MS = 24 * 60 * 60_000;

let env: StoreEnv | null = null;
afterEach(() => {
  env?.cleanup();
  env = null;
});

function machine(over: "store" | "vault"): StoreEnv {
  env = makeStoreEnv("o2b-resume-reads-", {
    legacyTree: over === "vault",
    dualWrite: false,
    device: DEVICE,
    ...(over === "vault" ? { partitions: [] } : {}),
  });
  return env;
}

function handoff(vault: string, session: string, request: string, now = new Date()): string {
  return writeHandoffNote(vault, {
    sessionId: session,
    agent: "agent-a",
    now,
    project: "app-one",
    turns: [{ turnId: "t1", timestamp: now.toISOString(), role: "user", text: request }],
  }).path;
}

/** `write` as `device`, with a state folder of its own as another machine has. */
function asDevice(device: string, state: string, write: () => unknown): void {
  const { parent } = env!;
  const names = ["O2B_DEVICE_ID", "XDG_STATE_HOME", "LOCALAPPDATA"] as const;
  const saved = names.map((name) => process.env[name]!);
  const folder = join(parent, state);
  [device, folder, folder].forEach((value, i) => (process.env[names[i]!] = value));
  try {
    write();
  } finally {
    saved.forEach((value, i) => (process.env[names[i]!] = value));
  }
}

const read = (over: "store" | "vault", vault: string, now = new Date()) =>
  readResumeFacts({
    from: { kind: over, vault },
    device: DEVICE,
    now,
    deadline: Date.now() + 60_000,
    parse,
    project: "app-one",
  });

/** Append records of `body`, one for each of `times`, to the shard of `device` for this month. */
function appendRecords(
  root: string,
  device: string,
  kind: string,
  body: Record<string, unknown>,
  times: ReadonlyArray<number>,
): void {
  const sum = bodyChecksum(body);
  const lines = times.map(
    (at) =>
      `${JSON.stringify({
        v: 1,
        id: newUlid(at),
        hlc: `${at}.0`,
        device,
        agent: "t",
        kind,
        scope: null,
        topic: null,
        sum,
        body,
      })}\n`,
  );
  const month = new Date(times[0]!).toISOString().slice(0, 7);
  const shard = join(partitionDir(root, "shared"), "events", device, `${month}.jsonl`);
  mkdirSync(dirname(shard), { recursive: true });
  appendFileSync(shard, lines.join(""));
}

/** More than a start reads of one shard, appended to that of `device` for this month. */
function growShard(root: string, device: string): void {
  const text = "x".repeat(2 * 1024);
  const at = Date.now() + 1000;
  const lines = Math.ceil(RESUME_EVENTS_TAIL_BYTES / text.length) + 1;
  appendRecords(
    root,
    device,
    "note",
    { text },
    Array.from({ length: lines }, (_, i) => at + i),
  );
}

describe("the reads of a session start", () => {
  test("a handoff another device removed is not shown when its removal was not read", () => {
    const { vault, storeRoot } = machine("store");
    const path = handoff(vault, "session-a", "the removed plan");
    asDevice(OTHER, "state-other", () => removeLanePage(vault, path, SNAPSHOT_GATE));
    // That a page was there is still known, and holds back what its session says later.
    expect(read("store", vault).records).toMatchObject([{ private: true, request: null }]);
    growShard(storeRoot, OTHER);
    const facts = read("store", vault);
    expect(facts.records).toEqual([]);
    expect(facts.recordsSince).not.toBeNull();
  });

  test("a handoff that left before the part that is read still holds back what its session says later", () => {
    const { vault, storeRoot } = machine("store");
    const path = handoff(vault, "session-a", "the removed plan");
    growShard(storeRoot, DEVICE);
    asDevice(OTHER, "state-other", () => removeLanePage(vault, path, SNAPSHOT_GATE));
    const later = new Date(Date.now() + 60 * 60_000);
    handoff(vault, "session-b", "the plan of another", later);
    const { records } = read("store", vault, later);
    expect(records.filter((record) => record.private)).toMatchObject([
      { session: sessionKey("session-a"), request: null },
    ]);
    expect(records.map((record) => record.request)).toContain("the plan of another");
  });

  test("a removed handoff stays hidden when an import brings its file in as an earlier version", () => {
    const { vault, storeRoot } = machine("store");
    const path = handoff(vault, "session-a", "the removed plan");
    const [fields, text] = parseLanePage(vault, path);
    removeLanePage(vault, path, SNAPSHOT_GATE);
    // The removal stands before the part that is read, the import after it.
    growShard(storeRoot, DEVICE);
    const entry = basename(path, ".md");
    const body = { authority: "model", acted_by: "agent", lane: "handoffs", entry, fields, text };
    const migrated = { run: "run-b", key: `file ${entry}` };
    appendRecords(storeRoot, OTHER, "lane-entry", { ...body, migrated }, [Date.now() + 60_000]);
    expect(lanePageExists(vault, path)).toBe(false);
    expect(read("store", vault).records).toMatchObject([
      { private: true, request: null, session: sessionKey("session-a") },
    ]);
  });

  test("with a shard of the pages that cannot be read no handoff is shown", () => {
    const { vault, storeRoot } = machine("store");
    handoff(vault, "session-a", "the plan");
    expect(read("store", vault).records.map((record) => record.request)).toEqual(["the plan"]);
    const month = new Date().toISOString().slice(0, 7);
    const shard = join(partitionDir(storeRoot, "shared"), "events", OTHER, `${month}.jsonl`);
    mkdirSync(dirname(shard), { recursive: true });
    writeFileSync(shard, 'not json\n{"v":1}\n');
    const facts = read("store", vault);
    expect(facts.records).toEqual([]);
    expect(facts.recordsSince).toBeNull();
  });

  test("with the private records unread no handoff is shown, for its owner may have hidden an earlier one", () => {
    const { vault, storeRoot } = machine("store");
    handoff(vault, "session-a", "the plan");
    const month = new Date().toISOString().slice(0, 7);
    const shard = join(partitionDir(storeRoot, "private"), "events", OTHER, `${month}.jsonl`);
    mkdirSync(dirname(shard), { recursive: true });
    writeFileSync(shard, 'not json\n{"v":1}\n');
    const facts = read("store", vault);
    expect(facts.records).toEqual([]);
    expect(facts.recordsSince).toBeNull();
  });

  test("on a vault a page that is too large costs itself, and what else there is stays unknown", () => {
    const { vault } = machine("vault");
    const path = handoff(vault, "session-a", "the plan");
    writeFileSync(join(dirname(path), "2099-01-01-large.md"), "x".repeat(300 * 1024));
    const facts = read("vault", vault);
    expect(facts.records.map((record) => record.request)).toEqual(["the plan"]);
    expect(facts.recordsSince).toBeNull();
  });

  test("on a vault a long page still tells whose it is, and an old one is among many read", () => {
    const { vault } = machine("vault");
    const long = handoff(vault, "session-a", "the plan");
    appendFileSync(long, "x".repeat(300 * 1024));
    const old = new Date(Date.now() - 2 * DAY_MS);
    const [fields, body] = parseLanePage(vault, handoff(vault, "session-b", "old plan", old));
    writeLanePage(
      vault,
      join(dirname(long), `${old.toISOString().slice(0, 10)}-session-b.md`),
      { ...fields, visibility: "private" },
      body,
      { overwrite: true },
    );
    for (let i = 0; i < 60; i++) handoff(vault, `session-n${i}`, "later");
    const held = read("vault", vault).records.filter((record) => record.private);
    expect(held.map((record) => record.session).toSorted()).toEqual(
      ["session-a", "session-b"].map(sessionKey).toSorted(),
    );
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "on a vault a day of the log that cannot be read leaves no event to judge a session by",
    async () => {
      const { vault } = machine("vault");
      const { appendBrainNote } = await openNotes().log();
      const now = Date.now();
      const note = (at: number, text: string): unknown =>
        appendBrainNote({
          vault,
          text,
          agent: "agent-a",
          now: new Date(at),
          platformDirsEnv: processDirsEnv(),
        });
      note(now - 2 * DAY_MS, "begun");
      note(now - DAY_MS, "went on");
      expect(read("vault", vault).events.map((event) => event.text)).toEqual(["begun", "went on"]);
      const date = new Date(now - DAY_MS).toISOString().slice(0, 10);
      const log = join(vault, "Brain", "log");
      const day = join(
        log,
        readdirSync(log).find((name) => name.startsWith(date) && name.endsWith(".jsonl"))!,
      );
      chmodSync(day, 0o000);
      try {
        expect(read("vault", vault).events).toEqual([]);
      } finally {
        chmodSync(day, 0o644);
      }
    },
  );
});
