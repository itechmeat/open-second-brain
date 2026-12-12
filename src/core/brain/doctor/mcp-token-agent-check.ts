/**
 * Are there MCP tokens whose agent is a placeholder name?
 *
 * A per-agent token makes its holder the agent it was minted for: every
 * write the holder makes is recorded under that name. A token minted
 * under a placeholder - `codex`, `claude-code`, the name of a harness
 * rather than of anybody - has its holder's writes recorded under a name
 * that is nobody in particular, the same one every other holder of that
 * name writes under. The mint refuses such a name now; a token minted
 * before it did keeps authenticating, and this row is what names it.
 *
 * A warning, not an error: nothing is broken, and the calls are recorded
 * - under a name that tells the operator less than they meant to. Active
 * tokens only: a revoked one authenticates nothing. The row reports and
 * never edits anything, because which name replaces the placeholder is
 * the operator's to choose, and the replacement is a mint followed by a
 * revoke (`doctor-exits.ts`).
 */

import { TRANSPORT_REACH } from "../../graph/transport-reach.ts";
import {
  isPlaceholderAgentName,
  listAgentTokens,
  tokenMapReadPath,
} from "../secrets/token-store.ts";
import type { DoctorIssue } from "../types.ts";
import type { DoctorCheck, DoctorCheckContext, DoctorFindings } from "./check.ts";
import { pushUncertain } from "./uncertain-stream.ts";

/** Doctor issue code for a live token minted under a placeholder agent name. */
export const MCP_TOKEN_PLACEHOLDER_AGENT_CODE = "mcp-token-placeholder-agent";

/** How many tokens one finding names before it counts the rest. */
const NAMED_TOKEN_LIMIT = 5;

/**
 * The finding for `total` placeholder-named tokens, `named` of them
 * spelled as `name ("agent")`.
 */
export function formatPlaceholderAgentTokens(named: ReadonlyArray<string>, total: number): string {
  const rest = total - named.length;
  const listed = rest > 0 ? `${named.join(", ")} and ${rest} more` : named.join(", ");
  const one = total === 1;
  return (
    `${one ? "1 active MCP token was" : `${total} active MCP tokens were`} minted under a ` +
    `placeholder agent name, which the identity layer treats as absent: ${listed}. ` +
    `${one ? "Its calls are" : "Their calls are"} recorded under a name that is nobody in ` +
    `particular; mint a token for a real agent name and revoke ${one ? "it" : "each"}`
  );
}

export const mcpTokenAgentCheck: DoctorCheck = {
  failSoft: true,
  run(ctx: DoctorCheckContext, out: DoctorFindings): void {
    const flagged = listAgentTokens(ctx.vault, ctx.configPath).filter(
      (record) => record.status === "active" && isPlaceholderAgentName(record.agent),
    );
    if (flagged.length === 0) return;
    const map = tokenMapReadPath(ctx.vault, ctx.configPath) ?? undefined;
    // Which tokens, and how many, is a local-reach fact. Below local
    // reach the finding is stated by name only, with no names.
    if (ctx.reach !== undefined && ctx.reach !== TRANSPORT_REACH.local) {
      pushUncertain(out.uncertain, {
        code: MCP_TOKEN_PLACEHOLDER_AGENT_CODE,
        path: map,
        message:
          "some active MCP tokens were minted under a placeholder agent name; run " +
          "brain_doctor locally to see which",
      });
      return;
    }
    out.issues.push({
      severity: "warning",
      code: MCP_TOKEN_PLACEHOLDER_AGENT_CODE,
      path: map,
      message: formatPlaceholderAgentTokens(
        flagged
          .slice(0, NAMED_TOKEN_LIMIT)
          .map((record) => `${record.name} (${JSON.stringify(record.agent)})`),
        flagged.length,
      ),
    } satisfies DoctorIssue);
  },
};
