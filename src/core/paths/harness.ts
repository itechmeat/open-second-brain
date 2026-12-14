/**
 * The harness vocabulary: every runtime that can launch the MCP server,
 * each install target plus the runtimes that have no install adapter.
 *
 * A leaf of the paths module: the scoped-rule identity
 * (`brain/scope-identity.ts`) resolves a harness scope from these ids,
 * and the scoped rules (`brain/scoped-rules.ts`) re-export them so every
 * importer keeps its path.
 */

/**
 * Every runtime that can launch `o2b mcp`: each install target plus
 * Claude Code, Hermes and OpenClaw, which have no install adapter.
 */
export const HARNESS_ID = Object.freeze({
  aider: "aider",
  claudeCode: "claude-code",
  codex: "codex",
  copilotCli: "copilot-cli",
  cursor: "cursor",
  geminiCli: "gemini-cli",
  generic: "generic",
  grok: "grok",
  hermes: "hermes",
  kiro: "kiro",
  openclaw: "openclaw",
  opencode: "opencode",
  pi: "pi",
} as const);

export type HarnessId = (typeof HARNESS_ID)[keyof typeof HARNESS_ID];

/** The harness ids, alphabetical (the order the CLI error lists them in). */
export const HARNESS_IDS: ReadonlyArray<HarnessId> = Object.freeze([
  HARNESS_ID.aider,
  HARNESS_ID.claudeCode,
  HARNESS_ID.codex,
  HARNESS_ID.copilotCli,
  HARNESS_ID.cursor,
  HARNESS_ID.geminiCli,
  HARNESS_ID.generic,
  HARNESS_ID.grok,
  HARNESS_ID.hermes,
  HARNESS_ID.kiro,
  HARNESS_ID.openclaw,
  HARNESS_ID.opencode,
  HARNESS_ID.pi,
]);

export function isHarnessId(value: unknown): value is HarnessId {
  return typeof value === "string" && (HARNESS_IDS as ReadonlyArray<string>).includes(value);
}
