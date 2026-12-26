import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The write of the shared handler (design D4, D8, D12 server half, D15;
 * spec `pulse-board`): whole-call refusals in their order, changes
 * checked in index order against the effects of the earlier ones, the
 * outcome rules, the answer's shape, the child refusal, and the write
 * steps (one append, refs, rounds, the clock, the private-region refusal,
 * an unreadable shard).
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  PULSE_STATE_DIR,
  PULSE_STREAM,
  SESSION_ROLE_ENV,
} from "../../../src/core/pulse/constants.ts";
import { foldPulse, readPulseRecords, type FoldedItem } from "../../../src/core/pulse/fold.ts";
import {
  pulseRead,
  pulseWrite,
  type PulseCaller,
  type PulseWriteAnswer,
  type PulseWriteInput,
} from "../../../src/core/pulse/handler.ts";
import type { PulseChangeInput } from "../../../src/core/pulse/outcomes.ts";
import { pulseProjectOf } from "../../../src/core/pulse/identity.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { compareRecords, type StoreRecord } from "../../../src/core/store-engine/index.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { listShards } from "../../../src/core/store/shard-list.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { partitionDir } from "../../../src/core/store-engine/index.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { appendForeignItem, appendHeldItem } from "./fixtures/foreign-item.ts";
import { repoProject } from "./fixtures/project.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { PULSE_HOST_FACTS } from "../../../src/core/maintenance/pulse-operations.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";

const DEVICE = "dev-a";
const mkTemp = tempDirs();
let store: TestStore | null = null;

// A run from a child session must not refuse these writes, and must keep its role.
let savedRole: string | undefined;
beforeEach(() => {
  store = makeTestStore("o2b-pulse-write-");
  savedRole = process.env[SESSION_ROLE_ENV];
  delete process.env[SESSION_ROLE_ENV];
});
afterEach(() => {
  store?.cleanup();
  store = null;
  if (savedRole === undefined) delete process.env[SESSION_ROLE_ENV];
  else process.env[SESSION_ROLE_ENV] = savedRole;
});

const agent = (group: string | null = "alpha", name = "agent-1"): PulseCaller => ({
  project: group === null ? null : repoProject(group),
  agent: name,
  // A session of its own: its work lines are kept per session (design D11).
  session: `write-session-${name}`,
  authority: "agent",
});
const owner: PulseCaller = { project: null, agent: "agent-1", session: null, authority: "human" };

function write(
  input: PulseWriteInput,
  caller: PulseCaller = agent(),
  device = DEVICE,
): PulseWriteAnswer {
  return withDeviceId(device, () =>
    pulseWrite(
      { view: PULSE_VIEW_OPERATIONS, caller, configPath: defaultConfigPath() },
      withChangeText(input),
    ),
  );
}

type Ok = Extract<PulseWriteAnswer, { status: "ok" }>;
function ok(answer: PulseWriteAnswer): Ok {
  if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
  return answer;
}

const notice = (summary: string, extra: Record<string, unknown> = {}) => ({
  action: "raise",
  kind: "notice",
  summary,
  ...extra,
});
const question = (summary: string, extra: Record<string, unknown> = {}) => ({
  action: "raise",
  kind: "question",
  summary,
  waiting: "blocked",
  ...extra,
});

/** Raise one item and return its number. */
function raised(change: PulseChangeInput, caller: PulseCaller = agent()): string {
  return ok(write({ changes: [change] }, caller)).results[0]!.token!;
}

function records(partition: "shared" | "private" = "shared", device = DEVICE): StoreRecord[] {
  return [...readStreamRecords(store!.root, partition, { stream: PULSE_STREAM }).records].filter(
    (r) => r.device === device || device === "*",
  );
}

function fold() {
  const read = readPulseRecords(openStore({ root: store!.root, device: DEVICE }));
  return foldPulse(read.records, { now: Date.now() });
}

function itemByNumber(number: string): FoldedItem {
  const found = [...fold().items.values()].find((i) => i.number === number && !i.displaced);
  if (found === undefined) throw new Error(`no item ${number}`);
  return found;
}

/** The item displaced from `number`: shown by the number it claimed, with no device. */
function displacedFrom(number: string): FoldedItem {
  const found = [...fold().items.values()].find((i) => i.number === number && i.displaced);
  if (found === undefined) throw new Error(`no item displaced from ${number}`);
  return found;
}

const count = (): number => records("shared", "*").length;

/** The op of a `pulse-transition`, or `null` for a record of another kind. */
const transitionOp = (r: StoreRecord): string | null =>
  r.kind === "pulse-transition" ? (r.body["op"] as string) : null;

/**
 * Run `fn` as device `dev-b` on a machine of its own: its own device-local
 * state (clock, locks, the store binding), the same synced store.
 */
function onMachineB<T>(fn: () => T): T {
  const saved = process.env["XDG_STATE_HOME"];
  process.env["XDG_STATE_HOME"] = machineB ??= mkTemp("o2b-pulse-machine-b-");
  try {
    return withDeviceId("dev-b", fn);
  } finally {
    if (saved === undefined) delete process.env["XDG_STATE_HOME"];
    else process.env["XDG_STATE_HOME"] = saved;
  }
}
let machineB: string | undefined;
const today = (offsetDays: number): string =>
  new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);

