/**
 * Test helper: a Claude Code session log of one session under a profile
 * folder, as the host keeps it, for the relayed rename (design D3): the
 * server finds the owner's words in the user turns of the calling
 * session's log. Every folder is minted by the caller's `mkTemp`, which
 * removes it after the file.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The session id every log of this helper names. */
export const CLAUDE_SESSION_ID = "0b5e8c2a-1f00-4c3e-9a7d-5e6f7a8b9c0d";

/** A session log with `turns`; its environment (session id and profile) and a home folder. */
export function claudeSession(
  mkTemp: (prefix: string) => string,
  turns: ReadonlyArray<readonly ["user" | "assistant", string]>,
  start: number = Date.UTC(2026, 10, 2, 9, 0, 0),
): {
  readonly env: Record<string, string>;
  readonly home: string;
} {
  const profile = mkTemp("osb-pulse-claude-profile-");
  const folder = join(profile, "projects", "-work-golden-fish");
  mkdirSync(folder, { recursive: true });
  const lines = turns.map(([role, text], n) =>
    JSON.stringify({
      parentUuid: n === 0 ? null : `turn-${n - 1}`,
      isSidechain: false,
      type: role,
      message:
        role === "user" ? { role, content: text } : { role, content: [{ type: "text", text }] },
      uuid: `turn-${n}`,
      timestamp: new Date(start + n * 1000).toISOString(),
      cwd: "/work/golden-fish",
      sessionId: CLAUDE_SESSION_ID,
      userType: "external",
      entrypoint: "cli",
      version: "2.1.126",
    }),
  );
  writeFileSync(join(folder, `${CLAUDE_SESSION_ID}.jsonl`), `${lines.join("\n")}\n`);
  return {
    env: { CLAUDE_CODE_SESSION_ID: CLAUDE_SESSION_ID, CLAUDE_CONFIG_DIR: profile },
    home: mkTemp("osb-pulse-claude-home-"),
  };
}
