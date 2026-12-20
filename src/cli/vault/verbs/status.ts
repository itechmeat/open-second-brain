/**
 * `o2b vault status` — one-shot view of the vault-scope policy.
 *
 * Walks the vault under the active rule set and prints inclusion
 * counts plus a per-rule list of excluded directories. Anchored in
 * `docs/plans/2026-05-19-vault-scope-design.md` §7.1.
 *
 * The counts are what the INDEX would see: since v1.46.0 the walk
 * applies the index-admission filter the search walker always applied,
 * so this verb no longer reports coverage for paths the indexer
 * refuses.
 */

import { defaultConfigPath } from "../../../core/config.ts";
import { permissionWarningSinkFor } from "../../../core/runtime/permission-warnings.ts";
import { CliError, parseFlags } from "../../argparse.ts";
import { resolveBrainVault } from "../../brain/helpers.ts";
import { fail, info, writeJson } from "../../output.ts";

export async function cmdVaultStatus(argv: ReadonlyArray<string>): Promise<number> {
  const { flags } = parseFlags(argv, {
    vault: { type: "string" },
    json: { type: "boolean" },
  });
  const config = defaultConfigPath();
  let vault: string;
  try {
    vault = resolveBrainVault(flags["vault"] as string | undefined, config);
  } catch (exc) {
    if (exc instanceof CliError) return fail(exc.message);
    throw exc;
  }
  try {
    const { openPolicy } = await import("../../../core/brain/policy/index.ts");
    const policy = openPolicy({
      vault,
      configPath: config,
      warn: permissionWarningSinkFor(vault, config),
    });
    try {
      const group = await policy.scope();
      const rules = group.resolveVaultScope();
      const walked = group.walkVaultScope(rules);
      const writeJsonResult = () => {
        if (flags["json"]) {
          writeJson({
            vault,
            ignore_source: rules.source,
            rules: rules.rules.ignore.map((r) => ({ raw: r.raw, kind: r.kind })),
            // `null`, never `[]`: a machine caller must be able to tell "no
            // allowlist declared" from "an allowlist that admits nothing",
            // which the config parser refuses to blur.
            include_paths: rules.includePaths === null ? null : [...rules.includePaths],
            included: { files: walked.includedFiles, dirs: walked.includedDirs },
            excluded: {
              dirs: walked.excludedDirs.map(renderExcluded),
              files: walked.excludedFiles.map(renderExcluded),
            },
          });
          return 0;
        }
        info(`vault:         ${vault}`);
        info(`ignore source: ${rules.source}`);
        if (rules.includePaths !== null) {
          info(`include roots: ${rules.includePaths.join(", ")}`);
        }
        info("");
        info(`included: ${walked.includedFiles} files, ${walked.includedDirs} directories`);
        info(
          `excluded: ${walked.excludedDirs.length} directories, ${walked.excludedFiles.length} files`,
        );
        if (walked.excludedDirs.length > 0) {
          info("");
          info("excluded directories:");
          for (const d of walked.excludedDirs)
            info(`  ${d.relPath.padEnd(30)} ${describeRefusal(d)}`);
        }
        if (walked.excludedFiles.length > 0) {
          info("");
          info("excluded files:");
          for (const f of walked.excludedFiles)
            info(`  ${f.relPath.padEnd(30)} ${describeRefusal(f)}`);
        }
        return 0;
      };
      return writeJsonResult();
    } finally {
      policy.close();
    }
  } catch (exc) {
    return fail(`vault status failed: ${(exc as Error).message ?? exc}`);
  }
}

interface Excluded {
  readonly relPath: string;
  readonly rule: { readonly raw: string; readonly kind: string } | null;
  readonly reason: string;
}

function renderExcluded(entry: Excluded): Record<string, unknown> {
  return {
    rel_path: entry.relPath,
    reason: entry.reason,
    rule: entry.rule === null ? null : entry.rule.raw,
    kind: entry.rule === null ? null : entry.rule.kind,
  };
}

/**
 * One line per refusal, naming what an operator would have to change.
 * A rule that fired is printed; a refusal with no rule behind it says
 * which polarity refused, because there is no entry to point at.
 */
function describeRefusal(entry: Excluded): string {
  if (entry.rule !== null) return `rule ${entry.rule.raw} (${entry.rule.kind})`;
  return `reason ${entry.reason}`;
}