describe("the store", () => {
  test("with no store every op answers not-on-store and writes no file", () => {
    store!.cleanup();
    store = null;
    const root = process.env[STORE_ROOT_ENV]!;
    // The board folders of the device-local state before the calls (other
    // tests of this process leave theirs there).
    const stateHome = process.env["XDG_STATE_HOME"];
    const boardFolders = (): string[] =>
      stateHome === undefined || !existsSync(stateHome)
        ? []
        : (readdirSync(stateHome, { recursive: true }) as string[]).filter(
            (rel) => rel.split(/[\\/]/).at(-1) === PULSE_STATE_DIR,
          );
    const foldersBefore = boardFolders();
    const answer = write({ changes: [notice("x")] });
    expect(answer).toMatchObject({ status: "refused", reason: "not-on-store", refusals: [] });
    expect(String((answer as { message: string }).message)).toContain("o2b store init");
    expect(
      withDeviceId(DEVICE, () =>
        pulseRead(
          { view: PULSE_VIEW_OPERATIONS, caller: agent(), configPath: defaultConfigPath() },
          {},
        ),
      ),
    ).toMatchObject({
      status: "refused",
      reason: "not-on-store",
    });
    expect(existsSync(root)).toBe(false);
    // Nothing in the device-local state either: no new board folder.
    expect(boardFolders()).toEqual(foldersBefore);
  });

  test("every record goes to shared, also from an unlinked folder and on a shared-only store", () => {
    const folder = join(mkTemp("o2b-pulse-unlinked-"), "Unlinked Repo");
    mkdirSync(join(folder, ".git"), { recursive: true });
    const project = pulseProjectOf(folder, null, PULSE_HOST_FACTS);
    expect(project).toEqual({ origin: "repository", name: "Unlinked Repo", key: "unlinked-repo" });
    raised(notice("from an unlinked repository"), { ...agent(), project });
    expect(records("shared").map((r) => r.kind)).toEqual(["pulse-project", "pulse-raise"]);
    expect(existsSync(join(partitionDir(store!.root, "private"), PULSE_STREAM))).toBe(false);

    store!.cleanup();
    store = makeTestStore("o2b-pulse-shared-only-", { partitions: ["shared"] });
    raised(notice("shared only"));
    expect(records("shared").map((r) => r.kind)).toEqual(["pulse-project", "pulse-raise"]);
    expect(
      withDeviceId(DEVICE, () =>
        pulseRead(
          { view: PULSE_VIEW_OPERATIONS, caller: agent(), configPath: defaultConfigPath() },
          { scope: "all" },
        ),
      ).status,
    ).toBe("ok");
  });
});

describe("outside projects", () => {
  test("raises by q, keeps the session's work lines and declares a checkpoint by the id outside", () => {
    const outside: PulseCaller = { ...agent(), project: "outside" };
    expect(raised(question("loose"), outside)).toBe("q1");
    expect(ok(write({ lines: { now: "working" } }, outside)).lines).toBe("recorded");
    ok(write({ changes: [{ action: "close", number: "q1", checkpoint: "r1" }] }, outside));
    const checkpoint = ok(write({ changes: [{ action: "checkpoint", label: "r1" }] }, outside));
    expect(checkpoint.results[0]!.outcome).toBe("recorded");
    expect(records().find((r) => r.kind === "pulse-checkpoint-declared")!.body).toMatchObject({
      project_id: "outside",
      label: "r1",
    });
    expect(itemByNumber("q1").archived).toBe(true);
  });
});

describe("whole-call refusals", () => {
  test("a write with no group answers no-group; a read answers every group", () => {
    raised(notice("in alpha"));
    raised(notice("in beta"), agent("beta"));
    const before = count();
    expect(write({ changes: [notice("x")] }, agent(null))).toMatchObject({
      status: "refused",
      reason: "no-group",
    });
    expect(count()).toBe(before);
    const read = withDeviceId(DEVICE, () =>
      pulseRead(
        { view: PULSE_VIEW_OPERATIONS, caller: agent(null), configPath: defaultConfigPath() },
        {},
      ),
    );
    expect(read.status).toBe("ok");
    expect(
      (read as unknown as { groups: Array<{ project: string }> }).groups.map((g) => g.project),
    ).toEqual(["alpha", "beta"]);
  });

  test("child-session comes before not-on-store, which comes before no-group", () => {
    store!.cleanup();
    store = null;
    process.env[SESSION_ROLE_ENV] = "child";
    expect(write({ changes: [notice("x")] }, agent(null))).toMatchObject({
      reason: "child-session",
    });
    delete process.env[SESSION_ROLE_ENV];
    expect(write({ changes: [notice("x")] }, agent(null))).toMatchObject({
      reason: "not-on-store",
    });
  });

  test("a child session may read and may not write; any other value writes", () => {
    raised(notice("before"));
    process.env[SESSION_ROLE_ENV] = "child";
    const before = count();
    const refused = write({ changes: [notice("x")] });
    expect(refused).toMatchObject({ status: "refused", reason: "child-session" });
    // The spec's wording: the question goes into the report.
    expect((refused as { message: string }).message).toContain("report");
    expect(write({ lines: { now: "x" } }, owner)).toMatchObject({ reason: "child-session" });
    expect(count()).toBe(before);
    expect(
      withDeviceId(DEVICE, () =>
        pulseRead(
          { view: PULSE_VIEW_OPERATIONS, caller: agent(), configPath: defaultConfigPath() },
          {},
        ),
      ).status,
    ).toBe("ok");
    for (const value of ["", "main", "CHILD"]) {
      process.env[SESSION_ROLE_ENV] = value;
      expect(write({ changes: [notice(`as ${value || "empty"}`)] }).status).toBe("ok");
    }
  });
});

