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
import { withPrivateWithheld } from "../../../src/core/store/caller-reach.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { appendForeignItem } from "./fixtures/foreign-item.ts";

const DEVICE = "dev-a";
let store: TestStore;

beforeEach(() => {
  store = makeTestStore("osb-pulse-read-");
});
afterEach(() => store.cleanup());

const agent = (group: string | null, name = "agent-1"): PulseCaller => ({
  group,
  agent: name,
  session: null,
  authority: "agent",
});
const owner: PulseCaller = { group: null, agent: "agent-1", session: null, authority: "human" };

function write(
  input: PulseWriteInput,
  caller: PulseCaller,
): Extract<PulseWriteAnswer, { status: "ok" }> {
  const answer = withDeviceId(DEVICE, () => pulseWrite({ caller }, input));
  if (answer.status !== "ok") throw new Error(JSON.stringify(answer));
  return answer;
}

function read(caller: PulseCaller, input: Parameters<typeof pulseRead>[1]): PulseReadAnswer {
  return withDeviceId(DEVICE, () => pulseRead({ caller }, input));
}

type Groups = {
  groups: Array<{ project: string; items: Array<{ number: string }> }>;
  scope: string;
};

function seed(): { alpha: string; beta: string } {
  write({ lines: { now: "alpha work" } }, agent("alpha"));
  const alpha = write(
    { changes: [{ action: "raise", kind: "question", summary: "alpha q", waiting: "blocked" }] },
    agent("alpha"),
  ).results[0]!.number!;
  const beta = write(
    { changes: [{ action: "raise", kind: "notice", summary: "beta n" }] },
    agent("beta"),
  ).results[0]!.number!;
  return { alpha, beta };
}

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

  test("replies name their project", () => {
    const { alpha } = seed();
    write({ changes: [{ action: "answer", number: alpha, text: "use B" }] }, owner);
    const all = read(agent("beta"), { scope: "all" }) as PulseReadAnswer & {
      replies: Array<{ number: string; project: string; answer: string }>;
    };
    expect(all.replies).toEqual([
      expect.objectContaining({ number: alpha, project: "alpha", answer: "use B" }),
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
    // dev-b claimed slot 1 offline and lost it.
    const b = openStore({ root: store.root, device: "dev-b" });
    appendForeignItem(b, { project: "gamma", summary: "from dev-b", details: "more" });
    const answer = read(agent("alpha"), { numbers: [alpha, "1@dev-b", "40"] });
    expect(answer.status).toBe("ok");
    const { items, unknown } = answer as unknown as {
      items: Array<Record<string, unknown>>;
      unknown: string[];
    };
    expect(unknown).toEqual(["40"]);
    const first = items.find((i) => i["number"] === alpha)!;
    expect(first).toMatchObject({
      project: "alpha",
      kind: "question",
      state: "open",
      round: 2,
      archived: false,
      former_numbers: [],
      displaced: false,
      answers: [
        { round: 1, text: "use B", authority: "human" },
        { round: 1, text: "done with B", authority: "agent" },
      ],
    });
    const displaced = items.find((i) => i["number"] === "1@dev-b")!;
    expect(displaced).toMatchObject({
      project: "gamma",
      displaced: true,
      details: "more",
      device: "dev-b",
    });
    for (const key of [
      "number",
      "former_numbers",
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

  test("a plain number lists the holder and the item displaced from it", () => {
    const { alpha } = seed();
    expect(alpha).toBe("1");
    const b = openStore({ root: store.root, device: "dev-b" });
    appendForeignItem(b, { project: "gamma", summary: "from dev-b" });
    const answer = read(agent("alpha"), { numbers: ["1"] }) as unknown as {
      items: Array<{ number: string; project: string }>;
    };
    expect(answer.items.map((i) => [i.number, i.project])).toEqual([
      ["1", "alpha"],
      ["1@dev-b", "gamma"],
    ]);
  });

  test("an archived item reads by its number", () => {
    const n = write(
      { changes: [{ action: "raise", kind: "notice", summary: "s" }] },
      agent("alpha"),
    ).results[0]!.number!;
    write({ changes: [{ action: "close", number: n, checkpoint: "r" }] }, agent("alpha"));
    write({ changes: [{ action: "checkpoint", label: "r" }] }, agent("alpha"));
    const answer = read(agent("alpha"), { numbers: [n] }) as unknown as {
      items: Array<Record<string, unknown>>;
    };
    expect(answer.items[0]).toMatchObject({
      number: n,
      state: "done",
      archived: true,
      checkpoint: "r",
    });
  });

  test("a malformed number refuses the read naming numbers with its index", () => {
    seed();
    expect(read(agent("alpha"), { numbers: ["1", "01"] })).toMatchObject({
      status: "refused",
      reason: "invalid",
      refusals: [{ index: 1, number: "01", reason: "invalid", field: "numbers" }],
    });
  });
});

describe("below local reach", () => {
  test("every group reads as for a local caller, and a write lands in the server's group with the token's agent", () => {
    seed();
    const remote: PulseCaller = {
      group: "alpha",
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
          { changes: [{ action: "raise", kind: "notice", summary: "from afar" }] },
        ),
      ),
    );
    expect(answer.status).toBe("ok");
    const last = readStreamRecords(store.root, "shared", { stream: PULSE_STREAM }).records.at(-1)!;
    expect(last.agent).toBe("remote-agent");
    expect(last.body).toMatchObject({ project: "alpha", session: null, summary: "from afar" });
  });
});
