import { defaultConfigPath } from "../../../core/config.ts";
import { searchConfigOperations } from "../../helpers.ts";
import { permissionWarningSinkFor } from "../../../core/runtime/permission-warnings.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../core/runtime/markdown-neutralize-mode.ts";
import {
  buildOperatorSnapshot,
  renderOperatorSnapshot,
} from "../../../core/brain/temporal/operator-snapshot.ts";
import {
  brainVerbContext,
  parse,
  doctorReadOperations,
  openRulePolicy,
  snapshotHygieneScan,
} from "../helpers.ts";
import { fail } from "../../output.ts";
import { restrictToOwner } from "../../../core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../core/runtime/platform-dirs.ts";
import { loadDiagnosticHost } from "../../../core/serving/index.ts";

/**
 * `o2b brain status` - unified operator status snapshot (O3). Composes
 * doctor, semantic health, hygiene, stale scan, review candidates, active
 * profile, and state-file health into one readable snapshot. Every problem
 * line carries the exact next command to run (from the diagnostics-signal
 * definition). A healthy vault prints a compact all-clear. Read-only.
 */
export async function cmdBrainStatus(argv: string[]): Promise<number> {
  const { flags } = parse(argv, {
    vault: { type: "string" },
    json: { type: "boolean" },
  });
  // `null` with no vault configured: the snapshot covers the store (D14).
  const { config, vault } = brainVerbContext(flags, { vault: "optional" });

  let snapshot;
  try {
    const diagnosticHost = await loadDiagnosticHost();
    const { attestationIndexStampReader } = await (
      await import("../../../core/search/index.ts")
    )
      .openSearch()
      .stamp();
    const policy = { ...(await openRulePolicy()), ...(await doctorReadOperations()) };
    const searchOperations = await searchConfigOperations(config);
    const { runDoctor } = await (
      await import("../../../core/brain/doctor/index.ts")
    )
      .openDoctor()
      .pass();
    snapshot = await buildOperatorSnapshot(vault, {
      policy,
      platformDirsEnv: processDirsEnv(),
      warn: permissionWarningSinkFor(vault, config),
      protectToOwner: restrictToOwner,
      configPath: config,
      searchOperations,
      hygieneScan: await snapshotHygieneScan(),
      doctorPass: (target, options) =>
        runDoctor(
          target,
          {
            configPath: defaultConfigPath(),
            policy,
            env: process.env,
            ...options,
            issuesOnly: true,
            readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
            protectToOwner: restrictToOwner,
            platformDirsEnv: processDirsEnv(),
            readIndexStamp: attestationIndexStampReader(processDirsEnv()),
            host: diagnosticHost,
            searchOperations,
          },
          config,
        ),
    });
  } catch (exc) {
    return fail(`status failed: ${(exc as Error).message ?? exc}`);
  }

  if (flags["json"]) {
    process.stdout.write(JSON.stringify(snapshot, null, 2) + "\n");
    return 0;
  }

  process.stdout.write(renderOperatorSnapshot(snapshot));
  return 0;
}
