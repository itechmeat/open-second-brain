/**
 * `o2b brain import-session <log> --dry-run --json`, run in process,
 * reports the counters the `core/brain/sessions` door reports for the same
 * log, and leaves its vault byte-identical. A characterization of the
 * command: it holds while the handler imports the module's inner files
 * and after the handler moves to the door.
 */
import { testRulePolicy } from "../helpers/rule-policy.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { expect, setDefaultTimeout, test } from "bun:test";
import { defaultConfigPath, readDeviceId } from "../../src/core/config.ts";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import { importSessionPath } from "../../src/core/brain/sessions/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

// The first in-process run loads the command graph; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const mkTemp = tempDirs();

const LOG = resolve(import.meta.dir, "..", "fixtures", "sessions", "claude-minimal.jsonl");
const AGENT = "import-session-door";
const NOW = new Date("2026-08-16T12:34:56.789Z");
/** A role filter exported in the shell would filter the command but not the direct call. */
const CAPTURE_ROLES_ENV = "OPEN_SECOND_BRAIN_SESSION_CAPTURE_ROLES";

/** The fields the command's JSON report carries for each file, besides its path. */
const REPORTED = [
  "format",
  "write_mode",
  "turns_scanned",
  "signals_created",
  "signals_withheld",
  "signals_deduped",
  "facts_extracted",
  "facts_withheld",
  "facts_ambient_withheld",
  "tool_replays",
  "malformed",
  "filtered_turns",
  "recall_turns_imported",
  "recall_summary_nodes",
  "turns_resumed",
] as const;

function freshVault(): string {
  const vault = mkTemp("o2b-import-session-door-");
  mkdirSync(join(vault, "Brain", "inbox"), { recursive: true });
  return vault;
}

/** Relative path to SHA-256 of every file below `root`, sorted by path. */
function snapshot(root: string): Array<[string, string]> {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry): [string, string] => {
      const path = join(entry.parentPath, entry.name);
      return [relative(root, path), createHash("sha256").update(readFileSync(path)).digest("hex")];
    })
    .toSorted(([a], [b]) => a.localeCompare(b));
}

function pick(record: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return Object.fromEntries(REPORTED.map((key) => [key, record[key]]));
}

test("a dry run through the command reports the door's counters and writes nothing", async () => {
  const vault = freshVault();
  const before = snapshot(vault);
  const run = await runCli(
    ["brain", "import-session", LOG, "--vault", vault, "--agent", AGENT, "--dry-run", "--json"],
    { env: { [CAPTURE_ROLES_ENV]: "" } },
  );
  expect([run.returncode, run.stderr]).toEqual([0, ""]);
  expect(snapshot(vault)).toEqual(before);

  const reported = JSON.parse(run.stdout) as { files: ReadonlyArray<Record<string, unknown>> };
  const direct = await importSessionPath(freshVault(), LOG, {
    policy: testRulePolicy,
    configPath: defaultConfigPath(),
    env: process.env,
    agent: AGENT,
    dryRun: true,
    now: NOW,
    platformDirsEnv: processDirsEnv(),
    readDeviceId,
  });
  expect(reported.files.length).toBe(1);
  expect(direct.files.length).toBe(1);
  expect(pick(reported.files[0]!)).toEqual(pick({ ...direct.files[0]! }));
  expect(reported.files[0]!["signals_withheld"]).toBeGreaterThan(0);
});
