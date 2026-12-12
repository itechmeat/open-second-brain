/**
 * Reads of the content repairs and the rule tools that name one session,
 * inside a connection of the shared MCP process: the kill switch of the
 * repairs (`O2B_REPAIRS_OFF`) and the calling session's log a rule's owner
 * quote is looked for in answer for the connection whose work runs, never
 * for the process. These go through `callerEnv()`, so they hold without
 * the process-wide routing of `process.env` too, which this file does not
 * install.
 */

import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { envRepairsOff, repairsOff } from "../../../src/core/repairs/kill-switch.ts";
import { connectionFrom, runInConnection } from "../../../src/core/runtime/connection-context.ts";
import { ownerQuoteOfSession } from "../../../src/mcp/brain/owner-quote.ts";
import type { ServerContext } from "../../../src/mcp/tool-contract.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

const mkTemp = tempDirs();

const SESSION_ID = "6a1f0c2e-3b4d-4e5f-8a9b-0c1d2e3f4a5b";
const OWNER_WORDS = "keep every answer short and plain";

/** A Claude Code session log under a profile folder of its own, holding one owner turn. */
function claudeProfile(): string {
  const profile = mkTemp("o2b-shared-caller-claude-");
  const folder = join(profile, "projects", "-work-plain");
  mkdirSync(folder, { recursive: true });
  const turns = [
    ["user", OWNER_WORDS],
    ["assistant", "Noted."],
  ] as const;
  const lines = turns.map(([role, text], n) =>
    JSON.stringify({
      parentUuid: n === 0 ? null : `turn-${n - 1}`,
      isSidechain: false,
      type: role,
      message:
        role === "user" ? { role, content: text } : { role, content: [{ type: "text", text }] },
      uuid: `turn-${n}`,
      timestamp: new Date(Date.UTC(2026, 11, 1, 9, 0, n)).toISOString(),
      cwd: "/work/plain",
      sessionId: SESSION_ID,
      userType: "external",
      entrypoint: "cli",
      version: "2.1.126",
    }),
  );
  writeFileSync(join(folder, `${SESSION_ID}.jsonl`), `${lines.join("\n")}\n`);
  return profile;
}

describe("shared process: per-session reads of the repairs and rule tools", () => {
  test("the repairs' kill switch is the running session's, not the process's", () => {
    expect(process.env["O2B_REPAIRS_OFF"]).not.toBe("rules-without-subject");
    const session = connectionFrom(
      "c-repairs",
      { ...process.env, O2B_REPAIRS_OFF: "rules-without-subject" },
      "/",
    );
    const inside = runInConnection(session, () => ({
      env: envRepairsOff(),
      merged: repairsOff(null),
    }));
    expect(inside.env.all).toBe(false);
    expect([...inside.env.rules]).toEqual(["rules-without-subject"]);
    expect([...inside.merged.rules]).toEqual(["rules-without-subject"]);
    expect([...envRepairsOff().rules]).not.toContain("rules-without-subject");
  });

  test("a rule's owner quote is looked for in the running session's own log", async () => {
    const profile = claudeProfile();
    // The process itself names no session: outside the connection no log is read.
    expect(process.env["CLAUDE_CODE_SESSION_ID"]).not.toBe(SESSION_ID);
    const ctx = {
      reach: "local",
      configPath: null,
      ruleScope: { harness: "claude-code" },
    } as unknown as ServerContext;
    const session = connectionFrom(
      "c-quote",
      {
        ...process.env,
        CLAUDE_CODE_SESSION_ID: SESSION_ID,
        CLAUDE_CONFIG_DIR: profile,
        HOME: mkTemp("o2b-shared-caller-home-"),
      },
      "/",
    );
    const found = await runInConnection(session, () => ownerQuoteOfSession(ctx, OWNER_WORDS));
    expect(found).toBeNull();
    const madeUp = await runInConnection(session, () =>
      ownerQuoteOfSession(ctx, "a sentence the owner never wrote"),
    );
    expect(typeof madeUp).toBe("string");
  });
});
