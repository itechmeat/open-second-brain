import { PULSE_QUOTES } from "../../helpers/pulse-quotes.ts";
import { PULSE_SETTINGS } from "../../helpers/pulse-settings.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
/** Fault injection at the append boundary must report the committed prefix. */
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";

import { foldPulse, readPulseRecords } from "../../../src/core/pulse/fold.ts";
import {
  writeBoard,
  type PulseCaller,
  type PulseWriteInput,
} from "../../../src/core/pulse/handler.ts";
import { readPulseSnapshot } from "../../../src/core/pulse/snapshot.ts";
import { PULSE_VIEW_OPERATIONS } from "../../../src/core/maintenance/pulse-operations.ts";
import { listenPulseWake, type PulseWakeChannel } from "../../../src/core/pages/pulse/web-wake.ts";
import * as writer from "../../../src/core/store/store-write.ts";
import { boardStore, type BoardStore } from "./fixtures/board-store.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { repoProject } from "./fixtures/project.ts";
import { until } from "./fixtures/watch.ts";

let board: BoardStore;
let channel: PulseWakeChannel | null = null;
const caller: PulseCaller = {
  project: repoProject("alpha"),
  agent: "agent",
  session: "partial",
  authority: "agent",
};
const write = (input: PulseWriteInput) =>
  writeBoard(
    {
      caller,
      view: PULSE_VIEW_OPERATIONS,
      settings: PULSE_SETTINGS,
      configPath: defaultConfigPath(),
    },
    withChangeText(input),
    board.handle,
  ).answer;
const records = () => readPulseRecords(board.handle).records;
const items = () => [...foldPulse(records(), { now: Date.now() }).items.values()];
const storeWrite = writer.storeWrite;
let restore: (() => void) | undefined;
beforeEach(() => {
  board = boardStore("o2b-pulse-partial-");
});
afterEach(() => {
  restore?.();
  restore = undefined;
  channel?.close();
  channel = null;
  board.cleanup();
});
function failAppend(at: number): void {
  let call = 0;
  const double = spyOn(writer, "storeWrite").mockImplementation((...args) => {
    if (++call === at) throw new Error("test append failed");
    return storeWrite(...args);
  });
  restore = () => double.mockRestore();
}
const name = (text: string) => ({
  action: "name",
  name: text,
  quote: `Call this project ${text}.`,
});

function setup() {
  write({
    changes: ["A", "B", "C"].map((summary) => ({ action: "raise", kind: "notice", summary })),
  });
  return Object.fromEntries(items().map((i) => [i.fields.summary, i]));
}

test.each([2, 3])(
  "append %i failing returns recorded and retry results, refreshes and wakes",
  async (failure) => {
    const { A, B, C } = setup();
    const before = records().length;
    let wakes = 0;
    channel = listenPulseWake(board.handle.deviceStateDir, () => {
      wakes++;
    });
    expect(channel).not.toBeNull();
    const changes =
      failure === 2
        ? [
            { action: "edit", item: A!.id, summary: "Edited A" },
            { action: "answer", item: B!.id, text: "Owner chose B" },
            { action: "close", item: B!.id },
            { action: "edit", item: C!.id, summary: "Edited C" },
          ]
        : [
            { action: "answer", item: A!.id, text: "Owner chose A" },
            { action: "close", item: A!.id },
            { action: "answer", item: B!.id, text: "Owner chose B" },
            { action: "close", item: B!.id },
          ];
    failAppend(failure);
    const answer = write({ changes });
    expect(answer.status).toBe("ok");
    if (answer.status !== "ok") throw new Error(JSON.stringify(answer));
    const committed = failure === 2 ? 2 : 3;
    expect(answer.results.map((r) => [r.index, r.action, r.outcome])).toEqual(
      changes.map((c, index) => [index, c.action, index < committed ? "recorded" : "not-recorded"]),
    );
    const retry = failure === 2 ? "2, 3" : "3";
    expect(answer).toHaveProperty(
      "partial_write",
      `The batch was written in part; send changes at indexes ${retry} again.`,
    );
    expect(records().length - before).toBe(committed);
    const held = items();
    expect(held.find((i) => i.id === A!.id)).toMatchObject(
      failure === 2 ? { fields: { summary: "Edited A" }, state: "open" } : { state: "done" },
    );
    expect(held.find((i) => i.id === B!.id)).toMatchObject({
      state: "answered",
      answers: [{ text: "Owner chose B" }],
    });
    expect(held.find((i) => i.id === C!.id)?.fields.summary).toBe("C");
    const snapshot = readPulseSnapshot(board.handle)!;
    const shown = snapshot.groups.flatMap((g) => g.items);
    expect(shown.find((i) => i.id === A!.id)).toMatchObject(
      failure === 2 ? { summary: "Edited A", state: "open" } : { state: "done" },
    );
    expect(shown.find((i) => i.id === B!.id)).toMatchObject({
      state: "answered",
      answers: [{ text: "Owner chose B" }],
    });
    expect(await until(() => wakes > 0)).toBe(true);
  },
);

