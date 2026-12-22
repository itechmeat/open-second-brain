/**
 * The mode of the write-time markdown neutralization gate reaches every
 * seam from its entry (OpenSpec change `cut-remaining-cycles`, task 1.4).
 *
 * The seams no longer resolve the mode themselves: the command line and
 * the MCP server hand each of them the host reader
 * (`src/core/runtime/markdown-neutralize-mode.ts`), which the seam asks at
 * the point it resolved the mode before. Each route is driven from its
 * entry with and without the environment override: the capture, the MCP
 * ingest, the MCP distillation and the MCP entity intake write neutralized
 * bytes only under `enforce`, the doctor
 * words its planted-rows finding by `shadow` only when the override says
 * so, and the inbox drain still asks the reader only when it ingests, so
 * a misconfigured value refuses an applied ingest and leaves a preview
 * alone.
 */

import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  listStagedCaptures,
  writeCaptureNote,
} from "../../../src/core/sources/capture/capture-note.ts";
import { listEntities } from "../../../src/core/claims/entities/registry.ts";
import { BRAIN_ENTITY_STATUS } from "../../../src/core/claims/entities/types.ts";
import { bootstrapBrain } from "../../../src/core/install/init.ts";
import { MARKDOWN_NEUTRALIZE_MODE_ENV } from "../../../src/core/brain/text/neutralize-markdown.ts";
import { atomicWriteFileSync } from "../../../src/core/fs-atomic.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../src/core/runtime/markdown-neutralize-mode.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { mcpHarness } from "../../helpers/in-process-mcp.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { testMarkerGrammar } from "../../helpers/rule-policy.ts";

// Tests here run the command line; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const PLANTED = "keep [[planted-note]] in mind";
const ESCAPED = "keep \\[\\[planted-note\\]\\] in mind";
/** A source with no vault bytes, so every MCP seam classifies it untrusted. */
const UNTRUSTED_SOURCE = "https://example.com/planted";

let tmp: string;
let vault: string;
let configPath: string;
const dirs: string[] = [];

function mkTemp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

beforeEach(() => {
  tmp = mkTemp("o2b-neutralize-routes-");
  vault = join(tmp, "vault");
  mkdirSync(vault, { recursive: true });
  configPath = join(tmp, "config.yaml");
  atomicWriteFileSync(configPath, `vault: ${vault}\nagent_name: claude\n`);
  bootstrapBrain(vault, { configPath });
});

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Run `run` with the override set to `mode`, restoring the environment after. */
async function withOverride<T>(mode: string, run: () => Promise<T>): Promise<T> {
  const saved = process.env[MARKDOWN_NEUTRALIZE_MODE_ENV];
  process.env[MARKDOWN_NEUTRALIZE_MODE_ENV] = mode;
  try {
    return await run();
  } finally {
    if (saved === undefined) delete process.env[MARKDOWN_NEUTRALIZE_MODE_ENV];
    else process.env[MARKDOWN_NEUTRALIZE_MODE_ENV] = saved;
  }
}

function capture(body: string, env: Record<string, string> = {}) {
  return runCli(["brain", "capture", body, "--vault", vault, "--json"], { env });
}

describe("the capture route", () => {
  test("writes the body verbatim without the override", async () => {
    const res = await capture(PLANTED);
    expect(res.returncode).toBe(0);
    expect(listStagedCaptures(vault).map((note) => note.body)).toEqual([PLANTED]);
  });

  test("writes the body neutralized under the enforce override", async () => {
    const res = await capture(PLANTED, { [MARKDOWN_NEUTRALIZE_MODE_ENV]: "enforce" });
    expect(res.returncode).toBe(0);
    expect(listStagedCaptures(vault).map((note) => note.body)).toEqual([ESCAPED]);
  });

  test("refuses a misconfigured override before anything is written", async () => {
    const res = await capture(PLANTED, { [MARKDOWN_NEUTRALIZE_MODE_ENV]: "sometimes" });
    expect(res.returncode).not.toBe(0);
    expect(res.stderr + res.stdout).toContain(MARKDOWN_NEUTRALIZE_MODE_ENV);
    expect(listStagedCaptures(vault)).toEqual([]);
  });
});

async function plantedMessage(env: Record<string, string>): Promise<string | undefined> {
  writeCaptureNote(vault, {
    ...testMarkerGrammar,
    body: PLANTED,
    provenance: { source: "cli", sender: "claude", capturedAt: "2026-12-14T00:00:00Z" },
    readMarkdownNeutralizeMode: () => "off",
  });
  const res = await runCli(["brain", "doctor", "--vault", vault, "--json"], { env });
  const report = JSON.parse(res.stdout) as {
    warnings: ReadonlyArray<{ code: string; message: string }>;
  };
  return report.warnings.find((w) => w.code === "planted-structure-rows")?.message;
}

