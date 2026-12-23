/**
 * `o2b brain lifecycle <action>` - cross-type tombstone + supersede +
 * correct lifecycle CLI (Belief lifecycle suite, Track A anchor,
 * t_7d5a3589; correct verb from truth-correctable-time-aware).
 *
 * Actions:
 *   - `tombstone <path> --reason <r> [--superseded-by <id>]`
 *   - `supersede <predecessor> <successor> [--reason <r>]`
 *   - `temporal-replace <predecessor> <successor> --at <T>`
 *   - `tip <id>`            resolve a supersede chain to its live tip
 *   - `curator [--high-use-min <n>]`  read slices over observed-use verdicts
 *   - `correct <target> [--value <v>] [--successor <id>] [--flatly-wrong]
 *     [--window-end <T>] [--reason <r>] [--apply]`
 *
 * CLI mirror of the `brain_lifecycle` MCP tool; both delegate to the
 * core lifecycle module so the on-disk shape cannot drift.
 */

import { defaultConfigPath, resolveDeviceId } from "../../../core/config.ts";
import { openClaimGraphStorePages } from "./claims.ts";
import { normalizeFlagString } from "../../helpers.ts";
import { ok, okJson } from "../../output.ts";
import { openRulePolicy, parse, resolveBrainVault, retargetOperations } from "../helpers.ts";
import { resolveAgentName } from "../../../core/config.ts";
import { appendDecisionChangeReceipt } from "../../../core/commitments/decisions/receipts.ts";

// The host operations of the lifecycle writes (`TombstoneHost`): the
// configuration's agent resolver and the decision-change receipt append.
const LIFECYCLE_HOST = Object.freeze({
  resolveAgentName: (configPath?: string) => resolveAgentName(configPath),
  appendDecisionChangeReceipt,
});

const USAGE_ERROR_EXIT = 2;

function usageError(message: string): number {
  process.stderr.write(`error: ${message}\n`);
  return USAGE_ERROR_EXIT;
}

/** Project curator slice rows into the CLI's snake_cased JSON shape. */
function renderCuratorRows(
  rows: ReadonlyArray<{
    key: string;
    reuse: { used: number; ignored: number; contradicted: number };
  }>,
): unknown[] {
  return rows.map((r) => ({
    key: r.key,
    used: r.reuse.used,
    ignored: r.reuse.ignored,
    contradicted: r.reuse.contradicted,
  }));
}

