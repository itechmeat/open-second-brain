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
import { appendRecord } from "../../../src/core/store/appender.ts";
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { appendForeignItem, appendHeldItem } from "./fixtures/foreign-item.ts";
import { repoProject } from "./fixtures/project.ts";
import { withChangeText } from "./fixtures/change-text.ts";

const DEVICE = "dev-a";
let store: TestStore;

beforeEach(() => {
  store = makeTestStore("osb-pulse-read-");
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
  const answer = withDeviceId(DEVICE, () => pulseWrite({ caller }, withChangeText(input)));
  if (answer.status !== "ok") throw new Error(JSON.stringify(answer));
  return answer;
}

function read(caller: PulseCaller, input: Parameters<typeof pulseRead>[1]): PulseReadAnswer {
  return withDeviceId(DEVICE, () => pulseRead({ caller }, input));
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

describe("scope", () => {
  test("the caller's group by default, every group with scope all and with no group", () => {
    seed();
    const mine = read(agent("alpha"), {}) as PulseReadAnswer & Groups;
    expect(mine).toMatchObject({ status: "ok", language: "en", group: "alpha", scope: "project" });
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
      { changes: [{ action: "raise", kind: "notice", summary: "s" }] },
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
          { caller: remote },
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
