import { defaultConfigPath, readDeviceId, resolveAgentName } from "../../../core/config.ts";
import { searchConfigOperations } from "../../helpers.ts";
import { permissionWarningSinkFor } from "../../../core/runtime/permission-warnings.ts";
import { captureSessionLifecycleEvent } from "../../../core/brain/session-lifecycle.ts";
import { readHookInput } from "../../../../hooks/lib/stdin.ts";
import { fail, ok, okJson } from "../../output.ts";
import {
  packStampOperations,
  parse,
  resolveBrainVault,
  openRulePolicy,
  captureMarkerOperations,
} from "../helpers.ts";
import { restrictToOwner } from "../../../core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../core/runtime/platform-dirs.ts";

export async function cmdBrainSessionHook(argv: string[]): Promise<number> {
  const { flags } = parse(argv, {
    vault: { type: "string" },
    agent: { type: "string" },
    "dry-run": { type: "boolean" },
    json: { type: "boolean" },
  });
  const config = defaultConfigPath();
  let payload: unknown;
  try {
    payload = await readHookInput();
  } catch (err) {
    return fail(`session-hook failed to read stdin: ${(err as Error).message ?? err}`);
  }

  try {
    const vault = resolveBrainVault(flags["vault"] as string | undefined, config);
    const agent = typeof flags["agent"] === "string" ? flags["agent"] : resolveAgentName(config);
    const result = await captureSessionLifecycleEvent(vault, payload, {
      policy: { ...(await openRulePolicy()), ...(await captureMarkerOperations()) },
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
      warn: permissionWarningSinkFor(vault, config),
      protectToOwner: restrictToOwner,
      agent,
      configPath: config,
      stampReads: await packStampOperations(),
      env: process.env,
      dryRun: Boolean(flags["dry-run"]),
      searchOperations: await searchConfigOperations(config),
    });
    if (flags["json"]) okJson({ ...result });
    else
      ok(
        `session-hook: ${result.event} created=${result.signals_created} deduped=${result.signals_deduped}`,
      );
    return 0;
  } catch (err) {
    return fail(`session-hook failed: ${(err as Error).message ?? err}`);
  }
}
