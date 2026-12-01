/**
 * The documentation names what applies an update (spec
 * `outdated-session-notice` "The documentation names what applies an
 * update", design D4.4).
 *
 * A host process keeps the plugin root it started with, so only a new
 * host process applies an update or a rollback; a reconnect of the
 * servers or a resume in the same process keeps the old version. The
 * operator's steps, the resilience contract and the hook launcher's own
 * comment say so, and none of them calls `$CLAUDE_PLUGIN_ROOT` the active
 * version any more.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const REPO_ROOT = join(import.meta.dir, "..", "..");
const UPDATING = readFileSync(join(REPO_ROOT, "docs", "updating.md"), "utf8");
const HOOK_LAUNCHER = readFileSync(join(REPO_ROOT, "scripts", "o2b-hook"), "utf8");

/** The text of the `## <heading>` section, up to the next level-2 heading. */
function section(markdown: string, heading: string): string {
  const start = markdown.indexOf(`\n## ${heading}\n`);
  expect(start).toBeGreaterThanOrEqual(0);
  const next = markdown.indexOf("\n## ", start + heading.length + 4);
  return markdown.slice(start, next === -1 ? undefined : next);
}

/** One space for every run of white space, so a sentence may wrap anywhere. */
function flat(text: string): string {
  return text.replace(/\s+/g, " ");
}

describe("docs/updating.md", () => {
  test("the Claude Code update step says only a new host process applies it", () => {
    const operators = flat(section(UPDATING, "For operators"));
    expect(operators).toContain("Only a new host process applies an update or a rollback");
    expect(operators).toContain("quit and start every Claude Code process");
    expect(operators).toContain(
      "A reconnect of the servers (`/mcp`) or a resume in the same process keeps the version that process started with",
    );
  });

  test("the 2.3.1 section gives the steps, the line and the launcher", () => {
    const release = flat(section(UPDATING, "Upgrading to 2.3.1"));
    for (const part of [
      "Quit every running host process and start it again",
      "A reconnect of the servers (`/mcp`), a resume, a clear or a compaction",
      "The first session of the installed version moves the commands on PATH",
      "`o2b --version`",
      "run `o2b update` once",
      "restart the session to run",
      "A reconnect of the servers or a resume in the same host process keeps",
      "the version this launcher names is not installed",
      "`pointer`",
      "learns of an outdated server only from the server's `server_outdated` refusal",
      "also moves entries that lead to a checkout",
    ]) {
      expect({ part, found: release.includes(part) }).toEqual({ part, found: true });
    }
  });

  test("item 1 of the resilience contract names a new host process, not every session", () => {
    const contract = section(
      UPDATING,
      "Invariants — REQUIRED for any change to hooks, the launcher, or install-cli",
    );
    const first = flat(contract.slice(contract.indexOf("\n1. "), contract.indexOf("\n2. ")));
    expect(first).not.toContain("every session");
    expect(first).toContain("every new host process");
  });

  test("item 3 of the resilience contract states the pointer rule", () => {
    const contract = section(
      UPDATING,
      "Invariants — REQUIRED for any change to hooks, the launcher, or install-cli",
    );
    const third = flat(contract.slice(contract.indexOf("\n3. "), contract.indexOf("\n4. ")));
    expect(third).toContain("pointer");
    expect(third).toContain("only the installed version moves it");
  });
});

describe("scripts/o2b-hook", () => {
  test("describes $CLAUDE_PLUGIN_ROOT as the version of the host process's start", () => {
    expect(HOOK_LAUNCHER).not.toContain("always the active version");
    expect(flat(HOOK_LAUNCHER)).toContain("the version the host process started with");
  });
});
