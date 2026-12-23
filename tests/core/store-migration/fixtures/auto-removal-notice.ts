/** Test adapter for the light part of the automatic removal: the setting comes from the machine config. */
import { resolveAutoLegacyRemoval } from "../../../../src/core/config.ts";
import * as real from "../../../../src/core/store-migration/auto-removal-notice.ts";
import { migrationSite } from "../../../helpers/store-migration-site.ts";

export function shouldStartAutoLegacyRemoval(vault: string, now: Date): boolean {
  return real.shouldStartAutoLegacyRemoval(vault, migrationSite(), resolveAutoLegacyRemoval(), now);
}

export function takeAutoRemovalNotice(
  vault: string,
  now: Date = new Date(),
): real.AutoRemovalNotice | null {
  return real.takeAutoRemovalNotice(vault, migrationSite(), resolveAutoLegacyRemoval(), now);
}