describe("changes", () => {
  test("raise, edit of only the deadline, then close, each in its own call with no read", () => {
    const n = raised(question("Which schema?"));
    ok(write({ changes: [{ action: "edit", number: n, deadline: "2026-12-01" }] }));
    ok(write({ changes: [{ action: "close", number: n }] }));
    const item = itemByNumber(n);
    expect(item).toMatchObject({ state: "done" });
    expect(item.fields).toMatchObject({ summary: "Which schema?", deadline: "2026-12-01" });
  });

  test("a batch with a valid raise and a close of an unknown number is refused whole", () => {
    const answer = write({ changes: [notice("fine"), { action: "close", number: "999" }] });
    expect(answer).toMatchObject({
      status: "refused",
      reason: "unknown-number",
      refusals: [{ index: 1, action: "close", number: "999", reason: "unknown-number" }],
    });
    expect(count()).toBe(0);
  });

  test("within a change: invalid, then unknown-number, then other-project, then closed", () => {
    const beta = raised(question("beta item"), agent("beta"));
    ok(write({ changes: [{ action: "close", number: beta }] }, agent("beta")));
    const alpha = raised(question("alpha item"));
    ok(write({ changes: [{ action: "close", number: alpha }] }));
    const answer = write({
      changes: [
        { action: "edit", number: "999", summary: "a\nb" },
        { action: "close", number: "999" },
        { action: "withdraw", number: beta },
        { action: "withdraw", number: alpha },
      ],
    });
    expect(answer).toMatchObject({ status: "refused", reason: "invalid" });
    const refusals = (
      answer as unknown as {
        refusals: Array<{ index: number; reason: string; field: string | null }>;
      }
    ).refusals;
    expect(refusals.map((r) => [r.index, r.reason])).toEqual([
      [0, "invalid"],
      [1, "unknown-number"],
      [2, "other-project"],
      [3, "closed"],
    ]);
    expect(refusals[0]!.field).toBe("summary");
  });

  test("a later change sees an earlier one", () => {
    const n = raised(question("q"));
    ok(write({ changes: [{ action: "close", number: n }] }));
    const answer = ok(
      write({
        changes: [
          { action: "reopen", number: n, reason: "a second case" },
          { action: "edit", number: n, deadline: "2026-12-24" },
        ],
      }),
    );
    expect(answer.results.map((r) => r.outcome)).toEqual(["recorded", "recorded"]);
    expect(itemByNumber(n)).toMatchObject({
      state: "open",
      round: 2,
      fields: { deadline: "2026-12-24" },
    });
  });

  test("two raises with one key in one call give one item", () => {
    const answer = ok(
      write({ changes: [question("first", { key: "k" }), question("second", { key: "k" })] }),
    );
    expect(answer.results.map((r) => r.outcome)).toEqual(["recorded", "updated"]);
    expect(answer.results[0]!.token).toBe(answer.results[1]!.token);
    expect(itemByNumber(answer.results[0]!.token!).fields.summary).toBe("second");
    const kinds = records().map((r) => r.kind);
    expect(kinds).toEqual(["pulse-project", "pulse-raise", "pulse-transition"]);
    const [, item, edit] = records();
    expect(edit!.body["item"]).toBe(item!.body["item"]);
  });
});

