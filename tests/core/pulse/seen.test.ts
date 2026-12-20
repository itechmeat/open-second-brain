import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The owner's mark of a notice as seen, in the store (change
 * pulse-notices, design D5; spec `pulse-board` "The owner's mark ends one
 * notice with human authority", "A mark that cannot end a notice writes
 * nothing"): through `pulseMarkSeen` on a temp store, and through the
 * tool, which offers no such action.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

import { LOCK_WAIT_BUDGET_ENV } from "../../../src/core/brain/sync-lockfile.ts";
import {
  PULSE_STATE_DIR,
  PULSE_STREAM,
  PULSE_WRITE_LOCK,
  SESSION_ROLE_ENV,
} from "../../../src/core/pulse/constants.ts";
import { foldPulse, readPulseRecords, type FoldedItem } from "../../../src/core/pulse/fold.ts";
import {
  pulseWrite,
  writeBoard,
  type PulseCaller,
  type PulseWriteAnswer,
  type PulseWriteInput,
} from "../../../src/core/pulse/handler.ts";
import type { PulseChangeInput } from "../../../src/core/pulse/outcomes.ts";
import { pulseMarkSeen, type PulseSeenAnswer } from "../../../src/core/pulse/seen.ts";
import { readPulseSnapshot } from "../../../src/core/pulse/snapshot.ts";
import { listenPulseWake, type PulseWakeChannel } from "../../../src/core/pages/pulse/web-wake.ts";
import type { StoreRecord } from "../../../src/core/store/envelope.ts";
import { acquireDirLock, STORE_LOCK_STALE_MS } from "../../../src/core/store/local-lock.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { listShards } from "../../../src/core/store/shard-list.ts";
import { partitionDir } from "../../../src/core/store/store-paths.ts";
import { MCPError } from "../../../src/mcp/protocol.ts";
import { INVALID_PARAMS } from "../../../src/core/serving/index.ts";
import { MCPServer } from "../../../src/mcp/server.ts";
import { TRANSPORT_REACH } from "../../../src/core/graph/transport-reach.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { makeTestStore } from "../../helpers/test-store.ts";
import { makeStoreEnv } from "../store/fixtures/store-env.ts";
import { BOARD_DEVICE, boardStore, type BoardStore } from "./fixtures/board-store.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { repoProject } from "./fixtures/project.ts";
import { at, claimAndItem, projectRec, raiseRec, ref, transitionRec } from "./fixtures/records.ts";
import { PULSE_VIEW_OPERATIONS } from "../../../src/core/maintenance/pulse-operations.ts";

const SEEN_EN = "Marked as seen by the owner on the page.";

let board: BoardStore;
const channels: PulseWakeChannel[] = [];
// A run from a child session must not refuse the writes that set a scene up.
let savedRole: string | undefined;
beforeEach(() => {
  board = boardStore("o2b-pulse-seen-");
  savedRole = process.env[SESSION_ROLE_ENV];
  delete process.env[SESSION_ROLE_ENV];
});
afterEach(() => {
  for (const c of channels.splice(0)) c.close();
  board.cleanup();
  if (savedRole === undefined) delete process.env[SESSION_ROLE_ENV];
  else process.env[SESSION_ROLE_ENV] = savedRole;
});

const agent = (project = "alpha", name = "agent-1"): PulseCaller => ({
  project: repoProject(project),
  agent: name,
  session: `seen-session-${name}`,
  authority: "agent",
});
/** The owner's terminal command. */
const owner: PulseCaller = { project: null, agent: "owner", session: null, authority: "human" };

type Ok = Extract<PulseWriteAnswer, { status: "ok" }>;
function write(input: PulseWriteInput, caller: PulseCaller = agent()): Ok {
  const answer = withDeviceId(BOARD_DEVICE, () =>
    pulseWrite(
      { view: PULSE_VIEW_OPERATIONS, caller, configPath: defaultConfigPath() },
      withChangeText(input),
    ),
  );
  if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
  return answer;
}

const raised = (change: PulseChangeInput, caller: PulseCaller = agent()): string =>
  write({ changes: [change] }, caller).results[0]!.token!;
const notice = (summary: string): PulseChangeInput => ({
  action: "raise",
  kind: "notice",
  summary,
});

