/**
 * The notice rule, defined once (change pulse-notices, design D1; spec
 * `pulse-board` "The notice rule has one definition").
 *
 * A notice is the item kind for a significant outcome the owner should know
 * and need not answer. The rule that tells an agent when to raise one
 * reaches it on several surfaces, and each surface takes its wording from
 * this object, so no copy can drift from the others:
 *
 *   - `instruction`: the three rule sentences in the core of the pulse rule
 *     of the server instructions, in every scope
 *     (`src/mcp/instruction-segments.ts`);
 *   - `tool`: the head of the description of `brain_pulse`
 *     (`src/mcp/brain/pulse-tools.ts`);
 *   - `kind`: the whole description of the tool's `kind` parameter;
 *   - `footer`: the duty clause of the session block's footer and of its
 *     replies line, in each board language (`src/core/pulse/i18n.ts`). It is the one
 *     surface with a translation, since every fixed word of the block
 *     follows the board language; the Russian wording names the kind by its
 *     Russian word;
 *   - `turnReminder`: the one sentence a session is given again in later
 *     turns, where the server instructions are no longer in sight (design
 *     D11): in the session block injected beside an empty board, and on
 *     every prompt that holds no item token, printed by the reply hook.
 *     The setting `pulse.turn_reminder` switches both of those off;
 *   - `note`: the sentence of the description of `brain_note` that sends an
 *     outcome the owner should see to the board
 *     (`src/mcp/brain/feedback-tools.ts`), also the last sentence of the
 *     reminder after a write (`hooks/lib/messages.ts`).
 *
 * The rule is a test with examples, not a closed list: a list misses
 * outcomes such as a switched-off notification channel. Routine progress
 * goes to the work lines, and an outcome that also needs the owner's
 * decision is one ask that leads with the result.
 *
 * A leaf: this module imports nothing. `tests/core/pulse/notice-rule.test.ts`
 * holds every surface to it, and finds the opening words of `instruction`
 * in this file alone under `src/`.
 */

/** The wording of the notice rule on each surface that carries it. */
export interface PulseNoticeRule {
  /** The rule sentences of the server instructions. */
  readonly instruction: string;
  /** The head of the description of `brain_pulse`, after "Pulse board: ". */
  readonly tool: string;
  /** The description of the `kind` parameter of `brain_pulse`. */
  readonly kind: string;
  /** The duty clause of the session block's footer, by board language. */
  readonly footer: { readonly en: string; readonly ru: string };
  /** The turn reminder a later turn is given again, by board language. */
  readonly turnReminder: { readonly en: string; readonly ru: string };
  /** The sentence that sends an outcome the owner should see to the board. */
  readonly note: string;
}

export const PULSE_NOTICE_RULE: PulseNoticeRule = Object.freeze({
  instruction:
    "Promptly raise a notice for a confirmed merge, deploy or release, acceptance verdict, " +
    "material failure, published task or pull request, changed decision or comparable outcome " +
    "the owner should know without opening the chat: one line, result first, then what it " +
    "concerns. Use replaces when updating open notices on the same subject; keep all facts " +
    "still true and unrelated outcomes separate. Routine progress (edits, commits, green " +
    "checks, retries) goes to work lines, never a notice. An outcome that also needs the owner's " +
    "decision is one ask led by the result, not a notice.",
  tool: "outcomes the owner should know (notice) and requests to the owner",
  kind:
    "raise/edit: notice for a significant outcome needing no reply (agents edit or replace; " +
    "owner ends); question, approval or action for an owner request.",
  // The block's clause stands alone (the block has no room for the
  // "Read and write with brain_pulse; " head as well, D11): it names the
  // tool itself. The kinds list stays whole.
  footer: Object.freeze({
    en:
      "Each turn: merge, release, verdict, failure, published task, changed " +
      "decision, on the board with brain_pulse.",
    ru:
      "Итог этого хода (слияние, релиз, вердикт, сбой, задача, решение) на доску: " +
      "поднимите через brain_pulse.",
  }),
  // The turn reminder (design D11): the server instructions are read once
  // at the start, so later turns are given the duty again, in one line.
  turnReminder: Object.freeze({
    en:
      "A significant outcome this turn (a merge, a release, a verdict, a failure, " +
      "a published task, a changed decision) goes on the pulse board before the turn " +
      "ends: raise or update its notice with brain_pulse, one current notice per subject.",
    ru:
      "Существенный итог этого хода (слияние, релиз, вердикт, сбой, опубликованная " +
      "задача, изменённое решение) попадает на доску Пульса до конца хода: поднимите " +
      "или обновите его уведомление через brain_pulse, по каждой теме одно " +
      "актуальное уведомление.",
  }),
  note: "An outcome the owner should see is raised as a notice with brain_pulse.",
});
