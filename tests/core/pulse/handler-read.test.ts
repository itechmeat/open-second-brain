import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The read of the shared handler (design D8; spec `pulse-board` "The
 * read operation shows the board", "A caller below local reach works like
 * a local caller").
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { PULSE_STREAM } from "../../../src/core/pulse/constants.ts";
import {
  pulseRead,
  pulseWrite,
  type PulseCaller,
  type PulseReadAnswer,
  type PulseWriteAnswer,
  type PulseWriteInput,
} from "../../../src/core/pulse/handler.ts";
import { foldPulse } from "../../../src/core/pulse/fold.ts";
import { compactBoard, cutText, itemsBySpellings } from "../../../src/core/pulse/read.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { ideographs } from "../../helpers/unicode-samples.ts";
import { appendForeignItem, appendHeldItem } from "./fixtures/foreign-item.ts";
import { repoProject } from "./fixtures/project.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { snapshotOfRecords } from "./fixtures/board-store.ts";
import { at, DAY, projectRec, raiseRec, ref, transitionRec } from "./fixtures/records.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";

const DEVICE = "dev-a";
let store: TestStore;

beforeEach(() => {
  store = makeTestStore("o2b-pulse-read-");
});
afterEach(() => store.cleanup());

const agent = (group: string | null, name = "agent-1"): PulseCaller => ({
  project: group === null ? null : repoProject(group),
  agent: name,
  // A session of its own: its work lines are kept per session (design D11).
  session: `read-session-${name}`,
  authority: "agent",
});
const owner: PulseCaller = { project: null, agent: "agent-1", session: null, authority: "human" };

function write(
  input: PulseWriteInput,
  caller: PulseCaller,
): Extract<PulseWriteAnswer, { status: "ok" }> {
  const answer = withDeviceId(DEVICE, () =>
    pulseWrite(
      { view: PULSE_VIEW_OPERATIONS, caller, configPath: defaultConfigPath() },
      withChangeText(input),
    ),
  );
  if (answer.status !== "ok") throw new Error(JSON.stringify(answer));
  return answer;
}

function read(caller: PulseCaller, input: Parameters<typeof pulseRead>[1]): PulseReadAnswer {
  return withDeviceId(DEVICE, () =>
    pulseRead({ view: PULSE_VIEW_OPERATIONS, caller, configPath: defaultConfigPath() }, input),
  );
}

type Groups = {
  groups: Array<{ project: string; items: Array<{ token: string }> }>;
  scope: string;
};

function seed(): { alpha: string; beta: string } {
  write({ lines: { now: "alpha work" } }, agent("alpha"));
  const alpha = write(
    { changes: [{ action: "raise", kind: "question", summary: "alpha q", waiting: "blocked" }] },
    agent("alpha"),
  ).results[0]!.token!;
  const beta = write(
    { changes: [{ action: "raise", kind: "notice", summary: "beta n" }] },
    agent("beta"),
  ).results[0]!.token!;
  return { alpha, beta };
}

describe("the order of the read answer (design D7.6; A10)", () => {
  test("groups by first appearance, then inside a group open items by number and the answered ones, as the page lists them", () => {
    let n = 0;
    const raise = (group: string, change: Record<string, unknown>) =>
      write(
        {
          changes: [
            { action: "raise", kind: "question", summary: `${group} ${(n += 1)}`, ...change },
          ],
        },
        agent(group),
      ).results[0]!.token!;
    raise("gamma", { waiting: "blocked" });
    const first = raise("alpha", { waiting: "continuing", meanwhile: "m" });
    const second = raise("alpha", { waiting: "blocked" });
    const third = raise("alpha", { waiting: "continuing", meanwhile: "m", deadline: "2026-11-03" });
    raise("delta", { waiting: "blocked" });
    raise("beta", { waiting: "blocked" });
    write({ changes: [{ action: "answer", number: second, text: "yes" }] }, owner);
    const all = read(agent("alpha"), { scope: "all" }) as PulseReadAnswer & Groups;
    expect(all.groups.map((g) => g.project)).toEqual(["gamma", "alpha", "delta", "beta"]);
    // Neither the blocked item nor the one with a deadline comes first.
    expect(all.groups[1]!.items.map((i) => i.token)).toEqual([first, third, second]);
    const mine = read(agent("alpha"), {}) as PulseReadAnswer & Groups;
    expect(mine.groups[0]!.items.map((i) => i.token)).toEqual([first, third, second]);
  });
});

describe("notices in the answers (change pulse-notices, design D6)", () => {
  const raiseIn = (group: string, change: Record<string, unknown>): string =>
    write({ changes: [{ action: "raise", ...change }] }, agent(group)).results[0]!.token!;
  const noticeIn = (group: string, summary: string): string =>
    raiseIn(group, { kind: "notice", summary });
  const askIn = (group: string, summary: string): string =>
    raiseIn(group, { kind: "question", summary, waiting: "blocked" });

  test("asks, then the answered items, then open notices from the newest to the oldest", () => {
    const n1 = noticeIn("alpha", "notice one");
    const n2 = noticeIn("alpha", "notice two");
    const q3 = askIn("alpha", "question three");
    const a4 = raiseIn("alpha", { kind: "action", summary: "action four", waiting: "blocked" });
    const n5 = noticeIn("alpha", "notice five");
    const p6 = raiseIn("alpha", { kind: "approval", summary: "approval six", waiting: "blocked" });
    write({ changes: [{ action: "answer", number: p6, text: "yes" }] }, owner);
    const mine = read(agent("alpha"), {}) as PulseReadAnswer & Groups;
    expect(mine.groups[0]!.items.map((i) => i.token)).toEqual([q3, a4, p6, n5, n2, n1]);
    // The read by tokens comes in the same order, whatever order names them.
    const named = read(agent("alpha"), { tokens: [n1, n2, q3, a4, n5, p6] }) as unknown as {
      items: Array<{ token: string }>;
    };
    expect(named.items.map((i) => i.token)).toEqual([q3, a4, p6, n5, n2, n1]);
    // A write answers with the same board.
    const answer = write({ lines: { now: "working" } }, agent("alpha"));
    expect(answer.board.items.map((i) => i.token)).toEqual([q3, a4, p6, n5, n2, n1]);
  });

  test("a notice the owner answered is listed with the answered items", () => {
    const n1 = noticeIn("alpha", "notice one");
    const n2 = noticeIn("alpha", "notice two");
    const q3 = askIn("alpha", "question three");
    write({ changes: [{ action: "answer", number: n1, text: "noted" }] }, owner);
    const mine = read(agent("alpha"), {}) as PulseReadAnswer & Groups;
    expect(mine.groups[0]!.items.map((i) => i.token)).toEqual([q3, n1, n2]);
  });

  test("two asks raised after fifteen notices are listed first: thirteen notices follow, and two more are open", () => {
    const notices = Array.from({ length: 15 }, (_, i) => noticeIn("alpha", `notice ${i + 1}`));
    const first = askIn("alpha", "first question");
    const second = askIn("alpha", "second question");
    const mine = read(agent("alpha"), {}) as unknown as {
      groups: Array<{ items: Array<{ token: string; kind: string }>; more: number }>;
    };
    const group = mine.groups[0]!;
    expect(group.items).toHaveLength(15);
    expect(group.items.slice(0, 2).map((i) => i.token)).toEqual([first, second]);
    expect(group.items.slice(2).map((i) => i.token)).toEqual(notices.toReversed().slice(0, 13));
    expect(group.items.slice(2).every((i) => i.kind === "notice")).toBe(true);
    expect(group.more).toBe(2);
  });

  test("a notice has no deadline and no stale mark in the compact answer; the full item keeps its stored date", () => {
    const projectId = ref(at(0));
    const notice = ref(at(1));
    const question = ref(at(2));
    const records = [
      projectRec({ at: at(0), key: "alpha", id: projectId, letters: "al" }),
      // As an earlier release recorded it: a notice with a deadline.
      raiseRec({
        at: at(1),
        item: notice,
        project_id: projectId,
        n: 1,
        kind: "notice",
        deadline: "2026-12-20",
      }),
      raiseRec({ at: at(2), item: question, project_id: projectId, n: 2, deadline: "2026-12-21" }),
    ];
    // The agent has been silent for four days.
    const now = at(0) + 4 * DAY;
    const snapshot = snapshotOfRecords(records, now);
    expect(compactBoard(snapshot.groups[0]).items).toEqual([
      expect.objectContaining({
        token: "al2",
        kind: "question",
        deadline: "2026-12-21",
        stale: true,
      }),
      expect.objectContaining({ token: "al1", kind: "notice", deadline: null, stale: false }),
    ]);
    // The same over a snapshot an earlier release built, which marks the notice stale.
    const earlier = {
      ...snapshot.groups[0]!,
      items: snapshot.groups[0]!.items.toReversed().map((i) => ({ ...i, stale: true })),
    };
    expect(compactBoard(earlier).items.map((i) => [i.token, i.deadline, i.stale])).toEqual([
      ["al2", "2026-12-21", true],
      ["al1", null, false],
    ]);
    const full = itemsBySpellings(foldPulse(records, { now }), ["al1", "al2"]);
    expect(full.items.map((i) => [i.token, i.deadline, i.stale])).toEqual([
      ["al2", "2026-12-21", true],
      ["al1", "2026-12-20", false],
    ]);
  });
});

describe("a merge of two devices' edits that leaves a notice a deadline (change pulse-notices)", () => {
  test("the item shows as a notice, and the compact answer shows no deadline for it", () => {
    const projectId = ref(at(0));
    const id = ref(at(1));
    const records = [
      projectRec({ at: at(0), key: "alpha", id: projectId, letters: "al" }),
      raiseRec({ at: at(1), item: id, project_id: projectId, n: 1, deadline: "2026-12-20" }),
      // Device A turns the question into a notice and clears its deadline.
      transitionRec({
        at: at(5),
        item: id,
        op: "edited",
        fields: { kind: "notice", waiting: null, deadline: null },
      }),
      // Device B, before receiving that, moves the deadline, with a later clock.
      transitionRec({
        at: at(6),
        item: id,
        op: "edited",
        fields: { deadline: "2026-12-24" },
        device: "dev-b",
      }),
    ];
    for (const input of [records, records.toReversed()]) {
      const fold = foldPulse(input, { now: at(60) });
      expect(fold.rejected).toEqual([]);
      expect(fold.items.get(id)!.fields).toMatchObject({ kind: "notice", deadline: "2026-12-24" });
    }
    const snapshot = snapshotOfRecords(records, at(60));
    expect(compactBoard(snapshot.groups[0]).items).toEqual([
      expect.objectContaining({ token: "al1", kind: "notice", deadline: null, stale: false }),
    ]);
    // The read of the full item still shows the stored date.
    const full = itemsBySpellings(foldPulse(records, { now: at(60) }), ["al1"]);
    expect(full.items[0]).toMatchObject({ kind: "notice", deadline: "2026-12-24" });
  });
});

describe("scope", () => {
  test("the caller's group by default, every group with scope all and with no group", () => {
    seed();
    const mine = read(agent("alpha"), {}) as PulseReadAnswer & Groups;
    expect(mine).toMatchObject({ status: "ok", group: "alpha", scope: "project" });
    expect(mine.groups.map((g) => g.project)).toEqual(["alpha"]);
    const all = read(agent("alpha"), { scope: "all" }) as PulseReadAnswer & Groups;
    expect(all.groups.map((g) => g.project)).toEqual(["alpha", "beta"]);
    const none = read(agent(null), {}) as PulseReadAnswer & Groups;
    expect(none).toMatchObject({ group: null, scope: "all" });
    expect(none.groups.map((g) => g.project)).toEqual(["alpha", "beta"]);
    expect(all.groups[0]).toMatchObject({
      project: "alpha",
      lines: { now: "alpha work" },
      more: 0,
    });
  });

  test("a caller in a folder whose 2.2.0 group no write adopted reads that group with the project scope", () => {
    seed();
    appendForeignItem(openStore({ root: store.root, device: "dev-b" }), {
      project: "notes",
      summary: "an old notice of the folder",
    });
    const inNotes: PulseCaller = {
      project: "outside",
      folderKey: "notes",
      agent: "agent-1",
      session: "read-session-notes",
      authority: "agent",
    };
    const mine = read(inNotes, {}) as PulseReadAnswer & Groups;
    expect(mine).toMatchObject({ scope: "project" });
    expect(mine.groups.map((g) => g.project)).toEqual(["notes"]);
    expect(mine.groups[0]!.items.map((i) => i.token)).toEqual(["1"]);
  });

  test("replies name their project", () => {
    const { alpha } = seed();
    write({ changes: [{ action: "answer", number: alpha, text: "use B" }] }, owner);
    const all = read(agent("beta"), { scope: "all" }) as PulseReadAnswer & {
      replies: Array<{ token: string; project: string; answer: string }>;
    };
    expect(all.replies).toEqual([
      expect.objectContaining({ token: alpha, project: "alpha", answer: "use B" }),
    ]);
  });
});

describe("numbers", () => {
  test("full items with answers by round, former numbers, the displaced form and unknown", () => {
    const { alpha } = seed();
    write({ changes: [{ action: "answer", number: alpha, text: "use B" }] }, owner);
    write(
      {
        changes: [
          { action: "close", number: alpha, answer: "done with B", keep_until: "2030-01-01" },
        ],
      },
      agent("alpha"),
    );
    write({ changes: [{ action: "reopen", number: alpha, reason: "again" }] }, agent("alpha"));
    // Under 2.2.0, dev-a numbered an item 1 first; dev-b claimed slot 1 offline and lost it.
    appendHeldItem(openStore({ root: store.root, device: DEVICE }), {
      project: "alpha",
      summary: "held",
    });
    const b = openStore({ root: store.root, device: "dev-b" });
    appendForeignItem(b, { project: "gamma", summary: "from dev-b", details: "more" });
    const answer = read(agent("alpha"), { tokens: [alpha, "1@dev-b", "40"] });
    expect(answer.status).toBe("ok");
    const { items, unknown } = answer as unknown as {
      items: Array<Record<string, unknown>>;
      unknown: string[];
    };
    expect(unknown).toEqual(["40"]);
    const first = items.find((i) => i["token"] === alpha)!;
    expect(first).toMatchObject({
      project: "alpha",
      kind: "question",
      state: "open",
      round: 2,
      archived: false,
      former_tokens: [],
      displaced: false,
      answers: [
        { round: 1, text: "use B", authority: "human" },
        { round: 1, text: "done with B", authority: "agent" },
      ],
    });
    // The displaced form is an input spelling only: the item is named by the number it claimed.
    const displaced = items.find((i) => i["project"] === "gamma")!;
    expect(displaced).toMatchObject({
      token: "1",
      project: "gamma",
      displaced: true,
      details: "more",
      device: "dev-b",
    });
    for (const key of [
      "token",
      "former_tokens",
      "displaced",
      "project",
      "kind",
      "state",
      "round",
      "waiting",
      "meanwhile",
      "deadline",
      "summary",
      "details",
      "key",
      "agent",
      "device",
      "session",
      "raised_at",
      "updated_at",
      "stale",
      "archived",
      "keep_until",
      "checkpoint",
      "answers",
    ]) {
      expect(first).toHaveProperty(key);
    }
  });

  test("a plain number names its holder alone until the other gets a number; the displaced form names the other", () => {
    seed();
    // Two 2.2.0 items numbered 1: dev-a's holds it, dev-b's is displaced from it.
    appendHeldItem(openStore({ root: store.root, device: DEVICE }), {
      project: "alpha",
      summary: "held",
    });
    const b = openStore({ root: store.root, device: "dev-b" });
    appendForeignItem(b, { project: "gamma", summary: "from dev-b" });
    const answer = read(agent("alpha"), { tokens: ["1", "1@dev-b"] }) as unknown as {
      items: Array<{ token: string; project: string }>;
    };
    // Each item with its current number, never the `n@device` form (the hook's list rule).
    expect(answer.items.map((i) => [i.token, i.project])).toEqual([
      ["1", "alpha"],
      ["1", "gamma"],
    ]);
    const plain = read(agent("alpha"), { tokens: ["1"] }) as unknown as {
      items: Array<{ token: string; project: string }>;
    };
    expect(plain.items.map((i) => [i.token, i.project])).toEqual([["1", "alpha"]]);
    expect(answer.items.every((i) => !i.token.includes("@"))).toBe(true);
    expect(answer.items[1]).toMatchObject({ displaced: true, device: "dev-b" });
  });

  test("an archived item reads by its number", () => {
    const n = write(
      { changes: [{ action: "raise", kind: "question", summary: "s", waiting: "blocked" }] },
      agent("alpha"),
    ).results[0]!.token!;
    write({ changes: [{ action: "close", number: n, checkpoint: "r" }] }, agent("alpha"));
    write({ changes: [{ action: "checkpoint", label: "r" }] }, agent("alpha"));
    const answer = read(agent("alpha"), { tokens: [n] }) as unknown as {
      items: Array<Record<string, unknown>>;
    };
    expect(answer.items[0]).toMatchObject({
      token: n,
      state: "done",
      archived: true,
      checkpoint: "r",
    });
  });

  test("a malformed token refuses the read naming tokens with its index", () => {
    seed();
    expect(read(agent("alpha"), { tokens: ["al1", "01"] })).toMatchObject({
      status: "refused",
      reason: "invalid",
      refusals: [{ index: 1, number: "01", reason: "invalid", field: "tokens" }],
    });
  });
});

describe("below local reach", () => {
  test("every group reads as for a local caller, and a write lands in the server's group with the token's agent", () => {
    seed();
    const remote: PulseCaller = {
      project: repoProject("alpha"),
      agent: "remote-agent",
      session: null,
      authority: "agent",
    };
    const all = withPrivateWithheld(true, () => read(remote, { scope: "all" })) as PulseReadAnswer &
      Groups;
    expect(all.groups.map((g) => g.project)).toEqual(["alpha", "beta"]);
    const answer = withPrivateWithheld(true, () =>
      withDeviceId(DEVICE, () =>
        pulseWrite(
          { view: PULSE_VIEW_OPERATIONS, caller: remote, configPath: defaultConfigPath() },
          withChangeText({ changes: [{ action: "raise", kind: "notice", summary: "from afar" }] }),
        ),
      ),
    );
    expect(answer.status).toBe("ok");
    const last = readStreamRecords(store.root, "shared", { stream: PULSE_STREAM }).records.at(-1)!;
    expect(last.agent).toBe("remote-agent");
    expect(last.kind).toBe("pulse-raise");
    expect(last.body).toMatchObject({ session: null, summary: "from afar" });
    const project = readStreamRecords(store.root, "shared", { stream: PULSE_STREAM }).records.find(
      (r) => r.kind === "pulse-project" && r.body["key"] === "alpha",
    )!;
    expect(last.body["project_id"]).toBe(project.body["id"]);
  });
});

describe("the display name of a project in the answers (change pulse-project-names, D6)", () => {
  /** The owner names the project of `key` `name`, as `o2b brain pulse name` would. */
  function nameProject(key: string, name: string): void {
    appendRecord(openStore({ root: store.root, device: DEVICE }), {
      partition: "shared",
      stream: "settings",
      kind: "setting-entry",
      agent: "owner",
      body: {
        key: "pulse.project_names",
        entry: `${key} ${name}`,
        present: true,
        authority: "human",
      },
    });
  }

  test("every group and reply keeps project and gains project_name; null without a name", () => {
    const { alpha } = seed();
    write(
      { changes: [{ action: "raise", kind: "notice", summary: "nobody's" }] },
      {
        ...agent("outside"),
        project: "outside",
      },
    );
    write({ changes: [{ action: "answer", number: alpha, text: "yes" }] }, owner);
    nameProject("alpha", "Alpha Site");
    const answer = read(agent("beta"), { scope: "all" }) as unknown as {
      groups: Array<Record<string, unknown>>;
      replies: Array<Record<string, unknown>>;
    };
    expect(answer.groups.map((g) => [g["project"], g["project_name"]])).toEqual([
      ["alpha", "Alpha Site"],
      ["beta", null],
      ["outside projects", null],
    ]);
    expect(answer.replies.map((r) => [r["project"], r["project_name"]])).toEqual([
      ["alpha", "Alpha Site"],
    ]);
  });

  test("a full item read by token keeps project and gains project_name", () => {
    const { alpha, beta } = seed();
    nameProject("alpha", "Alpha Site");
    const answer = read(agent("beta"), { tokens: [alpha, beta] }) as unknown as {
      items: Array<Record<string, unknown>>;
    };
    expect(answer.items.map((i) => [i["project"], i["project_name"]])).toEqual([
      ["alpha", "Alpha Site"],
      ["beta", null],
    ]);
  });

  test("a write answer names its group's display name beside it", () => {
    seed();
    nameProject("alpha", "Alpha Site");
    const answer = write({ lines: { now: "more alpha work" } }, agent("alpha"));
    expect([answer.group, answer.project_name]).toEqual(["alpha", "Alpha Site"]);
    expect(write({ lines: { now: "beta work" } }, agent("beta")).project_name).toBeNull();
  });
});

describe("a text that goes on is cut at a word (change pulse-short-titles, D2)", () => {
  test.each([
    ["a text within the room is whole", "one two", 7, "one two"],
    ["the cut falls inside a word", "one two three", 10, "one two…"],
    ["the cut falls right behind a word", "one two three", 8, "one two…"],
    ["the cut falls behind a space", "one two three", 9, "one two…"],
    ["a long word is cut where the room ends", "a bcdefghijklmnop", 9, "a bcdefg…"],
    ["no white space at all", "abcdefghij", 5, "abcd…"],
    ["room for the ellipsis alone", "abc", 1, "…"],
  ] as const)("%s", (_name, text, max, expected) => {
    expect(cutText(text, max)).toBe(expected);
  });

  test("a text written without spaces and an emoji of two units are cut between code points", () => {
    const text = ideographs(3).join("").repeat(50);
    expect([...cutText(text, 120)]).toHaveLength(120);
    expect(cutText("\u{1F600}".repeat(9), 5)).toBe(`${"\u{1F600}".repeat(4)}…`);
  });

  test("it never holds more than its room, and is always the beginning of the text", () => {
    const text = "Un résumé de mots courts et de motsbeaucoupplusslongs que les autres ";
    for (let max = 1; max < 90; max += 1) {
      const cut = cutText(text, max);
      expect([...cut].length).toBeLessThanOrEqual(max);
      if (cut !== text) expect(text.startsWith(cut.slice(0, -1))).toBe(true);
    }
  });
});
