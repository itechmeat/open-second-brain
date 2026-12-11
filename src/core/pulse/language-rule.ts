/**
 * The one instruction on the language of the pulse board (change
 * pulse-writing-language): the board has no language of its own. Its
 * fixed words are English, system words; every other text on it is what
 * an agent wrote, in the language the agent speaks with the user in its
 * session, or in another one the user asks for. The instruction names no
 * language and no tag, and the product never refuses a text for its
 * language or script.
 *
 * Told once in each place an agent learns the pulse rules: the server
 * instructions (the core, before the cut at 2048 characters), the
 * `owner_language` field of the `brain_pulse` tool, the session block,
 * the turn reminder, the brain-memory skill and the context template for
 * hosts without hooks. Beside it, the one reading of the tag a record
 * carries ({@link statedLanguage}).
 */

import { LANGUAGE_TAG_RE } from "./constants.ts";

/** The instruction, fixed English text, naming no language. */
export const PULSE_LANGUAGE_RULE =
  "Write every text on the board in the language you speak with the user, or one they ask for.";

/**
 * The language tag the writing agent stated on a record (change
 * pulse-writing-language): its `owner_language` when the record is an
 * agent's and the value is a tag; `null` otherwise, as on every record of
 * the owner, of the product and of a write that stated none.
 */
export function statedLanguage(body: Readonly<Record<string, unknown>>): string | null {
  const tag = body["owner_language"];
  return body["authority"] === "agent" && typeof tag === "string" && LANGUAGE_TAG_RE.test(tag)
    ? tag
    : null;
}
