/**
 * What the capture boundary says of a message as the hook received it. The
 * hook asks only when hiding a credential changed the message, because a
 * pattern that matches the hidden part no longer sees it later.
 */

import { defaultConfigPath } from "../../src/core/config.ts";
import { processDirsEnv } from "../../src/core/runtime/index.ts";
import { resolveHookTarget } from "./hook-vault.ts";

/**
 * Whether the message is to be kept out of the brain. True also when its
 * exclusions cannot be read, the vault that holds them being away included.
 */
export async function suppressedAsReceived(text: string): Promise<boolean> {
  try {
    const target = resolveHookTarget();
    if (target === null || target.missing !== undefined || target.config === null) return true;
    const configPath = defaultConfigPath();
    const { openPolicy } = await import("../../src/core/brain/policy/index.ts");
    const { openRules } = await import("../../src/core/rules/index.ts");
    const { buildCaptureBoundary } = await openRules().groups("capture");
    const policy = openPolicy({ vault: target.vault, configPath });
    try {
      const boundary = buildCaptureBoundary(
        target.vault,
        { platformDirsEnv: processDirsEnv(), policy: await policy.rulePolicy() },
        configPath,
      );
      return boundary.suppressMessage(text);
    } finally {
      policy.close();
    }
  } catch {
    return true;
  }
}
