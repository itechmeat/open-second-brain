import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * A notice replaces the open notices of its subject (change pulse-notices,
 * design D9.1, D9.2 points 5 and 6, D9.3 point 4; spec `pulse-board` "A
 * notice replaces the open notices of its subject", "A refusal of a
 * replacement writes nothing", "An ask that replaced a notice is ended by
 * the owner alone", "A new notice is answered with a hint to replace"):
 * `replaces` on a raise and on an edit, through `pulseWrite` on a temp
 * store.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import {
  PULSE_STREAM,
  SESSION_ROLE_ENV,
  type PulseRefusalReason,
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
import { readPulseSnapshot } from "../../../src/core/pulse/snapshot.ts";
import { pulseMarkSeen } from "../../../src/core/pulse/seen.ts";
import { boardForBrowser } from "../../../src/core/pages/pulse/web-board.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { BOARD_DEVICE, boardStore, type BoardStore } from "./fixtures/board-store.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { repoProject } from "./fixtures/project.ts";
import {
  FOREIGN_ITEM,
  HELD_ITEM,
  appendForeignItem,
  appendHeldItem,
  settleForeignItem,
} from "./fixtures/foreign-item.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";

let board: BoardStore;
let savedRole: string | undefined;
beforeEach(() => {
  board = boardStore("o2b-pulse-replace-write-");
  savedRole = process.env[SESSION_ROLE_ENV];
  delete process.env[SESSION_ROLE_ENV];
});
afterEach(() => {
  board.cleanup();
  if (savedRole === undefined) delete process.env[SESSION_ROLE_ENV];
  else process.env[SESSION_ROLE_ENV] = savedRole;
});

const agent = (project = "alpha", name = "agent-1"): PulseCaller => ({
  project: repoProject(project),
  agent: name,
  session: `replace-session-${name}`,
  authority: "agent",
});
const owner: PulseCaller = { project: null, agent: "agent-1", session: null, authority: "human" };

function write(input: PulseWriteInput, caller: PulseCaller = agent()): PulseWriteAnswer {
  return withDeviceId(BOARD_DEVICE, () =>
    pulseWrite(
      { view: PULSE_VIEW_OPERATIONS, caller, configPath: defaultConfigPath() },
      withChangeText(input),
    ),
  );
}

const HINT = (n: number, token: string) =>
  `${n} other notices of this project are open: read them with op read and tokens (hint_tokens). ` +
  `If ${token} updates, corrects or continues any of them, edit ${token} with replaces ` +
  "naming them and carry over every fact that still holds; otherwise leave them separate.";

const MERGE = "To replace it, raise or edit its successor with replaces.";
type Ok = Extract<PulseWriteAnswer, { status: "ok" }>;
type Refused = Extract<PulseWriteAnswer, { status: "refused" }>;
function ok(answer: PulseWriteAnswer): Ok {
  if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
  return answer;
}
function refused(answer: PulseWriteAnswer): Refused {
  if (answer.status !== "refused") throw new Error(`not refused: ${JSON.stringify(answer)}`);
  return answer;
}

const notice = (summary: string, extra: Record<string, unknown> = {}): PulseChangeInput => ({
  action: "raise",
  kind: "notice",
  summary,
  ...extra,
});
const ask = (
  kind: "question" | "approval" | "action",
  summary: string,
  extra: Record<string, unknown> = {},
): PulseChangeInput => ({ action: "raise", kind, summary, waiting: "blocked", ...extra });
/** Raise one item and return its token. */
const raised = (change: PulseChangeInput, caller: PulseCaller = agent()): string =>
  ok(write({ changes: [change] }, caller)).results[0]!.token!;

const count = (): number =>
  readStreamRecords(board.root, "shared", { stream: PULSE_STREAM }).records.length;

function items(): FoldedItem[] {
  return [...foldPulse(readPulseRecords(board.handle).records, { now: Date.now() }).items.values()];
}
function item(token: string): FoldedItem {
  const found = items().find((i) => i.number === token);
  if (found === undefined) throw new Error(`no item ${token}`);
  return found;
}

/** The refusal of a refused write, checked for its reason, its field and its message. */
function refusalOf(
  input: PulseWriteInput,
  expected: {
    readonly reason: PulseRefusalReason;
    readonly field: string | null;
    readonly message: string;
  },
  caller: PulseCaller = agent(),
): void {
  const before = count();
  const answer = refused(write(input, caller));
  expect(answer.reason).toBe(expected.reason);
  expect(answer.refusals[0]).toMatchObject({
    reason: expected.reason,
    field: expected.field,
    message: expected.message,
  });
  expect(answer.board).toBeDefined();
  expect(count()).toBe(before);
}

describe("a raise with replaces", () => {
  test("one predecessor: one record carries the replacement, no withdrawal record is written", () => {
    const old = raised(notice("Merged: the import fix", { details: "Initial details." }));
    const before = count();
    const answer = ok(
      write({ changes: [notice("Merged: the import fix and its tests", { replaces: [old] })] }),
    );
    const next = answer.results[0]!.token!;
    expect(answer.results[0]).toMatchObject({ action: "raise", outcome: "recorded", token: next });
    // Exactly one record written: the successor's own pulse-raise, with no withdrawal record.
    expect(count() - before).toBe(1);
    const records = readStreamRecords(board.root, "shared", { stream: PULSE_STREAM }).records;
    expect(
      records.filter((r) => r.body["item"] === item(old).id && r.body["op"] === "withdrawn"),
    ).toEqual([]);
    expect(item(old).state).toBe("withdrawn");
    expect(item(old).replacedBy).toBe(item(next).id);
    expect(item(old).close?.replacedBy).toBe(item(next).id);
    expect(item(next).replaces.map((r) => r.item)).toEqual([item(old).id]);
    expect(item(next).state).toBe("open");
    expect(answer.hint).toBeUndefined();
  });

  test("an agent of the same project may replace another agent's open notice", () => {
    const old = raised(notice("Merged: the import fix"), agent("alpha", "agent-1"));
    const next = raised(
      notice("Merged: the import fix and its follow-up", { replaces: [old] }),
      agent("alpha", "agent-2"),
    );
    expect(item(old).state).toBe("withdrawn");
    expect(item(old).replacedBy).toBe(item(next).id);
    expect(item(next).replaces.map((r) => r.item)).toEqual([item(old).id]);
  });

  test("several predecessors, named in order, in a single successor record", () => {
    const a = raised(notice("Merged: the import fix"));
    const b = raised(notice("Merged: the export fix"));
    const before = count();
    const next = raised(notice("Merged: the import and the export fix", { replaces: [a, b] }));
    expect(count() - before).toBe(1);
    expect([a, b].map((t) => item(t).state)).toEqual(["withdrawn", "withdrawn"]);
    expect(item(next).replaces.map((r) => r.item)).toEqual([item(a).id, item(b).id]);
    expect([a, b].map((t) => item(t).replacedBy)).toEqual([item(next).id, item(next).id]);
  });

  test.each(["question", "approval", "action"] as const)(
    "the successor is a %s: it replaces as well, and is protected",
    (kind) => {
      const old = raised(notice("Failed: the nightly import"));
      const next = raised(ask(kind, "Which schema do we keep", { replaces: [old] }));
      expect(item(old).state).toBe("withdrawn");
      expect(item(next).replaces.map((r) => r.item)).toEqual([item(old).id]);
    },
  );

  test("a keyed restating raise with replaces restates the item and replaces in one record", () => {
    const old = raised(notice("Deployed: 2.3.2 to staging"));
    const keyed = raised(notice("Deployed: 2.3.2 to staging", { key: "deploy-232" }));
    const before = count();
    const answer = ok(
      write({
        changes: [
          notice("Deployed: 2.3.2 to staging and the canary", {
            key: "deploy-232",
            replaces: [old],
          }),
        ],
      }),
    );
    expect(count() - before).toBe(1);
    expect(answer.results[0]).toMatchObject({ action: "raise", outcome: "updated", token: keyed });
    expect(item(old).state).toBe("withdrawn");
    expect(item(keyed).fields.summary).toBe("Deployed: 2.3.2 to staging and the canary");
    expect(item(keyed).replaces.map((r) => r.item)).toEqual([item(old).id]);
    expect(answer.hint).toBeUndefined();
  });

  test("chain and reopened predecessor replacing its former successor through pulseWrite", () => {
    const a = raised(notice("Phase one", { details: "A details" }));
    const b = raised(notice("Phase two", { details: "B details", replaces: [a] }));
    const c = raised(notice("Phase three", { replaces: [b] }));
    expect(item(a).state).toBe("withdrawn");
    expect(item(b).state).toBe("withdrawn");
    expect(item(c).replaces.map((r) => [r.item, r.summary])).toEqual([[item(b).id, "Phase two"]]);
    expect(item(b).replaces.map((r) => [r.item, r.summary])).toEqual([[item(a).id, "Phase one"]]);
    // Reopen A and have A replace C.
    ok(write({ changes: [{ action: "reopen", number: a, reason: "revisiting phase one" }] }));
    expect(item(b).replaces.map((r) => r.summary)).toEqual(["Phase one"]);
    ok(
      write({
        changes: [{ action: "edit", number: a, summary: "Phase one revised", replaces: [c] }],
      }),
    );
    expect(item(c).state).toBe("withdrawn");
    expect(item(c).replacedBy).toBe(item(a).id);
    expect(item(a).replaces.map((r) => [r.item, r.summary])).toEqual([[item(c).id, "Phase three"]]);
    expect(item(b).replaces.map((r) => r.summary)).toEqual(["Phase one"]);
  });
});

describe("an edit with replaces", () => {
  test("the edited item is the successor; one edit record names the predecessors with no withdrawal record", () => {
    const a = raised(notice("Merged: the import fix"));
    const next = raised(notice("Merged: the export fix"));
    const before = count();
    ok(write({ changes: [{ action: "edit", number: next, replaces: [a] }] }));
    expect(count() - before).toBe(1);
    expect(item(a).state).toBe("withdrawn");
    expect(item(a).replacedBy).toBe(item(next).id);
    expect(item(next).replaces.map((r) => r.item)).toEqual([item(a).id]);
    const records = readStreamRecords(board.root, "shared", { stream: PULSE_STREAM }).records;
    const edit = records.find((r) => r.body["item"] === item(next).id && r.body["op"] === "edited");
    expect(edit?.body).toMatchObject({ replaces: [item(a).id] });
    expect(
      records.filter((r) => r.body["item"] === item(a).id && r.body["op"] === "withdrawn"),
    ).toEqual([]);
  });

  test("an edit of the summary with replaces changes both", () => {
    const a = raised(notice("Merged: the import fix"));
    const next = raised(notice("Merged: the export fix"));
    const answer = ok(
      write({
        changes: [
          {
            action: "edit",
            number: next,
            summary: "Merged: the import and export fixes",
            replaces: [a],
          },
        ],
      }),
    );
    expect(answer.results[0]).toMatchObject({ action: "edit", outcome: "recorded", token: next });
    expect(item(next).fields.summary).toBe("Merged: the import and export fixes");
    expect(item(a).state).toBe("withdrawn");
  });

  test("an edit of an ask with replaces protects it from then on", () => {
    const old = raised(notice("Failed: the nightly import"));
    const next = raised(ask("question", "Which schema do we keep"));
    ok(write({ changes: [{ action: "edit", number: next, replaces: [old] }] }));
    expect(item(next).replaces.map((r) => r.item)).toEqual([item(old).id]);
  });
});

describe("every refusal, atomic for the batch", () => {
  test("a token that names no item is unknown-number naming replaces", () => {
    raised(notice("Merged: the import fix"));
    refusalOf(
      { changes: [notice("Merged: the export fix", { replaces: ["al99"] })] },
      { reason: "unknown-number", field: "replaces", message: "no item has the number al99" },
    );
  });

  test("a token that names several items is refused with the ambiguity answer and the candidates", () => {
    // A displaced item of a 2.2.0 device that was renumbered: the number 1 names it beside its holder.
    const a = withDeviceId("dev-a", () => openStore({ root: board.root, device: "dev-a" }));
    const b = withDeviceId("dev-b", () => openStore({ root: board.root, device: "dev-b" }));
    appendHeldItem(a, { project: "alpha", summary: "Held by dev-a" });
    appendForeignItem(b, { project: "alpha", summary: "From dev-b" });
    settleForeignItem(b);
    const before = count();
    const answer = refused(
      write({ changes: [notice("Merged: the export fix", { replaces: ["1"] })] }),
    );
    expect(answer.reason).toBe("invalid");
    expect(answer.refusals[0]).toMatchObject({ reason: "invalid", field: "replaces" });
    expect(answer.refusals[0]!.message).toContain("1 names more than one item");
    expect([...answer.refusals[0]!.candidates!].toSorted()).toEqual([HELD_ITEM, FOREIGN_ITEM]);
    expect(count()).toBe(before);
  });

  test("a predecessor of another project is other-project without the ! reply sentence", () => {
    const foreign = raised(notice("Merged: the other project's fix"), agent("beta"));
    const n = count();
    const answer = refused(
      write({ changes: [notice("Merged: the export fix", { replaces: [foreign] })] }),
    );
    expect(answer.reason).toBe("other-project");
    expect(answer.refusals[0]).toMatchObject({
      reason: "other-project",
      field: "replaces",
      // The `!` reply unlocks nothing for `replaces`, so the refusal says
      // the text without that sentence.
      message: `item ${foreign} belongs to project ${item(foreign).project}.`,
    });
    expect(answer.refusals[0]!.message).not.toContain("may insist");
    expect(count()).toBe(n);
  });

  test("an agent of another project naming this project's notice is refused other-project", () => {
    const mine = raised(notice("Merged: the import fix"));
    refusalOf(
      { changes: [notice("Merged: the export fix", { replaces: [mine] })] },
      {
        reason: "other-project",
        field: "replaces",
        message: `item ${mine} belongs to project ${item(mine).project}.`,
      },
      agent("beta"),
    );
  });

  test("a predecessor that is not a notice is invalid", () => {
    const q = raised(ask("question", "Which schema do we keep"));
    refusalOf(
      { changes: [notice("Merged: the export fix", { replaces: [q] })] },
      {
        reason: "invalid",
        field: "replaces",
        message: `Only a notice is replaced: ${q} is a question.`,
      },
    );
  });

  test("a predecessor that holds an answer of the owner is invalid", () => {
    const old = raised(notice("Merged: the import fix"));
    ok(write({ changes: [{ action: "answer", number: old, text: "noted" }] }, owner));
    refusalOf(
      { changes: [notice("Merged: the export fix", { replaces: [old] })] },
      {
        reason: "invalid",
        field: "replaces",
        message: `${old} holds an answer of the owner: act on it and close it, do not replace it.`,
      },
    );
  });

  test("a predecessor already replaced is closed, naming its successor with recovery instruction", () => {
    const old = raised(notice("Merged: the import fix"));
    const next = raised(notice("Merged: the import fix and its tests", { replaces: [old] }));
    refusalOf(
      { changes: [notice("Merged: the export fix", { replaces: [old] })] },
      {
        reason: "closed",
        field: "replaces",
        message: `${old} was replaced by ${next}. Read ${next} in full, then retry against current open notices.`,
      },
    );
  });

  test("the successor named in its own list is invalid", () => {
    const next = raised(notice("Merged: the export fix"));
    refusalOf(
      { changes: [{ action: "edit", number: next, replaces: [next] }] },
      { reason: "invalid", field: "replaces", message: `replaces names the item itself: ${next}` },
    );
  });

  test("a token named twice in one list is invalid", () => {
    const old = raised(notice("Merged: the import fix"));
    refusalOf(
      { changes: [notice("Merged: the export fix", { replaces: [old, old] })] },
      { reason: "invalid", field: "replaces", message: `replaces names ${old} twice` },
    );
  });

  test("a token named twice in one batch is invalid, and the batch writes nothing", () => {
    const old = raised(notice("Merged: the import fix"));
    const other = raised(notice("Merged: the export fix"));
    const before = count();
    const answer = refused(
      write({
        changes: [
          notice("Merged: the import fix and its tests", { replaces: [old] }),
          notice("Merged: the export fix and its tests", { replaces: [old, other] }),
        ],
      }),
    );
    expect(answer.reason).toBe("invalid");
    expect(answer.refusals.map((r) => [r.index, r.message])).toEqual([
      [1, `replaces names ${old} twice`],
    ]);
    expect(count()).toBe(before);
    expect(item(old).state).toBe("open");
  });

  test("the refusal of a replacement comes after the token of the change itself", () => {
    const old = raised(notice("Merged: the import fix"));
    const before = count();
    const answer = refused(
      write({ changes: [{ action: "edit", number: "al99", replaces: [old] }] }),
    );
    expect(answer.reason).toBe("unknown-number");
    expect(answer.refusals[0]!.field).toBe("number");
    expect(count()).toBe(before);
  });

  test("an empty list and a list of eleven are invalid naming replaces", () => {
    const tokens = Array.from({ length: 11 }, (_, i) => `al${i + 1}`);
    refusalOf(
      { changes: [notice("Merged: the export fix", { replaces: [] })] },
      { reason: "invalid", field: "replaces", message: "replaces must hold 1 to 10 item tokens" },
    );
    refusalOf(
      { changes: [notice("Merged: the export fix", { replaces: tokens })] },
      { reason: "invalid", field: "replaces", message: "replaces must hold 1 to 10 item tokens" },
    );
    refusalOf(
      { changes: [notice("Merged: the export fix", { replaces: ["not a token"] })] },
      {
        reason: "invalid",
        field: "replaces",
        message: "replaces must hold item tokens such as o2b4",
      },
    );
  });

  test("the refused change being the last of a batch whose earlier changes were valid, nothing is written", () => {
    const q = raised(ask("question", "Which schema do we keep"));
    const old = raised(notice("Merged: the import fix"));
    const before = count();
    const answer = refused(
      write({
        changes: [
          notice("Deployed: 2.3.2 to staging"),
          { action: "close", number: q },
          notice("Merged: the export fix", { replaces: [q, old] }),
        ],
      }),
    );
    expect(answer.reason).toBe("invalid");
    expect(answer.refusals.map((r) => r.index)).toEqual([2]);
    expect(count()).toBe(before);
    expect(item(q).state).toBe("open");
    expect(item(old).state).toBe("open");
  });

  test("the item's own refusals come before those of replaces", () => {
    const old = raised(notice("Merged: the import fix"));
    refusalOf(
      { changes: [notice("Merged: the export fix", { deadline: "2026-12-20", replaces: [old] })] },
      { reason: "invalid", field: "deadline", message: "a notice carries no deadline" },
    );
  });

  test("a predecessor answered earlier in the same batch is refused invalid naming replaces", () => {
    const old = raised(notice("Merged: the import fix"));
    const before = count();
    const answer = refused(
      write({
        changes: [
          { action: "answer", item: item(old).id, text: "keep it" },
          notice("Merged: the import fix, take two", { replaces: [old] }),
        ],
      }),
    );
    expect(answer.reason).toBe("invalid");
    expect(answer.refusals[0]).toMatchObject({
      index: 1,
      reason: "invalid",
      field: "replaces",
      message: `${old} holds an answer of the owner: act on it and close it, do not replace it.`,
    });
    expect(count()).toBe(before);
    expect(item(old).state).toBe("open");
  });

  test("Finding 1: summary deduplication validates replaces against the existing item and refuses the batch on error", () => {
    const existing = raised(notice("Already here"));
    refusalOf(
      { changes: [notice("Already here", { replaces: ["al999"] })] },
      { reason: "unknown-number", field: "replaces", message: "no item has the number al999" },
    );
    refusalOf(
      { changes: [notice("Already here", { replaces: [existing] })] },
      {
        reason: "invalid",
        field: "replaces",
        message: `replaces names the item itself: ${existing}`,
      },
    );
    refusalOf(
      { changes: [notice("Already here", { replaces: [existing, existing] })] },
      {
        reason: "invalid",
        field: "replaces",
        message: `replaces names the item itself: ${existing}`,
      },
    );
    // An earlier valid change in the same batch must not commit when the deduped raise has invalid replaces.
    const before = count();
    const answer = refused(
      write({
        changes: [notice("Valid first notice"), notice("Already here", { replaces: ["al999"] })],
      }),
    );
    expect(answer.reason).toBe("unknown-number");
    expect(answer.refusals.map((r) => r.index)).toEqual([1]);
    expect(count()).toBe(before);
  });

  test("Finding 1: summary deduplication with valid replaces applies it as an edit carrying replaces", () => {
    const target = raised(notice("Already here"));
    const old = raised(notice("Older notice on same subject"));
    const before = count();
    const answer = ok(write({ changes: [notice("Already here", { replaces: [old] })] }));
    expect(count() - before).toBe(1);
    expect(answer.results[0]).toMatchObject({ action: "raise", outcome: "updated", token: target });
    expect(item(old).state).toBe("withdrawn");
    expect(item(old).replacedBy).toBe(item(target).id);
    expect(item(target).replaces.map((r) => r.item)).toEqual([item(old).id]);
    expect(answer.hint).toBeUndefined();
  });

  test("Finding 5: a refusal listing is built from the locked fold, not a stale cached snapshot", () => {
    const old = raised(notice("Merged: the import fix"));
    // Cached snapshot currently shows `old` open.
    const snapBefore = readPulseSnapshot(board.handle)!;
    expect(snapBefore.groups[0]!.items.find((i) => i.number === old)?.state).toBe("open");
    // Simulate a synchronized record from another device replacing `old` with `al2` without refreshing local snapshot.
    const projId = item(old).projectId!;
    const { buildRecord } =
      require("../../../src/core/store/envelope.ts") as typeof import("../../../src/core/store/envelope.ts");
    const { newUlid } =
      require("../../../src/core/store/ulid.ts") as typeof import("../../../src/core/store/ulid.ts");
    const succId = newUlid(Date.now());
    board.put([
      buildRecord({
        hlc: { physical: Date.now() + 1000, counter: 0 },
        device: "dev-peer",
        agent: "peer-agent",
        kind: "pulse-raise",
        body: {
          item: succId,
          project_id: projId,
          claim: { n: 2 },
          kind: "notice",
          summary: "Peer replaced al1",
          details: null,
          waiting: null,
          meanwhile: null,
          deadline: null,
          key: null,
          session: null,
          text: "Peer replaced the notice.",
          replaces: [item(old).id],
          authority: "agent",
        },
      }),
    ]);
    // Cached snapshot on disk is STILL stale (shows `old` open and no `al2`).
    expect(
      readPulseSnapshot(board.handle)!.groups[0]!.items.map((i) => [i.number, i.state]),
    ).toEqual([[old, "open"]]);
    // Local write trying to replace `old` is refused with `al2` AND its refusal listing reflects the locked fold.
    const answer = refused(write({ changes: [notice("Local competitor", { replaces: [old] })] }));
    expect(answer.reason).toBe("closed");
    expect(answer.refusals[0]!.message).toContain("al2");
    expect(answer.board?.items.map((i) => i.token)).toEqual(["al2"]);
  });
});

describe("the inherited protection", () => {
  test("an ask that replaced a notice is not closed or withdrawn by an agent while unanswered", () => {
    const old = raised(notice("Failed: the nightly import"));
    const next = raised(ask("approval", "May I drop the table", { replaces: [old] }));
    refusalOf(
      { changes: [{ action: "close", number: next }] },
      {
        reason: "owner-ends-notice",
        field: null,
        message:
          "This ask replaced a notice: only the owner ends it (mark it seen on the pulse page " +
          "after editing it into a notice, or end it from a terminal), or edit it into a notice. " +
          `Owner command: o2b brain pulse done ${next} --as-owner`,
      },
    );
    refusalOf(
      { changes: [{ action: "withdraw", number: next }] },
      {
        reason: "owner-ends-notice",
        field: null,
        message:
          "This ask replaced a notice: only the owner ends it (mark it seen on the pulse page " +
          "after editing it into a notice, or end it from a terminal), or edit it into a notice. " +
          `Owner command: o2b brain pulse done ${next} --as-owner`,
      },
    );
    expect(item(next).state).toBe("open");
  });

  test("once the owner answered it, an agent closes it", () => {
    const old = raised(notice("Failed: the nightly import"));
    const next = raised(ask("approval", "May I drop the table", { replaces: [old] }));
    ok(write({ changes: [{ action: "answer", number: next, text: "yes" }] }, owner));
    ok(write({ changes: [{ action: "close", number: next }] }));
    expect(item(next).state).toBe("done");
  });

  test("the way out: an edit into a notice is allowed, and the notice rules hold", () => {
    const old = raised(notice("Failed: the nightly import"));
    const next = raised(ask("approval", "May I drop the table", { replaces: [old] }));
    ok(write({ changes: [{ action: "edit", number: next, kind: "notice", waiting: null }] }));
    expect(item(next).fields.kind).toBe("notice");
    refusalOf(
      { changes: [{ action: "close", number: next }] },
      {
        reason: "owner-ends-notice",
        field: null,
        message:
          `item ${next} is a notice, and only the owner ends a notice: the owner marks it seen on ` +
          `the pulse page. Correct a wrong notice with edit. ${MERGE} When the owner replied to ` +
          "it by its token, record the owner's words with an answer change naming the item's id, " +
          `then close it. An answer is recorded only with the owner's own words. Owner command: o2b brain pulse done ${next} --as-owner`,
      },
    );
    ok(write({ changes: [{ action: "close", number: next }] }, owner));
    expect(item(next).state).toBe("done");
  });

  test("the D4 refusals gain the sentence on replaces", () => {
    const old = raised(notice("Merged: the import fix"));
    const close = refused(write({ changes: [{ action: "close", number: old }] }));
    expect(close.refusals[0]!.message).toBe(
      `item ${old} is a notice, and only the owner ends a notice: the owner marks it seen on ` +
        "the pulse page. Correct a wrong notice with edit. " +
        MERGE +
        " When the owner replied to it by its token, record the owner's words with an answer " +
        "change naming the item's id, then close it. An answer is recorded only with the owner's " +
        `own words. Owner command: o2b brain pulse done ${old} --as-owner`,
    );
    const withdrawn = refused(write({ changes: [{ action: "withdraw", number: old }] }));
    expect(withdrawn.refusals[0]!.message).toBe(
      `item ${old} is a notice, and no agent withdraws a notice: the owner marks it seen on the ` +
        "pulse page. Correct a wrong notice with edit, so the correction stays visible until the " +
        `owner has read it. ${MERGE} Owner command: o2b brain pulse done ${old} --as-owner`,
    );
  });
});

describe("the owner's mark on a predecessor replaced meanwhile", () => {
  test("writes nothing and answers ended; the next board shows the successor, not marked", () => {
    const old = raised(notice("Merged: the import fix"));
    const seen = item(old).diff.at(-1)!.id;
    const next = raised(notice("Merged: the import fix and its tests", { replaces: [old] }));
    const before = count();
    const answer = withDeviceId(BOARD_DEVICE, () =>
      pulseMarkSeen(
        board.handle,
        { view: PULSE_VIEW_OPERATIONS, agent: "agent-1", configPath: defaultConfigPath() },
        { item: item(old).id, seen },
      ),
    );
    expect(answer).toEqual({ kind: "ended" });
    expect(count()).toBe(before);
    const snapshot = readPulseSnapshot(board.handle)!;
    const doc = boardForBrowser(snapshot, { markdownPage: null });
    const successor = doc.groups.flatMap((g) => g.items).find((i) => i.token === next)!;
    expect(successor.state).toBe("open");
    expect(successor.replaced_by).toBeNull();
  });
});

describe("reopen", () => {
  test("an agent's reopen of a replaced notice follows today's rules and clears the pointer", () => {
    const old = raised(notice("Merged: the import fix"));
    raised(notice("Merged: the import fix and its tests", { replaces: [old] }));
    ok(write({ changes: [{ action: "reopen", number: old, reason: "the owner asked" }] }));
    expect(item(old).state).toBe("open");
    expect(item(old).replacedBy).toBeNull();
  });
});

describe("the hint", () => {
  test("present with the count, hint_tokens newest change first, and the token of the first new notice", () => {
    const n1 = raised(notice("Merged: the import fix"));
    const n2 = raised(notice("Merged: the export fix"));
    raised(ask("question", "Which schema do we keep"));
    const answer = ok(write({ changes: [notice("Deployed: 2.3.2 to staging")] }));
    const n3 = answer.results[0]!.token!;
    expect(answer.hint).toBe(HINT(2, n3));
    expect(answer.hint_tokens).toEqual([n2, n1]);
    const several = ok(
      write({ changes: [notice("Deployed: 2.3.3 to staging"), notice("Deployed: 2.3.3 to prod")] }),
    );
    expect(several.hint).toBe(HINT(3, several.results[0]!.token!));
    expect(several.hint_tokens).toEqual([n3, n2, n1]);
  });

  test("Finding 8: hint_tokens names open notices omitted by the compact listing and caps at 10 newest change first", () => {
    const oldNotice = raised(notice("Earlier notice hidden past 15 asks"));
    for (let i = 1; i <= 15; i += 1) raised(ask("question", `Question ${i}`));
    const answer = ok(write({ changes: [notice("Fresh notice beside 15 asks")] }));
    // Compact listing holds only the 15 asks (`more: 2`), omitting both notices.
    expect(answer.board.items).toHaveLength(15);
    expect(answer.board.items.every((i) => i.kind === "question")).toBe(true);
    expect(answer.board.more).toBe(2);
    expect(answer.hint).toBe(HINT(1, answer.results[0]!.token!));
    expect(answer.hint_tokens).toEqual([oldNotice]);
  });

  test("Finding 8: hint_tokens caps at 10 while hint names the full count", () => {
    const tokens: string[] = [];
    for (let i = 1; i <= 12; i += 1) tokens.push(raised(notice(`Notice ${i}`)));
    const answer = ok(write({ changes: [notice("Notice 13")] }));
    expect(answer.hint).toBe(HINT(12, answer.results[0]!.token!));
    expect(answer.hint_tokens).toEqual([...tokens].reverse().slice(0, 10));
  });

  test("absent for a keyed restatement, for a batch that carried replaces, for a first notice, for an ask, for other projects' notices only", () => {
    const first = ok(
      write({ changes: [notice("Deployed: 2.3.2 to staging", { key: "deploy-232" })] }),
    );
    expect(first.hint).toBeUndefined();
    const restated = ok(
      write({
        changes: [notice("Deployed: 2.3.2 to staging and the canary", { key: "deploy-232" })],
      }),
    );
    expect(restated.hint).toBeUndefined();
    raised(notice("Merged: the import fix"), agent("beta"));
    const other = ok(write({ changes: [notice("Merged: the export fix")] }, agent("gamma")));
    expect(other.hint).toBeUndefined();
    const askAnswer = ok(write({ changes: [ask("question", "Which schema do we keep")] }));
    expect(askAnswer.hint).toBeUndefined();
    const withReplaces = ok(
      write({ changes: [notice("Merged: the export fix and its tests", { replaces: ["al1"] })] }),
    );
    expect(withReplaces.hint).toBeUndefined();
  });

  test("an edit without replaces in the same batch as a new notice still triggers the hint, and an edit with replaces suppresses it", () => {
    const first = raised(notice("Merged: the import fix"));
    const second = raised(notice("Merged: the export fix"));
    const withPlainEdit = ok(
      write({
        changes: [
          { action: "edit", number: first, summary: "Merged: the import fix, v2" },
          notice("Deployed: 2.3.2 to staging"),
        ],
      }),
    );
    expect(withPlainEdit.hint).toBe(HINT(2, withPlainEdit.results[1]!.token!));
    const withReplacingEdit = ok(
      write({
        changes: [
          notice("Deployed: 2.3.3 to staging"),
          { action: "edit", number: first, replaces: [second] },
        ],
      }),
    );
    expect(withReplacingEdit.hint).toBeUndefined();
  });

  test("the hint is not stored and raises no notification", () => {
    raised(notice("Merged: the import fix"));
    ok(write({ changes: [notice("Deployed: 2.3.2 to staging")] }));
    const records = readStreamRecords(board.root, "shared", { stream: PULSE_STREAM }).records;
    expect(records.some((r) => JSON.stringify(r.body).includes("other notices"))).toBe(false);
  });
});

describe("the answer and the board document", () => {
  test("the compact answer lists open notices by their newest change, asks keep their order, and read by tokens returns replaced_by", () => {
    const a = raised(notice("Merged: the import fix"));
    const q1 = raised(ask("question", "First question"));
    const b = raised(notice("Merged: the export fix"));
    const q2 = raised(ask("question", "Second question"));
    ok(
      write({
        changes: [{ action: "edit", number: a, summary: "Merged: the import fix and its tests" }],
      }),
    );
    const answer = ok(
      write({ changes: [{ action: "edit", number: b, summary: "Merged: the export fix" }] }),
    );
    expect(answer.board.items.map((i) => i.token)).toEqual([q1, q2, a, b]);
    const next = raised(notice("Merged: the import and export fixes", { replaces: [a] }));
    const read = withDeviceId(BOARD_DEVICE, () =>
      pulseRead(
        { view: PULSE_VIEW_OPERATIONS, caller: agent(), configPath: defaultConfigPath() },
        { tokens: [a, next, b] },
      ),
    );
    expect(read.status).toBe("ok");
    if (read.status !== "ok" || !("items" in read)) throw new Error("no items");
    expect(read.items.map((i) => [i.token, i.replaced_by, i.replaces])).toEqual([
      [next, null, [a]],
      [b, null, []],
      [a, next, []],
    ]);
  });

  test("the board document gives a successor its replaces and a replaced item its replaced_by", () => {
    const a = raised(notice("Merged: the import fix", { details: "The import of users failed." }));
    ok(
      write({
        changes: [{ action: "edit", number: a, summary: "Merged: the import fix, take two" }],
      }),
    );
    const next = raised(notice("Merged: the import and the export fix", { replaces: [a] }));
    const doc = boardForBrowser(readPulseSnapshot(board.handle)!, { markdownPage: null });
    const docItems = doc.groups[0]!.items;
    const successor = docItems.find((i) => i.token === next)!;
    expect(successor.replaces).toEqual([
      {
        token: a,
        summary: "Merged: the import fix, take two",
        details: "The import of users failed.",
        replaced_at: successor.replaces[0]!.replaced_at,
      },
    ]);
    expect(successor.replaced_by).toBeNull();
    const replaced = docItems.find((i) => i.token === a)!;
    expect(replaced.section).toBe("closed");
    expect(replaced.replaced_by).toBe(next);
    expect(replaced.replaces).toEqual([]);
    expect(Date.parse(successor.replaces[0]!.replaced_at!)).toBe(item(a).close!.at);
  });
});

describe("a predecessor that ended without a successor", () => {
  /** A notice the owner ended, and its token. */
  const ended = (summary = "Merged: the import fix"): string => {
    const token = raised(notice(summary));
    ok(write({ changes: [{ action: "close", number: token }] }, owner));
    return token;
  };

  test("is left out of a raise, named under already_ended, and unchanged", () => {
    const old = ended();
    const open = raised(notice("Merged: the export fix"));
    const was = item(old);
    const before = count();
    const answer = ok(
      write({ changes: [notice("Merged: both fixes", { replaces: [old, open] })] }),
    );
    const next = answer.results[0]!;
    expect(next).toMatchObject({ outcome: "recorded", state: "open", already_ended: [old] });
    expect(count()).toBe(before + 1);
    expect(item(old)).toEqual(was);
    expect(item(open).replacedBy).toBe(item(next.token!).id);
    expect(item(next.token!).replaces.map((r) => r.item)).toEqual([item(open).id]);
  });

  test("the owner's mark as seen ends it the same way", () => {
    const old = raised(notice("Merged: the import fix"));
    withDeviceId(BOARD_DEVICE, () =>
      pulseMarkSeen(
        board.handle,
        { configPath: defaultConfigPath(), agent: "owner", view: PULSE_VIEW_OPERATIONS },
        { item: item(old).id, seen: item(old).diff.at(-1)!.id },
      ),
    );
    expect(item(old).state).toBe("done");
    const answer = ok(write({ changes: [notice("Merged: more of it", { replaces: [old] })] }));
    expect(answer.results[0]).toMatchObject({ outcome: "recorded", already_ended: [old] });
  });

  test("a result without one has no already_ended", () => {
    const open = raised(notice("Merged: the export fix"));
    const answer = ok(write({ changes: [notice("Merged: both fixes", { replaces: [open] })] }));
    expect(answer.results[0]).not.toHaveProperty("already_ended");
  });

  test("beside a replaced one, the write is refused for the replaced one", () => {
    const old = ended();
    const first = raised(notice("Merged: the export fix"));
    const next = raised(notice("Merged: the export fix and its tests", { replaces: [first] }));
    for (const replaces of [
      [old, first],
      [first, old],
    ])
      refusalOf(
        { changes: [notice("Merged: both fixes", { replaces })] },
        {
          reason: "closed",
          field: "replaces",
          message: `${first} was replaced by ${next}. Read ${next} in full, then retry against current open notices.`,
        },
      );
  });

  test("beside an unknown, a foreign or an answered one, the write is refused for that one", () => {
    const old = ended();
    const foreign = raised(notice("Merged: the other project's fix"), agent("beta"));
    const answered = raised(notice("Merged: the export fix"));
    ok(write({ changes: [{ action: "answer", number: answered, text: "noted" }] }, owner));
    for (const [token, reason, says] of [
      ["al99", "unknown-number", "no item has the number al99"],
      [foreign, "other-project", `item ${foreign} belongs to project ${item(foreign).project}.`],
      [answered, "invalid", `${answered} holds an answer of the owner`],
    ] as const) {
      const before = count();
      const answer = refused(
        write({ changes: [notice("Merged: both fixes", { replaces: [old, token] })] }),
      );
      expect(answer.refusals.map((r) => [r.reason, r.field])).toEqual([[reason, "replaces"]]);
      expect(answer.refusals[0]!.message).toStartWith(says);
      expect(count()).toBe(before);
    }
  });

  test("named twice in one list or in two changes of a batch is refused", () => {
    const old = ended();
    refusalOf(
      { changes: [notice("Merged: both fixes", { replaces: [old, old] })] },
      { reason: "invalid", field: "replaces", message: `replaces names ${old} twice` },
    );
    const before = count();
    const answer = refused(
      write({
        changes: [
          notice("Merged: the import fix and its tests", { replaces: [old] }),
          notice("Merged: the export fix and its tests", { replaces: [old] }),
        ],
      }),
    );
    expect(answer.refusals.map((r) => [r.index, r.reason, r.field, r.message])).toEqual([
      [1, "invalid", "replaces", `replaces names ${old} twice`],
    ]);
    expect(count()).toBe(before);
  });

  test("one ended by an earlier change of the batch is refused", () => {
    const old = raised(notice("Merged: the import fix"));
    const before = count();
    const answer = refused(
      write(
        {
          changes: [
            { action: "close", number: old },
            { ...notice("Merged: both fixes", { replaces: [old] }), project: "alpha" },
          ],
        },
        { ...owner, project: repoProject("alpha") },
      ),
    );
    expect(answer.refusals.map((r) => [r.index, r.reason, r.field, r.message])).toEqual([
      [1, "closed", "replaces", `${old} was already ended.`],
    ]);
    expect(count()).toBe(before);
    expect(item(old).state).toBe("open");
  });

  test("an edit and a repeated raise of ended ones alone write and announce nothing", () => {
    const old = ended();
    const next = raised(notice("Merged: both fixes"));
    const keyed = raised(notice("Deployed: the staging host", { key: "staging-1" }));
    const before = count();
    // The time the change command's document takes a new change from.
    const changedAt = readPulseSnapshot(board.handle)?.last_change_at;
    for (const [change, token] of [
      [{ action: "edit", number: next, replaces: [old] }, next],
      [notice("Merged: both fixes", { replaces: [old] }), next],
      [notice("Deployed: the staging host", { key: "staging-1", replaces: [old] }), keyed],
    ] as const) {
      const answer = ok(write({ changes: [change] }));
      expect(answer.results).toHaveLength(1);
      expect(answer.results[0]).toMatchObject({
        token,
        outcome: "already_recorded",
        already_ended: [old],
      });
    }
    expect(count()).toBe(before);
    expect(readPulseSnapshot(board.handle)?.last_change_at).toEqual(changedAt);
  });

  test("an edit that also sets a field is recorded without it, and its retry writes nothing", () => {
    const old = ended();
    const next = raised(notice("Merged: both fixes"));
    const call = {
      changes: [{ action: "edit", number: next, details: "Two commits.", replaces: [old] }],
    };
    expect(ok(write(call)).results[0]).toMatchObject({ outcome: "recorded", already_ended: [old] });
    expect(item(next)).toMatchObject({ replaces: [], fields: { details: "Two commits." } });
    const before = count();
    expect(ok(write(call)).results[0]).toMatchObject({
      outcome: "already_recorded",
      already_ended: [old],
    });
    expect(count()).toBe(before);
  });

  test("a retried raise answers already_recorded with the same already_ended", () => {
    const old = ended();
    const call = { changes: [notice("Merged: both fixes", { replaces: [old] })] };
    const first = ok(write(call)).results[0]!;
    const before = count();
    expect(ok(write(call)).results[0]).toMatchObject({
      token: first.token,
      outcome: "already_recorded",
      already_ended: [old],
    });
    expect(count()).toBe(before);
  });
});
