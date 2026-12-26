/**
 * Items of random sizes and texts (spec dream-model-work "An item larger
 * than one answer is handed out in parts"): the parts of any item, put
 * together again, are the item, except where a text is shortened at its
 * mark; and no answer of a session passes the limit, counted as it is
 * sent. The seed is fixed.
 */
import { afterEach, describe, expect, test } from "bun:test";
import * as fc from "fast-check";

import { answerBytes, TAKE_ANSWER_MAX_BYTES, takeParts } from "../../src/mcp/dream-executor.ts";
import { dreamSessions, type HandedItem } from "./dream-session-fixture.ts";

const SEED = 20261224;

let q: ReturnType<typeof dreamSessions> | undefined;
afterEach(() => {
  q?.cleanup();
  q = undefined;
});

/** A text of a few characters repeated: plain, escaped once or twice, of two to four bytes. */
const text = (most: number): fc.Arbitrary<string> =>
  fc
    .tuple(
      fc.array(
        fc.constantFrom("a", " ", '"', "\\", "\n", "\t", "\u0001", "é", "\u2028", "€", "\u{1f600}"),
        { minLength: 1, maxLength: 12 },
      ),
      fc.integer({ min: 0, max: most }),
      fc.nat(99_999),
    )
    .map(([unit, count, tail]) => `${unit.join("").repeat(count)}${tail}`);

const turn = fc.record({
  role: fc.constantFrom("user", "assistant"),
  text: fc.oneof(text(20), text(8_000)),
});

const payload = fc.record({
  prompt: text(3_000),
  turns: fc.array(turn, { maxLength: 40 }),
  nested: fc.record({ title: text(10), body: text(6_000), marks: fc.array(text(400)) }),
});

const MARK = /\n\[(\d+) characters are left out here: the text is too long for one session\]\n/;

/** Hold `pieces`, in order, to `whole`: their texts joined are its text, or its two ends and the mark. */
function sameText(pieces: ReadonlyArray<string>, whole: string): void {
  const joined = pieces.join("");
  if (joined === whole) return;
  const mark = MARK.exec(joined);
  if (mark === null) throw new Error("the pieces are not the text, and no mark says so");
  const head = joined.slice(0, mark.index);
  const tail = joined.slice(mark.index + mark[0].length);
  expect(whole.startsWith(head)).toBe(true);
  expect(whole.endsWith(tail)).toBe(true);
  expect(head.length + tail.length + Number(mark[1])).toBe(whole.length);
}

type Fields = Record<string, unknown>;
/** What each of `parts` holds of the field `name`, those without it left out. */
const field = <T>(parts: ReadonlyArray<Fields | undefined>, name: string): T[] =>
  parts.flatMap((p) => (p?.[name] === undefined ? [] : [p[name] as T]));

/** Hold the parts of an item to its payload, field by field. */
function sameItem(parts: ReadonlyArray<Fields>, whole: Fields): void {
  const payloads = field<Fields>(parts, "payload");
  sameText(field(payloads, "prompt"), whole["prompt"] as string);
  const turns = whole["turns"] as Array<{ index: number; role: string; text: string }>;
  const handed = field<Array<{ index: number; role: string; text: string }>>(
    payloads,
    "turns",
  ).flat();
  // The turns keep their order, and each piece of one names its turn.
  expect([...new Set(handed.map((t) => t.index))]).toEqual(turns.map((t) => t.index));
  for (const one of turns) {
    const pieces = handed.filter((t) => t.index === one.index);
    expect(pieces.every((t) => t.role === one.role)).toBe(true);
    sameText(
      pieces.map((t) => t.text),
      one.text,
    );
  }
  const nested = whole["nested"] as { title: string; body: string; marks: string[] };
  const inner = field<Fields>(payloads, "nested");
  sameText(field(inner, "title"), nested.title);
  sameText(field(inner, "body"), nested.body);
  expect(field<string[]>(inner, "marks").flat().join("")).toBe(nested.marks.join(""));
}

const numbered = (p: Fields): Fields => ({
  ...p,
  turns: (p["turns"] as Fields[]).map((t, index) => ({ index, ...t })),
});

describe("an item of any size and text", () => {
  test("its parts hold all of it, each within the limit and none ending inside a character", async () => {
    let several = 0;
    let shortened = 0;
    await fc.assert(
      fc.asyncProperty(payload, async (drawn) => {
        const whole = numbered(drawn);
        const entry = { id: "x", generation: 1, operation: "op", question: "q", payload: whole };
        const parts = takeParts(entry);
        if (parts.length > 1) several += 1;
        if (MARK.test(JSON.stringify(parts).replaceAll("\\n", "\n"))) shortened += 1;
        expect(parts.map((p) => [p["part"], p["parts"]])).toEqual(
          parts.map((_, at) => [at + 1, parts.length]),
        );
        for (const part of parts) {
          expect(answerBytes({ items: [part] })).toBeLessThanOrEqual(TAKE_ANSWER_MAX_BYTES);
          expect(JSON.stringify(part)).not.toMatch(/\\ud[89a-f]/i);
        }
        sameItem(parts, whole);
      }),
      { seed: SEED, numRuns: 150, endOnFailure: true },
    );
    // The seed reaches the cases the property is about.
    expect(several).toBeGreaterThan(50);
    expect(shortened).toBeGreaterThan(5);
  }, 60_000);

  test("a session hands out every item whole or in parts, each answer within the limit", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(payload, { minLength: 1, maxLength: 5 }),
        fc.constantFrom(1, 2, 10),
        async (drawn, batch) => {
          const sessions = (q = dreamSessions());
          try {
            const wholes = new Map<string, Fields>();
            drawn.forEach((p, i) => {
              const whole = numbered(p);
              wholes.set(sessions.produce(`item-${i}`, whole), whole);
            });
            const session = sessions.session({ batch, items: 50 });
            const seen = new Map<string, HandedItem[]>();
            for (;;) {
              // The fixture holds each answer to the limit.
              // oxlint-disable-next-line no-await-in-loop -- one take after the other
              const items = await session.take();
              if (items.length === 0) break;
              for (const item of items) seen.set(item.id, [...(seen.get(item.id) ?? []), item]);
              const last = items.at(-1)!;
              if (last.part === last.parts) {
                // oxlint-disable-next-line no-await-in-loop -- answered before the next take
                expect(new Set(await session.answer(items))).toEqual(new Set(["accepted"]));
              }
            }
            expect([...seen.keys()].toSorted()).toEqual([...wholes.keys()].toSorted());
            for (const [id, parts] of seen) {
              sameItem(parts as unknown as Fields[], wholes.get(id)!);
            }
          } finally {
            q = undefined;
            sessions.cleanup();
          }
        },
      ),
      { seed: SEED, numRuns: 12, endOnFailure: true },
    );
  }, 60_000);
});
