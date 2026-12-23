import type { TensionRecord } from "../../../core/claims/index.ts";
import { resolveConfiguredSecret } from "../../../core/config.ts";
/**
 * `o2b brain tension <action>` - tension-object lifecycle CLI (Belief
 * lifecycle suite, S2, t_0e3f2bee).
 *
 * Actions:
 *   - `detect [--jaccard <n>] [--path <p>]`  scan the note corpus, persist tensions
 *   - `list [--unresolved]`                 list persisted tensions
 *   - `show <slug>`                         read one tension
 *   - `confirm <slug> [--reason <r>]`       open -> confirmed
 *   - `dismiss <slug> [--reason <r>]`       open|confirmed -> dismissed
 *   - `resolve <slug> [--reason <r>]`       open|confirmed -> resolved
 *   - `verify [<slug>]`                     read-only advisory decision-model verdict
 *                                           (needs the optional `tension` use)
 *
 * CLI mirror of the `brain_tension` MCP tool; both delegate to the core
 * tensions module so the on-disk shape cannot drift. `detect` is the
 * operator trigger that runs the contradiction detector over the
 * configured note corpus (`notes.read_paths`) and persists findings; the
 * other actions triage what detection found.
 */

import { defaultConfigPath, resolveAgentName } from "../../../core/config.ts";
import { normalizeFlagString } from "../../helpers.ts";
import { ok, okJson } from "../../output.ts";
import {
  parse,
  resolveBrainVault,
  openRulePolicy,
  policyGroups,
  vaultMapOperations,
} from "../helpers.ts";
import { restrictToOwner } from "../../../core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../core/runtime/platform-dirs.ts";

const USAGE_ERROR_EXIT = 2;

function usageError(message: string): number {
  process.stderr.write(`error: ${message}\n`);
  return USAGE_ERROR_EXIT;
}

/** Project a tension record into the CLI's snake_cased JSON shape. */
function renderRow(t: TensionRecord): Record<string, unknown> {
  return {
    id: t.id,
    slug: t.slug,
    status: t.status,
    subject_a: t.subjectA,
    subject_b: t.subjectB,
    stance_a: t.stanceA,
    stance_b: t.stanceB,
    detected_count: t.detectedCount,
    resolution_reason: t.resolutionReason,
  };
}

