import { defaultConfigPath } from "../../src/core/config.ts";
/**
 * CLI tests for `o2b brain merge`.
 *
 * The verb wraps `mergePreferences` from `src/core/rules/merge.ts`,
 * which has its own end-to-end unit coverage. Here we lock the CLI
 * surface: argument shape, interactive prompt, `--force` / `--dry-run`,
 * `--json`, and the exact exit codes for the most-common guard
 * failures.
 */

import { testRulePolicy } from "../helpers/rule-policy.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { writePreference } from "../../src/core/rules/preference.ts";
import { regenerateActive } from "../../src/core/rules/active.ts";
import { runCli } from "../helpers/run-cli.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let tmp: string;
let vault: string;
let config: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-merge-cli-test-"));
  vault = join(tmp, "vault");
  config = join(tmp, "config.yaml");
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

async function bootstrap(): Promise<void> {
  const init = await runCli(["init", "--vault", vault, "--name", "Test"], {
    env: { OPEN_SECOND_BRAIN_CONFIG: config },
  });
  expect(init.returncode).toBe(0);
  const brainInit = await runCli(["brain", "init", "--vault", vault], {
    env: { OPEN_SECOND_BRAIN_CONFIG: config },
  });
  expect(brainInit.returncode).toBe(0);
}

function makePref(slug: string, overrides: Record<string, unknown> = {}): void {
  writePreference(
    vault,
    {
      slug,
      topic: "commits",
      principle: `Principle for ${slug}`,
      created_at: "2026-05-01T00:00:00Z",
      unconfirmed_until: "2026-05-08T00:00:00Z",
      status: "confirmed",
      evidenced_by: [`[[sig-2026-05-01-${slug}]]`],
      confirmed_at: "2026-05-02T00:00:00Z",
      applied_count: 1,
      violated_count: 0,
      last_evidence_at: "2026-05-02T00:00:00Z",
      confidence: "high",
      confidence_value: 0.8,
      pinned: false,
      ...overrides,
    },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    },
  );
}

describe("o2b brain merge — surface", () => {
  test("--help prints the verb usage block", async () => {
    const r = await runCli(["brain", "merge", "--help"]);
    expect(r.returncode).toBe(0);
    expect(r.stdout).toContain("brain merge");
    expect(r.stdout).toContain("<keep-pref-id>");
    expect(r.stdout).toContain("<drop-pref-id>");
  });

  test("missing positional args exits 1", async () => {
    await bootstrap();
    const r = await runCli(["brain", "merge"], {
      env: { OPEN_SECOND_BRAIN_CONFIG: config },
    });
    expect(r.returncode).toBe(1);
    expect(r.stderr).toContain("two positional ids");
  });

  test("only one positional exits 1", async () => {
    await bootstrap();
    const r = await runCli(["brain", "merge", "pref-a"], {
      env: { OPEN_SECOND_BRAIN_CONFIG: config },
    });
    expect(r.returncode).toBe(1);
  });
});

describe("o2b brain merge — guards", () => {
  test("same id exits 1 with explanatory message", async () => {
    await bootstrap();
    makePref("a");
    const r = await runCli(["brain", "merge", "pref-a", "pref-a", "--vault", vault, "--force"], {
      env: { OPEN_SECOND_BRAIN_CONFIG: config },
    });
    expect(r.returncode).toBe(1);
    expect(r.stderr).toContain("same preference");
  });

  test("keep missing exits 1", async () => {
    await bootstrap();
    makePref("b");
    const r = await runCli(
      ["brain", "merge", "pref-missing", "pref-b", "--vault", vault, "--force"],
      { env: { OPEN_SECOND_BRAIN_CONFIG: config } },
    );
    expect(r.returncode).toBe(1);
    expect(r.stderr).toContain("not found");
  });

  test("topic mismatch exits 1 even with --force", async () => {
    await bootstrap();
    makePref("a", { topic: "x" });
    makePref("b", { topic: "y" });
    const r = await runCli(["brain", "merge", "pref-a", "pref-b", "--vault", vault, "--force"], {
      env: { OPEN_SECOND_BRAIN_CONFIG: config },
    });
    expect(r.returncode).toBe(1);
    expect(r.stderr).toContain("topic mismatch");
    // Drop is still present in preferences/ — guard refused the write.
    expect(existsSync(join(vault, "Brain", "preferences", "pref-b.md"))).toBe(true);
  });
});