const stored = (root = board.root): ReadonlyArray<StoreRecord> =>
  readStreamRecords(root, "shared", { stream: PULSE_STREAM }).records;
const count = (): number => stored().length;

function fold() {
  return foldPulse(readPulseRecords(board.handle).records, { now: Date.now() });
}
function item(token: string): FoldedItem {
  const found = [...fold().items.values()].find((i) => i.number === token);
  if (found === undefined) throw new Error(`no item ${token}`);
  return found;
}
/** The id of the newest change of the item shown as `token`, as the page holds it. */
const newest = (token: string): string | null => item(token).diff.at(-1)?.id ?? null;

/** The owner's mark of `id`, naming the change `seen`, as the service makes it. */
function mark(id: string, seen: string | null): PulseSeenAnswer {
  return withDeviceId(BOARD_DEVICE, () =>
    pulseMarkSeen(
      board.handle,
      { view: PULSE_VIEW_OPERATIONS, agent: "owner", configPath: defaultConfigPath() },
      { item: id, seen },
    ),
  );
}
/** Mark the item shown as `token` with the newest change it holds now. */
const markShown = (token: string): PulseSeenAnswer => mark(item(token).id, newest(token));

/** The close records of the board, in store order. */
const closes = (): StoreRecord[] =>
  stored().filter((r) => r.kind === "pulse-transition" && r.body["op"] === "closed");

describe("the owner's mark ends one notice with human authority", () => {
  test("one close record of an open notice, with human authority and the fixed sentence", () => {
    const token = raised(notice("Merged: the import fix"));
    const before = count();
    expect(markShown(token)).toEqual({ kind: "seen" });
    expect(count()).toBe(before + 1);
    const [close] = closes();
    expect(close!.body).toMatchObject({
      item: item(token).id,
      op: "closed",
      authority: "human",
      text: SEEN_EN,
      round: 1,
      answer: null,
      keep_until: null,
      checkpoint: null,
      sees: null,
    });
    const after = item(token);
    expect(after.state).toBe("done");
    expect(after.close?.authority).toBe("human");
    expect(after.diff.at(-1)).toMatchObject({ op: "closed", text: SEEN_EN });
  });

  test("the sentence is English whatever language an earlier release stored, stored with the record", () => {
    board.setting("pulse.language", "fr");
    const token = raised(notice("Merged: the import fix"));
    expect(markShown(token)).toEqual({ kind: "seen" });
    expect(closes()[0]!.body["text"]).toBe(SEEN_EN);
    const snapshot = withDeviceId(BOARD_DEVICE, () => board.refresh(Date.now()).snapshot);
    const shown = snapshot.groups[0]!.items.find((i) => i.number === token)!;
    // The compatibility constant: the stored language is ignored.
    expect(snapshot.language).toBe("en");
    expect(shown.diff.at(-1)).toMatchObject({ op: "closed", text: SEEN_EN });
  });

  test("the record has the kind, the fields and the authority of the owner's terminal close", () => {
    const first = raised(notice("Merged: the import fix"));
    const second = raised(notice("Deployed: the importer"));
    write({ changes: [{ action: "close", number: first }] }, owner);
    expect(markShown(second)).toEqual({ kind: "seen" });
    const [terminal, marked] = closes();
    expect(marked!.kind).toBe(terminal!.kind);
    // The mark carries the semantic marker its plan wrote, which the
    // terminal close of the owner's verb does not (change pulse-silence).
    expect(Object.keys(marked!.body).toSorted()).toEqual(
      [...Object.keys(terminal!.body).toSorted(), "via"].toSorted(),
    );
    expect(marked!.body["via"]).toBe("seen");
    expect(terminal!.body).not.toHaveProperty("via");
    expect(marked!.body["authority"]).toBe(terminal!.body["authority"]);
    // They differ in their text and their fresh identifiers alone.
    const same = (r: StoreRecord) => ({
      ...r.body,
      item: null,
      ref: null,
      text: null,
      via: null,
    });
    expect(same(marked!)).toEqual(same(terminal!));
    expect(marked!.body["ref"]).not.toBe(terminal!.body["ref"]);
    expect(terminal!.body["text"]).toBe("Closed by the owner from a terminal.");
    // Both are an owner's close kept for seven days.
    for (const token of [first, second]) {
      expect(item(token)).toMatchObject({ state: "done", archived: false });
      expect(item(token).close).toMatchObject({ authority: "human", keepUntil: null });
    }
  });

  test("a notice the owner answered is ended too", () => {
    const token = raised(notice("Failed: the nightly import"));
    write({ changes: [{ action: "answer", number: token, text: "revert it" }] }, owner);
    expect(item(token).state).toBe("answered");
    expect(markShown(token)).toEqual({ kind: "seen" });
    expect(item(token).state).toBe("done");
  });

  test("a notice recorded earlier with a deadline is marked like any notice, and no record is rewritten", () => {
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
        deadline: "2026-12-20",
      }),
    ]);
    const before = stored().map((r) => JSON.stringify(r));
    expect(mark(id, newest("al1"))).toEqual({ kind: "seen" });
    expect(item("al1")).toMatchObject({ state: "done", fields: { deadline: "2026-12-20" } });
    expect(
      stored()
        .slice(0, before.length)
        .map((r) => JSON.stringify(r)),
    ).toEqual(before);
  });

  test("a notice of a group nobody adopted is marked the same way", () => {
    const legacy = claimAndItem({ at: at(0), project: "notes", kind: "notice" });
    board.put(legacy.records);
    expect(mark(legacy.item, newest("1"))).toEqual({ kind: "seen" });
    expect(item("1")).toMatchObject({ state: "done", project: "notes" });
    expect(closes()).toHaveLength(1);
  });

  test("the snapshot is refreshed and the wake channel poked after a mark", async () => {
    const token = raised(notice("Merged: the import fix"));
    let heard = 0;
    const channel = listenPulseWake(board.handle.deviceStateDir, () => {
      heard += 1;
    });
    if (channel === null) throw new Error("no wake channel could be made");
    channels.push(channel);
    expect(markShown(token)).toEqual({ kind: "seen" });
    const snapshot = readPulseSnapshot(board.handle)!;
    const shown = snapshot.groups[0]!.items.find((i) => i.number === token)!;
    expect(shown).toMatchObject({ state: "done" });
    expect(shown.diff.at(-1)).toMatchObject({ op: "closed", text: SEEN_EN });
    const wasHeard = (): boolean => heard >= 1;
    const end = Date.now() + 1000;
    // oxlint-disable-next-line no-await-in-loop -- a poll
    while (!wasHeard() && Date.now() < end) await Bun.sleep(10);
    expect(wasHeard()).toBe(true);
  });
});

