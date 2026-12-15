/**
 * The composed-tag refusal (cut-remaining-cycles group 2): the rule
 * text, the typed error and the requiring validator, over the shared
 * tag rule in `./tags.ts`. Lives in this declared kernel directory so
 * the paths host-memory facts may import it through the door;
 * `brain/tag-syntax.ts` imports it downward and keeps its exports.
 */

import { isObsidianTagValue } from "./tags.ts";

/**
 * The rule text every refusal carries, hoisted once: a tag value starts
 * with a letter or underscore and continues with letters, numbers,
 * dashes, underscores, or slashes - never only digits, never a leading
 * slash, never a space or other special.
 */
export const TAG_VALUE_RULE_TEXT =
  "must start with a letter or underscore and contain only letters, numbers, dashes, underscores, or slashes (never only digits)";

/** Typed refusal for a composed tag value that fails the shared rule. */
export class TagSyntaxError extends Error {
  readonly field: string;
  readonly token: unknown;

  constructor(field: string, token: unknown, message: string) {
    super(`${field}: ${message}`);
    this.name = "TagSyntaxError";
    this.field = field;
    this.token = token;
  }
}

/**
 * Return `value` when it satisfies the shared tag rule; otherwise throw
 * {@link TagSyntaxError} naming `field`. Composers call this on every
 * segment they interpolate into a tag.
 */
export function requireObsidianTagValue(value: string, field: string): string {
  if (!isObsidianTagValue(value)) {
    throw new TagSyntaxError(field, value, TAG_VALUE_RULE_TEXT);
  }
  return value;
}
