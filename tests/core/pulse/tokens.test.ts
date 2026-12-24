import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * Tokens (design D1; spec `pulse-board` "An item is named by a token",
 * "Numbers on one device are allocated under a lock"): a raise is named
 * by its project's letters and a counter per project, `q` outside
 * projects; the counter takes the largest number ever folded for the
 * project, archived items included, so a number is never reused; two
 * processes on one machine never take one number, and a raise that waits
 * past the store lock wait answers `busy` and writes nothing.
 */
import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  PULSE_STATE_DIR,
  PULSE_STREAM,
  PULSE_WRITE_LOCK,
  SESSION_ROLE_ENV,
} from "../../../src/core/pulse/constants.ts";
import { foldPulse, readPulseRecords } from "../../../src/core/pulse/fold.ts";
import {
  pulseRead,
  pulseWrite,
  type PulseCaller,
  type PulseWriteAnswer,
} from "../../../src/core/pulse/handler.ts";
import type { PulseProject } from "../../../src/core/pulse/identity.ts";
import { LOCK_WAIT_BUDGET_ENV } from "../../../src/core/brain/sync-lockfile.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { acquireDirLock, STORE_LOCK_STALE_MS } from "../../../src/core/store/local-lock.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { partitionDir } from "../../../src/core/store-engine/index.ts";
import { newUlid } from "../../../src/core/store/ulid.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { repoProject } from "./fixtures/project.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import type { PulseChangeInput } from "../../../src/core/pulse/outcomes.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";

const WORKER = join(import.meta.dir, "fixtures", "raise-worker.ts");
const DEVICE = "dev-a";
const DAY = 86_400_000;
const mkTemp = tempDirs();

let store: TestStore;
let handle: StoreHandle;
let scratch: string;
let savedRole: string | undefined;
const children: Array<ReturnType<typeof Bun.spawn>> = [];

beforeEach(() => {
  store = makeTestStore("o2b-pulse-tokens-");
  handle = openStore({ root: store.root, device: DEVICE });
  scratch = mkTemp("o2b-pulse-tokens-scratch-");
  savedRole = process.env[SESSION_ROLE_ENV];
  delete process.env[SESSION_ROLE_ENV];
});

afterEach(async () => {
  setSystemTime();
  const running = children.splice(0);
  for (const child of running) child.kill("SIGKILL");
  await Promise.all(running.map((child) => child.exited));
  store.cleanup();
  if (savedRole === undefined) delete process.env[SESSION_ROLE_ENV];
  else process.env[SESSION_ROLE_ENV] = savedRole;
});

const SNB = repoProject("sample-notes-box");
const GF = repoProject("Golden Fish");

const agent = (project: PulseProject | null): PulseCaller => ({
  project,
  agent: "agent-1",
  session: null,
  authority: "agent",
});
const owner: PulseCaller = { project: null, agent: "agent-1", session: null, authority: "human" };

function write(caller: PulseCaller, changes: Array<Record<string, unknown>>): PulseWriteAnswer {
  return withDeviceId(DEVICE, () =>
    pulseWrite(
      { view: PULSE_VIEW_OPERATIONS, caller, configPath: defaultConfigPath() },
      withChangeText({ changes: changes as PulseChangeInput[] }),
    ),
  );
}

/** Raise one notice and return its token. */
function raise(project: PulseProject, summary: string): string {
  const answer = write(agent(project), [{ action: "raise", kind: "notice", summary }]);
  if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
  return answer.results[0]!.token!;
}

const kinds = (): string[] =>
  readStreamRecords(store.root, "shared", { stream: PULSE_STREAM }).records.map((r) => r.kind);

describe("a token", () => {
  test("is the project's letters and a counter per project, q outside projects", () => {
    expect([raise(SNB, "first"), raise(SNB, "second")]).toEqual(["snb1", "snb2"]);
    expect(raise(GF, "fish")).toBe("gf1");
    expect([raise("outside", "loose"), raise("outside", "looser")]).toEqual(["q1", "q2"]);
    expect(raise(SNB, "third")).toBe("snb3");
    // Raised as the new kind only: no slot claim, no 2.2.0 item.
    expect(kinds().filter((k) => k !== "pulse-project")).toEqual(
      Array.from({ length: 6 }, () => "pulse-raise"),
    );
  });

  test("a raise carries the owner's language its write named, and none when it named none", () => {
    const answer = withDeviceId(DEVICE, () =>
      pulseWrite(
        { view: PULSE_VIEW_OPERATIONS, caller: agent(SNB), configPath: defaultConfigPath() },
        withChangeText({
          owner_language: "fr",
          changes: [{ action: "raise", kind: "notice", summary: "named" }],
        }),
      ),
    );
    expect(answer.status).toBe("ok");
    raise(SNB, "unnamed");
    const raises = readStreamRecords(store.root, "shared", { stream: PULSE_STREAM }).records.filter(
      (r) => r.kind === "pulse-raise",
    );
    expect(raises.map((r) => r.body["owner_language"])).toEqual(["fr", undefined]);
  });

  test("two raises of one call take two numbers", () => {
    const answer = write(agent(SNB), [
      { action: "raise", kind: "notice", summary: "one" },
      { action: "raise", kind: "notice", summary: "two" },
    ]);
    expect(answer.status === "ok" && answer.results.map((r) => r.token)).toEqual(["snb1", "snb2"]);
  });

  test("the counter goes on from the largest number folded for the project", () => {
    // Another machine's records, delivered as sync would: the project and its item 7.
    const other = openStore({ root: store.root, device: "dev-b" });
    const id = newUlid();
    const append = (kind: string, body: Record<string, unknown>): void => {
      appendRecord(other, {
        partition: "shared",
        stream: PULSE_STREAM,
        kind,
        agent: "agent-2",
        body: { ...body, authority: "agent" },
      });
    };
    append("pulse-project", {
      key: "sample-notes-box",
      id,
      name: "sample-notes-box",
      letters: "snb",
      origin: "repository",
    });
    append("pulse-raise", {
      item: newUlid(),
      project_id: id,
      claim: { n: 7 },
      kind: "notice",
      summary: "from the other machine",
      details: null,
      waiting: null,
      meanwhile: null,
      deadline: null,
      key: null,
      session: null,
      text: "Raised from the other machine.",
    });
    expect(raise(SNB, "here")).toBe("snb8");
    // The project already has its record: this machine mints none.
    expect(kinds().toSorted()).toEqual(["pulse-project", "pulse-raise", "pulse-raise"]);
  });

  test("a number is never reused after its item is archived", () => {
    expect([raise(SNB, "a"), raise(SNB, "b"), raise(SNB, "c")]).toEqual(["snb1", "snb2", "snb3"]);
    for (const number of ["snb3", "snb2"]) {
      expect(write(owner, [{ action: "close", number }]).status).toBe("ok");
    }
    // Past the seven days a closed item stays on the board.
    setSystemTime(new Date(Date.now() + 8 * DAY));
    const archived = withDeviceId(DEVICE, () =>
      pulseRead(
        { view: PULSE_VIEW_OPERATIONS, caller: agent(SNB), configPath: defaultConfigPath() },
        { tokens: ["snb3"] },
      ),
    );
    expect(archived).toMatchObject({ status: "ok", items: [{ token: "snb3", archived: true }] });
    expect(raise(SNB, "d")).toBe("snb4");
  });
});