describe("a mark that cannot end a notice writes nothing", () => {
  test("a repeat succeeds and the store holds one close, not two", () => {
    const token = raised(notice("Merged: the import fix"));
    const id = item(token).id;
    const shown = newest(token);
    expect(mark(id, shown)).toEqual({ kind: "seen" });
    const before = count();
    // The same body again, and a tab that holds the change the mark itself wrote.
    expect(mark(id, shown)).toEqual({ kind: "ended" });
    expect(markShown(token)).toEqual({ kind: "ended" });
    expect(count()).toBe(before);
    expect(closes()).toHaveLength(1);
  });

  test("a notice already done, withdrawn or archived succeeds and writes nothing", () => {
    const done = raised(notice("Merged: the import fix"));
    const gone = raised(notice("Failed: the nightly import"));
    write({ changes: [{ action: "close", number: done }] }, owner);
    write({ changes: [{ action: "withdraw", number: gone }] }, owner);
    // A notice of another project whose retention ended long ago: archived by its time.
    const projectId = ref(at(0));
    const old = ref(at(1));
    board.put([
      projectRec({ at: at(0), key: "long-ago", id: projectId, letters: "lo" }),
      raiseRec({ at: at(1), item: old, project_id: projectId, n: 1, kind: "notice" }),
      transitionRec({ at: at(2), item: old, op: "closed", authority: "human" }),
    ]);
    expect(fold().items.get(old)).toMatchObject({ archived: true, state: "done" });
    const before = count();
    expect(markShown(done)).toEqual({ kind: "ended" });
    expect(markShown(gone)).toEqual({ kind: "ended" });
    expect(mark(old, null)).toEqual({ kind: "ended" });
    expect(count()).toBe(before);
    expect(item(gone).state).toBe("withdrawn");
  });

  test("an ask of each kind is refused as not a notice, open and ended", () => {
    for (const kind of ["question", "approval", "action"]) {
      const open = raised({ action: "raise", kind, summary: `open ${kind}`, waiting: "blocked" });
      const ended = raised({ action: "raise", kind, summary: `ended ${kind}`, waiting: "blocked" });
      write({ changes: [{ action: "close", number: ended }] });
      const before = count();
      expect({ kind, answer: markShown(open) }).toEqual({ kind, answer: { kind: "not-notice" } });
      expect({ kind, answer: markShown(ended) }).toEqual({ kind, answer: { kind: "not-notice" } });
      expect(count()).toBe(before);
      expect(item(open).state).toBe("open");
    }
  });

  test("an id no item has is refused as unknown", () => {
    raised(notice("Merged: the import fix"));
    const before = count();
    expect(mark(ref(at(5)), null)).toEqual({ kind: "unknown" });
    expect(mark("al1", null)).toEqual({ kind: "unknown" });
    expect(mark("", null)).toEqual({ kind: "unknown" });
    expect(count()).toBe(before);
  });

  test("a mark that names an older change after an agent's edit is refused as changed", () => {
    const token = raised(notice("Failed: the nightly import"));
    const id = item(token).id;
    const shown = newest(token);
    write({
      changes: [
        { action: "edit", number: token, summary: "False alarm: the nightly import passed" },
      ],
    });
    const before = count();
    expect(mark(id, shown)).toEqual({ kind: "changed" });
    expect(mark(id, null)).toEqual({ kind: "changed" });
    expect(count()).toBe(before);
    expect(item(token)).toMatchObject({
      state: "open",
      fields: { summary: "False alarm: the nightly import passed" },
    });
    // The owner reads the correction and marks it.
    expect(markShown(token)).toEqual({ kind: "seen" });
  });

  test("a mark that raced a rename of the project's letters is refused as changed", () => {
    const token = raised(notice("Merged: the import fix"));
    const id = item(token).id;
    const shown = newest(token);
    const letters = /^[a-z]+/.exec(token)![0];
    write({ changes: [{ action: "rename", from: letters, letters: "zz" }] }, owner);
    const before = count();
    expect(mark(id, shown)).toEqual({ kind: "changed" });
    expect(count()).toBe(before);
    expect(item("zz1").state).toBe("open");
    expect(mark(id, newest("zz1"))).toEqual({ kind: "seen" });
  });

  test("a mark that raced an adoption is refused as changed", () => {
    const legacy = claimAndItem({ at: at(0), project: "notes", kind: "notice" });
    board.put(legacy.records);
    const shown = newest("1");
    // The first write from the folder adopts its 2.2.0 group.
    raised(
      { action: "raise", kind: "question", summary: "A question", waiting: "blocked" },
      agent("notes"),
    );
    expect(item("1").project).toBe("notes");
    expect(item("1").diff.at(-1)?.op).toBe("adopted");
    const before = count();
    expect(mark(legacy.item, shown)).toEqual({ kind: "changed" });
    expect(count()).toBe(before);
    expect(mark(legacy.item, newest("1"))).toEqual({ kind: "seen" });
  });
});

