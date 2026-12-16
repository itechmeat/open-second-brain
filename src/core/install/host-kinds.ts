import { PLUGIN_HOST_ID, type SetupHostId } from "../paths/index.ts";
export type { SetupHostId } from "../paths/index.ts";

export interface PluginHostKind {
  readonly kind: "plugin";
  readonly step: string;
  readonly guide: string;
}

export type HostKind = { readonly kind: "adapter" } | PluginHostKind | { readonly kind: "print" };

const pluginStep = (host: string, guide: string): PluginHostKind => ({
  kind: "plugin",
  step: `Install Open Second Brain through the ${host} plugin system. See ${guide}.`,
  guide,
});

export const HOST_KINDS: Readonly<Record<SetupHostId, HostKind>> = Object.freeze({
  aider: { kind: "adapter" },
  codex: { kind: "adapter" },
  "copilot-cli": { kind: "adapter" },
  cursor: { kind: "adapter" },
  "gemini-cli": { kind: "adapter" },
  generic: { kind: "print" },
  grok: { kind: "adapter" },
  kiro: { kind: "adapter" },
  opencode: { kind: "adapter" },
  pi: { kind: "adapter" },
  [PLUGIN_HOST_ID.claudeCode]: pluginStep("Claude Code", "install/claudecode.md"),
  [PLUGIN_HOST_ID.hermes]: pluginStep("Hermes", "install/hermes.md"),
  [PLUGIN_HOST_ID.openclaw]: pluginStep("OpenClaw", "install/openclaw.md"),
  [PLUGIN_HOST_ID.zcode]: pluginStep("ZCode", "install/zcode.md"),
});
