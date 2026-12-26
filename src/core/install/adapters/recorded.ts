/**
 * The adapters of the hosts a vault's manifest records, and no other: a
 * check of what is registered here has nothing to ask a host that is not.
 */
import type { InstallTargetId } from "../../paths/index.ts";
import { readManifest } from "../manifest.ts";
import { defaultRegistry, type Registry } from "../registry.ts";

/** One module per host; loading it registers its adapter (`all.ts`). */
const MODULES: Readonly<Record<InstallTargetId, () => Promise<unknown>>> = {
  aider: () => import("./aider.ts"),
  codex: () => import("./codex.ts"),
  "copilot-cli": () => import("./copilot-cli.ts"),
  cursor: () => import("./cursor.ts"),
  "gemini-cli": () => import("./gemini-cli.ts"),
  generic: () => import("./generic.ts"),
  grok: () => import("./grok.ts"),
  kiro: () => import("./kiro.ts"),
  opencode: () => import("./opencode.ts"),
  pi: () => import("./pi.ts"),
};

/** The registry, with the adapter of every host recorded for `vault` in it. */
export async function registerRecordedAdapters(vault: string): Promise<Registry> {
  const { installs } = readManifest(vault);
  const recorded = Object.entries(MODULES).filter(([target]) => Object.hasOwn(installs, target));
  await Promise.all(recorded.map(([, load]) => load()));
  return defaultRegistry;
}
