/**
 * Test helper: the change text an agent writes with every change of an
 * item (design D15). A test whose subject is not the change text gives
 * each change of an item this plain sentence through {@link withChangeText};
 * a change that names its own `change_text` keeps it.
 */
import type { PulseWriteInput } from "../../../../src/core/pulse/handler.ts";

/** The sentence a test gives a change of an item when the text is not its subject. */
export const CHANGE_TEXT = "The item changed for this test.";

/** The actions of a write that change an item, and so carry a change text. */
const ITEM_ACTIONS: ReadonlySet<string> = new Set([
  "raise",
  "edit",
  "close",
  "withdraw",
  "reopen",
  "answer",
]);

/** `input` with {@link CHANGE_TEXT} on every change of an item that names none. */
export function withChangeText(input: PulseWriteInput): PulseWriteInput {
  if (input.changes === undefined) return input;
  return {
    ...input,
    changes: input.changes.map((change) =>
      ITEM_ACTIONS.has(change.action) && change["change_text"] === undefined
        ? { ...change, change_text: CHANGE_TEXT }
        : change,
    ),
  };
}
