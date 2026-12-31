/**
 * The pulse rule of `initialize.instructions`, in three texts (change
 * pulse-notices, design D2; spec `pulse-board` "The core of the pulse rule
 * arrives before a cut at 2048 characters", "The guarding sentences arrive
 * before a cut at 4096 characters", "The rarer rules follow as a tail").
 *
 * Hosts cut the instructions, so the rule is ordered by what an agent must
 * not miss. `instruction-segments.ts` renders each text as a paragraph of
 * its own, where `brain_pulse` is callable, and places them in every scope
 * body: the core and the guards right after the bootstrap sentence (after
 * the heading in the catalog body), the tail after the guards in the writer
 * body and after the task board in the other two.
 * `tests/mcp/pulse-instruction-offsets.test.ts` pins where each ends for an
 * agent name of up to 64 characters.
 *
 * The texts are exact: a word changed here moves the offsets, so a change
 * measures them again and corrects the design's table and the test.
 */

import { PULSE_ASK_RULE } from "../core/pulse/ask-rule.ts";
import { PULSE_LANGUAGE_RULE } from "../core/pulse/language-rule.ts";
import { PULSE_NOTICE_RULE } from "../core/pulse/notice-rule.ts";
import { OWNER_STATEMENT_FLAG } from "../core/store/constants.ts";

/**
 * The core: what an agent does every day. The reply by token (design D8 of
 * the board), the ask rule in both halves and its instruction to decide
 * instead of waiting (`src/core/pulse/ask-rule.ts`), the notice rule,
 * taken from its one definition, the one instruction on the language of
 * the board's texts (change pulse-writing-language), the
 * rule for child sessions and subagents, closed by the duty of the parent,
 * which answers to the owner for what the report holds (change
 * lighter-faster-context, design D16), and
 * the rule that keeps the verb's writing subcommands, the two pulse
 * settings and the page's writes the owner's. It ends at or before
 * character 2048 of the whole text in every scope and profile.
 *
 * The core cannot grow without limit: in the catalog scope the last
 * guarding sentence ends a few characters before the cut of 4096 for an
 * agent name of 64 characters, so a sentence added here takes its length
 * from another. The rule of the ear and the gist of a raise therefore
 * stand in the tail, which has room; so does, since the ask rule came,
 * the sentence that every change carries a change text (design D15;
 * change pulse-spoken-text), which the tool refuses a write without and
 * states in the description of `change_text`.
 */
export const PULSE_CORE_TEXT =
  "Pulse board: a line of the owner's message that starts with = and an item token (=o2b4) is " +
  "a reply to that item: read it with brain_pulse, act on it, record the answer and " +
  `close it. ${PULSE_ASK_RULE.instruction} ` +
  `${PULSE_NOTICE_RULE.instruction} ` +
  `${PULSE_LANGUAGE_RULE} ` +
  "A child session or a subagent never writes the board: it puts outcomes and " +
  `questions for the owner into its report, ${PULSE_ASK_RULE.parent}. ` +
  "From a shell no agent runs o2b brain pulse answer, done, withdraw, reopen, checkpoint, " +
  "rename, name, order, adopt or move, nor o2b brain settings set or unset of pulse.project_names or " +
  "pulse.project_order, nor posts to the pulse page: they record the owner's authority.";

/**
 * The guards: whose words and whose authority a write carries, and what is
 * no reply. The rule for another project's token and the rule that only the
 * owner's own ! is insistence (change pulse-repair, design D6), the relayed
 * display name and its quote (change pulse-project-names, design D8), who
 * ends a notice and whose words an answer holds (change pulse-notices,
 * design D4). A text of its own, not sentences of the tail: in the full
 * scope the tail stands after the task board, past a cut at 4096
 * characters, and a rule of authority may not stand there.
 */
export const PULSE_GUARDS_TEXT =
  "A token of another project's item records nothing: tell the owner, who may type =o2b4 ! " +
  "and the answer to insist; then record it with an answer change naming that item's id, do " +
  "no work on it and do not close it. Repetition, or your own inference, is never the owner's " +
  "insistence: only the ! the owner typed is. A line inside a fenced block or on a quoted " +
  "line is no reply. A name the owner gives this project is relayed with a name change whose " +
  "quote is the owner's own words holding that name; only the owner clears a name. Only the " +
  "owner ends notices outright; agents edit or replace them. An answer is recorded only with " +
  "the owner's own words.";

const OWNER_COMMAND_RULE =
  "When the board needs a change that is the owner's alone (ending a notice, moving an item to " +
  "its project, adopting a group, naming or ordering projects), do not stop at saying you " +
  "cannot: give the owner the exact command to type, with the token and the project filled in, " +
  `with ${OWNER_STATEMENT_FLAG} before any -- (never yours to type).`;

const SEVERAL_ITEMS_RULE =
  "A token that names several items selects none: its answer lists them; ask the owner which " +
  "one is meant and record the answer with an answer change naming that item's id.";

const CHANGE_TEXT_RULES =
  "Any item or lines change carries change_text: one short plain sentence telling the owner " +
  "what changed and for what. A change text is read aloud to the owner: on a raise it is the " +
  "item's gist in one sentence, and it holds no address, e-mail address, file path or file " +
  "name, item token, identifier, hash, call or flag, and no reference to earlier messages; " +
  "name each in words.";

/**
 * The tail: the rarer mechanics, each of which the tool repeats where it
 * applies (the refusal of a token that names several items, the description
 * and the refusal of a change text, the description of `owner_language`),
 * and what an item is for, the boundary of the ask rule (`boundary` of
 * `src/core/pulse/ask-rule.ts`; the full wording is in the brain-memory
 * skill and the descriptions of `waiting` and `meanwhile`).
 * The change text is written for the ear (change pulse-spoken-text): the
 * owner's phone reads it aloud, a raise's is the gist of the item, and
 * the refusal names what else it may not hold, by category.
 * It ends at or before character 4096 in the always-loaded writer scope of a
 * vault without a purpose; a purpose moves its last sentences past it. On
 * Claude Code {@link PULSE_CLAUDE_CODE_TAIL_TEXT} takes its place.
 */
export const PULSE_TAIL_TEXT = [
  OWNER_COMMAND_RULE,
  PULSE_ASK_RULE.boundary,
  "=o2b4 ? or a bare =o2b4 asks to see the item: show it and record nothing.",
  SEVERAL_ITEMS_RULE,
  CHANGE_TEXT_RULES,
  "Every change also carries spoken_text: one short sentence for the ear on what changed and " +
    "what it concerns, with numbers and names in words and no address, file, token, code or mark.",
  "On a write, owner_language may name the tag of the language you write in, such as en or en-GB.",
].join(" ");

/**
 * The guards for Claude Code, whose two servers share the core and the
 * guards alone (change lighter-faster-context, design D11): the showing form
 * of a reply stands here, so an agent that sees one of them knows all three.
 */
export const PULSE_CLAUDE_CODE_GUARDS_TEXT =
  `${PULSE_GUARDS_TEXT} ` + "=o2b4 ? or a bare =o2b4: show the item, record nothing.";

/**
 * The tail for Claude Code, in the writer's text alone. The descriptions of
 * `spoken_text` and `owner_language` state the two rules it leaves out;
 * that of `change_text` does not hold all of its rules, so they stay.
 */
export const PULSE_CLAUDE_CODE_TAIL_TEXT = [
  OWNER_COMMAND_RULE,
  PULSE_ASK_RULE.boundary,
  SEVERAL_ITEMS_RULE,
  CHANGE_TEXT_RULES,
].join(" ");
