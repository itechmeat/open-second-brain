/**
 * Server-supplied instructions returned in `initialize.instructions`.
 *
 * Two independent facts assemble here and nowhere else: WHO this agent
 * is on this vault, and WHAT this runtime actually left callable. The
 * identity line answers the first and refuses in its own way when the
 * config cannot be read; `instruction-segments.ts` answers the second
 * and renders the body from the live capability report.
 *
 * The Brain observing-memory layer is the canonical writable surface:
 * four writer tools (`brain_feedback`, `brain_apply_evidence`,
 * `brain_note`, `brain_pinned_context`) plus the read-only
 * `brain_context` reader live on the always-loaded writer scope; the
 * remaining `brain_*` surface ships on the deferred full server.
 */

import { TOOL_SCOPE, type ToolScope } from "../core/serving/index.ts";
import { PARAGRAPH_BREAK, renderScopeBody } from "./instruction-segments.ts";
import { pendingDreamDigest } from "../core/delivery/digest-brief.ts";
import { HARNESS_ID, type HarnessId, type TransportReach } from "../core/paths/index.ts";
import { loadSessionRole } from "../core/runtime/index.ts";
import { withTrustedVerifiedPrefixes } from "../core/store/verified-prefixes.ts";
import type { BoardStoreSource } from "../core/board/index.ts";
import { requirePolicyOperations } from "../core/paths/index.ts";
import { type ToolCapabilityReport } from "./tool-contract.ts";

export interface BuildInstructionsOpts {
  /**
   * Resolved agent identity (e.g. "hermes-vps-agent"), or the error
   * explaining why it could not be resolved. Over HTTP a per-agent token
   * supplies it (the name that token's tool calls are attributed to);
   * otherwise it is the config identity.
   *
   * The error form exists because the config identity comes from the plugin
   * config, and a config that is present but unreadable has no identity in
   * it to state. Substituting one would be the worst available answer: the
   * instructions tell the agent to always log under the name they carry,
   * so a guessed name is a standing instruction to write under it. The
   * refusal is rendered in its place instead, naming the file.
   */
  readonly agent: string | Error;
  readonly vault?: string | null;
  readonly configPath?: string | null;
  /**
   * The board's store under `configPath`, required with a `vault`: the
   * digest announcement counts the quiet questions of the board.
   */
  readonly boardSource?: BoardStoreSource;
  /** Which surface's body follows the identity line. Defaults to full. */
  readonly scope?: ToolScope;
  /**
   * What this runtime left callable, as the server's own evaluator
   * computed it.
   *
   * Required rather than optional: a default of "assume everything is
   * available" is exactly the wrong answer this parameter exists to
   * remove, and it would be indistinguishable at the call site from a
   * runtime that really does have everything. The server holds the
   * report on the instance from construction, so there is no caller that
   * would have to invent one.
   */
  readonly capabilities: ToolCapabilityReport;
  /**
   * The server's transport reach (absent: below local reach). A board's
   * quiet question counts toward the digest announcement only at
   * `TRANSPORT_REACH.local` (change task-board, design L4.3).
   */
  readonly reach?: TransportReach;
  /** What the vault is for, one line as the caller may see it (`purposeLine`); absent: nothing is said. */
  readonly purpose?: string | null;
  /**
   * The host the launch names (`--harness`). Claude Code reads texts of its
   * own, which end before its cut (`instruction-claude-code.ts`).
   */
  readonly harness?: HarnessId | null;
}

/**
 * The opening identity sentence of every scope's instructions.
 *
 * Both branches are an instruction, not a report: the resolved branch says
 * which name to log under, and the unresolved branch says that there is
 * none and that the writers will refuse until the named file is fixed - so
 * an agent reading it does not go looking for a name to supply by hand.
 * The error carries its own remedy (`ConfigReadError` renders the chmod),
 * so nothing is assembled here.
 */
function identityLine(agent: string | Error): string {
  if (typeof agent === "string") {
    return (
      `You are @${agent} on this Open Second Brain vault. ` +
      "Always log under this identity; do not invent or change the name."
    );
  }
  return (
    "Your identity on this Open Second Brain vault is UNRESOLVED: " +
    `${agent.message} Until it is readable, every tool that writes under an ` +
    "identity refuses and names that file; do not substitute a name of your " +
    "own. The read-only diagnostics (vault_health, second_brain_status) " +
    "still answer and report the same condition."
  );
}

/**
 * Build the `initialize.instructions` block for one server process.
 *
 * Every scope opens with the identity line. The writer scope is the
 * always-loaded surface and its five writers are exactly the
 * identity-bearing ones, so the surface where the name matters most was
 * the one that used to omit it; the catalog scope hydrates into the same
 * writers.
 */
export function buildInstructions(opts: BuildInstructionsOpts): string {
  const scope = opts.scope ?? TOOL_SCOPE.full;
  // The digest lookup takes what the verified prefixes of the store `log`
  // stream yielded and reads what was appended since; only without that
  // memory does it read the whole stream. It runs under the scoped trust
  // of the verified-prefix memory, the same trust the session start hook
  // reads this notice under; the scope is off again before this returns,
  // so no tool call runs under it.
  const { boardSource, vault } = opts;
  if (vault) requirePolicyOperations(boardSource, ["look", "foldTopics"], "buildInstructions");
  // On Claude Code the writer's text alone announces it.
  const announces = opts.harness !== HARNESS_ID.claudeCode || scope === TOOL_SCOPE.writer;
  const digest =
    vault && announces
      ? withTrustedVerifiedPrefixes(() =>
          pendingDreamDigest(vault, opts.configPath ?? undefined, opts.reach, {
            source: boardSource!,
          }),
        )
      : null;
  const announcement = digest
    ? "A dream digest is available: read o2b://digest/latest or call brain_brief with view=digest."
    : "";
  return [
    identityLine(opts.agent),
    renderScopeBody(scope, opts.capabilities, opts.purpose ?? null, opts.harness ?? null),
    announcement,
  ]
    .filter(Boolean)
    .join(PARAGRAPH_BREAK);
}

/** How a child looks something up: each sentence stands where its tool is served. */
const LOOKING_UP: ReadonlyArray<readonly [tool: string, text: string]> = [
  ["brain_context", "Call brain_context when this session opened without the rules of the vault."],
  ["brain_search", "brain_search finds notes and sessions by meaning or words."],
  ["brain_query", "brain_query answers from the rules and the topics of the vault."],
  ["brain_read_note", "brain_read_note reads one note whole."],
  ["brain_artifact_get", "brain_artifact_get fetches a result that was too long to show."],
];

/**
 * The text of a declared child session's server, or `null` for every other
 * session: who it is here, who reads its report and how to look something
 * up. It holds no duty of recording, and it says that tools are withheld
 * without naming one: a name teaches the tool.
 */
export async function childInstructions(
  agent: string | Error,
  capabilities: ToolCapabilityReport,
): Promise<string | null> {
  const { isChildSession, REPORTING_LINE } = await loadSessionRole();
  if (!isChildSession()) return null;
  const served = new Set(capabilities.available.map(({ name }) => name));
  const lookingUp = LOOKING_UP.filter(([tool]) => served.has(tool)).map(([, text]) => text);
  return [
    typeof agent === "string"
      ? `You are @${agent} on this Open Second Brain vault.`
      : `Your identity on this Open Second Brain vault is unresolved: ${agent.message}`,
    REPORTING_LINE,
    lookingUp.join(" "),
    capabilities.withheld.length > 0
      ? "This server withholds its other tools from a session that works for another one."
      : "",
  ]
    .filter(Boolean)
    .join(PARAGRAPH_BREAK);
}