describe("o2b brain merge — happy paths", () => {
  test("--dry-run prints plan and writes nothing", async () => {
    await bootstrap();
    makePref("keep", { applied_count: 3 });
    makePref("drop", { applied_count: 2 });
    const r = await runCli(
      ["brain", "merge", "pref-keep", "pref-drop", "--vault", vault, "--dry-run"],
      { env: { OPEN_SECOND_BRAIN_CONFIG: config } },
    );
    expect(r.returncode).toBe(0);
    expect(r.stdout).toContain("merge plan:");
    expect(r.stdout).toContain("applied_sum: 5");
    expect(r.stdout).toContain("dry-run; no changes written");
    // Drop is still in preferences/.
    expect(existsSync(join(vault, "Brain", "preferences", "pref-drop.md"))).toBe(true);
    expect(existsSync(join(vault, "Brain", "retired", "ret-drop.md"))).toBe(false);
  });

  test("--force commits without prompt", async () => {
    await bootstrap();
    makePref("keep");
    makePref("drop");
    const digestPath = regenerateActive(vault, {
      policy: testRulePolicy,
      configPath: defaultConfigPath(),
    }).path;
    expect(readFileSync(digestPath, "utf8")).toContain("## Confirmed (2)");
    const r = await runCli(
      ["brain", "merge", "pref-keep", "pref-drop", "--vault", vault, "--force"],
      { env: { OPEN_SECOND_BRAIN_CONFIG: config } },
    );
    expect(r.returncode).toBe(0);
    expect(r.stdout).toContain("merged:");
    expect(existsSync(join(vault, "Brain", "preferences", "pref-drop.md"))).toBe(false);
    expect(existsSync(join(vault, "Brain", "retired", "ret-drop.md"))).toBe(true);
    const digest = readFileSync(digestPath, "utf8");
    expect(digest).toContain("## Confirmed (1)");
    expect(digest).toContain("pref-keep");
    expect(digest).not.toContain("pref-drop");
  });

  test("non-TTY without --force exits 1 with the TTY guard message", async () => {
    // Subprocess stdin (pipe or stdin: undefined) is never a TTY,
    // so the interactive prompt cannot be answered. The verb
    // refuses to fall through to a silent "merge cancelled" — that
    // would let automation misread the no-op as success. Same
    // shape as `brain rollback` / `brain migrate-frontmatter`.
    await bootstrap();
    makePref("keep");
    makePref("drop");
    const r = await runCli(["brain", "merge", "pref-keep", "pref-drop", "--vault", vault], {
      env: { OPEN_SECOND_BRAIN_CONFIG: config },
    });
    expect(r.returncode).toBe(1);
    expect(r.stderr).toContain("--force required when stdin is not a TTY");
    // No mutation: drop still in preferences/, no retired/ entry.
    expect(existsSync(join(vault, "Brain", "preferences", "pref-drop.md"))).toBe(true);
    expect(existsSync(join(vault, "Brain", "retired", "ret-drop.md"))).toBe(false);
    expect(existsSync(join(vault, "Brain", "retired", "ret-drop.md"))).toBe(false);
  });

  test("--json --dry-run emits parseable payload", async () => {
    await bootstrap();
    makePref("keep", { applied_count: 3, violated_count: 1 });
    makePref("drop", { applied_count: 2, violated_count: 0 });
    const r = await runCli(
      ["brain", "merge", "pref-keep", "pref-drop", "--vault", vault, "--dry-run", "--json"],
      { env: { OPEN_SECOND_BRAIN_CONFIG: config } },
    );
    expect(r.returncode).toBe(0);
    const payload = JSON.parse(r.stdout) as {
      dry_run: boolean;
      plan: { applied_sum: number; violated_sum: number };
    };
    expect(payload.dry_run).toBe(true);
    expect(payload.plan.applied_sum).toBe(5);
    expect(payload.plan.violated_sum).toBe(1);
  });
});

describe("o2b brain merge: details only the dropped rule holds", () => {
  const run = (...flags: string[]) =>
    runCli(["brain", "merge", "pref-keep", "pref-drop", "--vault", vault, ...flags], {
      env: { OPEN_SECOND_BRAIN_CONFIG: config },
    });

  beforeEach(async () => {
    await bootstrap();
    makePref("keep", { principle: "Ask before a release" });
    makePref("drop", { principle: "Ask Ada Lovelace before a release above 7500 rows" });
  });

  test("--force alone is refused and names them, the dry run too", async () => {
    for (const flag of ["--force", "--dry-run"]) {
      const r = await run(flag);
      expect(r.returncode).toBe(1);
      expect(r.stderr).toContain("'Ask Ada Lovelace', '7500'");
      expect(r.stderr).toContain("--drop-details");
    }
    expect(existsSync(join(vault, "Brain", "preferences", "pref-drop.md"))).toBe(true);
  });

  test("--drop-details merges and says what was dropped", async () => {
    const planned = await run("--drop-details", "--dry-run", "--json");
    expect(JSON.parse(planned.stdout).plan.dropped_details).toEqual(["Ask Ada Lovelace", "7500"]);
    const r = await run("--force", "--drop-details");
    expect(r.returncode).toBe(0);
    expect(r.stdout).toContain("dropped details: Ask Ada Lovelace, 7500");
    expect(existsSync(join(vault, "Brain", "retired", "ret-drop.md"))).toBe(true);
  });
});