describe("outcomes", () => {
  test("a retried call writes nothing and answers already_recorded with the same numbers", () => {
    const other = raised(question("to close"));
    const call = { changes: [question("new one"), { action: "close", number: other }] };
    const first = ok(write(call));
    const before = count();
    const second = ok(write(call));
    expect(second.results.map((r) => [r.token, r.outcome])).toEqual(
      first.results.map((r) => [r.token, "already_recorded"]),
    );
    expect(count()).toBe(before);
  });

  test("keyed raises: a retry, a new summary, and a key after done", () => {
    const raise = {
      action: "raise",
      key: "deploy-approval",
      kind: "approval",
      summary: "s",
      waiting: "blocked",
    };
    const first = ok(write({ changes: [raise] }));
    const before = count();
    const retry = ok(write({ changes: [raise] }));
    expect(retry.results[0]).toMatchObject({
      outcome: "already_recorded",
      token: first.results[0]!.token,
    });
    expect(count()).toBe(before);
    const updated = ok(write({ changes: [{ ...raise, summary: "s2" }] }));
    expect(updated.results[0]).toMatchObject({
      outcome: "updated",
      token: first.results[0]!.token,
    });
    ok(write({ changes: [{ action: "close", number: first.results[0]!.token }] }));
    const again = ok(write({ changes: [raise] }));
    expect(again.results[0]!.outcome).toBe("recorded");
    expect(again.results[0]!.token).not.toBe(first.results[0]!.token);
  });

  test("a keyless raise with the summary of an open item answers already_recorded", () => {
    const n = raised(question("same"));
    const before = count();
    const again = ok(write({ changes: [question("same", { deadline: "2026-12-01" })] }));
    expect(again.results[0]).toMatchObject({ outcome: "already_recorded", token: n });
    expect(count()).toBe(before);
    expect(itemByNumber(n).fields.deadline).toBeNull();
  });

  test("a retried edit and close answer already_recorded", () => {
    const n = raised(question("s"));
    const call = {
      changes: [
        { action: "edit", number: n, summary: "s2" },
        { action: "close", number: n },
      ],
    };
    ok(write(call));
    const before = count();
    expect(ok(write(call)).results.map((r) => r.outcome)).toEqual([
      "already_recorded",
      "already_recorded",
    ]);
    expect(count()).toBe(before);
  });

  test("an agent close of an answered item names the owner's answer record; a retry records nothing", () => {
    const n = raised(question("which option?"));
    ok(write({ changes: [{ action: "answer", number: n, text: "actually use option B" }] }, owner));
    const answer = records("shared", "*").find((r) => transitionOp(r) === "answered")!;
    expect(ok(write({ changes: [{ action: "close", number: n }] })).results[0]!.outcome).toBe(
      "recorded",
    );
    const close = records("shared", "*").find((r) => transitionOp(r) === "closed")!;
    expect(close.body["sees"]).toBe(answer.id);
    expect(itemByNumber(n)).toMatchObject({ state: "done" });
    expect(itemByNumber(n).answers.map((a) => a.text)).toEqual(["actually use option B"]);
    const before = count();
    expect(ok(write({ changes: [{ action: "close", number: n }] })).results[0]!.outcome).toBe(
      "already_recorded",
    );
    expect(count()).toBe(before);
  });

  test("the owner's close carries sees null", () => {
    const n = raised(question("which option?"));
    ok(write({ changes: [{ action: "close", number: n }] }, owner));
    expect(
      records("shared", "*").find((r) => transitionOp(r) === "closed")!.body["sees"],
    ).toBeNull();
  });

  test("an edit is compared with the stored waiting, not the repaired shown one", () => {
    const n = raised(question("which option?", { waiting: "blocked", key: "k" }));
    // Two devices edit apart: one starts continuing on the meanwhile it
    // saw; the other, written before it saw that, clears the meanwhile.
    // The merged registers hold `continuing` with no `meanwhile`, which
    // the board shows as blocked. The second edit is appended as that
    // offline device stored it, since a write through the handler would
    // see the first one and be refused.
    ok(
      write({
        changes: [{ action: "edit", number: n, waiting: "continuing", meanwhile: "tests" }],
      }),
    );
    const id = itemByNumber(n).id;
    onMachineB(() =>
      appendRecord(openStore({ root: store!.root, device: "dev-b" }), {
        partition: "shared",
        stream: PULSE_STREAM,
        kind: "pulse-edit",
        agent: "agent-1",
        body: { item: id, fields: { meanwhile: null }, authority: "agent" },
      }),
    );
    expect(itemByNumber(n)).toMatchObject({
      fields: { waiting: "blocked", meanwhile: null },
      stored: { waiting: "continuing", meanwhile: null },
    });
    const edit = ok(
      write({
        changes: [{ action: "edit", number: n, waiting: "blocked", meanwhile: "ship on Friday" }],
      }),
    );
    expect(edit.results[0]!.outcome).toBe("recorded");
    expect(itemByNumber(n).fields).toMatchObject({
      waiting: "blocked",
      meanwhile: "ship on Friday",
    });
    expect(itemByNumber(n).stored).toMatchObject({
      waiting: "blocked",
      meanwhile: "ship on Friday",
    });
    // The same edit again, and a keyed raise of the stored shape: nothing to write.
    const before = count();
    expect(
      ok(write({ changes: [{ action: "edit", number: n, waiting: "blocked" }] })).results[0]!
        .outcome,
    ).toBe("already_recorded");
    expect(
      ok(
        write({
          changes: [
            {
              action: "raise",
              kind: "question",
              summary: "which option?",
              key: "k",
              waiting: "blocked",
              meanwhile: "ship on Friday",
            },
          ],
        }),
      ).results[0]!.outcome,
    ).toBe("already_recorded");
    expect(count()).toBe(before);
    // A keyed raise naming another value is a change of the item.
    const keyed = ok(
      write({
        changes: [
          {
            action: "raise",
            kind: "question",
            summary: "which option?",
            key: "k",
            waiting: "blocked",
            meanwhile: null,
          },
        ],
      }),
    );
    expect(keyed.results[0]!.outcome).toBe("updated");
    expect(itemByNumber(n).fields).toMatchObject({ waiting: "blocked", meanwhile: null });
  });

  test("an edit of a done item with a new value is refused closed", () => {
    const n = raised(question("s"));
    ok(write({ changes: [{ action: "close", number: n }] }));
    expect(write({ changes: [{ action: "edit", number: n, summary: "other" }] })).toMatchObject({
      reason: "closed",
    });
  });

  test("an agent close of a withdrawn round is closed; the owner's close is recorded and wins", () => {
    const n = raised(question("s"));
    ok(write({ changes: [{ action: "withdraw", number: n }] }));
    expect(write({ changes: [{ action: "close", number: n }] })).toMatchObject({
      reason: "closed",
    });
    expect(
      ok(write({ changes: [{ action: "close", number: n }] }, owner)).results[0]!.outcome,
    ).toBe("recorded");
    expect(itemByNumber(n)).toMatchObject({ state: "done", close: { authority: "human" } });
  });

  test("reopen: a retry, another reason, and the same reason after the round closed again", () => {
    const n = raised(question("q"));
    ok(write({ changes: [{ action: "close", number: n }] }));
    ok(write({ changes: [{ action: "reopen", number: n, reason: "a second case" }] }));
    const before = count();
    expect(
      ok(write({ changes: [{ action: "reopen", number: n, reason: "a second case" }] })).results[0]!
        .outcome,
    ).toBe("already_recorded");
    expect(count()).toBe(before);
    expect(
      write({ changes: [{ action: "reopen", number: n, reason: "a third case" }] }),
    ).toMatchObject({
      reason: "not-closed",
    });
    ok(write({ changes: [{ action: "close", number: n }] }));
    const third = ok(
      write({ changes: [{ action: "reopen", number: n, reason: "a second case" }] }),
    );
    expect(third.results[0]!.outcome).toBe("recorded");
    expect(itemByNumber(n)).toMatchObject({ round: 3, state: "open" });
  });

  test("a checkpoint with nothing to archive answers already_recorded", () => {
    const answer = ok(write({ changes: [{ action: "checkpoint", label: "release 3" }] }));
    expect(answer.results[0]).toMatchObject({
      action: "checkpoint",
      token: null,
      outcome: "already_recorded",
    });
    expect(count()).toBe(0);
    const n = raised(question("kept"));
    ok(write({ changes: [{ action: "close", number: n, checkpoint: "release 3" }] }));
    expect(
      ok(write({ changes: [{ action: "checkpoint", label: "release 3" }] })).results[0]!.outcome,
    ).toBe("recorded");
    expect(itemByNumber(n).archived).toBe(true);
    const before = count();
    expect(
      ok(write({ changes: [{ action: "checkpoint", label: "release 3" }] })).results[0]!.outcome,
    ).toBe("already_recorded");
    expect(count()).toBe(before);
  });

  test("work lines: replaced whole, and equal lines answer already_recorded", () => {
    ok(write({ lines: { now: "x", recent: [], next: ["a", "b", "c"] } }));
    const answer = ok(write({ lines: { now: "x", next: ["d"] } }));
    expect(answer.lines).toBe("recorded");
    expect(answer.board.lines).toEqual({ now: "x", recent: [], next: ["d"] });
    const before = count();
    expect(ok(write({ lines: { now: "x", recent: [], next: ["d"] } })).lines).toBe(
      "already_recorded",
    );
    expect(count()).toBe(before);
    expect(write({ lines: { now: "y".repeat(201) } })).toMatchObject({
      reason: "invalid",
      refusals: [{ index: null, reason: "invalid", field: "lines.now" }],
    });
  });

  test("another agent of the same group closes an item; an agent of another group may not", () => {
    const n = raised(question("s"));
    expect(
      write({ changes: [{ action: "close", number: n }] }, agent("beta", "agent-9")),
    ).toMatchObject({
      reason: "other-project",
    });
    expect(
      ok(write({ changes: [{ action: "close", number: n }] }, agent("alpha", "agent-2")))
        .results[0]!.outcome,
    ).toBe("recorded");
    expect(itemByNumber(n).state).toBe("done");
  });

  test("an other-project refusal names the item's project", () => {
    const n = raised(notice("s"));
    const answer = write({ changes: [{ action: "close", number: n }] }, agent("beta"));
    expect(
      (answer as unknown as { refusals: Array<{ message: string }> }).refusals[0]!.message,
    ).toContain("alpha");
  });

  test("thirty open items of one agent accept a thirty-first", () => {
    ok(write({ changes: Array.from({ length: 20 }, (_, i) => notice(`n${i}`)) }));
    ok(write({ changes: Array.from({ length: 10 }, (_, i) => notice(`m${i}`)) }));
    const answer = ok(write({ changes: [notice("thirty-first")] }));
    expect(answer.results[0]!.outcome).toBe("recorded");
    expect(answer.open_by_agent).toEqual({ "agent-1": 31 });
  });
});