export async function cmdBrainTension(argv: string[]): Promise<number> {
  const { openDecisionModel } = await import("../../../core/decision-model/index.ts");
  const { decisionThresholdsPathFor, verdictFields, verdictLine } =
    await openDecisionModel().groups("config", "verdicts");
  const { flags, positional } = parse(argv, {
    vault: { type: "string" },
    config: { type: "string" },
    agent: { type: "string" },
    reason: { type: "string" },
    jaccard: { type: "string" },
    unresolved: { type: "boolean" },
    json: { type: "boolean" },
  });

  const action = positional[0];
  if (action === undefined) {
    return usageError(
      "brain tension requires an action: detect | list | show | confirm | dismiss | resolve | verify",
    );
  }

  const config = (flags["config"] as string | undefined) ?? defaultConfigPath();
  const vault = resolveBrainVault(flags["vault"] as string | undefined, config);
  const explicitAgent = normalizeFlagString(flags["agent"]);
  const wantsJson = flags["json"] === true;
  const {
    confirmTension,
    detectTensionsInVault,
    dismissTension,
    listTensions,
    listUnresolvedTensions,
    resolveTension,
    showTension,
  } = await (await import("../../../core/claims/index.ts")).openClaims().groups("tensions");

  const transitionArgs = () => ({
    ...(normalizeFlagString(flags["reason"])
      ? { reason: normalizeFlagString(flags["reason"])! }
      : {}),
    ...(explicitAgent ? { agent: explicitAgent } : {}),
    configPath: config,
  });

  try {
    switch (action) {
      case "detect":
      case "scan": {
        const jaccardRaw = normalizeFlagString(flags["jaccard"]);
        let jaccard: number | undefined;
        if (jaccardRaw !== null) {
          const parsed = Number(jaccardRaw);
          if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 1) {
            return usageError("--jaccard must be a number in (0, 1]");
          }
          jaccard = parsed;
        }
        const { tensionNoteWalk } = await (
          await import("../../../core/brain/notes/index.ts")
        )
          .openNotes()
          .walk();
        const noteWalk = tensionNoteWalk(await vaultMapOperations());
        const res = detectTensionsInVault(vault, {
          policy: { ...(await openRulePolicy()), ...(await policyGroups("scope")) },
          platformDirsEnv: processDirsEnv(),
          noteWalk,
          resolveAgentName,
          ...(jaccard !== undefined ? { jaccard } : {}),
          ...(explicitAgent ? { agent: explicitAgent } : {}),
          configPath: config,
        });
        if (wantsJson) {
          okJson({
            created: res.created,
            updated: res.updated,
            scanned_files: res.scannedFiles,
            tensions: res.records.map(renderRow),
          });
        } else {
          ok(
            `scanned ${res.scannedFiles} note(s): ${res.created} created, ` +
              `${res.updated} refreshed`,
          );
        }
        return 0;
      }
      case "list": {
        const rows =
          flags["unresolved"] === true ? listUnresolvedTensions(vault) : listTensions(vault);
        if (wantsJson) {
          okJson({ tensions: rows.map(renderRow) });
        } else if (rows.length === 0) {
          ok(flags["unresolved"] === true ? "no unresolved tensions" : "no tensions");
        } else {
          for (const t of rows) {
            ok(`${t.id} [${t.status}]: ${t.subjectA} vs ${t.subjectB}`);
          }
        }
        return 0;
      }
      case "show": {
        const slug = positional[1];
        if (slug === undefined) return usageError("brain tension show requires a slug");
        const t = showTension(vault, slug);
        if (t === null) {
          process.stderr.write(`error: no tension: ${slug}\n`);
          return 1;
        }
        if (wantsJson) {
          okJson({
            ...renderRow(t),
            subject: t.subject,
            jaccard: t.jaccard,
            quote_a: t.quoteA,
            quote_b: t.quoteB,
            created_at: t.createdAt,
            detected_at: t.detectedAt,
            status_changed_at: t.statusChangedAt,
          });
        } else {
          ok(`${t.id} [${t.status}]: ${t.subjectA} (${t.stanceA}) vs ${t.subjectB} (${t.stanceB})`);
        }
        return 0;
      }
      case "confirm":
      case "dismiss":
      case "resolve": {
        const slug = positional[1];
        if (slug === undefined) return usageError(`brain tension ${action} requires a slug`);
        const fn =
          action === "confirm"
            ? confirmTension
            : action === "dismiss"
              ? dismissTension
              : resolveTension;
        const t = fn(vault, slug, { ...transitionArgs(), resolveAgentName });
        if (wantsJson) {
          okJson(renderRow(t));
        } else {
          ok(`${t.id} -> ${t.status}`);
        }
        return 0;
      }
      case "verify": {
        const slug = positional[1];
        let records: TensionRecord[];
        if (slug !== undefined) {
          const t = showTension(vault, slug);
          if (t === null) {
            process.stderr.write(`error: no tension: ${slug}\n`);
            return 1;
          }
          records = [t];
        } else {
          records = listUnresolvedTensions(vault);
        }
        const { tensionNoteWalk } = await (
          await import("../../../core/brain/notes/index.ts")
        )
          .openNotes()
          .walk();
        const noteWalk = tensionNoteWalk(await vaultMapOperations());
        const { verifyTensions } = await (
          await import("../../../core/claims/index.ts")
        )
          .openClaims()
          .groups("tensionVerdicts");
        const verified = await verifyTensions(vault, records, {
          policy: { ...(await openRulePolicy()), ...(await policyGroups("scope")) },
          noteWalk,
          markSource: processDirsEnv(),
          protectToOwner: restrictToOwner,
          configPath: config,
          env: process.env,
          thresholdsPath: decisionThresholdsPathFor(process.env, defaultConfigPath()),
          resolveSecret: resolveConfiguredSecret,
        });
        if (wantsJson) {
          okJson({
            available: verified.available,
            ...(verified.available ? { mode: verified.mode } : { reason: verified.reason }),
            tensions: verified.rows.map((row) => ({
              ...renderRow(row.item),
              ...verdictFields(row),
            })),
          });
          return 0;
        }
        if (!verified.available) ok(`decision model not available: ${verified.reason}`);
        else if (verified.mode === "shadow") ok("decision model: shadow (verdicts recorded only)");
        if (verified.rows.length === 0) ok("no unresolved tensions");
        for (const row of verified.rows) {
          const t = row.item;
          ok(`${t.id} [${t.status}]: ${t.subjectA} vs ${t.subjectB}`);
          if (row.verdict !== null) ok(`    ${verdictLine(row)}`);
        }
        return 0;
      }
      default:
        return usageError(`unknown tension action: ${action}`);
    }
  } catch (exc) {
    process.stderr.write(`error: ${(exc as Error).message ?? String(exc)}\n`);
    return 1;
  }
}
