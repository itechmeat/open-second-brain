/**
 * The scope bodies of `initialize.instructions`, as tool-tagged segments.
 *
 * ## Why the text is not a constant any more
 *
 * The instruction block is the first thing every agent reads, and it used
 * to be one frozen string per scope. This server already evaluates a
 * runtime capability window and knows, per tool, whether it is available
 * or withheld and why (`evaluateToolCapabilities`) - so a host that
 * disables `brain_note` produced a handshake whose opening paragraph
 * instructed the agent to call it. The agent then calls, reads the
 * refusal, and learns that the first text it was given was wrong.
 *
 * Appending a "…except these" block beneath the same prose does not fix
 * that. An instruction and its retraction in one document leave the
 * reader deciding which half is true, and the half printed first is the
 * one that shapes the plan. So the guidance is REMOVED, and the removal
 * is NAMED with the reason the evaluator already produced. No second
 * vocabulary is invented here: every reason in the withheld block is a
 * string {@link evaluateToolCapabilities} wrote.
 *
 * ## The model
 *
 * A scope body is an ordered list of {@link InstructionParagraph}s
 * joined by a blank line. A paragraph is an ordered list of
 * {@link InstructionSegment}s, each declaring the tool names its text
 * instructs the reader to call.
 *
 *   - A segment renders when EVERY tool it names is available. A segment
 *     naming none is unconditional text.
 *   - Between two rendered segments goes the `separator` of the earlier
 *     one, so a dropped clause takes its own punctuation with it and the
 *     survivors still read as one sentence.
 *   - A paragraph whose every tool-bearing segment was dropped renders
 *     NOTHING, its unconditional text included. A lead-in with nothing
 *     left to lead into is not guidance, and a sentence such as "Five
 *     tools live here" is a claim that stops being true the moment one
 *     of them is withheld.
 *   - The exception to that last rule is declared, not inferred: a
 *     segment marked {@link InstructionSegment.standsAlone} states a
 *     fact of its own rather than introducing the items around it, so it
 *     keeps its paragraph alive when they go.
 *
 * A paragraph's LEAD-IN is a segment, not a prefix welded to the first
 * item. It has to be, or withholding the first tool takes the heading
 * with it and the survivors open mid-sentence - the memory contract
 * losing "Memory contract: call", the view list losing "Consolidated
 * read views:".
 *
 * The fully-available render is byte-identical to the strings this model
 * replaces; `tests/mcp/instruction-segments.test.ts` pins that against a
 * captured fixture so a reshaping cannot quietly become a rewrite.
 *
 * The catalog body carries the one deliberate exception. Its frozen
 * string said every tool omitted from `tools/list` stays callable
 * through `tools/call`; that is true of the catalog surface's hiding
 * and false of a capability window, which removes the tool from the
 * table `tools/call` routes on. Carrying that sentence unchanged into a
 * module whose whole subject is the window would ship a handshake that
 * contradicts the runtime it was rendered for, so the sentence now
 * separates the two cases and the fixture carries the corrected text.
 *
 * ## What the withheld block does and does not list
 *
 * It lists the tools THIS TEXT would have instructed and cannot - the
 * intersection of the report's `withheld` entries with the names the
 * scope's segments declare. Not the whole withheld set: a `max_tools`
 * window on the full scope withholds over a hundred tools, and pasting
 * that list into the handshake would spend more tokens explaining an
 * absence than the removed guidance ever cost.
 *
 * The block closes by saying where the complete report is - but only on
 * a surface that has one. No capability WINDOW ever withholds
 * {@link CAPABILITY_DIAGNOSTIC_TOOL}, and the writer scope does not
 * register it at all: `buildToolTable("writer")` is the six always-
 * loaded tools and nothing else. Pointing an agent there would be the
 * defect this module exists to remove, reintroduced by the sentence
 * that explains the removal, so the pointer is emitted only when the
 * report says the tool is available and the names stand alone
 * otherwise.
 *
 * ## Where a host's cut falls
 *
 * Hosts cut this text at 2048 or 4096 characters, so the order of the
 * paragraphs is part of the contract (change pulse-notices, design D2):
 * the pulse rule leads every body in three paragraphs, whose texts are in
 * `pulse-instructions.ts`, and the task board's guarding sentences lead
 * its paragraph. `tests/mcp/pulse-instruction-offsets.test.ts` pins where
 * each part ends.
 *
 * The cut of Claude Code is known, and its launch says which host it is, so
 * it reads bodies of its own (`instruction-claude-code.ts`), which end
 * before the cut. The paragraphs and the bodies of every other host stand in
 * `instruction-bodies.ts`.
 */

