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

/**
 * The sentence for the ear a test gives a change of an item when it is not
 * its subject: a plain sentence with no digit, address or token, so the
 * rule for the ear accepts it. No board refuses a text for its language
 * (change pulse-writing-language); this one is not English only so that
 * the samples are not all English.
 */
export const SPOKEN_TEXT = "Cet élément a changé pour le test.";

/**
 * The sentence for the ear a test gives a write of the work lines when it
 * is not its subject; a plain sentence too, not in English either.
 */
export const LINES_SPOKEN_TEXT = "Les lignes de travail ont changé pour le test.";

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
 * none, and {@link LINES_CHANGE_TEXT} on `lines` that name none; and with
 * the sentence for the ear every such write carries ({@link SPOKEN_TEXT},
 * {@link LINES_SPOKEN_TEXT}) where it names none.
 */
export function withChangeText(input: PulseWriteInput): PulseWriteInput {
  const { lines } = input;
  const withLines =
    lines === undefined
      ? input
      : {
          ...input,
          lines: {
            ...lines,
            ...(lines.change_text === undefined ? { change_text: LINES_CHANGE_TEXT } : {}),
            ...(lines.spoken_text === undefined ? { spoken_text: LINES_SPOKEN_TEXT } : {}),
          },
        };
  if (input.changes === undefined) return withLines;
  return {
    ...withLines,
    changes: input.changes.map((change) =>
      ITEM_ACTIONS.has(change.action)
        ? {
            ...change,
            ...(change["change_text"] === undefined ? { change_text: CHANGE_TEXT } : {}),
            ...(change["spoken_text"] === undefined ? { spoken_text: SPOKEN_TEXT } : {}),
          }
        : change,
    ),
  };
}

/** `input` with only the sentence for the ear added where it names none: a test of the change text itself. */
export function withSpokenText(input: PulseWriteInput): PulseWriteInput {
  return {
    ...input,
    ...(input.lines === undefined || input.lines.spoken_text !== undefined
      ? {}
      : { lines: { ...input.lines, spoken_text: LINES_SPOKEN_TEXT } }),
    ...(input.changes === undefined
      ? {}
      : {
          changes: input.changes.map((change) =>
            ITEM_ACTIONS.has(change.action) && change["spoken_text"] === undefined
              ? { ...change, spoken_text: SPOKEN_TEXT }
              : change,
          ),
        }),
  };
}
