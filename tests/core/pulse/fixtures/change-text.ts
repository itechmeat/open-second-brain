/**
 * Test helper: the change text an agent writes with every change of an
 * item (design D15) and with every write that changes the session's work
 * lines (change pulse-spoken-text). A test whose subject is not the change
 * text gives each through {@link withChangeText}; a change or a `lines`
 * that names its own `change_text` keeps it.
 */
import type { PulseWriteInput } from "../../../../src/core/pulse/handler.ts";

/** The sentence a test gives a change of an item when the text is not its subject. */
export const CHANGE_TEXT = "The item changed for this test.";

/** The sentence a test gives a write of the work lines when the text is not its subject. */
export const LINES_CHANGE_TEXT = "The work lines changed for this test.";

/** The actions of a write that change an item, and so carry a change text. */
const ITEM_ACTIONS: ReadonlySet<string> = new Set([
  "raise",
  "edit",
  "close",
  "withdraw",
  "reopen",
  "answer",
]);

/**
 * `input` with {@link CHANGE_TEXT} on every change of an item that names
 * none, and {@link LINES_CHANGE_TEXT} on `lines` that name none.
 */
export function withChangeText(input: PulseWriteInput): PulseWriteInput {
  const { lines } = input;
  const withLines =
    lines === undefined || lines.change_text !== undefined
      ? input
      : { ...input, lines: { ...lines, change_text: LINES_CHANGE_TEXT } };
  if (input.changes === undefined) return withLines;
  return {
    ...withLines,
    changes: input.changes.map((change) =>
      ITEM_ACTIONS.has(change.action) && change["change_text"] === undefined
        ? { ...change, change_text: CHANGE_TEXT }
        : change,
    ),
  };
}
