/**
 * The shipped FORMAT.md documents the board stream (task-board, design D1,
 * D2, D14, L1): the stream and its per-device layout, every board record
 * kind, where board records lie and who folds them, and every board setting
 * with its default. The rest of FORMAT.md: `format-doc.test.ts`.
 */
import { describe, expect, test } from "bun:test";

import { BOARD_RECORD_KINDS, BOARD_STREAM } from "../../../src/core/board/constants.ts";
import { BOARD_SETTINGS } from "../../../src/core/paths/index.ts";
import { STORE_STREAMS } from "../../../src/core/store-engine/index.ts";
import { shippedFormatDoc } from "../../../src/core/store/format-doc.ts";

const doc = shippedFormatDoc();

/** A definition bullet for `name`: `- \`<name>\`:` at the start of a line, the name matched literally. */
const bullet = (name: string): RegExp =>
  new RegExp(`^- \`${name.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&")}\`:`, "m");

/** The board's own section of FORMAT.md, from its heading to the next one of its level. */
function boardSection(): string {
  const start = doc.indexOf("\n## Board\n");
  expect(start).toBeGreaterThanOrEqual(0);
  const end = doc.indexOf("\n## ", start + 1);
  return doc.slice(start, end < 0 ? undefined : end);
}

describe("FORMAT.md for the board stream (task-board, design D1, D2, D14, L1)", () => {
  test("the board stream is a store stream, laid out per device and documented", () => {
    expect(STORE_STREAMS as ReadonlyArray<string>).toContain(BOARD_STREAM);
    expect(doc).toMatch(bullet(BOARD_STREAM));
    expect(doc).toContain(`${BOARD_STREAM}/<device>/<YYYY-MM>.jsonl`);
  });

  test.each([...BOARD_RECORD_KINDS])("documents the board record kind %s", (kind) => {
    expect(boardSection()).toMatch(bullet(kind));
  });

  test("every board record lies in private, and a reader folds only its own device's shards", () => {
    const text = boardSection();
    expect(text).toContain("Every `board` record lies in the `private` partition");
    expect(text).toContain("A reader folds only the `board` shards of its own device");
    expect(text).toContain("a reader that does not know it leaves it alone");
  });

  test.each(BOARD_SETTINGS.map((s) => ({ key: s.key, fallback: String(s.default) })))(
    "documents the board setting $key with its default",
    ({ key, fallback }) => {
      const line = doc.split("\n").find((l) => bullet(key).test(l));
      expect(line).toBeDefined();
      expect(line!).toContain(`Default ${/^[a-z]/.test(fallback) ? `\`${fallback}\`` : fallback}.`);
    },
  );
});
