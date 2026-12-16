/**
 * The discovery sweep against a machine config this process cannot read
 * (review of PR 391, comment 2): a config that is present and cannot be
 * read or parsed is named among the setting's problems, so the discovery
 * result's `unreadable` holds one line for it in fixed words that hold
 * nothing of the file's content, and the sweep goes on - the environment
 * twin is still parsed and the usable roots are still walked. A config
 * that is absent is no problem.
 *
 * Every fixture is synthetic and lives under a temp folder the test
 * removes.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readBoardDreamLogs } from "../../../../src/core/board/dream-reads.ts";
import {
  discoverSessions,
  type SessionDiscovery,
} from "../../../../src/core/brain/sessions/discover.ts";
import { SESSION_RUNTIME_ID } from "../../../../src/core/runtime/host-facts.ts";
import { makeStoreEnv } from "../../store/fixtures/store-env.ts";
import { BOARD_HOST } from "../../../../src/core/install/board-host.ts";

let tmp: string;
let vault: string;
let home: string;
let saved: Partial<
  Record<
    | "OPEN_SECOND_BRAIN_CONFIG"
    | "OPEN_SECOND_BRAIN_CLAUDE_SESSION_ROOTS"
    | "CLAUDE_CONFIG_DIR"
    | "HOME"
    | "USERPROFILE",
    string | undefined
  >
>;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-discover-config-"));
  vault = join(tmp, "vault");
  home = join(tmp, "home");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  mkdirSync(home, { recursive: true });
  saved = {
    OPEN_SECOND_BRAIN_CONFIG: process.env["OPEN_SECOND_BRAIN_CONFIG"],
    OPEN_SECOND_BRAIN_CLAUDE_SESSION_ROOTS: process.env["OPEN_SECOND_BRAIN_CLAUDE_SESSION_ROOTS"],
    CLAUDE_CONFIG_DIR: process.env["CLAUDE_CONFIG_DIR"],
    HOME: process.env["HOME"],
    USERPROFILE: process.env["USERPROFILE"],
  };
  // The sweep without a host reaches the process's own environment and
  // machine config: nothing the operator's machine carries may leak in,
  // so both roots channels are cleared before the case sets its own.
  delete process.env["OPEN_SECOND_BRAIN_CLAUDE_SESSION_ROOTS"];
  delete process.env["CLAUDE_CONFIG_DIR"];
  process.env["HOME"] = home;
  process.env["USERPROFILE"] = home;
});

afterEach(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(tmp, { recursive: true, force: true });
});

/** A one-line Claude-format transcript under the temp home's default root. */
function defaultRootLog(): string {
  const dir = join(home, ".claude", "projects", "-p");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "kept.jsonl");
  writeFileSync(
    path,
    JSON.stringify({
      parentUuid: null,
      sessionId: "s-config",
      entrypoint: "cli",
      cwd: "/proj",
      uuid: "u1",
      type: "user",
      message: { role: "user", content: "please rename the button" },
    }) + "\n",
  );
  return path;
}

function claude(discovery: SessionDiscovery) {
  return discovery.byRuntime.find((row) => row.runtime === SESSION_RUNTIME_ID.claudeCode)!;
}

describe("the sweep against a machine config it cannot read", () => {
  test("a present, unreadable config is named in fixed words, and the default roots are still walked", () => {
    const path = defaultRootLog();
    // Present in the file's place, but not a regular file: nothing about
    // it can be read, and no content of it can reach the report.
    const configPath = join(tmp, "config.d");
    mkdirSync(configPath, { recursive: true });
    process.env["OPEN_SECOND_BRAIN_CONFIG"] = configPath;
    const discovery = discoverSessions(vault);
    const said = discovery.unreadable.join("\n");
    expect(said).toContain("machine config");
    expect(said).toContain("could not be read");
    expect(said).not.toContain(configPath);
    const row = claude(discovery);
    expect(row.found).toBe(1);
    expect(row.gapPaths).toEqual([path]);
  });

  test("a present, unreadable config still leaves the environment twin's roots walked", () => {
    const extra = join(tmp, "extra-root");
    mkdirSync(join(extra, "-p"), { recursive: true });
    const twinLog = join(extra, "-p", "twin.jsonl");
    writeFileSync(
      twinLog,
      JSON.stringify({
        parentUuid: null,
        sessionId: "s-twin",
        entrypoint: "cli",
        cwd: "/proj",
        uuid: "u1",
        type: "user",
        message: { role: "user", content: "please rename the button" },
      }) + "\n",
    );
    const configPath = join(tmp, "config.d");
    mkdirSync(configPath, { recursive: true });
    process.env["OPEN_SECOND_BRAIN_CONFIG"] = configPath;
    process.env["OPEN_SECOND_BRAIN_CLAUDE_SESSION_ROOTS"] = JSON.stringify([extra]);
    const discovery = discoverSessions(vault);
    const said = discovery.unreadable.join("\n");
    expect(said).toContain("machine config");
    expect(said).toContain("could not be read");
    const row = claude(discovery);
    expect(row.found).toBe(1);
    expect(row.gapPaths).toEqual([twinLog]);
  });

  // The pin of the doc line (`docs/board.md`, the `claude_session_roots`
  // row): an invalid value is named by session discovery alone. The board's
  // dream reads take the roots they can and report nothing of it.
  test("an invalid claude_session_roots is named by the sweep, and by the dream reads not at all", async () => {
    defaultRootLog();
    const e = makeStoreEnv("o2b-discover-config-dream-");
    try {
      process.env["OPEN_SECOND_BRAIN_CLAUDE_SESSION_ROOTS"] = "not json";
      const said = discoverSessions(vault).unreadable.join("\n");
      expect(said).toContain("claude_session_roots");

      const reads = await readBoardDreamLogs(e.vault, { boardHost: BOARD_HOST });
      expect(reads).not.toBeNull();
      const answer = JSON.stringify(reads);
      expect(answer).not.toContain("claude_session_roots");
      expect(answer).not.toContain("OPEN_SECOND_BRAIN_CLAUDE_SESSION_ROOTS");
      expect(answer).not.toContain("not json");
    } finally {
      e.cleanup();
    }
  });

  test("a config that is absent is no problem", () => {
    defaultRootLog();
    process.env["OPEN_SECOND_BRAIN_CONFIG"] = join(tmp, "missing", "config.yaml");
    const discovery = discoverSessions(vault);
    expect(discovery.unreadable).toEqual([]);
    expect(claude(discovery).found).toBe(1);
  });
});