/** Start a raising worker; it waits for `go` once it wrote its ready file. */
function worker(count: number, label: string, go: string, env: Record<string, string> = {}) {
  const ready = join(scratch, `${label}.ready`);
  const child = Bun.spawn([process.execPath, WORKER, String(count), label, ready, go], {
    env: { ...process.env, O2B_DEVICE_ID: DEVICE, [STORE_ROOT_ENV]: store.root, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  children.push(child);
  return { child, ready };
}

/** Wait (bounded) until every ready file exists. */
async function allReady(files: ReadonlyArray<string>): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (!files.every((f) => existsSync(f))) {
    if (Date.now() > deadline) throw new Error("a worker did not start");
    // oxlint-disable-next-line no-await-in-loop -- polls the workers' ready files
    await Bun.sleep(5);
  }
}

/** The answers a worker printed, after it exited 0. */
async function answers(
  child: ReturnType<typeof Bun.spawn>,
): Promise<Array<Record<string, unknown>>> {
  const [code, out, err] = await Promise.all([
    child.exited,
    new Response(child.stdout as ReadableStream).text(),
    new Response(child.stderr as ReadableStream).text(),
  ]);
  expect(err).toBe("");
  expect(code).toBe(0);
  return out
    .trim()
    .split("\n")
    .filter((l) => l !== "")
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

describe("two processes on one machine", () => {
  test("20 raises from each process give 40 distinct tokens of one project", async () => {
    const go = join(scratch, "go");
    const a = worker(20, "a", go);
    const b = worker(20, "b", go);
    await allReady([a.ready, b.ready]);
    writeFileSync(go, "go\n");
    const all = [...(await answers(a.child)), ...(await answers(b.child))];
    expect(all.map((x) => x["status"])).toEqual(Array.from({ length: 40 }, () => "ok"));
    const tokens = all.map((x) => (x["results"] as Array<{ token: string }>)[0]!.token);
    expect(new Set(tokens).size).toBe(40);
    const read = readPulseRecords(handle);
    expect(read.unreadable).toEqual([]);
    const fold = foldPulse(read.records, { now: Date.now() });
    const shown = [...fold.items.values()].map((i) => i.number);
    expect(shown.toSorted()).toEqual(tokens.toSorted());
    expect(tokens.toSorted()).toEqual(
      Array.from({ length: 40 }, (_, i) => `al${i + 1}`).toSorted(),
    );
    // One project record, whichever process raised first.
    expect(read.records.filter((r) => r.kind === "pulse-project")).toHaveLength(1);
  }, 120_000);

  test("a raise that waits past the store lock wait answers busy and writes nothing", async () => {
    const lockDir = join(handle.deviceStateDir, PULSE_STATE_DIR);
    const target = join(lockDir, PULSE_WRITE_LOCK);
    mkdirSync(lockDir, { recursive: true });
    const release = acquireDirLock(target, {
      staleMs: STORE_LOCK_STALE_MS,
      budgetMs: 0,
      label: "store lock",
      remedy: "-",
    });
    try {
      const go = join(scratch, "go-busy");
      writeFileSync(go, "go\n");
      const w = worker(1, "busy", go, { [LOCK_WAIT_BUDGET_ENV]: "200" });
      const [answer] = await answers(w.child);
      expect(answer).toMatchObject({ status: "refused", reason: "busy", refusals: [] });
      expect(String(answer!["message"])).toContain("retry");
    } finally {
      release();
    }
    expect(existsSync(join(partitionDir(store.root, "shared"), PULSE_STREAM))).toBe(false);
    expect(readdirSync(partitionDir(store.root, "shared"))).not.toContain(PULSE_STREAM);
  }, 60_000);
});
