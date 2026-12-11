/**
 * The ask rule, defined once (the pulse ask rule, both halves).
 *
 * The owner reacts only to the pulse board. An ask that is only in the
 * chat therefore does not exist for the owner, and no item on the board
 * means nothing is asked of the owner: the agent does not wait, it
 * decides and proceeds, or raises an item. The rule also draws the
 * boundary between the agent's own decisions (what is reversible and
 * inside the ordered work) and the owner's (an irreversible or outward
 * step, new scope, a real ambiguity about what was ordered).
 *
 * The rule reaches an agent on several surfaces, and each surface takes
 * its wording from this object, so no copy can drift from the others:
 *
 *   - `instruction`: both halves, in the core of the pulse rule of the
 *     server instructions (`src/mcp/pulse-instructions.ts`), before a
 *     host's cut at 2048 characters, in every scope;
 *   - `boundary`: what an item is for, in the tail of the same rule,
 *     which the always-loaded writer scope holds whole;
 *   - `parent`: the duty of the session that started a child or a
 *     subagent, closing the rule for child sessions in the core;
 *   - `toolAsk`: the clause of the description of `brain_pulse`
 *     (`src/mcp/brain/pulse-tools.ts`), and `op`, `waiting` and
 *     `meanwhile`: the whole descriptions of its parameters;
 *   - `footer`: the clause the session block's footer gains, in each
 *     board language (`src/core/pulse/i18n.ts`);
 *   - `turnReminder`: the clause the per-prompt reminder gains, in each
 *     board language (`PULSE_NOTICE_RULE.turnReminder` of
 *     `notice-rule.ts`, printed by the reply hook);
 *   - `readNote`: the line a read answer of `brain_pulse` carries after
 *     the board language note, for a host without hooks, in each board
 *     language;
 *   - `skill` and `aider`: the full wording, every clause, for the
 *     brain-memory skill and the aider context template, the surfaces of
 *     a host that runs no hook.
 *
 * The end-of-turn check (`hooks/lib/pulse-ask-check.ts`) holds an agent
 * to the rule; its message is its own.
 *
 * A leaf: this module imports nothing. `tests/core/pulse/ask-rule.test.ts`
 * holds every surface to it.
 */

/** The wording of the ask rule on each surface that carries it. */
export interface PulseAskRule {
  /** Both halves, in the core of the server instructions. */
  readonly instruction: string;
  /** What an item is for, in the tail of the server instructions. */
  readonly boundary: string;
  /** How the rule for child sessions ends: the parent's duty. */
  readonly parent: string;
  /** The clause of the description of `brain_pulse` that states half (a). */
  readonly toolAsk: string;
  /** The whole description of the `op` parameter of `brain_pulse`. */
  readonly op: string;
  /** The whole description of the `waiting` parameter of `brain_pulse`. */
  readonly waiting: string;
  /** The whole description of the `meanwhile` parameter of `brain_pulse`. */
  readonly meanwhile: string;
  /** The clause the session block's footer gains, by board language. */
  readonly footer: { readonly en: string; readonly ru: string };
  /** The clause the turn reminder gains, by board language. */
  readonly turnReminder: { readonly en: string; readonly ru: string };
  /** The line a read answer carries after the board language note, by board language. */
  readonly readNote: { readonly en: string; readonly ru: string };
  /** The full wording, for the brain-memory skill. */
  readonly skill: string;
  /** The full wording for a host with no MCP client, for the aider context template. */
  readonly aider: string;
}

/** The two sentences that name the boundary, with the examples, for the full wording. */
const BOUNDARY_FULL =
  "Raise an item for what is the owner's: an irreversible or outward step (deleting data, a " +
  "merge, a release, a deploy, a message to a third party), new scope, or a real ambiguity " +
  "about what was ordered. When a decision holds up only part of the work, raise it as " +
  "continuing with your assumption and go on; blocked only when no safe work remains.";

export const PULSE_ASK_RULE: PulseAskRule = Object.freeze({
  instruction:
    "Raise every question, approval or action you need from the owner as an item with " +
    "brain_pulse before your turn ends, and name its token on the chat line that asks it. " +
    "The owner reacts only to the board: a chat-only ask does not exist, so never end a turn " +
    "waiting for the owner's word without that item. Decide, do and report what is " +
    "reversible and inside the ordered work.",
  boundary:
    "An item is for what is the owner's: an irreversible or outward step, new scope, a real " +
    "ambiguity. Raise one holding up part of the work as continuing, with your assumption; " +
    "blocked only when no safe work remains.",
  parent: "which its parent raises or decides",
  // The description of the tool has room for one clause only (300
  // characters); the parameter `op` carries the rest.
  toolAsk: "a chat-only ask does not exist",
  op:
    "read the board, or write to it. The owner reacts only to the board: no item on it means " +
    "nothing is asked, so decide and go on.",
  waiting:
    "raise (not notice), edit, reopen: blocked only when no safe work remains, else " +
    "continuing with meanwhile.",
  meanwhile:
    "With continuing: what you do meanwhile and on which assumption, in the board language. " +
    "Asks are for irreversible or outward steps, new scope, real ambiguity.",
  footer: Object.freeze({
    en: "Asks too: no item, nothing asked; decide and go on.",
    ru: "Запросы тоже: нет пункта — нет запроса; решайте и продолжайте.",
  }),
  turnReminder: Object.freeze({
    en:
      "An ask to the owner exists only as an item: never end the turn waiting for the " +
      "owner's word without one; decide, do and report what is reversible and inside the " +
      "ordered work.",
    ru:
      "Запрос к владельцу существует только как пункт: не заканчивайте ход в ожидании слова " +
      "владельца без пункта; обратимое в рамках порученной работы решайте и делайте сами, " +
      "затем сообщите итог.",
  }),
  readNote: Object.freeze({
    en:
      "The owner reacts only to this board: a chat-only ask does not exist. Never end a turn " +
      "waiting for the owner's word without an item: decide and go on, or raise the item.",
    ru:
      "Владелец реагирует только на эту доску: запрос только в чате не существует. Не " +
      "заканчивайте ход в ожидании слова владельца без пункта: решайте и продолжайте или " +
      "поднимите пункт.",
  }),
  skill:
    "The owner reacts only to the pulse board: an ask that is only in the chat does not exist " +
    "for the owner. Never end a turn waiting for the owner's word, and never write \"say X and " +
    'I will" or "without your word I do not start", unless the ask is an open item whose ' +
    "token the chat line names. Decide and do yourself what is reversible and inside the " +
    "ordered work, then report the outcome. Raise every question, approval or action you need " +
    "from the owner as an item with brain_pulse before your turn ends, and name its token on " +
    `the chat line that asks it. ${BOUNDARY_FULL} A child session or a subagent never writes the ` +
    "board: it reads it and puts its questions for the owner into its report, which its " +
    "parent raises as items or decides.",
  aider:
    "The owner reacts only to the pulse board: an ask that is only in the chat does not exist " +
    "for the owner. Never end a turn waiting for the owner's word, and never write \"say X and " +
    'I will" or "without your word I do not start", unless the ask is an open item whose ' +
    "token the chat line names. Decide and do yourself what is reversible and inside the " +
    "ordered work, then report the outcome. Raise every question, approval or action you need " +
    "from the owner before your turn ends with `o2b tool-call brain_pulse` (see the pulse " +
    `board in the MCP reference), and name its token on the chat line that asks it. ${BOUNDARY_FULL}`,
});
