import { resolveAgentName } from "../../../core/config.ts";
import { setPinned } from "../../../core/delivery/pin.ts";
import { BrainPreferenceNotFoundError } from "../../../core/rules/apply-evidence.ts";
import { brainVerbContext, parse, openRulePolicy } from "../helpers.ts";
import { fail, ok, okJson } from "../../output.ts";
import { normalizeFlagString } from "../../helpers.ts";

async function pinOrUnpin(argv: string[], value: boolean): Promise<number> {
  const { flags } = parse(argv, {
    vault: { type: "string" },
    id: { type: "string" },
    json: { type: "boolean" },
  });
  // Normalise once so `setPinned` and the slug rendering both see the
  // same trimmed value — passing an untrimmed `"  pref-foo  "` into
  // `setPinned` previously failed deep inside path resolution.
  const id = normalizeFlagString(flags["id"]);
  if (id === null) {
    return fail(`brain ${value ? "pin" : "unpin"} missing required flag: --id`);
  }
  // `null` with no vault configured: the flip is a store record (D14).
  const { config, vault } = brainVerbContext(flags, { vault: "optional" });
  const agent = resolveAgentName(config);

  try {
    const policy = await openRulePolicy();
    const out = setPinned(vault, id, value, { policy, configPath: config, agent });
    const slug = id.replace(/^pref-/, "");
    const label = value ? "pinned" : "unpinned";
    const idemLabel = value ? "already pinned" : "already unpinned";
    if (flags["json"]) {
      okJson({ id: `pref-${slug}`, changed: out.changed, pinned: value });
    } else if (out.changed) {
      ok(`${label}: pref-${slug}`);
    } else {
      ok(`${idemLabel}: pref-${slug}`);
    }
    return 0;
  } catch (exc) {
    if (exc instanceof BrainPreferenceNotFoundError) {
      process.stderr.write(`${exc.message}\n`);
      return 2;
    }
    return fail(`${value ? "pin" : "unpin"} failed: ${(exc as Error).message ?? exc}`);
  }
}

export async function cmdBrainPin(argv: string[]): Promise<number> {
  return pinOrUnpin(argv, true);
}
export async function cmdBrainUnpin(argv: string[]): Promise<number> {
  return pinOrUnpin(argv, false);
}
