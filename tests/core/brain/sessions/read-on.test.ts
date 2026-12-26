/**
 * Reading a transcript on from a place (change board-observed-work, decision
 * 3): how each tool call ended, one look at a time, a line cut at the end,
 * and a file that was shortened or written anew.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as fc from "fast-check";

import { getAdapter } from "../../../../src/core/brain/sessions/index.ts";
import type { TranscriptPlace } from "../../../../src/core/paths/index.ts";

const claude = getAdapter("claude");
/** The most bytes of one look. */
const LOOK_BYTES = 8 * 1024 * 1024;

let dir: string | undefined;
afterEach(() => {
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});
function file(content: string | Buffer): string {
  dir ??= mkdtempSync(join(tmpdir(), "o2b-read-on-"));
  const path = join(dir, "session.jsonl");
  writeFileSync(path, content);
  return path;
}

const line = (type: string, uuid: string, content: unknown, over: object = {}): string =>
  `${JSON.stringify({ type, uuid, timestamp: "2026-11-02T12:00:00.000Z", message: { content }, ...over })}\n`;

/** One turn of the person whose text is `text`, in a line of exactly `bytes` when given. */
function said(text: string, bytes?: number): string {
  const short = line("user", "u", text);
  if (bytes === undefined) return short;
  return line("user", "u", text + "x".repeat(bytes - Buffer.byteLength(short)));
}

/** One look: the turns by their place and text. */
function look(path: string, place: TranscriptPlace | null) {
  const read = claude.readOn!(path, place);
  if (read.state !== "read") throw new Error(read.state);
  return { ...read, said: read.turns.map(({ offset, turn }) => ({ offset, text: turn.text })) };
}

describe("how a tool call ended", () => {
  test("an answer says whether its call failed, and a turn without one keeps its shape", () => {
    const path = file(
      line("user", "u-1", "fix the port", { origin: { kind: "human" } }) +
        line("assistant", "a-1", [
          { type: "tool_use", id: "x", name: "Edit", input: { file_path: "/r/a" } },
        ]) +
        line("user", "u-2", [{ type: "tool_result", tool_use_id: "x", content: "ok" }]) +
        line("user", "u-3", [
          { type: "tool_result", tool_use_id: "y", is_error: true, content: "no" },
          { type: "tool_result", tool_use_id: "z", is_error: false, content: "ok" },
        ]),
    );
    const read = claude.readOn!(path, null);
    if (read.state !== "read") throw new Error(read.state);
    expect(read.turns.map((t) => t.turn.toolOutcomes)).toEqual([
      undefined,
      undefined,
      [{ id: "x", failed: false }],
      [
        { id: "y", failed: true },
        { id: "z", failed: false },
      ],
    ]);
    expect(Object.keys(read.turns[0]!.turn).toSorted()).toEqual(
      ["role", "text", "timestamp", "turnId", "typed"].toSorted(),
    );
    expect([read.whole, read.complete]).toEqual([true, true]);
    expect(claude.readTurnAt!(path, read.turns[2]!.offset)).toEqual(read.turns[2]!.turn);
    expect(claude.readTurnAt!(path, read.turns[2]!.offset + 1)).toBeNull();
  });
});

describe("reading on", () => {
  test("a line cut at the end is left for the next look, which gives it once", () => {
    const [one, two, three] = [said("one"), said("two"), said("three")];
    const path = file(one + two.slice(0, 20));
    const first = look(path, null);
    expect([first.said, first.whole]).toEqual([[{ offset: 0, text: "one" }], false]);
    appendFileSync(path, `${two.slice(20, -1)}\r\n${three}`);
    const second = look(path, first.place);
    expect(second.said).toEqual([
      { offset: one.length, text: "two" },
      { offset: one.length + two.length + 1, text: "three" },
    ]);
    expect(second.whole).toBe(true);
    expect(look(path, second.place).said).toEqual([]);
  });

  test("a file shortened, written anew, or gone is noticed", () => {
    const [one, two, more] = [said("one"), said("two"), said("more")];
    const path = file(one + two);
    const { place } = look(path, null);
    const state = (content: string): string => {
      writeFileSync(path, content);
      return claude.readOn!(path, place).state;
    };
    expect(state(one)).toBe("rewritten");
    expect(state(one + said("TWO") + more)).toBe("rewritten");
    expect(state(one + two + more)).toBe("read");
    rmSync(path);
    expect(claude.readOn!(path, place).state).toBe("gone");
    mkdirSync(path);
    expect(claude.readOn!(path, place).state).toBe("gone");
  });

  test("one look reads at most its limit: a large file takes several, a first look its last part", () => {
    const row = said("r", 64 * 1024);
    const inLook = LOOK_BYTES / Buffer.byteLength(row);
    const path = file(said("begin"));
    let at = look(path, null).place;
    appendFileSync(path, row.repeat(inLook * 2 + 3));
    const looks: number[] = [];
    for (let whole = false; !whole;) {
      const read = look(path, at);
      looks.push(read.said.length);
      ({ place: at, whole } = read);
    }
    expect(looks).toEqual([inLook, inLook, 3]);
    const late = look(path, null);
    expect([late.complete, late.whole, late.said.length]).toEqual([false, true, inLook - 1]);
  });

  test("a line longer than one look is passed over, and the lines behind it are read", () => {
    const one = said("one");
    const path = file(one);
    let { place } = look(path, null);
    appendFileSync(path, said("long", LOOK_BYTES + 10) + said("two"));
    const first = look(path, place);
    expect([first.said, first.whole, first.complete]).toEqual([[], false, false]);
    place = first.place;
    const second = look(path, place);
    expect(second.said.map((l) => l.text)).toEqual(["two"]);
    expect(second.complete).toBe(true);
    expect(claude.readTurnAt!(path, one.length)).toBeNull();
  });

  test("however a file grows, every turn is given once, whole and at its place", async () => {
    let cuts = 0;
    await fc.assert(
      fc.property(
        fc.array(fc.string({ unit: "grapheme", minLength: 1, maxLength: 12 }), { maxLength: 8 }),
        fc.array(fc.nat(900), { maxLength: 6 }),
        (texts, at) => {
          const bytes = Buffer.from(texts.map((text) => said(text)).join(""), "utf8");
          const steps = [...at.map((n) => Math.min(n, bytes.length)), bytes.length].toSorted(
            (a, b) => a - b,
          );
          const path = file("");
          let place: TranscriptPlace | null = null;
          const got: Array<{ offset: number; text: string | undefined }> = [];
          for (const end of steps) {
            writeFileSync(path, bytes.subarray(0, end));
            const read = look(path, place);
            if (!read.whole) cuts += 1;
            got.push(...read.said);
            place = read.place;
          }
          expect(got.map((l) => l.text)).toEqual(texts);
          for (const { offset, text } of got) {
            expect(claude.readTurnAt!(path, offset)?.text).toBe(text!);
          }
        },
      ),
      { seed: 20261102, numRuns: 300 },
    );
    expect(cuts).toBeGreaterThanOrEqual(10);
  });
});
