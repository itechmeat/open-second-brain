import { defaultConfigPath } from "../../src/core/config.ts";
/**
 * `o2b brain tiers` CLI surface (t_3f92d3f1): check lists staged
 * identity-field hand-edits, restore --apply writes the expected
 * value back into the file, accept adopts the hand-edit as the new
 * snapshot baseline.
 */

import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { freezeVault, unfreezeVault } from "../../src/core/brain/policy/freeze.ts";
import { indexVault } from "../../src/core/search/indexer.ts";
import { resolveSearchConfig } from "../../src/core/search/search-config.ts";
import { runCli } from "../helpers/run-cli.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { searchOperations } from "../helpers/search-ports.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let tmp: string;
let vault: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-cli-tiers-"));
  vault = join(tmp, "vault");
  mkdirSync(join(vault, "Brain", "preferences"), { recursive: true });
  writeFileSync(join(vault, "Brain", "_brain.yaml"), "schema_version: 1\n");
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

function writePref(id: string, body: string): void {
  writeFileSync(
    join(vault, "Brain", "preferences", "pref-spaces.md"),
    `---\nkind: brain-preference\nid: ${id}\ncreated_at: 2026-05-01T00:00:00Z\ntopic: style\n---\n\n${body}`,
  );
}

async function seedDrift(): Promise<void> {
  const config = resolveSearchConfig({
    searchOperations,
    configPath: defaultConfigPath(),
    protectToOwner: restrictToOwner,
    platformDirsEnv: processDirsEnv(),
    vault,
  });
  writePref("pref-spaces", "Use spaces.\n");
  await indexVault(config);
  writePref("pref-tabs", "Use spaces everywhere.\n");
  await indexVault(config);
}

test("check lists drift; restore --apply writes the expected value back", async () => {
  await seedDrift();

  const check = await runCli(["brain", "tiers", "check", "--vault", vault, "--json"]);
  expect(check.returncode).toBe(0);
  const checked = JSON.parse(check.stdout) as {
    findings: Array<{ path: string; field: string; expected: string; actual: string }>;
  };
  expect(checked.findings).toHaveLength(1);
  expect(checked.findings[0]).toMatchObject({
    path: "Brain/preferences/pref-spaces.md",
    field: "id",
    expected: "pref-spaces",
    actual: "pref-tabs",
  });

  const dry = await runCli([
    "brain",
    "tiers",
    "restore",
    "Brain/preferences/pref-spaces.md",
    "--vault",
    vault,
  ]);
  expect(dry.returncode).toBe(0);
  expect(dry.stdout).toContain("would restore");
  expect(readFileSync(join(vault, "Brain", "preferences", "pref-spaces.md"), "utf8")).toContain(
    "pref-tabs",
  );

  const restore = await runCli([
    "brain",
    "tiers",
    "restore",
    "Brain/preferences/pref-spaces.md",
    "--apply",
    "--vault",
    vault,
    "--json",
  ]);
  expect(restore.returncode).toBe(0);
  const restored = readFileSync(join(vault, "Brain", "preferences", "pref-spaces.md"), "utf8");
  expect(restored).toContain("id: pref-spaces");
  expect(restored).toContain("Use spaces everywhere.");

  const after = await runCli(["brain", "tiers", "check", "--vault", vault, "--json"]);
  expect(JSON.parse(after.stdout).findings).toHaveLength(0);
});

test("accept adopts the hand-edit; later reindexes stay quiet", async () => {
  await seedDrift();

  const accept = await runCli([
    "brain",
    "tiers",
    "accept",
    "Brain/preferences/pref-spaces.md",
    "--vault",
    vault,
    "--json",
  ]);
  expect(accept.returncode).toBe(0);

  const check = await runCli(["brain", "tiers", "check", "--vault", vault, "--json"]);
  expect(JSON.parse(check.stdout).findings).toHaveLength(0);

  // The accepted value is the new baseline: a reindex of a further
  // body-only edit stages nothing.
  writePref("pref-tabs", "Use spaces everywhere, with feeling.\n");
  const stats = await indexVault(
    resolveSearchConfig({
      searchOperations,
      configPath: defaultConfigPath(),
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
      vault,
    }),
  );
  expect(stats.tierDrift).toHaveLength(0);
});