describe("the answer", () => {
  test("has the shape of design D8", () => {
    const long = "w".repeat(100);
    ok(write({ changes: Array.from({ length: 20 }, (_, i) => notice(`${i} ${long}`)) }));
    const asked = raised(question("asked the owner"));
    ok(write({ changes: [{ action: "answer", number: asked, text: "z".repeat(1000) }] }, owner));
    const answer = ok(
      write({ lines: { now: "working" }, changes: [{ action: "checkpoint", label: "r1" }] }),
    );
    expect(answer).toMatchObject({
      status: "ok",
      group: "alpha",
      lines: "recorded",
    });
    expect(answer.results).toEqual([
      { index: 0, action: "checkpoint", token: null, outcome: "already_recorded" },
    ]);
    expect(answer.board.items).toHaveLength(15);
    expect(answer.board.more).toBe(6);
    // The answered item first, then the open notices from the newest to the
    // oldest (design D7.3; D6 of change pulse-notices).
    expect(answer.board.items[0]).toMatchObject({ token: asked, state: "answered" });
    expect(answer.board.items[1]).toMatchObject({
      token: "al20",
      kind: "notice",
      state: "open",
      waiting: null,
    });
    expect(Object.keys(answer.board.items[0]!).toSorted()).toEqual(
      [
        "agent",
        "deadline",
        "displaced",
        "kind",
        "stale",
        "state",
        "summary",
        "token",
        "waiting",
        "was",
      ].toSorted(),
    );
    expect(answer.board.items.every((i) => [...i.summary].length <= 120)).toBe(true);
    expect(answer.replies).toHaveLength(1);
    expect(answer.replies[0]).toMatchObject({ token: asked });
    expect([...answer.replies[0]!.answer].length).toBeLessThanOrEqual(400);
    expect(typeof answer.replies[0]!.answered_at).toBe("string");
  });
});

describe("what is due", () => {
  test("a read appends nothing; the next write appends the archive record and gives the displaced 2.2.0 item a token", () => {
    // dev-a raises an item; a close kept until yesterday arrives from dev-b by sync.
    const kept = raised(notice("kept until yesterday"));
    // Under 2.2.0 dev-a numbered an item 1 first, and dev-b's claim of slot 1 lost.
    appendHeldItem(openStore({ root: store!.root, device: DEVICE }), {
      project: "alpha",
      summary: "held",
    });
    const b = onMachineB(() => openStore({ root: store!.root, device: "dev-b" }));
    appendRecord(b, {
      partition: "shared",
      stream: PULSE_STREAM,
      kind: "pulse-state",
      agent: "agent-b",
      body: {
        ref: "01KB00000000000000000000S1",
        item: itemByNumber(kept).id,
        round: 1,
        state: "done",
        answer: null,
        keep_until: today(-1),
        checkpoint: null,
        authority: "agent",
      },
    });
    const item = appendForeignItem(b, { project: "alpha", summary: "from dev-b" });
    expect(displacedFrom("1").id).toBe(item);
    expect(itemByNumber(kept)).toMatchObject({
      state: "done",
      archived: true,
      archiveRecorded: false,
    });
    const before = count();
    expect(
      onMachineB(() =>
        pulseRead(
          { view: PULSE_VIEW_OPERATIONS, caller: agent(), configPath: defaultConfigPath() },
          { scope: "all" },
        ),
      ).status,
    ).toBe("ok");
    expect(
      onMachineB(() =>
        pulseRead(
          { view: PULSE_VIEW_OPERATIONS, caller: agent(), configPath: defaultConfigPath() },
          { tokens: ["1@dev-b"] },
        ),
      ).status,
    ).toBe("ok");
    expect(count()).toBe(before);

    ok(
      onMachineB(() =>
        pulseWrite(
          {
            view: PULSE_VIEW_OPERATIONS,
            caller: agent("alpha", "agent-b"),
            configPath: defaultConfigPath(),
          },
          withChangeText({ lines: { now: "renumber" } }),
        ),
      ),
    );
    expect(itemByNumber(kept)).toMatchObject({
      state: "done",
      archived: true,
      archiveRecorded: true,
    });
    const appended = records("shared", "dev-b")
      .slice(3)
      .map((r) => r.kind);
    // The archive names the close whose retention ran out.
    expect(
      records("shared", "dev-b").find((r) => r.kind === "pulse-archive-2")?.body["closes"],
    ).toBe("01KB00000000000000000000S1");
    // One append holds them; their order inside it is the handler's own. An
    // updated machine writes no 2.2.0 kind (design D12.1): no slot claim or
    // number for the displaced item but a renumber to a token of the project
    // its group is adopted into (design D2, D5), its archive as the kind
    // beside 2.2.0, and the adoption of the 2.2.0 group of its folder (design
    // D4.3).
    expect(appended.toSorted()).toEqual([
      "pulse-adopt",
      "pulse-archive-2",
      "pulse-lines-session",
      "pulse-renumber",
    ]);
    expect(fold().items.get(item)).toMatchObject({
      number: expect.stringMatching(/^al[1-9][0-9]*$/),
      displaced: false,
      was: "1",
    });
  });

  test("a write naming 1@dev-b closes that item only", () => {
    appendHeldItem(openStore({ root: store!.root, device: DEVICE }), {
      project: "alpha",
      summary: "dev-a's first",
    });
    const b = openStore({ root: store!.root, device: "dev-b" });
    const lost = appendForeignItem(b, { project: "alpha", summary: "dev-b's" });
    // The items are notices, which only the owner ends (change pulse-notices).
    const answer = ok(write({ changes: [{ action: "close", number: "1@dev-b" }] }, owner));
    expect(answer.results[0]).toMatchObject({ token: "1", outcome: "recorded" });
    // The same write gives the displaced item a token (design D2, D5).
    expect(fold().items.get(lost)).toMatchObject({ state: "done", displaced: false });
    expect(itemByNumber("1").state).toBe("open");
  });
});

