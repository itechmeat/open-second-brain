/**
 * The project and the state of the checkout a command records with a
 * session digest or a handoff (change session-start-context, design D4):
 * the folder's project, by the rule every record follows, and one bounded
 * probe of its repository.
 */

import { recordOriginOf } from "../../core/brain/record-origin.ts";
import { callerLinkConfigPaths, readDeviceId } from "../../core/config.ts";
import type { CheckoutState } from "../../core/project-history/index.ts";

export async function commandCheckout(
  dir: string,
  vault: string,
  configPath: string,
): Promise<{ readonly project?: string; readonly workspace: CheckoutState | null }> {
  const { project } = recordOriginOf(dir, vault, null, callerLinkConfigPaths());
  const { openProjectHistory } = await import("../../core/project-history/index.ts");
  const { readCheckoutState } = await openProjectHistory().repository();
  const workspace = readCheckoutState(dir, {
    project: project ?? null,
    device: readDeviceId(configPath),
  });
  return { ...(project !== undefined ? { project } : {}), workspace };
}
