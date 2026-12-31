/**
 * The two gates every writer of the pulse board meets (change
 * pulse-board-door, design Decision 2, rows G1 and G2; spec
 * `pulse-board-module` "A frozen store takes no board record", "A board
 * write does not touch a vault under migration"), and the damaged clock that
 * refuses every append (spec `store-door`). Each case first proves
 * that the writer appends on a machine without the gate.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { resetFreezeMarkerCache } from "../../../src/core/store/freeze-gate.ts";
import { openPolicy } from "../../../src/core/brain/policy/index.ts";
import { holdMigrationGate, releaseMigrationGate } from "../../../src/core/migration-gate.ts";
import type { PulseCaller, PulseChangeInput } from "../../../src/core/pulse/index.ts";
import { refreshPulse } from "../../../src/core/pulse/snapshot.ts";
import { forgetMachineStateCache } from "../../../src/core/state/machine-state.ts";
import { clockFilePath } from "../../../src/core/store/clock-store.ts";
import { VIEW_PULSE_PAGE } from "../../../src/core/paths/index.ts";
import { openView } from "../../../src/core/view/index.ts";
import type { TestStore } from "../../helpers/test-store.ts";
import { treeSnapshot } from "../../helpers/vault-digest.ts";
import { boardFiles } from "./fixtures/host-record.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { machines, raiseOn, writeOn, type Machine } from "./fixtures/machines.ts";
import {
  boardRecords,
  PULSE_WRITERS,
  WRITERS_CALLER,
  writersMachine,
  type WritersMachine,
} from "./fixtures/writers.ts";
import { PULSE_VIEW_OPERATIONS, VIEW_BOARD, VIEW_PULSE } from "../../helpers/pulse-operations.ts";
import { VIEW_RULES, VIEW_TOPICS } from "../../helpers/view-ports.ts";

const stores: TestStore[] = [];
const leave: Array<() => void> = [];
afterEach(() => {
  for (const restore of leave.splice(0).toReversed()) restore();
  for (const s of stores.splice(0).toReversed()) s.cleanup();
  resetFreezeMarkerCache();
  forgetMachineStateCache();
});

const { runViewPass } = await openView().pass();

const RUN = "gate-run";

type Writer = (m: WritersMachine) => unknown;

/** What `write` appended to `m`: the partition and kind of each new record. */
function appended(m: WritersMachine, write: Writer): string[] {
  const before = new Set(boardRecords(m.env.storeRoot));
  write(m);
  return boardRecords(m.env.storeRoot)
    .filter((record) => !before.has(record))
    .map((record) => record.slice(0, record.lastIndexOf(" ")));
}

/** The answer or error of `write`, as text. */
function outcome(m: WritersMachine, write: Writer): string {
  try {
    return JSON.stringify(write(m)) ?? "";
  } catch (err) {
    return err instanceof Error ? `${JSON.stringify(err)} ${err.message}` : String(err);
  }
}

async function freeze(m: WritersMachine): Promise<void> {
  const freezer = await openPolicy({
    vault: m.env.vault,
    configPath: m.env.configPath,
    deviceProvider: () => "dev-a",
  }).freeze();
  freezer.freezeVault({ agent: "@operator", reason: "hold" });
}

for (const [name, write] of Object.entries(PULSE_WRITERS)) {
  describe(`the ${name}`, () => {
    test("is refused by a frozen store, which keeps the records it held", async () => {
      expect(appended(writersMachine(stores, leave), write)).not.toEqual([]);
      const m = writersMachine(stores, leave);
      await freeze(m);
      const before = boardRecords(m.env.storeRoot);
      expect(outcome(m, write)).toContain("frozen");
      expect(boardRecords(m.env.storeRoot)).toEqual(before);
    });

    test("is refused by name over a damaged clock, and the store and its pages keep every byte", () => {
      const m = writersMachine(stores, leave);
      const clock = clockFilePath(m.store.deviceStateDir, m.store.device);
      mkdirSync(dirname(clock), { recursive: true });
      writeFileSync(clock, "half a clo");
      const held = treeSnapshot(m.env.storeRoot);
      const vault = treeSnapshot(m.env.vault);
      expect(outcome(m, write)).toContain("the saved clock of this device is damaged");
      expect(treeSnapshot(m.env.storeRoot)).toEqual(held);
      expect(treeSnapshot(m.env.vault)).toEqual(vault);
      expect(readFileSync(clock, "utf8")).toBe("half a clo");
    });

    test("goes to the store under a held migration gate and changes nothing in the vault", () => {
      const free = appended(writersMachine(stores, leave), write);
      const m = writersMachine(stores, leave);
      const vault = treeSnapshot(m.env.vault, { mtime: true });
      holdMigrationGate(m.env.vault, RUN);
      leave.push(() => releaseMigrationGate(m.env.vault, RUN));
      const held = appended(m, write);
      expect(held).not.toEqual([]);
      expect(held).toEqual(free);
      expect(held.every((record) => record.startsWith("shared "))).toBe(true);
      expect(treeSnapshot(m.env.vault, { mtime: true })).toEqual(vault);
    });
  });
}