import { HARNESS_ID, type HarnessId } from "../core/paths/index.ts";
import { TOOL_SCOPE, type ToolScope } from "../core/serving/index.ts";
import { CAPABILITY_DIAGNOSTIC_TOOL } from "./capabilities.ts";
import {
  BULLET,
  CATALOG_PURPOSE_BODY,
  type InstructionParagraph,
  LINE_BREAK,
  PARAGRAPH_BREAK,
  PULSE_GUARDS_PARAGRAPH,
  SCOPE_BODIES,
} from "./instruction-bodies.ts";
import {
  CLAUDE_CODE_GUARDS_PARAGRAPH,
  CLAUDE_CODE_WITHHELD_WAY,
  claudeCodeBody,
} from "./instruction-claude-code.ts";
import { type ToolCapabilityReport } from "./tool-contract.ts";

export { BOARD_CONTRACT_SEGMENT, PARAGRAPH_BREAK } from "./instruction-bodies.ts";
export type { InstructionParagraph, InstructionSegment } from "./instruction-bodies.ts";

/** Heading of the block that names what this runtime withheld. */
export const WITHHELD_BLOCK_HEADING =
  "Withheld in this runtime, so the guidance naming them is not in the text above:";

/** Closing line of the withheld block: where the complete report is. */
const WITHHELD_BLOCK_POINTER =
  `Call ${CAPABILITY_DIAGNOSTIC_TOOL} for the complete availability report; ` +
  "it lists tools this text never names.";

/**
 * Reason a segment's tool carries when the report knows nothing about it.
 *
 * Unreachable in a shipped build - the orphan census in
 * `tests/mcp/instruction-segments.test.ts` fails on a segment naming a
 * tool its scope does not register - and stated anyway, because the
 * alternative is a segment that disappears with no line saying so.
 */
const UNREGISTERED_REASON = "not registered in this server's tool table";

/**
 * The paragraph on the purpose: a quotation, since a synchronised file can
 * hold anything, and after the guards, which come first.
 */
const purposeParagraph = (purpose: string): string =>
  `Vault purpose, in the owner's words: "${purpose}"`;

/** Every tool name the segments of `body` declare, in declaration order. */
function toolNamesOf(body: ReadonlyArray<InstructionParagraph>): string[] {
  return [...new Set(body.flatMap(({ segments }) => segments.flatMap(({ tools }) => tools)))];
}

/** Every tool name the segments of `scope` declare, in declaration order. */
export function segmentToolNames(scope: ToolScope): string[] {
  return toolNamesOf(SCOPE_BODIES[scope]);
}

/** One paragraph, or null when nothing in it survived the runtime. */
function renderParagraph(
  paragraph: InstructionParagraph,
  isAvailable: (name: string) => boolean,
): string | null {
  const rendered = paragraph.segments.filter((segment) => segment.tools.every(isAvailable));
  if (rendered.length === 0) return null;
  const conditional = paragraph.segments.some((segment) => segment.tools.length > 0);
  const survivesOnItsOwn = rendered.some(
    (segment) => segment.tools.length > 0 || segment.standsAlone === true,
  );
  if (conditional && !survivesOnItsOwn) return null;
  let out = "";
  let pending = "";
  for (const segment of rendered) {
    out += pending + segment.text;
    pending = segment.separator ?? "";
  }
  return out + (paragraph.end ?? "");
}