test("a failed single append writes nothing and throws the append failure", () => {
  const { A } = setup();
  const before = records();
  const snapshot = readPulseSnapshot(board.handle);
  failAppend(1);
  expect(() => write({ changes: [{ action: "edit", item: A!.id, summary: "Edited A" }] })).toThrow(
    "test append failed",
  );
  expect(records()).toEqual(before);
  expect(readPulseSnapshot(board.handle)).toEqual(snapshot);
});

test("a no-op beside the committed prefix keeps its outcome while a speculative no-op is retried", () => {
  const { A, C } = setup();
  failAppend(2);
  const answer = write({
    lines: { now: "Reviewing the changes" },
    changes: [
      { action: "answer", item: A!.id, text: "Owner chose A" },
      { action: "edit", item: A!.id, summary: "A" },
      { action: "close", item: A!.id },
      { action: "edit", item: C!.id, summary: "Edited C" },
      { action: "edit", item: C!.id, summary: "Edited C" },
    ],
  });
  expect(answer.status).toBe("ok");
  if (answer.status !== "ok") throw new Error(JSON.stringify(answer));
  expect(answer.lines).toBe("recorded");
  expect(answer.results.map((r) => r.outcome)).toEqual([
    "recorded",
    "already_recorded",
    "not-recorded",
    "not-recorded",
    "not-recorded",
  ]);
  expect(answer).toHaveProperty(
    "partial_write",
    "The batch was written in part; send changes at indexes 2, 3, 4 again.",
  );
});

test("names deferred until after a failed board append are retried, including their staged no-ops", () => {
  const { A } = setup();
  board.nameProject("alpha", "Original Name");
  failAppend(2);
  const answer = writeBoard(
    {
      view: PULSE_VIEW_OPERATIONS,
      quotes: PULSE_QUOTES,
      settings: PULSE_SETTINGS,
      caller: {
        ...caller,
        transcript: {
          adapter: "claude-code",
          turns: [
            {
              index: 0,
              role: "user",
              text: "Call this project Original Name. Call this project Alpha Project.",
            },
          ],
        },
      },
      configPath: defaultConfigPath(),
    },
    withChangeText({
      changes: [
        name("Original Name"),
        name("Alpha Project"),
        name("Alpha Project"),
        { action: "answer", item: A!.id, text: "Owner chose A" },
        { action: "close", item: A!.id },
      ],
    }),
    board.handle,
  ).answer;
  expect(answer.status).toBe("ok");
  if (answer.status !== "ok") throw new Error(JSON.stringify(answer));
  expect(answer.results.map((r) => r.outcome)).toEqual([
    "already_recorded",
    "not-recorded",
    "not-recorded",
    "recorded",
    "not-recorded",
  ]);
  expect(answer.project_name).toBe("Original Name");
  expect(answer).toHaveProperty(
    "partial_write",
    "The batch was written in part; send changes at indexes 1, 2, 4 again.",
  );
});

test("a batch whose second append fails with a replacement in each append commits the first whole and leaves the second whole for retry", () => {
  const { A, B, C } = setup();
  const before = records().length;
  failAppend(2);
  const answer = write({
    changes: [
      { action: "raise", kind: "notice", summary: "Successor of A", replaces: [A!.number] },
      { action: "answer", item: B!.id, text: "Owner chose B" },
      { action: "close", item: B!.id },
      { action: "raise", kind: "notice", summary: "Successor of C", replaces: [C!.number] },
    ],
  });
  expect(answer.status).toBe("ok");
  if (answer.status !== "ok") throw new Error(JSON.stringify(answer));
  expect(answer.results.map((r) => [r.index, r.action, r.outcome])).toEqual([
    [0, "raise", "recorded"],
    [1, "answer", "recorded"],
    [2, "close", "not-recorded"],
    [3, "raise", "not-recorded"],
  ]);
  expect(answer.hint).toBeUndefined();
  expect(answer).toHaveProperty(
    "partial_write",
    "The batch was written in part; send changes at indexes 2, 3 again.",
  );
  // First append wrote exactly 2 records: Successor of A (one record) and Answer of B.
  expect(records().length - before).toBe(2);
  const held = items();
  const succA = held.find((i) => i.fields.summary === "Successor of A")!;
  expect(held.find((i) => i.id === A!.id)).toMatchObject({
    state: "withdrawn",
    replacedBy: succA.id,
  });
  expect(succA.replaces.map((r) => r.item)).toEqual([A!.id]);
  expect(held.find((i) => i.id === B!.id)?.state).toBe("answered");
  expect(held.find((i) => i.id === C!.id)?.state).toBe("open");
  expect(held.find((i) => i.fields.summary === "Successor of C")).toBeUndefined();
  // Retrying the two unwritten changes succeeds cleanly.
  restore?.();
  restore = undefined;
  const retry = write({
    changes: [
      { action: "close", item: B!.id },
      { action: "raise", kind: "notice", summary: "Successor of C", replaces: [C!.number] },
    ],
  });
  expect(retry.status).toBe("ok");
  const after = items();
  const succC = after.find((i) => i.fields.summary === "Successor of C")!;
  expect(after.find((i) => i.id === B!.id)?.state).toBe("done");
  expect(after.find((i) => i.id === C!.id)).toMatchObject({
    state: "withdrawn",
    replacedBy: succC.id,
  });
});
