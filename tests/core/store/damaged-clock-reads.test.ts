/**
 * A read over a damaged saved clock stays a read: it answers, changes
 * nothing on this device and says once that the clock is damaged. What a
 * read would write on the way (the hand-over of the dream owner role)
 * waits, and a pass that writes pages is refused before its first page.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { appendRecord } from "../../../src/core/store/appender.ts";
import { catchUpWhere } from "../../../src/core/store/catch-up.ts";
import { clockFilePath } from "../../../src/core/store/clock-store.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { StoreClockDamagedError } from "../../../src/core/store-engine/index.ts";
import { openView } from "../../../src/core/view/index.ts";
import { testPlace } from "../../helpers/dream-place.ts";
import { VIEW_BOARD, VIEW_PULSE } from "../../helpers/pulse-operations.ts";
import { runTopicPlanning } from "../../helpers/topic-operations.ts";
import { treeEntries } from "../../helpers/vault-digest.ts";
import { VIEW_RULES, VIEW_TOPICS } from "../../helpers/view-ports.ts";
import {
  claimSettled,
  claimViewWriter,
  readViewWriter,
  requestViewWriter,
} from "../../helpers/view-writer.ts";
import {
  assertDreamOwnerOn,
  claimDreamOwner,
  lookAtDreamOwner,
  readDreamOwner,
  requestDreamOwner,
} from "../board/fixtures/dream.ts";
import { makeMachines, type Machines } from "../view/fixtures/machines.ts";

const { runViewPass } = await openView().pass();

const DAMAGED = "half a clo";
let at = Date.UTC(2026, 10, 20, 12, 0, 0);
const now = () => (at += 1000);
const human = { writer: "o2b", authority: "human" as const, now };

let m: Machines;
let a: StoreHandle;
beforeEach(() => {
  m = makeMachines(["dev-a", "dev-b"], "o2b-clock-reads-");
  a = m.open("dev-a");
});
afterEach(() => m.cleanup());

const clockPath = () => clockFilePath(a.deviceStateDir, "dev-a");

function damage(): void {
  mkdirSync(dirname(clockPath()), { recursive: true });
  writeFileSync(clockPath(), DAMAGED);
}

/** Run `fn` and return its value with what it wrote to stderr. */
function said<T>(fn: () => T): { value: T; stderr: string } {
  let stderr = "";
  const spy = spyOn(process.stderr, "write").mockImplementation((chunk) => {
    stderr += String(chunk);
    return true;
  });
  try {
    return { value: fn(), stderr };
  } finally {
    spy.mockRestore();
  }
}

/** The owner's device holds a request of another device for the role. */
function pendingRequest(): void {
  claimDreamOwner(a, "claude", human);
  m.sync();
  requestDreamOwner(m.open("dev-b"), "codex", human);
  m.sync();
}

test("every read answers as with a good clock, and the damage is said once", () => {
  claimDreamOwner(a, "claude", human);
  const good = {
    owner: readDreamOwner(a, now),
    writer: readViewWriter(a, now),
    some: catchUpWhere(a, () => true, now),
  };
  damage();
  const { value, stderr } = said(() => ({
    owner: readDreamOwner(a, now),
    writer: readViewWriter(a, now),
    some: catchUpWhere(a, () => true, now),
  }));
  expect(value).toEqual(good);
  expect(stderr.match(/o2b store clock restore/g)).toHaveLength(1);
  expect(stderr.trimEnd().split("\n")).toHaveLength(1);
  expect(readFileSync(clockPath(), "utf8")).toBe(DAMAGED);
});

test("a write after such a read is still refused", () => {
  claimDreamOwner(a, "claude", human);
  damage();
  said(() => readDreamOwner(a, now));
  const input = { partition: "shared", stream: "events", kind: "k", agent: "t", body: {} } as const;
  expect(() => appendRecord(a, input)).toThrow(StoreClockDamagedError);
});

describe("a pending hand-over of the dream owner role", () => {
  test("waits while the clock is damaged, and is carried out after it is set again", () => {
    pendingRequest();
    const kept = readFileSync(clockPath(), "utf8");
    damage();
    const { value } = said(() => lookAtDreamOwner(a, { vault: null, place: testPlace(), now }));
    expect(value.released).toBeNull();
    expect(value.state.pending).toMatchObject({ device: "dev-b" });
    writeFileSync(clockPath(), kept);
    expect(lookAtDreamOwner(a, { vault: null, place: testPlace(), now }).released).toBe("dev-b");
  });

  test("a live pass is refused by the gate, before it writes anything", () => {
    claimDreamOwner(a, "claude", human);
    damage();
    said(() =>
      expect(() => assertDreamOwnerOn(a, { vault: null, place: testPlace(), now })).toThrow(
        StoreClockDamagedError,
      ),
    );
  });
});

describe("a pass that writes", () => {
  test("the view render is refused before its first page", () => {
    claimViewWriter(a, { agent: "t", now });
    const target = m.view("dev-a");
    const pass = () =>
      runViewPass(a, {
        target,
        vault: null,
        agent: "t",
        now,
        pulse: VIEW_PULSE,
        board: VIEW_BOARD,
        rules: VIEW_RULES,
        topics: VIEW_TOPICS,
      });
    damage();
    said(() => expect(pass).toThrow(StoreClockDamagedError));
    expect(existsSync(target)).toBe(false);
    rmSync(clockPath());
    // The first pass after a claim only notes it; the next one writes.
    pass();
    expect(pass().status).toBe("rendered");
  });

  test("the writer role is neither claimed nor asked for", () => {
    damage();
    const before = treeEntries(m.root("dev-a"));
    said(() => {
      expect(() => claimViewWriter(a, { agent: "t", now })).toThrow(StoreClockDamagedError);
      expect(() => requestViewWriter(a, { agent: "t", now, force: false })).toThrow(
        StoreClockDamagedError,
      );
    });
    expect(treeEntries(m.root("dev-a"))).toEqual(before);
  });

  test("topic planning is refused before it asks for a plan", () => {
    claimViewWriter(a, { agent: "t", now });
    claimSettled(a, readViewWriter(a, now));
    damage();
    said(() =>
      expect(() => runTopicPlanning(a, { agent: "t", now })).toThrow(StoreClockDamagedError),
    );
    rmSync(clockPath());
    expect(runTopicPlanning(a, { agent: "t", now }).status).toBe("planned");
  });
});