/** The withheld block; null when the guidance survived and the window says no way to the rest. */
function renderWithheldBlock(
  body: ReadonlyArray<InstructionParagraph>,
  report: ToolCapabilityReport,
  remedy: string | null,
): string | null {
  const reasons = new Map(report.withheld.map((entry) => [entry.name, entry.reason]));
  const available = new Set(report.available.map((entry) => entry.name));
  const lines: string[] = [];
  for (const name of toolNamesOf(body)) {
    if (available.has(name)) continue;
    lines.push(`${BULLET}${name}: ${reasons.get(name) ?? UNREGISTERED_REASON}`);
  }
  if (lines.length === 0) return remedy;
  const pointer = available.has(CAPABILITY_DIAGNOSTIC_TOOL) ? WITHHELD_BLOCK_POINTER : null;
  const ends = [pointer, remedy].flatMap((end) => (end === null ? [] : ["", end]));
  return [WITHHELD_BLOCK_HEADING, ...lines, ...ends].join(LINE_BREAK);
}

/**
 * The instruction body for `scope` under the runtime `report` describes.
 *
 * The identity line is not part of it: that is the caller's, because it
 * answers a different question and refuses for a different reason.
 *
 * Both arguments carry the scope, and a mismatch is refused BY NAME
 * rather than rendered. The evaluator's `available` set is what decides
 * every segment here, so a report built for another scope deletes every
 * paragraph and then explains the deletion with reasons that are not
 * true of this server - a confident wrong answer where the caller
 * passed two arguments that disagree.
 *
 * `purpose` is the vault's, one line without a double quotation mark, or
 * `null`. It stands right after the guards of the pulse rule, also where
 * those are withheld.
 *
 * `harness` is the host the launch names. Claude Code reads bodies of its
 * own, and there the purpose stands in the writer's text alone.
 */
export function renderScopeBody(
  scope: ToolScope,
  report: ToolCapabilityReport,
  purpose: string | null = null,
  harness: HarnessId | null = null,
): string {
  if (report.scope !== scope) {
    throw new Error(
      `capability report is for the ${report.scope} scope, not ${scope}: ` +
        "the instruction body and the availability it renders must describe one server",
    );
  }
  const available = new Set(report.available.map((entry) => entry.name));
  const isAvailable = (name: string): boolean => available.has(name);
  const blocks: string[] = [];
  const remedy = report.withheld_remedy ?? null;
  const onClaudeCode = harness === HARNESS_ID.claudeCode;
  const otherBody =
    purpose !== null && scope === TOOL_SCOPE.catalog ? CATALOG_PURPOSE_BODY : SCOPE_BODIES[scope];
  const saysWay = scope === TOOL_SCOPE.catalog ? report.withheld.length === 0 : remedy !== null;
  const body = onClaudeCode ? claudeCodeBody(scope, saysWay) : otherBody;
  const guards = onClaudeCode ? CLAUDE_CODE_GUARDS_PARAGRAPH : PULSE_GUARDS_PARAGRAPH;
  const showsPurpose = !onClaudeCode || scope === TOOL_SCOPE.writer;
  for (const paragraph of body) {
    const text = renderParagraph(paragraph, isAvailable);
    if (text !== null) blocks.push(text);
    if (purpose !== null && showsPurpose && paragraph === guards) {
      blocks.push(purposeParagraph(purpose));
    }
  }
  const way = remedy !== null && onClaudeCode ? CLAUDE_CODE_WITHHELD_WAY : remedy;
  const withheld = renderWithheldBlock(body, report, way);
  if (withheld !== null) blocks.push(withheld);
  return blocks.join(PARAGRAPH_BREAK);
}
