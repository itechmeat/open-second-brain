/**
 * External conflict resolution
 * (continuity-hygiene-freshness suite; kanban t_db375a60).
 *
 * The Brain core stays deterministic: conflict DETECTION is the truth
 * layer's temporal-structural rule, and this module only consults an
 * optional external resolver command - through the shared
 * `runJsonCommandBridge` - for an advisory verdict per conflict
 * finding. The contract is fail-open at every step: no resolver
 * configured, resolver error, malformed output, unknown finding id,
 * or an action outside the allowed vocabulary all leave the finding
 * at `review` for the operator.
 *
 * Wire protocol: the resolver receives
 * `{ "conflicts": [<conflict findings>] }` on stdin and answers
 * `{ "verdicts": { "<finding-id>": { "action": "supersede" | "merge"
 * | "flag", "winner_value"?, "rationale"? } } }` on stdout.
 */

import { requirePolicyOperations, type MachineCommand } from "../../paths/index.ts";
import type {
  JsonCommandBridgeOptions,
  JsonCommandBridgeResult,
} from "../../reliability/command-bridge.ts";
import type { HygieneFinding, HygieneProposedAction } from "./types.ts";

/** The call of the configured resolver command, which host code runs. */
export type ResolveConflictCommand = (
  command: MachineCommand,
  payload: unknown,
  options: JsonCommandBridgeOptions,
) => JsonCommandBridgeResult;

/** {@link ResolveConflictCommand} for a caller that answers others while the command runs. */
export type ResolveConflictCommandAwaited = (
  ...call: Parameters<ResolveConflictCommand>
) => Promise<JsonCommandBridgeResult>;

export interface ResolveConflictOptions {
  /** Runs the resolver command and returns its answer. */
  readonly resolveConflict: ResolveConflictCommand;
  /** External resolver command (`hygiene.resolver_cmd`). Absent = flag-for-review. */
  readonly resolverCmd?: MachineCommand;
  readonly timeoutMs?: number;
}

interface ResolverVerdict {
  readonly action: "supersede" | "merge" | "flag";
  readonly winner_value?: string;
  readonly rationale?: string;
}

function parseVerdict(raw: unknown): ResolverVerdict | null {
  if (raw === null || typeof raw !== "object") return null;
  const candidate = raw as { action?: unknown; winner_value?: unknown; rationale?: unknown };
  if (
    candidate.action !== "supersede" &&
    candidate.action !== "merge" &&
    candidate.action !== "flag"
  ) {
    return null;
  }
  return {
    action: candidate.action,
    ...(typeof candidate.winner_value === "string" ? { winner_value: candidate.winner_value } : {}),
    ...(typeof candidate.rationale === "string" ? { rationale: candidate.rationale } : {}),
  };
}

function withResolverEvidence(
  finding: HygieneFinding,
  action: HygieneProposedAction,
  extra: Readonly<Record<string, unknown>>,
): HygieneFinding {
  return Object.freeze({
    ...finding,
    proposed_action: action,
    evidence: Object.freeze({ ...finding.evidence, ...extra }),
  });
}

/** The call of the resolver these findings need, or null when none is to be asked. */
function resolverCall(
  findings: ReadonlyArray<HygieneFinding>,
  opts: Pick<ResolveConflictOptions, "resolverCmd" | "timeoutMs">,
): Parameters<ResolveConflictCommand> | null {
  const conflicts = findings.filter((finding) => finding.detector === "conflicts");
  if (conflicts.length === 0 || opts.resolverCmd === undefined) {
    return null;
  }
  return [
    opts.resolverCmd,
    { conflicts },
    {
      label: "hygiene resolver",
      ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
    },
  ];
}

/**
 * Attach resolver verdicts to conflict findings. Non-conflict findings
 * pass through by reference; conflicts without a usable verdict stay
 * `review`. A failure of the command is evidence on the finding; only a
 * caller that gives no `resolveConflict` is refused.
 */
export function resolveConflictFindings(
  _vault: string,
  findings: ReadonlyArray<HygieneFinding>,
  opts: ResolveConflictOptions,
): ReadonlyArray<HygieneFinding> {
  requirePolicyOperations(opts, ["resolveConflict"], "resolveConflictFindings");
  const call = resolverCall(findings, opts);
  return call === null ? findings : withVerdicts(findings, opts.resolveConflict(...call));
}

/**
 * {@link resolveConflictFindings} with a command that is awaited, for a
 * process that answers other callers while the resolver runs.
 */
export async function resolveConflictFindingsAwaited(
  _vault: string,
  findings: ReadonlyArray<HygieneFinding>,
  opts: Omit<ResolveConflictOptions, "resolveConflict"> & {
    readonly resolveConflict: ResolveConflictCommandAwaited;
  },
): Promise<ReadonlyArray<HygieneFinding>> {
  requirePolicyOperations(opts, ["resolveConflict"], "resolveConflictFindingsAwaited");
  const call = resolverCall(findings, opts);
  return call === null ? findings : withVerdicts(findings, await opts.resolveConflict(...call));
}

/** The findings with what the resolver answered. */
function withVerdicts(
  findings: ReadonlyArray<HygieneFinding>,
  result: JsonCommandBridgeResult,
): ReadonlyArray<HygieneFinding> {
  if (result.status === "skipped") return findings;
  if (result.status === "error") {
    return Object.freeze(
      findings.map((finding) =>
        finding.detector === "conflicts"
          ? withResolverEvidence(finding, "review", { resolver_error: result.detail })
          : finding,
      ),
    );
  }

  const verdictsRaw =
    result.output !== null && typeof result.output === "object"
      ? ((result.output as { verdicts?: unknown }).verdicts ?? {})
      : {};
  const verdicts =
    verdictsRaw !== null && typeof verdictsRaw === "object"
      ? (verdictsRaw as Record<string, unknown>)
      : {};

  return Object.freeze(
    findings.map((finding) => {
      if (finding.detector !== "conflicts") return finding;
      const verdict = parseVerdict(verdicts[finding.id]);
      if (verdict === null || verdict.action === "flag") {
        const flagEvidence =
          verdict !== null
            ? {
                resolver: {
                  action: "flag",
                  ...(verdict.rationale ? { rationale: verdict.rationale } : {}),
                },
              }
            : {};
        return withResolverEvidence(finding, "review", flagEvidence);
      }
      return withResolverEvidence(finding, verdict.action, {
        resolver: {
          action: verdict.action,
          ...(verdict.winner_value !== undefined ? { winner_value: verdict.winner_value } : {}),
          ...(verdict.rationale !== undefined ? { rationale: verdict.rationale } : {}),
        },
      });
    }),
  );
}