describe("the doctor route", () => {
  test("words the planted-rows finding neutrally without the override", async () => {
    const message = await plantedMessage({});
    expect(message).toBeDefined();
    expect(message).not.toContain("shadow mode");
  });

  test("words it for shadow mode under the shadow override", async () => {
    const message = await plantedMessage({ [MARKDOWN_NEUTRALIZE_MODE_ENV]: "shadow" });
    expect(message).toContain("shadow mode");
  });

  test("degrades a misconfigured override to the neutral wording", async () => {
    const message = await plantedMessage({ [MARKDOWN_NEUTRALIZE_MODE_ENV]: "sometimes" });
    expect(message).toBeDefined();
    expect(message).not.toContain("shadow mode");
  });
});

function seedUrlCapture(): void {
  writeCaptureNote(vault, {
    ...testMarkerGrammar,
    body: "https://example.com/an-article",
    provenance: { source: "cli", sender: "claude", capturedAt: "2026-12-14T00:00:00Z" },
    readMarkdownNeutralizeMode: () => "off",
  });
}

describe("the inbox drain route", () => {
  test("a preview never asks for the mode", async () => {
    seedUrlCapture();
    const res = await runCli(["brain", "inbox-drain", "--vault", vault, "--json"], {
      env: { [MARKDOWN_NEUTRALIZE_MODE_ENV]: "sometimes" },
    });
    expect(res.returncode).toBe(0);
  });

  test("an applied ingest asks for it and refuses a misconfigured one", async () => {
    seedUrlCapture();
    const refused = await runCli(["brain", "inbox-drain", "--vault", vault, "--apply", "--json"], {
      env: { [MARKDOWN_NEUTRALIZE_MODE_ENV]: "sometimes" },
    });
    expect(refused.stdout + refused.stderr).toContain(MARKDOWN_NEUTRALIZE_MODE_ENV);
    const applied = await runCli(["brain", "inbox-drain", "--vault", vault, "--apply", "--json"]);
    expect(applied.returncode).toBe(0);
  });
});

async function ingestSummary(): Promise<string> {
  const harness = mcpHarness(mkTemp, { config: "agent_name: claude" });
  const outcome = await harness.call("brain_ingest_source", {
    source_path: UNTRUSTED_SOURCE,
    summary: PLANTED,
    entities: [{ category: "concept", name: "Alpha" }],
    relations: [],
  });
  if (outcome.isError) throw new Error(outcome.text);
  expect(outcome.isError).toBe(false);
  const result = JSON.parse(outcome.text) as { summary_path: string };
  return readFileSync(join(harness.vault, result.summary_path), "utf8");
}

describe("the MCP ingest route", () => {
  test("writes an untrusted summary verbatim without the override", async () => {
    expect(await ingestSummary()).toContain(PLANTED);
  });

  test("writes it neutralized under the enforce override", async () => {
    const page = await withOverride("enforce", ingestSummary);
    expect(page).toContain(ESCAPED);
    expect(page).not.toContain(PLANTED);
  });
});

async function distillPage(): Promise<string> {
  const harness = mcpHarness(mkTemp, { config: "agent_name: claude" });
  const outcome = await harness.call("brain_distill_source", {
    source_path: UNTRUSTED_SOURCE,
    claims: [{ text: PLANTED }],
  });
  if (outcome.isError) throw new Error(outcome.text);
  const result = JSON.parse(outcome.text) as { distillation_path: string };
  return readFileSync(join(harness.vault, result.distillation_path), "utf8");
}

describe("the MCP distill route", () => {
  test("writes an untrusted claim verbatim without the override", async () => {
    expect(await distillPage()).toContain(PLANTED);
  });

  test("writes it neutralized under the enforce override", async () => {
    const page = await withOverride("enforce", distillPage);
    expect(page).toContain(ESCAPED);
    expect(page).not.toContain(PLANTED);
  });
});

async function intakeAliases(): Promise<ReadonlyArray<string>> {
  const harness = mcpHarness(mkTemp, { config: "agent_name: claude" });
  const outcome = await harness.call("brain_intake_entities", {
    entities: [{ category: "concept", name: "Alpha", aliases: [PLANTED] }],
    source: UNTRUSTED_SOURCE,
  });
  if (outcome.isError) throw new Error(outcome.text);
  const quarantined = listEntities(harness.vault, { status: BRAIN_ENTITY_STATUS.quarantine });
  expect(quarantined.map((entity) => entity.name)).toEqual(["Alpha"]);
  return quarantined[0]!.aliases;
}

describe("the MCP entity intake route", () => {
  test("stores an untrusted alias verbatim without the override", async () => {
    expect(await intakeAliases()).toEqual([PLANTED]);
  });

  test("stores it neutralized under the enforce override", async () => {
    expect(await withOverride("enforce", intakeAliases)).toEqual([ESCAPED]);
  });
});

describe("the host reader", () => {
  test("follows the override at each call", async () => {
    expect(resolveMarkdownNeutralizeModeForProcess()).toBe("off");
    expect(
      await withOverride("enforce", async () => resolveMarkdownNeutralizeModeForProcess()),
    ).toBe("enforce");
    expect(resolveMarkdownNeutralizeModeForProcess()).toBe("off");
  });
});
