import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * Notice semantics in the writer (change pulse-notices, design D4; spec
 * `pulse-board` "A deadline on a notice is refused where a change sets
 * it", "Only the owner ends a notice", "A notice the owner reacted to can
 * be closed by an agent", "No agent withdraws a notice", "A notice keeps
 * its kind", "A repeated raise names the same item", "A key restates one
 * occurrence and never joins two outcomes", "A summary holds a visible
 * character", "The notice refusal is judged after the other refusals of a
 * change", "The notice rules hold where a change is written"): each
 * scenario through `pulseWrite` on a temp store, and the fold over the
 * records an earlier release writes.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { PULSE_STREAM, SESSION_ROLE_ENV } from "../../../src/core/pulse/constants.ts";
import { foldPulse, readPulseRecords, type FoldedItem } from "../../../src/core/pulse/fold.ts";
import {
  pulseWrite,
  type PulseCaller,
  type PulseWriteAnswer,
  type PulseWriteInput,
} from "../../../src/core/pulse/handler.ts";
import { pulseSections, pulseTally } from "../../../src/core/pulse/listing.ts";
import type { PulseChangeInput } from "../../../src/core/pulse/outcomes.ts";
import { readPulseSnapshot } from "../../../src/core/pulse/snapshot.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { BOARD_DEVICE, boardStore, type BoardStore } from "./fixtures/board-store.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { repoProject } from "./fixtures/project.ts";
import { at, projectRec, raiseRec, ref, transitionRec } from "./fixtures/records.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";

let board: BoardStore;
// A run from a child session must not refuse these writes, and must keep its role.
let savedRole: string | undefined;
beforeEach(() => {
  board = boardStore("o2b-pulse-notice-write-");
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
  session: `notice-session-${name}`,
  authority: "agent",
});
/** The owner's terminal command: human authority, no project and no session. */
const owner: PulseCaller = { project: null, agent: "agent-1", session: null, authority: "human" };

/** A write whose changes each carry a plain change text unless they name one. */
function write(input: PulseWriteInput, caller: PulseCaller = agent()): PulseWriteAnswer {
  return withDeviceId(BOARD_DEVICE, () =>
    pulseWrite(
      { view: PULSE_VIEW_OPERATIONS, caller, configPath: defaultConfigPath() },
      withChangeText(input),
    ),
  );
}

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
const question = (summary: string, extra: Record<string, unknown> = {}): PulseChangeInput => ({
  action: "raise",
  kind: "question",
  summary,
  waiting: "blocked",
  ...extra,
});

/** Raise one item and return its token. */
const raised = (change: PulseChangeInput, caller: PulseCaller = agent()): string =>
  ok(write({ changes: [change] }, caller)).results[0]!.token!;

const count = (): number =>
  readStreamRecords(board.root, "shared", { stream: PULSE_STREAM }).records.length;

function items(): FoldedItem[] {
  return [...foldPulse(readPulseRecords(board.handle).records, { now: Date.now() }).items.values()];
}
/** The tally of the snapshot the last write refreshed. */
const tally = () => pulseTally(readPulseSnapshot(board.handle)!);
/** The records the fold rejects. */
const rejected = () =>
  foldPulse(readPulseRecords(board.handle).records, { now: Date.now() }).rejected;
function item(token: string): FoldedItem {
  const found = items().find((i) => i.number === token);
  if (found === undefined) throw new Error(`no item ${token}`);
  return found;
}

const CLOSE_TAIL = "An answer is recorded only with the owner's own words.";

describe("a deadline on a notice", () => {
  test("a raise of a notice with a deadline is refused invalid naming deadline, and writes nothing", () => {
    const answer = refused(
      write({ changes: [notice("Merged: the import fix", { deadline: "2026-12-20" })] }),
    );
    expect(answer.reason).toBe("invalid");
    expect(answer.refusals).toEqual([
      expect.objectContaining({
        index: 0,
        action: "raise",
        reason: "invalid",
        field: "deadline",
        message: "a notice carries no deadline",
      }),
    ]);
    expect(count()).toBe(0);
  });

  test("an edit that gives an open notice a deadline is refused invalid naming deadline", () => {
    const token = raised(notice("Merged: the import fix"));
    const before = count();
    const answer = refused(
      write({ changes: [{ action: "edit", number: token, deadline: "2026-12-20" }] }),
    );
    expect(answer.refusals[0]).toMatchObject({
      reason: "invalid",
      field: "deadline",
      message: "a notice carries no deadline",
    });
    expect(count()).toBe(before);
    expect(item(token).fields.deadline).toBeNull();
  });

  test("an edit into a notice that keeps a deadline is refused; with deadline null it is recorded", () => {
    const token = raised(question("Which schema do we keep", { deadline: "2026-12-20" }));
    const before = count();
    const kept = refused(
      write({ changes: [{ action: "edit", number: token, kind: "notice", waiting: null }] }),
    );
    expect(kept.refusals[0]).toMatchObject({ reason: "invalid", field: "deadline" });
    expect(count()).toBe(before);
    const cleared = ok(
      write({
        changes: [{ action: "edit", number: token, kind: "notice", waiting: null, deadline: null }],
      }),
    );
    expect(cleared.results[0]!.outcome).toBe("recorded");
    expect(item(token).fields).toMatchObject({ kind: "notice", waiting: null, deadline: null });
  });

  test("a notice recorded earlier with a deadline is edited in its summary, then cleared of its deadline", () => {
    const projectId = ref(at(0));
    const id = ref(at(1));
    board.put([
      projectRec({ at: at(0), key: "alpha", id: projectId, letters: "al" }),
      raiseRec({
        at: at(1),
        item: id,
        project_id: projectId,
        n: 1,
        kind: "notice",
        summary: "Deployed: the importer",
        deadline: "2026-12-20",
      }),
    ]);
    expect(item("al1").fields).toMatchObject({ kind: "notice", deadline: "2026-12-20" });
    const summary = ok(
      write({
        changes: [{ action: "edit", number: "al1", summary: "Deployed: the importer, twice" }],
      }),
    );
    expect(summary.results[0]!.outcome).toBe("recorded");
    expect(item("al1").fields).toMatchObject({
      summary: "Deployed: the importer, twice",
      deadline: "2026-12-20",
    });
    const cleared = ok(write({ changes: [{ action: "edit", number: "al1", deadline: null }] }));
    expect(cleared.results[0]!.outcome).toBe("recorded");
    expect(item("al1").fields.deadline).toBeNull();
  });

  test("a notice with waiting is still refused naming waiting", () => {
    const answer = refused(write({ changes: [notice("Merged", { waiting: "blocked" })] }));
    expect(answer.refusals[0]).toMatchObject({ reason: "invalid", field: "waiting" });
    expect(count()).toBe(0);
  });
});

describe("only the owner ends a notice", () => {
  test("an agent's close of its own open notice is refused owner-ends-notice and writes nothing", () => {
    const token = raised(notice("Merged: the import fix"));
    const before = count();
    const answer = refused(write({ changes: [{ action: "close", number: token }] }));
    expect(answer.reason).toBe("owner-ends-notice");
    const refusal = answer.refusals[0]!;
    expect(refusal).toMatchObject({
      index: 0,
      action: "close",
      number: token,
      reason: "owner-ends-notice",
      field: null,
    });
    expect(refusal.message).toBe(
      `item ${token} is a notice, and only the owner ends a notice: the owner marks it seen on ` +
        "the pulse page. Correct a wrong notice with edit. To replace it, raise or edit its " +
        "successor with replaces. When the owner replied to it by its token, " +
        "record the owner's words with an answer change naming the item's id, then close it. " +
        `An answer is recorded only with the owner's own words. Owner command: o2b brain pulse done ${token} --as-owner`,
    );
    expect(refusal.owner_command).toBe(`o2b brain pulse done ${token} --as-owner`);
    expect(refusal.message).toContain("pulse page");
    expect(refusal.message).toContain("edit");
    expect(refusal.message).toContain(CLOSE_TAIL);
    expect(refusal.message.endsWith(`o2b brain pulse done ${token} --as-owner`)).toBe(true);
    expect(count()).toBe(before);
    expect(item(token).state).toBe("open");
  });

  test("a batch that holds such a close is refused whole: the question is not raised", () => {
    const token = raised(notice("Merged: the import fix"));
    const before = count();
    const answer = refused(
      write({
        changes: [question("Which schema do we keep"), { action: "close", number: token }],
      }),
    );
    expect(answer.reason).toBe("owner-ends-notice");
    expect(answer.refusals.map((r) => [r.index, r.reason])).toEqual([[1, "owner-ends-notice"]]);
    expect(count()).toBe(before);
    expect(items()).toHaveLength(1);
  });

  test("a repeated close of a notice that is already done answers already_recorded", () => {
    const token = raised(notice("Merged: the import fix"));
    ok(write({ changes: [{ action: "close", number: token }] }, owner));
    const before = count();
    const again = ok(write({ changes: [{ action: "close", number: token }] }));
    expect(again.results[0]!.outcome).toBe("already_recorded");
    expect(count()).toBe(before);
  });
});

describe("a notice the owner reacted to", () => {
  test("after the owner answered it from a terminal, the agent's close is recorded", () => {
    const token = raised(notice("Failed: the nightly import"));
    ok(write({ changes: [{ action: "answer", number: token, text: "revert it" }] }, owner));
    expect(item(token).state).toBe("answered");
    const close = ok(write({ changes: [{ action: "close", number: token }] }));
    expect(close.results[0]!.outcome).toBe("recorded");
    expect(item(token).state).toBe("done");
  });

  test("the owner's reply relayed by the item's id and the close stand in one call", () => {
    const token = raised(notice("Failed: the nightly import"));
    const id = item(token).id;
    const answer = ok(
      write({
        changes: [
          { action: "answer", item: id, text: "revert it" },
          { action: "close", number: token },
        ],
      }),
    );
    expect(answer.results.map((r) => r.outcome)).toEqual(["recorded", "recorded"]);
    expect(item(token).state).toBe("done");
    // The close names the answer the store holds, so the fold takes it.
    expect(rejected()).toEqual([]);
    expect(item(token).answers.at(-1)?.text).toBe("revert it");
  });

  test("an ask the owner answered is relayed and closed in one call the same way", () => {
    const token = raised(question("Which schema do we keep"));
    const other = raised(question("Which host do we keep"));
    const answer = ok(
      write({
        changes: [
          { action: "answer", item: item(token).id, text: "the second" },
          { action: "close", number: token },
          { action: "edit", number: other, summary: "Which host do we keep for the importer" },
        ],
      }),
    );
    expect(answer.results.map((r) => r.outcome)).toEqual(["recorded", "recorded", "recorded"]);
    expect(rejected()).toEqual([]);
    expect(item(token).state).toBe("done");
    expect(item(other).fields.summary).toBe("Which host do we keep for the importer");
  });

  test("an agent's answer change on an open notice is recorded, and the notice is answered", () => {
    const token = raised(notice("Failed: the nightly import"));
    const id = item(token).id;
    const answer = ok(
      write({ changes: [{ action: "answer", item: id, text: "revert it" }] }, agent("beta")),
    );
    expect(answer.results[0]!.outcome).toBe("recorded");
    const after = item(token);
    expect(after.state).toBe("answered");
    expect(after.answers.at(-1)?.text).toBe("revert it");
    // It left the news, and is listed with the answered items with the words of the answer.
    expect(tally()).toMatchObject({ waiting: 0, news: 0 });
    const group = readPulseSnapshot(board.handle)!.groups[0]!;
    expect(
      pulseSections(group.items).answered.map((i) => [i.number, i.answers.at(-1)?.text]),
    ).toEqual([[token, "revert it"]]);
  });

  test("the owner's terminal close ends an open notice with human authority", () => {
    const token = raised(notice("Merged: the import fix"));
    const close = ok(write({ changes: [{ action: "close", number: token }] }, owner));
    expect(close.results[0]!.outcome).toBe("recorded");
    const after = item(token);
    expect(after.state).toBe("done");
    expect(after.close?.authority).toBe("human");
  });

  test("a notice an agent reopens is open again in a new round, and only the owner ends it", () => {
    const token = raised(notice("Merged: the import fix"));
    ok(write({ changes: [{ action: "close", number: token }] }, owner));
    const reopened = ok(
      write({ changes: [{ action: "reopen", number: token, reason: "the merge was reverted" }] }),
    );
    expect(reopened.results[0]!.outcome).toBe("recorded");
    const after = item(token);
    expect(after).toMatchObject({ state: "open", round: 2 });
    expect(after.fields.kind).toBe("notice");
    // It is counted as news again.
    expect(tally()).toMatchObject({ waiting: 0, news: 1 });
    const close = refused(write({ changes: [{ action: "close", number: token }] }));
    expect(close.reason).toBe("owner-ends-notice");
    expect(item(token).state).toBe("open");
  });
});

describe("no agent withdraws a notice", () => {
  test("a withdrawal of an open notice is refused owner-ends-notice naming edit, and writes nothing", () => {
    const token = raised(notice("Failed: the nightly import"));
    const before = count();
    const answer = refused(write({ changes: [{ action: "withdraw", number: token }] }));
    expect(answer.reason).toBe("owner-ends-notice");
    expect(answer.refusals[0]).toMatchObject({
      action: "withdraw",
      reason: "owner-ends-notice",
      field: null,
      owner_command: `o2b brain pulse done ${token} --as-owner`,
      message:
        `item ${token} is a notice, and no agent withdraws a notice: the owner marks it seen on ` +
        "the pulse page. Correct a wrong notice with edit, so the correction stays visible until " +
        "the owner has read it. To replace it, raise or edit its successor with replaces. " +
        `Owner command: o2b brain pulse done ${token} --as-owner`,
    });
    expect(count()).toBe(before);
    expect(item(token).state).toBe("open");
  });

  test("a withdrawal of a notice the owner answered is refused the same way", () => {
    const token = raised(notice("Failed: the nightly import"));
    ok(write({ changes: [{ action: "answer", number: token, text: "noted" }] }, owner));
    const before = count();
    const answer = refused(write({ changes: [{ action: "withdraw", number: token }] }));
    expect(answer.reason).toBe("owner-ends-notice");
    expect(answer.refusals[0]!.message).toContain("edit");
    expect(count()).toBe(before);
    expect(item(token).state).toBe("answered");
  });

  test("a correction by edit is recorded and the notice stays open with the new summary", () => {
    const token = raised(notice("Failed: the nightly import"));
    const edit = ok(
      write({
        changes: [
          {
            action: "edit",
            number: token,
            summary: "False alarm: the nightly import passed on its second run",
          },
        ],
      }),
    );
    expect(edit.results[0]!.outcome).toBe("recorded");
    expect(item(token)).toMatchObject({
      state: "open",
      fields: { summary: "False alarm: the nightly import passed on its second run" },
    });
  });

  test("the owner's terminal withdraw ends it with human authority", () => {
    const token = raised(notice("Failed: the nightly import"));
    const done = ok(write({ changes: [{ action: "withdraw", number: token }] }, owner));
    expect(done.results[0]!.outcome).toBe("recorded");
    const after = item(token);
    expect(after.state).toBe("withdrawn");
    expect(after.close?.authority).toBe("human");
  });
});

describe("a notice keeps its kind", () => {
  test("an edit of a notice to a question is refused invalid naming kind", () => {
    const token = raised(notice("Merged: the import fix"));
    const before = count();
    const answer = refused(
      write({
        changes: [{ action: "edit", number: token, kind: "question", waiting: "blocked" }],
      }),
    );
    expect(answer.reason).toBe("invalid");
    expect(answer.refusals[0]).toMatchObject({
      reason: "invalid",
      field: "kind",
      message: "a notice keeps its kind: raise what you need from the owner as a new item",
    });
    expect(count()).toBe(before);
    expect(item(token).fields.kind).toBe("notice");
    // It is still a notice that only the owner ends.
    expect(refused(write({ changes: [{ action: "close", number: token }] })).reason).toBe(
      "owner-ends-notice",
    );
  });

  test("an edit to each other kind is refused the same way, also without a waiting", () => {
    const token = raised(notice("Merged: the import fix"));
    for (const kind of ["question", "approval", "action"]) {
      const answer = refused(write({ changes: [{ action: "edit", number: token, kind }] }));
      expect({ kind, field: answer.refusals[0]!.field }).toEqual({ kind, field: "kind" });
    }
  });

  test("a restating raise with another kind is refused invalid naming kind: nothing is raised or changed", () => {
    const token = raised(notice("Released: 3.0", { key: "release-3" }));
    const before = count();
    const answer = refused(
      write({
        changes: [
          {
            action: "raise",
            kind: "action",
            summary: "Publish the release notes",
            waiting: "blocked",
            key: "release-3",
          },
        ],
      }),
    );
    expect(answer.refusals[0]).toMatchObject({ action: "raise", reason: "invalid", field: "kind" });
    expect(count()).toBe(before);
    expect(items()).toHaveLength(1);
    expect(item(token).fields).toMatchObject({ kind: "notice", summary: "Released: 3.0" });
  });

  test("a restating raise of a notice with a deadline is refused invalid naming deadline", () => {
    const token = raised(notice("Released: 3.0", { key: "release-3" }));
    const before = count();
    const answer = refused(
      write({ changes: [notice("Released: 3.0", { key: "release-3", deadline: "2026-12-20" })] }),
    );
    expect(answer.refusals[0]).toMatchObject({ reason: "invalid", field: "deadline" });
    expect(count()).toBe(before);
    expect(item(token).fields.deadline).toBeNull();
  });

  test("a blocked question edited into a notice with waiting null is recorded", () => {
    const token = raised(question("Did the deploy pass"));
    const edit = ok(
      write({ changes: [{ action: "edit", number: token, kind: "notice", waiting: null }] }),
    );
    expect(edit.results[0]!.outcome).toBe("recorded");
    expect(item(token).fields).toMatchObject({ kind: "notice", waiting: null });
    // The question that became a fact is counted as news.
    expect(tally()).toMatchObject({ waiting: 0, news: 1 });
  });

  test("an edit that leaves a notice waiting is still refused naming waiting", () => {
    const token = raised(question("Did the deploy pass"));
    const answer = refused(write({ changes: [{ action: "edit", number: token, kind: "notice" }] }));
    expect(answer.refusals[0]).toMatchObject({ reason: "invalid", field: "waiting" });
  });
});

describe("a key restates one occurrence", () => {
  test("a notice raised twice with its key is one notice; the second answers already_recorded", () => {
    const change = notice("Merged: the import fix", { key: "pr-142-merged" });
    const first = ok(write({ changes: [change] }));
    const before = count();
    const second = ok(write({ changes: [change] }));
    expect(first.results[0]!.outcome).toBe("recorded");
    expect(second.results[0]!.outcome).toBe("already_recorded");
    expect(second.results[0]!.token).toBe(first.results[0]!.token);
    expect(count()).toBe(before);
    expect(items()).toHaveLength(1);
  });

  test("a restating raise with another summary is one edit, answered updated", () => {
    const token = raised(notice("Merged: the import fix", { key: "pr-142-merged" }));
    const again = ok(
      write({ changes: [notice("Merged: the import fix, squashed", { key: "pr-142-merged" })] }),
    );
    expect(again.results[0]).toMatchObject({ outcome: "updated", token });
    expect(items()).toHaveLength(1);
    expect(item(token).fields.summary).toBe("Merged: the import fix, squashed");
  });

  test("two outcomes of one pull request are two open notices, with other keys or with none", () => {
    const published = raised(notice("Published: the import fix", { key: "pr-142-published" }));
    const merged = raised(notice("Merged: the import fix", { key: "pr-142-merged" }));
    const failed = raised(notice("Failed: the import fix after the merge"));
    expect(new Set([published, merged, failed]).size).toBe(3);
    expect(items().map((i) => i.state)).toEqual(["open", "open", "open"]);
    // The first keeps its text until the owner ends it.
    expect(item(published).fields.summary).toBe("Published: the import fix");
  });

  test("a key of a notice the owner ended raises a new notice", () => {
    const first = raised(notice("Merged: the import fix", { key: "pr-142-merged" }));
    ok(write({ changes: [{ action: "close", number: first }] }, owner));
    const second = raised(notice("Merged: the import fix", { key: "pr-142-merged" }));
    expect(second).not.toBe(first);
    expect(item(second).state).toBe("open");
  });
});

describe("a summary holds a visible character", () => {
  test("an edit of a notice's summary to white space only is refused naming summary", () => {
    const token = raised(notice("Merged: the import fix"));
    const before = count();
    for (const blank of [" ", "\t", " ", "   "]) {
      const answer = refused(
        write({ changes: [{ action: "edit", number: token, summary: blank }] }),
      );
      expect({ blank, reason: answer.reason, refusal: answer.refusals[0] }).toMatchObject({
        blank,
        reason: "invalid",
        refusal: { field: "summary", message: "summary must hold a visible character" },
      });
    }
    expect(count()).toBe(before);
    expect(item(token).fields.summary).toBe("Merged: the import fix");
  });

  test("a raise with a blank summary is refused for every kind, and raises nothing", () => {
    for (const change of [question("   "), notice(" "), notice(" \t ", { key: "blank" })]) {
      const answer = refused(write({ changes: [change] }));
      expect(answer.refusals[0]).toMatchObject({ reason: "invalid", field: "summary" });
    }
    expect(count()).toBe(0);
  });

  test("a restating raise with a blank summary is refused, and the item keeps its summary", () => {
    const token = raised(notice("Released: 3.0", { key: "release-3" }));
    const answer = refused(write({ changes: [notice("  ", { key: "release-3" })] }));
    expect(answer.refusals[0]).toMatchObject({ reason: "invalid", field: "summary" });
    expect(item(token).fields.summary).toBe("Released: 3.0");
  });

  test("a summary of one visible character is recorded", () => {
    const token = raised(notice("Merged: the import fix"));
    const edit = ok(write({ changes: [{ action: "edit", number: token, summary: "." }] }));
    expect(edit.results[0]!.outcome).toBe("recorded");
    expect(item(token).fields.summary).toBe(".");
  });
});

describe("the notice refusal is judged after the other refusals of a change", () => {
  test("a close by an agent of another project is other-project, not owner-ends-notice", () => {
    const token = raised(notice("Merged: the import fix"));
    const answer = refused(write({ changes: [{ action: "close", number: token }] }, agent("beta")));
    expect(answer.reason).toBe("other-project");
    const withdrawal = refused(
      write({ changes: [{ action: "withdraw", number: token }] }, agent("beta")),
    );
    expect(withdrawal.reason).toBe("other-project");
  });

  test("a withdrawal of a notice the owner ended is closed, not owner-ends-notice", () => {
    const token = raised(notice("Merged: the import fix"));
    ok(write({ changes: [{ action: "close", number: token }] }, owner));
    const answer = refused(write({ changes: [{ action: "withdraw", number: token }] }));
    expect(answer.reason).toBe("closed");
    // And a close of one the owner withdrew.
    const other = raised(notice("Failed: the nightly import"));
    ok(write({ changes: [{ action: "withdraw", number: other }] }, owner));
    expect(refused(write({ changes: [{ action: "close", number: other }] })).reason).toBe("closed");
  });

  test("a close with no change text is refused for its change text", () => {
    const token = raised(notice("Merged: the import fix"));
    const before = count();
    const answer = refused(
      withDeviceId(BOARD_DEVICE, () =>
        pulseWrite(
          { view: PULSE_VIEW_OPERATIONS, caller: agent(), configPath: defaultConfigPath() },
          { changes: [{ action: "close", number: token }] },
        ),
      ),
    );
    expect(answer.reason).toBe("invalid");
    expect(answer.refusals[0]!.field).toBe("change_text");
    expect(count()).toBe(before);
  });

  test("an unknown token is unknown-number before anything of a notice is judged", () => {
    raised(notice("Merged: the import fix"));
    const answer = refused(write({ changes: [{ action: "close", number: "al99" }] }));
    expect(answer.reason).toBe("unknown-number");
  });

  test("the item rules come before the project: a kind change by another project's agent is invalid", () => {
    const token = raised(notice("Merged: the import fix"));
    const answer = refused(
      write({ changes: [{ action: "edit", number: token, kind: "question" }] }, agent("beta")),
    );
    expect(answer.reason).toBe("invalid");
    expect(answer.refusals[0]!.field).toBe("kind");
    // An edit that breaks no item rule is judged by its project.
    const summary = refused(
      write(
        { changes: [{ action: "edit", number: token, summary: "Other words" }] },
        agent("beta"),
      ),
    );
    expect(summary.reason).toBe("other-project");
  });
});

describe("the notice rules hold where a change is written", () => {
  const NOW = at(60);
  const projectId = ref(at(0));
  const project = projectRec({ at: at(0), key: "alpha", id: projectId, letters: "al" });

  test("an agent's close of an open notice with no owner answer, as an earlier release writes it, is folded", () => {
    const id = ref(at(1));
    const fold = foldPulse(
      [
        project,
        raiseRec({ at: at(1), item: id, project_id: projectId, n: 1, kind: "notice" }),
        transitionRec({ at: at(2), item: id, op: "closed", ref: ref(at(2)) }),
      ],
      { now: NOW },
    );
    expect(fold.rejected).toEqual([]);
    const folded = fold.items.get(id)!;
    expect(folded.state).toBe("done");
    expect(folded.close?.authority).toBe("agent");
  });

  test("a deadline and an agent's withdrawal of a notice, as an earlier release writes them, are folded", () => {
    const dated = ref(at(1));
    const gone = ref(at(2));
    const fold = foldPulse(
      [
        project,
        raiseRec({
          at: at(1),
          item: dated,
          project_id: projectId,
          n: 1,
          kind: "notice",
          deadline: "2026-12-20",
        }),
        raiseRec({ at: at(2), item: gone, project_id: projectId, n: 2, kind: "notice" }),
        transitionRec({ at: at(3), item: gone, op: "withdrawn", ref: ref(at(3)) }),
      ],
      { now: NOW },
    );
    expect(fold.rejected).toEqual([]);
    expect(fold.items.get(dated)).toMatchObject({
      state: "open",
      fields: { kind: "notice", deadline: "2026-12-20" },
    });
    expect(fold.items.get(gone)!.state).toBe("withdrawn");
  });
});