test("restore --apply refuses a frozen vault, then restores the page when healthy", async () => {
  await seedDrift();
  const path = join(vault, "Brain", "preferences", "pref-spaces.md");
  const before = readFileSync(path, "utf8");
  freezeVault(vault, { agent: "@test", deviceProvider: () => "dev-a", reason: "hold" });
  const frozen = await runCli([
    "brain",
    "tiers",
    "restore",
    "Brain/preferences/pref-spaces.md",
    "--apply",
    "--vault",
    vault,
    "--json",
  ]);
  expect(frozen.returncode).toBe(1);
  expect(frozen.stdout).toContain("frozen");
  expect(readFileSync(path, "utf8")).toBe(before);
  unfreezeVault(vault, { agent: "@test" });
  const healthy = await runCli([
    "brain",
    "tiers",
    "restore",
    "Brain/preferences/pref-spaces.md",
    "--apply",
    "--vault",
    vault,
    "--json",
  ]);
  expect(healthy.returncode).toBe(0);
  const restored = readFileSync(path, "utf8");
  expect(restored).toContain("id: pref-spaces");
  expect(restored).toContain("Use spaces everywhere.");
});

test("restore without drift is an operational failure", async () => {
  writePref("pref-spaces", "Use spaces.\n");
  await indexVault(
    resolveSearchConfig({
      searchOperations,
      configPath: defaultConfigPath(),
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
      vault,
    }),
  );
  const result = await runCli([
    "brain",
    "tiers",
    "restore",
    "Brain/preferences/pref-spaces.md",
    "--apply",
    "--vault",
    vault,
  ]);
  expect(result.returncode).toBe(1);
  expect(result.stderr).toContain("no open drift");
});

test("a restore the page cannot take safely answers in the asked form and leaves it alone", async () => {
  await seedDrift();
  const page = join(vault, "Brain", "preferences", "pref-spaces.md");
  const held = readFileSync(page, "utf8").replace(/^id: .*$/m, "$& # mine");
  writeFileSync(page, held);
  const res = await runCli([
    "brain",
    "tiers",
    "restore",
    "Brain/preferences/pref-spaces.md",
    "--apply",
    "--vault",
    vault,
    "--json",
  ]);
  expect(res.returncode).toBe(1);
  const answer = JSON.parse(res.stdout) as { ok: boolean; message: string };
  expect(answer.ok).toBe(false);
  expect(answer.message).toContain("Brain/preferences/pref-spaces.md was left as it is");
  expect(readFileSync(page, "utf8")).toBe(held);
});

test("a restore onto a page its owner locked is refused in the preview too", async () => {
  await seedDrift();
  // A `Brain` folder without the product's config holds pages of the user.
  rmSync(join(vault, "Brain", "_brain.yaml"));
  const page = join(vault, "Brain", "preferences", "pref-spaces.md");
  const held = readFileSync(page, "utf8").replace("topic: style", "topic: style\nlocked: true");
  writeFileSync(page, held);
  for (const apply of [[], ["--apply"]]) {
    // oxlint-disable-next-line no-await-in-loop -- one database
    const res = await runCli([
      "brain",
      "tiers",
      "restore",
      "Brain/preferences/pref-spaces.md",
      ...apply,
      "--vault",
      vault,
      "--json",
    ]);
    expect(res.returncode).toBe(1);
    const answer = JSON.parse(res.stdout) as { ok: boolean; message: string };
    expect(answer.ok).toBe(false);
    expect(answer.message).toContain("PAGE_LOCKED");
    expect(readFileSync(page, "utf8")).toBe(held);
  }
});