/** A text of `n` characters. */
const long = (n: number): string => "x".repeat(n);

/** The field the first refusal of a refused answer names. */
function refusedField(answer: PulseWriteAnswer): string | null {
  if (answer.status !== "refused") throw new Error(`not refused: ${JSON.stringify(answer)}`);
  return answer.refusals[0]?.field ?? null;
}

describe("item-shape refusals at the handler", () => {
  // Each spec input as a raise, an edit or a reopen: refused `invalid`
  // naming the field, and nothing appended.
  test.each([
    ["a question without waiting", { action: "raise", kind: "question", summary: "s" }, "waiting"],
    [
      "continuing without meanwhile",
      { action: "raise", kind: "approval", summary: "s", waiting: "continuing" },
      "meanwhile",
    ],
    [
      "a notice with waiting",
      { action: "raise", kind: "notice", summary: "s", waiting: "blocked" },
      "waiting",
    ],
    ["an unknown kind", { action: "raise", kind: "todo", summary: "s" }, "kind"],
    ["a date that does not exist", { ...question("s"), deadline: "2026-02-30" }, "deadline"],
    ["details too long", { ...question("s"), details: long(1501) }, "details"],
    [
      "a meanwhile too long",
      { ...question("s"), waiting: "continuing", meanwhile: long(201) },
      "meanwhile",
    ],
    ["a key of the wrong shape", { ...question("s"), key: "Bad Key" }, "key"],
  ] as const)("a raise: %s", (_name, change, field) => {
    raised(notice("seed"));
    const before = count();
    const answer = write({ changes: [change as unknown as PulseChangeInput] });
    expect(answer).toMatchObject({ status: "refused", reason: "invalid" });
    expect(refusedField(answer)).toBe(field);
    expect(count()).toBe(before);
  });

  test.each([
    ["a heading", "## Plan"],
    ["an image", "![x](y.png)"],
    ["a tag", "a<br>b"],
  ])("details with %s are plain text: recorded as given", (_name, details) => {
    const before = count();
    const answer = write({ changes: [{ ...question("s"), details }] });
    expect(answer.status).toBe("ok");
    expect(count()).toBeGreaterThan(before);
    expect(itemByNumber("al1").fields.details).toBe(details);
    expect(records("shared").find((r) => r.kind === "pulse-raise")?.body["details"]).toBe(details);
  });

  test("an answer text with a heading is recorded as given", () => {
    raised(question("s"));
    const answer = write(
      { changes: [{ action: "answer", number: "al1", text: "## Yes\n<br>" }] },
      owner,
    );
    expect(answer.status).toBe("ok");
    expect(itemByNumber("al1").answers[0]?.text).toBe("## Yes\n<br>");
  });

  test("details of 1501 characters are refused naming details", () => {
    const before = count();
    const answer = write({ changes: [{ ...question("s"), details: long(1501) }] });
    expect(answer).toMatchObject({ status: "refused", reason: "invalid" });
    expect(refusedField(answer)).toBe("details");
    expect(count()).toBe(before);
  });

  test("an edit that leaves a notice waiting is refused naming waiting", () => {
    const number = raised(question("blocked question"));
    const before = count();
    const answer = write({ changes: [{ action: "edit", number, kind: "notice" }] });
    expect(answer).toMatchObject({ status: "refused", reason: "invalid" });
    expect(refusedField(answer)).toBe("waiting");
    expect(count()).toBe(before);
  });

  test("a reopen with a reason of 401 characters is refused naming reason", () => {
    const number = raised(question("to reopen"));
    ok(write({ changes: [{ action: "close", number }] }));
    const before = count();
    const answer = write({ changes: [{ action: "reopen", number, reason: long(401) }] });
    expect(answer).toMatchObject({ status: "refused", reason: "invalid" });
    expect(refusedField(answer)).toBe("reason");
    expect(count()).toBe(before);
  });

  test("a summary, a meanwhile text and a work line that mention code are recorded", () => {
    const answer = ok(
      write({
        lines: { recent: ["ok", "Map<string> keys ![x]"] },
        changes: [
          {
            ...question("Fix Promise<void> return"),
            waiting: "continuing",
            meanwhile: "keeping <div> wrappers",
          },
        ],
      }),
    );
    expect(answer.results[0]).toMatchObject({ outcome: "recorded" });
  });
});

