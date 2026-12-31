/**
 * The bodies of `initialize.instructions` for Claude Code (change
 * lighter-faster-context, design D11).
 *
 * This host shows a session the first 4096 characters of each server's text
 * and starts two servers. The core and the guards of the pulse rule stand in
 * both texts, so one missing server costs no duty. So does the call for the
 * rules of a session that got none, in the full text in short words: the host
 * defers that server's tools, and an agent sees no description of them.
 * Everything else stands once. The writer's text says what is true at the
 * start of a session and the rarer rules of the board, the full one holds the
 * memory contract and the task board. What did not fit stands in the
 * descriptions of the tools and their fields.
 * `tests/mcp/instruction-budget.test.ts` measures the longest case of each
 * scope: the full text has four characters to spare, so a word added here
 * takes its length from another.
 */

import { TOOL_SCOPE, type ToolScope } from "../core/serving/index.ts";
import {
  BOARD_CONTRACT_SEGMENT,
  BOARD_TOOL,
  BOOTSTRAP_PARAGRAPH,
  HYDRATE_TOOL,
  type InstructionParagraph,
  memoryContractParagraph,
  PULSE_CORE_PARAGRAPH,
  pulseParagraph,
} from "./instruction-bodies.ts";
import {
  PULSE_CLAUDE_CODE_GUARDS_TEXT,
  PULSE_CLAUDE_CODE_TAIL_TEXT,
} from "./pulse-instructions.ts";

/** The sentences of the board's contract that stand in the text; the tool says the rest. */
const BOARD_SENTENCES = BOARD_CONTRACT_SEGMENT.split(/(?<=\.) /u).slice(0, 8);

/** {@link BOOTSTRAP_PARAGRAPH} in the words the full text has room for. */
const SHORT_BOOTSTRAP_PARAGRAPH: InstructionParagraph = Object.freeze({
  segments: [
    {
      tools: ["brain_context"],
      text: "Call brain_context first when no digest opened the session.",
    },
  ],
});

export const CLAUDE_CODE_GUARDS_PARAGRAPH = pulseParagraph(PULSE_CLAUDE_CODE_GUARDS_TEXT);

const boardParagraph = (sentences: ReadonlyArray<string>): InstructionParagraph =>
  Object.freeze({ segments: [{ tools: [BOARD_TOOL], text: sentences.join(" ") }] });

const BOARD_PARAGRAPH = boardParagraph(BOARD_SENTENCES);

/** Without the sentence on `workspace`, which the tool and its parameter say too. */
const FULL_BOARD_PARAGRAPH = boardParagraph(
  BOARD_SENTENCES.filter((sentence) => !sentence.startsWith("Pass workspace, ")),
);

/** Where the launch withholds tools for good, no way to an unlisted one is named. */
const LISTED_ONLY_PARAGRAPH: InstructionParagraph = Object.freeze({
  segments: [{ tools: [], standsAlone: true, text: "This host can call only the tools listed." }],
});

const UNLISTED_PARAGRAPH: InstructionParagraph = Object.freeze({
  segments: [
    {
      tools: [],
      standsAlone: true,
      text:
        "This host can call only the tools listed: reach any other with " +
        "`o2b tool-call <name>` from a shell.",
      separator: " ",
    },
    { tools: [HYDRATE_TOOL], text: "tool_hydrate names them and gives their schemas." },
  ],
});

/**
 * The way to a tool the profile withholds, in the words there is room for;
 * the report of `second_brain_capabilities` holds it whole.
 */
export const CLAUDE_CODE_WITHHELD_WAY =
  "Unlisted tool: run `o2b tool-call <name>` or set `mcp_tool_profile` to `full`.";

/** The body of `scope`; `saysWay`: the text also says how an unlisted tool is reached. */
export function claudeCodeBody(
  scope: ToolScope,
  saysWay: boolean,
): ReadonlyArray<InstructionParagraph> {
  const pulse = [PULSE_CORE_PARAGRAPH, CLAUDE_CODE_GUARDS_PARAGRAPH];
  const bodies: Readonly<Record<ToolScope, ReadonlyArray<InstructionParagraph>>> = {
    [TOOL_SCOPE.writer]: [
      BOOTSTRAP_PARAGRAPH,
      ...pulse,
      pulseParagraph(PULSE_CLAUDE_CODE_TAIL_TEXT),
    ],
    [TOOL_SCOPE.full]: [
      SHORT_BOOTSTRAP_PARAGRAPH,
      ...pulse,
      memoryContractParagraph(saysWay),
      FULL_BOARD_PARAGRAPH,
    ],
    [TOOL_SCOPE.catalog]: [
      ...pulse,
      saysWay ? UNLISTED_PARAGRAPH : LISTED_ONLY_PARAGRAPH,
      BOARD_PARAGRAPH,
    ],
  };
  return bodies[scope];
}