describe("a view folder inside the vault under a held migration gate", () => {
  /** A machine whose view folder, with a page in it, lies inside its vault. */
  function viewInVault() {
    const m = writersMachine(stores, leave);
    const view = join(m.env.vault, "View");
    mkdirSync(view);
    const config = readFileSync(m.env.configPath, "utf8");
    writeFileSync(
      m.env.configPath,
      config.replace(/^view_target: .*$/m, () => `view_target: '${view}'`),
    );
    const page = join(view, VIEW_PULSE_PAGE);
    const refresh = () =>
      refreshPulse(m.store, {
        view: PULSE_VIEW_OPERATIONS,
        now: Date.now,
        configPath: m.env.configPath,
      });
    return { ...m, view, page, refresh };
  }
  const hold = (m: WritersMachine): (() => void) => {
    holdMigrationGate(m.env.vault, RUN);
    let held = true;
    const release = (): void => {
      if (held) releaseMigrationGate(m.env.vault, RUN);
      held = false;
    };
    leave.push(release);
    return release;
  };
  const pass = (m: ReturnType<typeof viewInVault>) =>
    runViewPass(m.store, {
      pulse: VIEW_PULSE,
      board: VIEW_BOARD,
      rules: VIEW_RULES,
      topics: VIEW_TOPICS,
      target: m.view,
      vault: m.env.vault,
      agent: "t",
      configPath: m.env.configPath,
    });

  test("a board write leaves the page for the first refresh after the gate", () => {
    const m = viewInVault();
    PULSE_WRITERS["raise"]!(m);
    expect(readFileSync(m.page, "utf8")).toContain("One more");
    const vault = treeSnapshot(m.env.vault, { mtime: true });
    const release = hold(m);
    raiseOn(m.machine, WRITERS_CALLER, "Raised under the gate");
    m.refresh();
    expect(treeSnapshot(m.env.vault, { mtime: true })).toEqual(vault);
    const pending = (): boolean => Object.hasOwn(boardFiles(m.store), "page-pending");
    expect(pending()).toBe(true);
    m.refresh();
    expect(treeSnapshot(m.env.vault, { mtime: true })).toEqual(vault);
    release();
    m.refresh();
    expect(readFileSync(m.page, "utf8")).toContain("Raised under the gate");
    expect(pending()).toBe(false);
  });

  test("a render pass is refused and writes no page of the view", () => {
    const m = viewInVault();
    // The first pass after a claim of the role only notes the claim.
    expect(pass(m).status).toBe("waiting-for-claim");
    const vault = treeSnapshot(m.env.vault, { mtime: true });
    const release = hold(m);
    expect(() => pass(m)).toThrow(/migration/);
    expect(treeSnapshot(m.env.vault, { mtime: true })).toEqual(vault);
    release();
    expect(pass(m).status).toBe("rendered");
    expect(treeSnapshot(m.env.vault, { mtime: true })).not.toEqual(vault);
  });
});

test("a frozen store still shows its board", async () => {
  const m = writersMachine(stores, leave);
  await freeze(m);
  const { snapshot } = refreshPulse(m.store, { view: PULSE_VIEW_OPERATIONS, now: Date.now });
  expect(JSON.stringify(snapshot)).toContain("Raised on a");
});

describe("a change of an ended item says how it ended and names both ways on", () => {
  const WAYS =
    "When something new happened, raise a new item; when its question is open again, " +
    "reopen this one with a reason.";
  let m: Machine;
  beforeEach(() => {
    [m] = machines(stores, "dev-a") as [Machine];
  });
  const agent = WRITERS_CALLER;
  const owner: PulseCaller = { ...agent, session: null, authority: "human" };
  const send = (change: PulseChangeInput, caller: PulseCaller = agent) =>
    writeOn(m, caller, withChangeText({ changes: [change] }));
  const raise = (kind: "question" | "notice", summary: string, extra = {}): string => {
    const answer = send({
      action: "raise",
      kind,
      summary,
      ...(kind === "question" ? { waiting: "blocked" } : {}),
      ...extra,
    });
    if (answer.status !== "ok") throw new Error(JSON.stringify(answer));
    return answer.results[0]!.token!;
  };
  /** The refusal of `change`, which appends nothing. */
  const refusalOf = (change: PulseChangeInput) => {
    const before = boardRecords(m.root);
    const answer = send(change);
    if (answer.status !== "refused") throw new Error(JSON.stringify(answer));
    expect(boardRecords(m.root)).toEqual(before);
    expect(answer.refusals).toHaveLength(1);
    expect(answer.refusals[0]!.reason).toBe("closed");
    return answer.refusals[0]!.message;
  };

  test("an edit and a withdraw of a question that is done", () => {
    const token = raise("question", "Which schema do we keep");
    expect(send({ action: "close", number: token }).status).toBe("ok");
    const message = `item ${token} is done. ${WAYS}`;
    expect(refusalOf({ action: "edit", number: token, details: "More" })).toBe(message);
    expect(refusalOf({ action: "withdraw", number: token })).toBe(message);
  });

  test("a close of a question the owner withdrew", () => {
    const token = raise("question", "Which port do we use");
    expect(send({ action: "withdraw", number: token }, owner).status).toBe("ok");
    expect(refusalOf({ action: "close", number: token })).toBe(
      `item ${token} is withdrawn, ended by the owner. ${WAYS}`,
    );
  });

  test("an edit and a close of a notice another one replaced", () => {
    const old = raise("notice", "Merged: the import fix");
    const next = raise("notice", "Merged: the import fix and its tests", { replaces: [old] });
    const message = `item ${old} was replaced by ${next}. ${WAYS}`;
    expect(refusalOf({ action: "edit", number: old, details: "More" })).toBe(message);
    expect(refusalOf({ action: "close", number: old })).toBe(message);
  });
});