describe("an agent reopens the owner's close", () => {
  test("an agent's reopen of an item the owner closed is recorded and starts round 2", () => {
    const number = raised(question("asked"));
    ok(write({ changes: [{ action: "close", number, answer: "use B" }] }, owner));
    const answer = ok(write({ changes: [{ action: "reopen", number, reason: "one more case" }] }));
    expect(answer.results[0]).toMatchObject({ token: number, outcome: "recorded" });
    expect(itemByNumber(number)).toMatchObject({ round: 2, state: "open" });
  });
});

describe("a refresh that fails after the write", () => {
  test("the write answers ok with its numbers and says the board could not be rebuilt", () => {
    raised(notice("before the failure"));
    // The refresh after the write reads the settings stream; a file where
    // its folder belongs makes that read throw, after the records landed.
    const settings = join(partitionDir(store!.root, "shared"), "settings");
    rmSync(settings, { recursive: true, force: true });
    writeFileSync(settings, "not a folder");
    const before = count();
    const answer = write({ changes: [notice("during the failure")] });
    expect(answer).toMatchObject({
      status: "ok",
      results: [{ index: 0, action: "raise", token: "al2", outcome: "recorded" }],
    });
    expect(count()).toBe(before + 1);
    const okAnswer = ok(answer);
    expect(okAnswer.board_error).toContain("could not be rebuilt");
    expect(okAnswer.board_error).toContain("recorded");
    // A retry is answered from the records: nothing is written twice.
    const again = ok(write({ changes: [notice("during the failure")] }));
    expect(again.results[0]).toMatchObject({ token: "al2", outcome: "already_recorded" });
    expect(count()).toBe(before + 1);
  });
});

describe("write steps", () => {
  test("a first raise writes its project and an item naming it, in one append", () => {
    raised(notice("first"));
    const [project, item] = records();
    expect(project!.kind).toBe("pulse-project");
    expect(item!.kind).toBe("pulse-raise");
    expect(item!.body["project_id"]).toBe(project!.body["id"]);
    expect(item!.body["claim"]).toEqual({ n: 1 });
    expect(compareRecords(project!, item!)).toBeLessThan(0);
    const shards = listShards(partitionDir(store!.root, "shared"), { stream: PULSE_STREAM });
    expect(shards).toHaveLength(1);
    expect(readFileSync(shards[0]!.path, "utf8").trim().split("\n")).toHaveLength(2);
  });

  test("a close and a reopen of one item in one call: the reopen names the close", () => {
    const n = raised(question("q"));
    ok(
      write({
        changes: [
          { action: "close", number: n },
          { action: "reopen", number: n, reason: "again" },
        ],
      }),
    );
    const [close, reopen] = records().slice(-2);
    expect(transitionOp(close!)).toBe("closed");
    expect(transitionOp(reopen!)).toBe("reopened");
    expect(reopen!.body["closes"]).toBe(close!.body["ref"]);
    expect(itemByNumber(n)).toMatchObject({ round: 2, state: "open" });
  });

  test("every close carries the working copy's round", () => {
    const n = raised(question("q"));
    ok(write({ changes: [{ action: "close", number: n }] }));
    ok(write({ changes: [{ action: "reopen", number: n, reason: "again" }] }));
    ok(write({ changes: [{ action: "withdraw", number: n }] }));
    const closes = records().filter((r) => ["closed", "withdrawn"].includes(transitionOp(r)!));
    expect(closes.map((r) => r.body["round"])).toEqual([1, 2]);
  });

  test("records written after a record stamped ahead of the wall clock order after it", () => {
    raised(notice("first"));
    const c = openStore({ root: store!.root, device: "dev-c" });
    const ahead = appendRecord(
      c,
      {
        partition: "shared",
        stream: PULSE_STREAM,
        kind: "pulse-checkpoint",
        agent: "agent-c",
        body: { project: "alpha", label: "ahead", authority: "agent" },
      },
      { now: () => Date.now() + 60_000 },
    ).record;
    ok(write({ changes: [notice("after")] }));
    const mine = records().at(-1)!;
    expect(compareRecords(ahead, mine)).toBeLessThan(0);
  });

  test("a summary holding a private region is refused and nothing is written anywhere", () => {
    for (const partitions of [["shared", "private"], ["shared"]] as const) {
      store!.cleanup();
      store = makeTestStore("o2b-pulse-private-", { partitions });
      const answer = write({ changes: [notice("redactor left ***PRIVATE*** in the build log")] });
      expect(answer).toMatchObject({
        status: "refused",
        reason: "invalid",
        refusals: [{ index: 0, field: "summary", reason: "invalid" }],
      });
      for (const p of partitions)
        expect(existsSync(join(partitionDir(store!.root, p), PULSE_STREAM))).toBe(false);
    }
  });

  test("an unreadable board shard refuses a write and marks a read incomplete", () => {
    raised(notice("first"));
    const [shard] = listShards(partitionDir(store!.root, "shared"), { stream: PULSE_STREAM });
    rmSync(shard!.path);
    mkdirSync(shard!.path);
    const answer = write({ changes: [notice("second")] });
    expect(answer).toMatchObject({ status: "refused", reason: "incomplete-read" });
    expect((answer as { message: string }).message).toContain(shard!.rel);
    expect((answer as { message: string }).message).toContain("o2b brain doctor");
    const read = withDeviceId(DEVICE, () =>
      pulseRead(
        { view: PULSE_VIEW_OPERATIONS, caller: agent(), configPath: defaultConfigPath() },
        { scope: "all" },
      ),
    );
    expect(read).toMatchObject({ status: "ok", incomplete: [shard!.rel] });
  });

  test("an unreadable shard of another stream changes nothing for the board", () => {
    const handle = openStore({ root: store!.root, device: DEVICE });
    appendRecord(handle, {
      partition: "shared",
      stream: "events",
      kind: "note",
      agent: "a",
      body: { text: "x" },
    });
    // A first read records the shard in the store's seen-shard ledger, so a
    // shard that later turns unreadable is reported, not taken as absent.
    readStreamRecords(store!.root, "shared", { stream: "events" });
    const [events] = listShards(partitionDir(store!.root, "shared"), { stream: "events" });
    rmSync(events!.path);
    mkdirSync(events!.path);
    expect(readStreamRecords(store!.root, "shared", { stream: "events" }).unreadable).not.toEqual(
      [],
    );
    expect(ok(write({ changes: [notice("unaffected")] })).results[0]!.outcome).toBe("recorded");
    const read = withDeviceId(DEVICE, () =>
      pulseRead(
        { view: PULSE_VIEW_OPERATIONS, caller: agent(), configPath: defaultConfigPath() },
        { scope: "all" },
      ),
    );
    expect(read.status).toBe("ok");
    expect("incomplete" in read).toBe(false);
  });
});