export async function cmdBrainLifecycle(argv: string[]): Promise<number> {
  const rules = await (
    await import("../../../core/rules/index.ts")
  )
    .openRules()
    .groups("lifecycle");
  const { flags, positional } = parse(argv, {
    vault: { type: "string" },
    config: { type: "string" },
    agent: { type: "string" },
    reason: { type: "string" },
    "superseded-by": { type: "string" },
    "high-use-min": { type: "string" },
    at: { type: "string" },
    value: { type: "string" },
    successor: { type: "string" },
    "window-end": { type: "string" },
    "flatly-wrong": { type: "boolean" },
    apply: { type: "boolean" },
    json: { type: "boolean" },
  });

  const action = positional[0];
  if (action === undefined) {
    return usageError(
      "brain lifecycle requires an action: tombstone | supersede | temporal-replace | tip | curator | correct",
    );
  }

  const config = (flags["config"] as string | undefined) ?? defaultConfigPath();
  const vault = resolveBrainVault(flags["vault"] as string | undefined, config);
  const explicitAgent = normalizeFlagString(flags["agent"]);
  const wantsJson = flags["json"] === true;
  const policy = await openRulePolicy();

  try {
    switch (action) {
      case "tombstone": {
        const path = positional[1];
        if (path === undefined) {
          return usageError("brain lifecycle tombstone requires a note path");
        }
        const reason = normalizeFlagString(flags["reason"]);
        if (!reason) {
          return usageError("brain lifecycle tombstone requires --reason <text>");
        }
        const supersededBy = normalizeFlagString(flags["superseded-by"]);
        const res = rules.tombstone({
          policy,
          host: LIFECYCLE_HOST,
          vault,
          path,
          reason,
          ...(supersededBy ? { supersededBy } : {}),
          ...(explicitAgent ? { agent: explicitAgent } : {}),
          configPath: config,
        });
        if (wantsJson) {
          okJson({
            changed: res.changed,
            path: res.path,
            tombstoned: res.state.tombstoned,
            superseded_by: res.state.supersededBy,
          });
        } else {
          ok(res.changed ? `tombstoned ${res.path}` : `already tombstoned: ${res.path}`);
        }
        return 0;
      }
      case "supersede": {
        const predecessor = positional[1];
        const successor = positional[2];
        if (predecessor === undefined || successor === undefined) {
          return usageError("brain lifecycle supersede requires <predecessor> <successor>");
        }
        const reason = normalizeFlagString(flags["reason"]);
        const res = rules.supersede({
          policy,
          host: LIFECYCLE_HOST,
          vault,
          predecessor,
          successor,
          ...(reason ? { reason } : {}),
          ...(explicitAgent ? { agent: explicitAgent } : {}),
          configPath: config,
        });
        if (wantsJson) {
          okJson({
            changed: res.changed,
            path: res.path,
            superseded_by: res.state.supersededBy,
          });
        } else {
          ok(
            res.changed
              ? `superseded ${res.path} -> ${res.state.supersededBy}`
              : `already tombstoned: ${res.path}`,
          );
        }
        return 0;
      }
      case "temporal-replace": {
        const predecessor = positional[1];
        const successor = positional[2];
        if (predecessor === undefined || successor === undefined) {
          return usageError("brain lifecycle temporal-replace requires <predecessor> <successor>");
        }
        const at = normalizeFlagString(flags["at"]);
        if (!at) {
          return usageError(
            "brain lifecycle temporal-replace requires --at <ISO-8601 instant or YYYY-MM-DD>",
          );
        }
        const res = rules.temporalReplace({
          host: LIFECYCLE_HOST,
          vault,
          predecessor,
          successor,
          at,
          ...(explicitAgent ? { agent: explicitAgent } : {}),
          configPath: config,
        });
        if (wantsJson) {
          okJson({
            at: res.at,
            predecessor: res.predecessor,
            successor: res.successor,
            agent: res.agent,
          });
        } else {
          ok(`temporal-replace ${res.predecessor} -> ${res.successor} at ${res.at}`);
        }
        return 0;
      }
      case "correct": {
        const target = positional[1];
        if (target === undefined) {
          return usageError("brain lifecycle correct requires a target path");
        }
        const value = normalizeFlagString(flags["value"]) ?? undefined;
        const successor = normalizeFlagString(flags["successor"]) ?? undefined;
        const windowEnd = normalizeFlagString(flags["window-end"]) ?? undefined;
        const reason = normalizeFlagString(flags["reason"]) ?? undefined;
        const flatlyWrong = flags["flatly-wrong"] === true;
        // Dry run is the DEFAULT; --apply runs the sweep for real.
        const dryRun = flags["apply"] !== true;
        // The mention retarget, with the scope and the page writers it reads.
        const retarget = await retargetOperations();
        const claimGraphStorePages = await openClaimGraphStorePages();
        const res = rules.correct({
          policy,
          vault,
          host: {
            ...LIFECYCLE_HOST,
            claimGraphStorePages,
            resolveDeviceId,
            retargetWikilinks: (root, configPath, retargets, options) =>
              retarget.retargetWikilinks(root, configPath, retargets, {
                ...options,
                policy: retarget,
              }),
          },
          target,
          ...(value !== undefined ? { value } : {}),
          ...(successor !== undefined ? { successor } : {}),
          ...(windowEnd !== undefined ? { windowEnd } : {}),
          ...(reason !== undefined ? { reason } : {}),
          flatlyWrong,
          dryRun,
          ...(explicitAgent ? { agent: explicitAgent } : {}),
          configPath: config,
        });
        const payload = {
          bundle_id: res.bundleId,
          dry_run: res.dryRun,
          blast_radius: {
            target: res.blastRadius.target,
            replaced_by: res.blastRadius.replacedBy,
            contests: res.blastRadius.contests,
            mentions: res.blastRadius.mentions,
            claims: res.blastRadius.claims,
          },
          retirements: res.retirements.map((r) => ({
            path: r.path,
            end_state: r.endState,
            valid_until: r.validUntil,
            reason_code: r.reasonCode,
            changed: r.changed,
          })),
          retarget: res.retarget,
          ledger: res.ledger,
          receipts: res.receipts,
        };
        if (wantsJson) {
          okJson(payload);
        } else {
          ok(
            `${res.dryRun ? "dry run" : "applied"} correction bundle ${res.bundleId}: ` +
              `${res.retirements.length} retirement(s), ${res.retarget.rewritten.length} mention file(s) rewritten, ` +
              `${res.ledger.length} ledger event(s), ${res.receipts.length} receipt(s)`,
          );
        }
        return 0;
      }
      case "tip": {
        const id = positional[1];
        if (id === undefined) {
          return usageError("brain lifecycle tip requires an id");
        }
        const res = rules.resolveChainTipInVault(vault, id);
        if (wantsJson) {
          okJson({
            tip: res.tip,
            steps: res.steps,
            cycle: res.cycle,
            resolved_all: res.resolvedAll,
          });
        } else {
          ok(`tip: ${res.tip} (${res.steps} hop${res.steps === 1 ? "" : "s"})`);
        }
        return 0;
      }
      case "curator": {
        const highUseMinRaw = normalizeFlagString(flags["high-use-min"]);
        const highUseMin = highUseMinRaw === null ? undefined : Number(highUseMinRaw);
        if (highUseMin !== undefined && (!Number.isFinite(highUseMin) || highUseMin < 0)) {
          return usageError("brain lifecycle curator --high-use-min must be a non-negative number");
        }
        const slices = rules.curatorSlices(vault, highUseMin !== undefined ? { highUseMin } : {});
        if (wantsJson) {
          okJson({
            injected_never_used: renderCuratorRows(slices.injectedNeverUsed),
            contradicted: renderCuratorRows(slices.contradicted),
            high_used: renderCuratorRows(slices.highUsed),
          });
        } else {
          ok(
            `injected-never-used: ${slices.injectedNeverUsed.length}, ` +
              `contradicted: ${slices.contradicted.length}, ` +
              `high-used: ${slices.highUsed.length}`,
          );
        }
        return 0;
      }
      default:
        return usageError(`unknown lifecycle action: ${action}`);
    }
  } catch (exc) {
    process.stderr.write(`error: ${(exc as Error).message ?? String(exc)}\n`);
    return 1;
  }
}
