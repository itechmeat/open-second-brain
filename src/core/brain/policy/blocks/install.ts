/**
 * The `install:` block - the two settings that parameterise GENERATED
 * install and hook output.
 *
 * One reason to change: what a generated artifact needs to know that the
 * machine running the generator cannot answer. Both keys are here rather
 * than in the machine-local `config.yaml` for the same reason: install
 * verification works by RE-CONSTRUCTION, never a stored hash, so two
 * machines that clone one vault must reconstruct the same bytes. A knob
 * that lived only on one machine would make the other report drift it
 * cannot explain and re-apply a file that was already correct.
 *
 * Out-of-range values are hard errors, following `../field-checks.ts`: a
 * clamped timeout would be indistinguishable from the operator never
 * having set one, and the operator would believe a bound is in force
 * that is not.
 */

import type { BrainInstallConfig } from "../../types.ts";
import { BrainConfigError } from "../../../paths/index.ts";
import { describe } from "../../../text/index.ts";
import { readBoundedInt } from "../field-checks.ts";
import { openBlock, warnUnknownKeys, type BlockParseContext } from "../key-index.ts";
import {
  INSTALL_HOOK_TIMEOUT_SECONDS_MAX,
  INSTALL_HOOK_TIMEOUT_SECONDS_MIN,
  INSTALL_TOOL_PROFILE_NAMES,
} from "../../../paths/index.ts";

export {
  BRAIN_INSTALL_DEFAULTS,
  INSTALL_HOOK_TIMEOUT_SECONDS_DEFAULT,
  INSTALL_HOOK_TIMEOUT_SECONDS_MAX,
  INSTALL_HOOK_TIMEOUT_SECONDS_MIN,
  INSTALL_TOOL_PROFILE_DEFAULT,
  INSTALL_TOOL_PROFILE_NAMES,
} from "../../../paths/index.ts";

const BLOCK = "install";

const KNOWN_KEYS = ["hook_timeout_seconds", "tool_profile"] as const;

export function parseInstallBlock(ctx: BlockParseContext): BrainInstallConfig | undefined {
  const map = openBlock(ctx, BLOCK);
  if (map === undefined) return undefined;

  const hookTimeoutSeconds = readBoundedInt(
    map,
    "hook_timeout_seconds",
    INSTALL_HOOK_TIMEOUT_SECONDS_MIN,
    INSTALL_HOOK_TIMEOUT_SECONDS_MAX,
    `${BLOCK}.hook_timeout_seconds`,
    ctx.source,
  );

  let toolProfile: string | undefined;
  if ("tool_profile" in map) {
    const raw = map["tool_profile"];
    if (typeof raw !== "string" || !INSTALL_TOOL_PROFILE_NAMES.includes(raw)) {
      throw new BrainConfigError(
        `must name a tool-surface profile (${INSTALL_TOOL_PROFILE_NAMES.join(", ")}); ` +
          `got ${describe(raw)}`,
        `${BLOCK}.tool_profile`,
        ctx.source,
      );
    }
    toolProfile = raw;
  }

  warnUnknownKeys(ctx, map, KNOWN_KEYS, BLOCK);
  return Object.freeze({
    ...(hookTimeoutSeconds !== undefined ? { hook_timeout_seconds: hookTimeoutSeconds } : {}),
    ...(toolProfile !== undefined ? { tool_profile: toolProfile } : {}),
  });
}

/**
 * This block ships no `resolveInstall(cfg)` sibling, unlike every other
 * block here, and the omission is deliberate. Its only consumer -
 * `src/core/install/settings.ts` - sits in the MIDDLE of a four-tier
 * ladder and has to tell "the vault block set this key" from "the vault
 * block did not", because the answer decides whether the user-level tier
 * gets to speak. A resolved value cannot express that distinction: it
 * has already folded the two into one number. The consumer therefore
 * reads the raw block and falls back to {@link BRAIN_INSTALL_DEFAULTS}
 * itself, at the bottom of the ladder where the default belongs.
 */