/**
 * The limit of a summary binds new writes only (change pulse-short-titles,
 * spec `pulse-board` "The limit of a summary binds new writes only"): an
 * item an earlier release stored with a longer one, on this device or on
 * another whose shard arrives by sync, lives on.
 */
describe("a summary longer than a new write may hold", () => {
  const LONG = "La réponse est publiée et tout le texte est ici ".repeat(9).trim().slice(0, 400);
  const LONG_ITEM = "01KB00000000000000000000T7";

  /** A raise as an earlier release wrote it: the record of a short item with a long summary. */
  function storedLong(device: string, kind: "question" | "notice"): void {
    raised(kind === "question" ? question("short") : notice("short"));
    const [raise] = records().filter((r) => r.kind === "pulse-raise");
    appendRecord(openStore({ root: store!.root, device }), {
      partition: "shared",
      stream: PULSE_STREAM,
      kind: raise!.kind,
      agent: "agent-1",
      body: { ...raise!.body, item: LONG_ITEM, claim: { n: 2 }, summary: LONG },
    });
  }

  const longItem = (): FoldedItem => fold().items.get(LONG_ITEM)!;

  test("a new raise and an edit that write one are refused and write nothing", () => {
    const number = raised(question("short"));
    const before = count();
    for (const changes of [
      [question(LONG)],
      [{ action: "edit", number, summary: LONG }],
      [notice("fine"), notice("x".repeat(121))],
    ]) {
      const answer = write({ changes });
      expect(answer).toMatchObject({ status: "refused", reason: "invalid" });
      expect(JSON.stringify(answer)).toContain("put the rest into details");
      expect(JSON.stringify(answer)).toContain('"field":"summary"');
    }
    expect(count()).toBe(before);
  });

  test.each([
    ["on this device", DEVICE],
    ["on another device, arrived by sync", "dev-b"],
  ])(
    "stored %s it folds, is shown whole and cut at a word, and is a valid record",
    (_name, device) => {
      storedLong(device, "question");
      expect(longItem().fields.summary).toBe(LONG);
      const read = (input: object) =>
        withDeviceId(DEVICE, () =>
          pulseRead(
            { view: PULSE_VIEW_OPERATIONS, caller: agent(), configPath: defaultConfigPath() },
            input,
          ),
        ) as unknown as {
          incomplete?: unknown;
          groups: Array<{ items: Array<{ token: string; summary: string }> }>;
          items: Array<{ summary: string }>;
        };
      const listing = read({ scope: "all" });
      expect(listing.incomplete).toBeUndefined();
      const shown = listing.groups[0]!.items.find((i) => i.token === "al2")!.summary;
      expect([...shown].length).toBeLessThanOrEqual(120);
      expect(shown.endsWith("…")).toBe(true);
      // Whole words of the summary, and nothing else.
      const kept = shown.slice(0, -1);
      expect(LONG.startsWith(`${kept} `)).toBe(true);
      expect(read({ tokens: ["al2"] }).items[0]!.summary).toBe(LONG);
    },
  );

  test("it is edited in its other fields, answered, reopened and closed, and keeps its summary", () => {
    storedLong("dev-b", "question");
    const steps: ReadonlyArray<readonly [PulseChangeInput, PulseCaller]> = [
      [{ action: "edit", number: "al2", details: "- one\n- two" }, agent()],
      [{ action: "answer", number: "al2", text: "Oui" }, owner],
      [{ action: "close", number: "al2" }, agent()],
      [{ action: "reopen", number: "al2", reason: "one more point", waiting: "blocked" }, agent()],
      [{ action: "withdraw", number: "al2" }, agent()],
    ];
    for (const [change, caller] of steps) {
      expect(ok(write({ changes: [change] }, caller)).results[0]!.outcome).toBe("recorded");
      expect(longItem().fields.summary).toBe(LONG);
    }
    expect(longItem().fields.details).toBe("- one\n- two");
    // A short summary may take its place.
    ok(
      write({
        changes: [{ action: "reopen", number: "al2", reason: "again", waiting: "blocked" }],
      }),
    );
    ok(write({ changes: [{ action: "edit", number: "al2", summary: "Published" }] }));
    expect(longItem().fields.summary).toBe("Published");
  });

  test("a notice that replaces it keeps its summary whole", () => {
    storedLong("dev-b", "notice");
    ok(write({ changes: [notice("newer", { replaces: ["al2"] })] }));
    const newer = [...fold().items.values()].find((i) => i.fields.summary === "newer")!;
    expect(JSON.stringify(newer)).toContain(LONG);
  });

  test("the owner ends a notice that holds one, and it keeps its summary", () => {
    storedLong("dev-b", "notice");
    const answer = ok(write({ changes: [{ action: "close", number: "al2" }] }, owner));
    expect(answer.results[0]!.outcome).toBe("recorded");
    expect(longItem().state).toBe("done");
    expect(longItem().fields.summary).toBe(LONG);
  });
});