describe("the mark is the owner's alone", () => {
  test("the board write plans no mark for an agent: nothing is written", () => {
    const token = raised(notice("Merged: the import fix"));
    const id = item(token).id;
    const shown = newest(token);
    const before = count();
    const done = withDeviceId(BOARD_DEVICE, () =>
      writeBoard(
        { caller: agent(), view: PULSE_VIEW_OPERATIONS, configPath: defaultConfigPath() },
        {},
        board.handle,
        {
          item: id,
          seen: shown,
        },
      ),
    );
    expect(done.seen).toBe("not-owner");
    expect(count()).toBe(before);
    expect(item(token).state).toBe("open");
  });

  test("the tool's and the verb's write carries no mark, whatever its input holds", () => {
    const token = raised(notice("Merged: the import fix"));
    const id = item(token).id;
    const before = count();
    const input = {
      changes: [],
      item: id,
      seen: newest(token),
      mark: { item: id, seen: newest(token) },
    };
    const answer = withDeviceId(BOARD_DEVICE, () =>
      pulseWrite(
        { view: PULSE_VIEW_OPERATIONS, caller: owner, configPath: defaultConfigPath() },
        input as unknown as PulseWriteInput,
      ),
    );
    expect(answer.status).toBe("ok");
    expect("seen" in answer).toBe(false);
    expect(count()).toBe(before);
    expect(item(token).state).toBe("open");
  });
});

