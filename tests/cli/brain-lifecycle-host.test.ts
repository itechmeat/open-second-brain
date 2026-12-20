import { defaultConfigPath } from "../../src/core/config.ts";
/**
 * The lifecycle command supplies the host operations of the lifecycle
 * writes (`LIFECYCLE_HOST`): the configuration's agent resolver, the
 * decision-change receipt append and the wikilink retarget pass. Without
 * `--agent` each write records the configured agent, and its receipt
 * lands in the decision-change log.
 */

import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";

import { readDecisionChangeReceipts } from "../../src/core/commitments/decisions/receipts.ts";
import { storePagesIn } from "../../src/core/rules/memory-pages.ts";
import { removeLegacy } from "../core/store-migration/fixtures/outcome.ts";
import { runMigration } from "../core/store-migration/fixtures/migrate.ts";
import { writeFrontmatter } from "../../src/core/vault.ts";
import { runCli } from "../helpers/run-cli.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import {
  makeMigrationBench,
  type MigrationBench,
} from "../core/store-migration/fixtures/migration-env.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let tmp: string;
let configDir: string;
let vault: string;
let configPath: string;
let bench: MigrationBench | null = null;

const env = { OPEN_SECOND_BRAIN_CONFIG: "", VAULT_AGENT_NAME: "" } as const;
const AGENT = "configured-agent";

function writeFact(slug: string, body = "Prose."): string {
  const rel = join("Brain", "preferences", `pref-${slug}.md`);
  writeFrontmatter(
    join(vault, rel),
    {
      kind: "brain-preference",
      id: `pref-${slug}`,
      _status: "confirmed",
      topic: slug,
      principle: `fact ${slug}`,
    },
    body,
  );
  return rel.split(sep).join("/");
}

function receiptActor(subject: string): string | undefined {
  return readDecisionChangeReceipts(vault, { configPath }).receipts.find(
    (r) => r.subject === subject,
  )?.actor;
}

async function lifecycle(args: ReadonlyArray<string>): Promise<Record<string, unknown>> {
  const r = await runCli(["brain", "lifecycle", ...args, "--config", configPath, "--json"], {
    env,
  });
  expect(r.returncode).toBe(0);
  return JSON.parse(r.stdout) as Record<string, unknown>;
}

beforeEach(async () => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-brain-lifecycle-host-"));
  configDir = mkdtempSync(join(tmpdir(), "o2b-brain-lifecycle-host-cfg-"));
  vault = join(tmp, "vault");
  configPath = join(configDir, "config.yaml");
  mkdirSync(join(vault, "Brain", "preferences"), { recursive: true });
  mkdirSync(join(vault, "Brain", "log"), { recursive: true });
  await Bun.write(configPath, `vault: ${vault}\nagent_name: ${AGENT}\n`);
});

afterEach(() => {
  bench?.cleanup();
  bench = null;
  rmSync(tmp, { recursive: true, force: true });
  rmSync(configDir, { recursive: true, force: true });
});

describe("o2b brain lifecycle supplies the lifecycle host", () => {
  test("tombstone and supersede record the configured agent in their receipts", async () => {
    const gone = writeFact("gone");
    const old = writeFact("old");
    writeFact("new");
    await lifecycle(["tombstone", gone, "--reason", "no longer true"]);
    await lifecycle(["supersede", old, "pref-new"]);
    expect(receiptActor(gone)).toBe(AGENT);
    expect(receiptActor(old)).toBe(AGENT);
  });

  test("temporal-replace records the configured agent", async () => {
    const pred = writeFact("before");
    const succ = writeFact("after");
    const out = await lifecycle(["temporal-replace", pred, succ, "--at", "2026-07-18T12:00:00Z"]);
    expect(out["agent"]).toBe(AGENT);
  });

  test("correct --apply retargets a mention and records its receipt", async () => {
    const target = writeFact("wrong");
    writeFact("right");
    const mention = writeFact("mention", "See [[pref-wrong]] for the rule.");
    const out = (await lifecycle([
      "correct",
      target,
      "--successor",
      "pref-right",
      "--reason",
      "corrected",
      "--apply",
    ])) as { retarget: { rewritten: string[] } };
    expect(out.retarget.rewritten).toContain(mention);
    expect(readFileSync(join(vault, mention), "utf8")).toContain("[[pref-right]]");
    expect(receiptActor(target)).toBe(AGENT);
  });

  test("tombstone and an applied correct run on a switched store with no legacy tree", async () => {
    bench = makeMigrationBench("o2b-lifecycle-host-store-cli-");
    const benchVault = bench.vault;
    const benchConfigPath = bench.env["OPEN_SECOND_BRAIN_CONFIG"]!;
    const writeStoreFact = (id: string, body = "Prose."): void => {
      writeFileSync(
        join(benchVault, "Brain", "preferences", `${id}.md`),
        `---\nkind: brain-preference\nid: ${id}\n_status: confirmed\ntopic: ${id}\n` +
          `principle: Rule ${id}.\n---\n\n${body}\n`,
      );
    };
    writeStoreFact("pref-vanished");
    writeStoreFact("pref-wrong");
    writeStoreFact("pref-right");
    writeStoreFact("pref-mention", "See [[pref-wrong]] for the rule.");
    writeFileSync(benchConfigPath, `vault: ${benchVault}\nagent_name: ${AGENT}\n`);
    expect(runMigration(benchVault, { settleMs: 0, configPath: defaultConfigPath() }).ok).toBe(
      true,
    );
    expect(removeLegacy(benchVault, { force: true }).removed).toBe(true);
    expect(existsSync(join(benchVault, "Brain", "preferences"))).toBe(false);

    const benchLifecycle = async (
      args: ReadonlyArray<string>,
    ): Promise<Record<string, unknown>> => {
      const r = await runCli(
        ["brain", "lifecycle", ...args, "--config", benchConfigPath, "--json"],
        {
          env: { OPEN_SECOND_BRAIN_CONFIG: benchConfigPath, VAULT_AGENT_NAME: "" },
        },
      );
      expect(r.returncode).toBe(0);
      return JSON.parse(r.stdout) as Record<string, unknown>;
    };
    const benchReceiptActor = (subjectPart: string): string | undefined =>
      readDecisionChangeReceipts(benchVault, { configPath: benchConfigPath }).receipts.find((r) =>
        r.subject.includes(subjectPart),
      )?.actor;

    await benchLifecycle([
      "tombstone",
      "Brain/preferences/pref-vanished.md",
      "--reason",
      "no longer true",
    ]);
    const out = (await benchLifecycle([
      "correct",
      "Brain/preferences/pref-wrong.md",
      "--successor",
      "pref-right",
      "--reason",
      "corrected",
      "--apply",
    ])) as { retarget: { rewritten: string[] } };
    const mention = "Brain/preferences/pref-mention.md";
    expect(out.retarget.rewritten).toContain(mention);
    const mentionText = storePagesIn(benchVault, "Brain/preferences").find(
      (p) => p.rel === mention,
    )?.text;
    expect(mentionText).toContain("[[pref-right]]");
    expect(mentionText).not.toContain("[[pref-wrong]]");
    expect(benchReceiptActor("pref-vanished")).toBe(AGENT);
    expect(benchReceiptActor("pref-wrong")).toBe(AGENT);
  });
});
