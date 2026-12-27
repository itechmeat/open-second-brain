/**
 * `SessionTurn.inserted` (change task-board, WP8, lead ruling on design
 * D7.1): a user-role line whose text the host or a model wrote, not the
 * person. The Claude adapter marks the lines its format flags (`isMeta`:
 * a slash command's expansion, a skill's body; `isCompactSummary`: the
 * summary of a compaction) and those whose `origin.kind` is not the
 * person's, and marks a line of the person's `typed`; the Codex adapter
 * marks what the repository's hooks already treat as synthetic: the two
 * envelopes (`<environment_context>`, `<user_instructions>`) and the context
 * of a goal. The Hermes, opencode and Grok formats carry no such mark, so their turns never carry the key. An ordinary turn carries
 * no key at all, so its shape is the one it had before the mark.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { claudeAdapter } from "../../../../src/core/brain/sessions/claude.ts";
import { codexAdapter } from "../../../../src/core/brain/sessions/codex.ts";
import { grokAdapter } from "../../../../src/core/brain/sessions/grok.ts";
import { hermesAdapter } from "../../../../src/core/brain/sessions/hermes.ts";
import { minedWords } from "../../../../src/core/brain/sessions/index.ts";
import { opencodeAdapter } from "../../../../src/core/brain/sessions/opencode.ts";
import type { SessionAdapter } from "../../../../src/core/brain/sessions/types.ts";
import type { SessionTurn } from "../../../../src/core/paths/index.ts";

let dir: string | undefined;
afterEach(() => {
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

function file(name: string, lines: ReadonlyArray<unknown>): string {
  dir ??= mkdtempSync(join(tmpdir(), "o2b-inserted-turn-"));
  const path = join(dir, name);
  writeFileSync(path, lines.map((line) => JSON.stringify(line)).join("\n") + "\n", "utf8");
  return path;
}

async function collect(adapter: SessionAdapter, path: string): Promise<SessionTurn[]> {
  const out: SessionTurn[] = [];
  for await (const turn of adapter.iterate(path)) out.push(turn);
  return out;
}

const claudeLine = (i: number, over: Record<string, unknown>): Record<string, unknown> => ({
  parentUuid: i === 0 ? null : `u-${i - 1}`,
  sessionId: "s-inserted",
  entrypoint: "cli",
  uuid: `u-${i}`,
  timestamp: "2026-11-02T12:00:00.000Z",
  ...over,
});

describe("the Claude adapter marks the user lines the host or a model wrote", () => {
  test("isMeta and isCompactSummary lines carry inserted; a typed line and an assistant line do not", async () => {
    const path = file("claude.jsonl", [
      claudeLine(0, { type: "user", message: { role: "user", content: "Typed by the person." } }),
      claudeLine(1, {
        type: "user",
        isMeta: true,
        message: { role: "user", content: "A command's expansion." },
      }),
      claudeLine(2, {
        type: "user",
        isMeta: true,
        message: { role: "user", content: [{ type: "text", text: "A skill's body." }] },
      }),
      claudeLine(3, {
        type: "user",
        isCompactSummary: true,
        message: { role: "user", content: "The summary of a compaction." },
      }),
      claudeLine(4, {
        type: "assistant",
        message: { role: "assistant", content: [{ type: "text", text: "An answer." }] },
      }),
      claudeLine(5, {
        type: "user",
        isMeta: false,
        isCompactSummary: false,
        message: { role: "user", content: "Typed again." },
      }),
    ]);
    const turns = await collect(claudeAdapter, path);
    expect(turns.map((t) => [t.role, t.text, t.inserted])).toEqual([
      ["user", "Typed by the person.", undefined],
      ["user", "A command's expansion.", true],
      ["user", "A skill's body.", true],
      ["user", "The summary of a compaction.", true],
      ["assistant", "An answer.", undefined],
      ["user", "Typed again.", undefined],
    ]);
    // An ordinary turn has no key at all: its shape is the one it had before the mark.
    expect(Object.keys(turns[0]!).toSorted()).toEqual(["role", "text", "timestamp", "turnId"]);
    expect(Object.keys(turns[5]!).toSorted()).toEqual(["role", "text", "timestamp", "turnId"]);
  });

  test("origin.kind tells the person's lines from those of the host and of other agents", async () => {
    const line = (i: number, over: Record<string, unknown>): Record<string, unknown> =>
      claudeLine(i, { type: "user", message: { role: "user", content: `Line ${i}.` }, ...over });
    const path = file("origin.jsonl", [
      line(0, { origin: { kind: "human" } }),
      line(1, { origin: { kind: "task-notification" } }),
      line(2, { origin: { kind: "peer" } }),
      line(3, { origin: { kind: "a kind of a later version" } }),
      line(4, {}),
      line(5, { origin: null }),
      line(6, { origin: {} }),
      line(7, { origin: { kind: "human" }, isMeta: true }),
    ]);
    const turns = await collect(claudeAdapter, path);
    expect(turns.map((t) => [t.typed, t.inserted])).toEqual([
      [true, undefined],
      [undefined, true],
      [undefined, true],
      [undefined, true],
      [undefined, undefined],
      [undefined, undefined],
      [undefined, undefined],
      [undefined, true],
    ]);
    expect(Object.keys(turns[4]!).toSorted()).toEqual(["role", "text", "timestamp", "turnId"]);
  });

  test("absence check: the repository's Claude fixture has no inserted line", async () => {
    const turns = await collect(
      claudeAdapter,
      resolve("tests/fixtures/sessions/claude-minimal.jsonl"),
    );
    expect(turns.length).toBeGreaterThan(0);
    expect(turns.filter((t) => "inserted" in t)).toEqual([]);
  });
});

const codexLine = (role: string, text: string): Record<string, unknown> => ({
  timestamp: "2026-11-02T12:00:00.000Z",
  type: "response_item",
  payload: {
    type: "message",
    role,
    content: [{ type: role === "assistant" ? "output_text" : "input_text", text }],
  },
});

describe("the Codex adapter marks the envelopes the host prepends", () => {
  test("environment_context and user_instructions messages carry inserted; a typed one does not", async () => {
    const path = file("codex.jsonl", [
      {
        timestamp: "2026-11-02T12:00:00.000Z",
        type: "session_meta",
        payload: { originator: "codex_exec", cli_version: "0.129.0" },
      },
      codexLine("user", "<environment_context>\n  <cwd>/tmp</cwd>\n</environment_context>"),
      codexLine("user", "<user_instructions>\nKeep the changelog current.\n</user_instructions>"),
      codexLine("user", "Typed by the person."),
      codexLine("assistant", "<environment_context> quoted by the agent"),
    ]);
    const turns = await collect(codexAdapter, path);
    expect(turns.map((t) => [t.role, t.inserted])).toEqual([
      ["user", true],
      ["user", true],
      ["user", undefined],
      ["assistant", undefined],
    ]);
    expect(Object.keys(turns[2]!).toSorted()).toEqual(["role", "text", "timestamp", "turnId"]);
  });

  test("the context of a goal carries inserted and nothing of it is mined; a text that names its tag stays the person's", async () => {
    const goal =
      '<codex_internal_context source="goal">\nContinue toward the goal.\n</codex_internal_context>';
    const path = file("codex-goal.jsonl", [
      codexLine("user", goal),
      codexLine("user", "<goal_context>\nContinue toward the goal.\n</goal_context>"),
      codexLine("user", `${goal}\nWhy does this start a turn?`),
      codexLine("assistant", goal),
    ]);
    const turns = await collect(codexAdapter, path);
    expect(turns.map((t) => [t.role, t.inserted])).toEqual([
      ["user", true],
      ["user", true],
      ["user", undefined],
      ["assistant", undefined],
    ]);
    expect(turns.slice(0, 3).map(minedWords)).toEqual([null, null, turns[2]!.text!]);
  });
});

describe("absence check: formats with no mark leave every turn unmarked", () => {
  for (const [adapter, fixture] of [
    [codexAdapter, "codex-minimal.jsonl"],
    [hermesAdapter, "hermes-minimal.jsonl"],
    [opencodeAdapter, "opencode-minimal.jsonl"],
    [grokAdapter, "grok-minimal.jsonl"],
  ] as const) {
    test(`absence check: ${adapter.id}: no turn of the repository's fixture carries inserted`, async () => {
      const turns = await collect(adapter, resolve(`tests/fixtures/sessions/${fixture}`));
      expect(turns.length).toBeGreaterThan(0);
      expect(turns.filter((t) => "inserted" in t)).toEqual([]);
    });
  }
});