describe("a store that cannot take the mark", () => {
  test("a board that cannot be read whole refuses the mark, and nothing is written", () => {
    const token = raised(notice("Merged: the import fix"));
    const id = item(token).id;
    const shown = newest(token);
    const [shard] = listShards(partitionDir(board.root, "shared"), { stream: PULSE_STREAM });
    rmSync(shard!.path);
    mkdirSync(shard!.path);
    const answer = mark(id, shown);
    expect(answer.kind).toBe("incomplete-read");
    // Nothing was appended beside the shard that cannot be read.
    expect(readdirSync(shard!.path)).toEqual([]);
    expect(readdirSync(dirname(shard!.path))).toHaveLength(1);
  });

  test("a configuration that names another store refuses the mark, and neither store gains a record", () => {
    const token = raised(notice("Merged: the import fix"));
    const id = item(token).id;
    const shown = newest(token);
    const before = count();
    const other = makeTestStore("o2b-pulse-seen-other-");
    try {
      expect(mark(id, shown).kind).toBe("not-on-store");
      expect(stored(board.root)).toHaveLength(before);
      expect(stored(other.root)).toEqual([]);
    } finally {
      other.cleanup();
    }
    expect(item(token).state).toBe("open");
  });

  test("a busy board lock refuses the mark, and nothing is written", () => {
    const token = raised(notice("Merged: the import fix"));
    const id = item(token).id;
    const shown = newest(token);
    const before = count();
    const release = acquireDirLock(
      join(board.handle.deviceStateDir, PULSE_STATE_DIR, PULSE_WRITE_LOCK),
      { staleMs: STORE_LOCK_STALE_MS, budgetMs: 0, label: "store lock", remedy: "-" },
    );
    const savedWait = process.env[LOCK_WAIT_BUDGET_ENV];
    process.env[LOCK_WAIT_BUDGET_ENV] = "50";
    try {
      expect(mark(id, shown).kind).toBe("busy");
    } finally {
      if (savedWait === undefined) delete process.env[LOCK_WAIT_BUDGET_ENV];
      else process.env[LOCK_WAIT_BUDGET_ENV] = savedWait;
      release();
    }
    expect(count()).toBe(before);
    expect(mark(id, shown)).toEqual({ kind: "seen" });
  });
});

describe("the tool offers no action that makes the mark", () => {
  test("a change with the action seen fails as invalid parameters, and nothing is written", async () => {
    const token = raised(notice("Merged: the import fix"));
    const id = item(token).id;
    const before = count();
    const env = makeStoreEnv("o2b-pulse-seen-tool-", { legacyTree: false });
    try {
      const server = new MCPServer(
        { vault: env.vault, configPath: env.configPath },
        { reach: TRANSPORT_REACH.local, workspaceDir: env.parent },
      );
      for (const change of [
        { action: "seen", item: id, seen: newest(token) },
        { action: "seen", number: token, change_text: "Marked as seen." },
      ]) {
        let thrown: unknown = null;
        try {
          // oxlint-disable-next-line no-await-in-loop -- one call at a time
          await server.callTool("brain_pulse", { op: "write", changes: [change] });
        } catch (err) {
          thrown = err;
        }
        expect(thrown).toBeInstanceOf(MCPError);
        expect((thrown as MCPError).code).toBe(INVALID_PARAMS);
        expect((thrown as MCPError).message).toContain("action must be one of");
        expect((thrown as MCPError).message).not.toContain("seen,");
      }
    } finally {
      env.cleanup();
    }
    expect(count()).toBe(before);
    expect(item(token).state).toBe("open");
  });
});
