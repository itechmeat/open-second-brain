import { defaultConfigPath } from "../../src/core/config.ts";
/**
 * The lifecycle tool supplies the host operations of the lifecycle
 * writes (`LIFECYCLE_HOST`): the agent resolver, the decision-change
 * receipt append and the wikilink retarget pass. Without an `agent`
 * argument each write records the resolved agent, and its receipt lands
 * in the decision-change log.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";

import { readDecisionChangeReceipts } from "../../src/core/commitments/decisions/receipts.ts";
import { storePagesIn } from "../../src/core/rules/memory-pages.ts";
import { removeLegacy } from "../core/store-migration/fixtures/outcome.ts";
import { runMigration } from "../core/store-migration/fixtures/migrate.ts";
import { TRANSPORT_REACH } from "../../src/core/graph/transport-reach.ts";
import { writeFrontmatter } from "../../src/core/vault.ts";
import { MCPServer, PROTOCOL_VERSION } from "../../src/mcp/index.ts";
import { JSONRPC_VERSION } from "../../src/core/serving/index.ts";
import {
  makeMigrationBench,
  type MigrationBench,
} from "../core/store-migration/fixtures/migration-env.ts";

const AGENT = "configured-agent";
let vault: string;
let savedAgent: string | undefined;
let bench: MigrationBench | null = null;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-lifecycle-host-tool-"));
  mkdirSync(join(vault, "Brain", "preferences"), { recursive: true });
  mkdirSync(join(vault, "Brain", "log"), { recursive: true });
  savedAgent = process.env["VAULT_AGENT_NAME"];
  process.env["VAULT_AGENT_NAME"] = AGENT;
});

afterEach(() => {
  bench?.cleanup();
  bench = null;
  if (savedAgent === undefined) delete process.env["VAULT_AGENT_NAME"];
  else process.env["VAULT_AGENT_NAME"] = savedAgent;
  rmSync(vault, { recursive: true, force: true });
});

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
  return readDecisionChangeReceipts(vault).receipts.find((r) => r.subject === subject)?.actor;
}

async function lifecycle(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const server = new MCPServer({ vault, configPath: null });
  await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "lifecycle-host-test", version: "0" },
    },
  });
  await server.handleRequest({ jsonrpc: JSONRPC_VERSION, method: "notifications/initialized" });
  const res = (await server.handleRequest({
    jsonrpc: JSONRPC_VERSION,
    id: 2,
    method: "tools/call",
    params: { name: "brain_lifecycle", arguments: args },
  })) as { result?: { content?: Array<{ text?: string }> }; error?: { message: string } };
  expect(res.error).toBeUndefined();
  return JSON.parse(res.result!.content![0]!.text!) as Record<string, unknown>;
}

describe("brain_lifecycle supplies the lifecycle host", () => {
  test("tombstone and supersede record the resolved agent in their receipts", async () => {
    const gone = writeFact("gone");
    const old = writeFact("old");
    writeFact("new");
    await lifecycle({ action: "tombstone", path: gone, reason: "no longer true" });
    await lifecycle({ action: "supersede", predecessor: old, successor: "pref-new" });
    expect(receiptActor(gone)).toBe(AGENT);
    expect(receiptActor(old)).toBe(AGENT);
  });

  test("temporal-replace records the resolved agent", async () => {
    const pred = writeFact("before");
    const succ = writeFact("after");
    const out = await lifecycle({
      action: "temporal-replace",
      predecessor: pred,
      successor: succ,
      at: "2026-07-18T12:00:00Z",
    });
    expect(out["agent"]).toBe(AGENT);
  });

  test("an applied correct retargets a mention and records its receipt", async () => {
    const target = writeFact("wrong");
    writeFact("right");
    const mention = writeFact("mention", "See [[pref-wrong]] for the rule.");
    const out = (await lifecycle({
      action: "correct",
      target,
      successor: "pref-right",
      reason: "corrected",
      dry_run: false,
    })) as { retarget: { rewritten: string[] } };
    expect(out.retarget.rewritten).toContain(mention);
    expect(readFileSync(join(vault, mention), "utf8")).toContain("[[pref-right]]");
    expect(receiptActor(target)).toBe(AGENT);
  });

  test("tombstone and an applied correct run on a switched store with no legacy tree", async () => {
    bench = makeMigrationBench("o2b-lifecycle-host-store-tool-");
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
    process.env["VAULT_AGENT_NAME"] = AGENT;
    expect(runMigration(benchVault, { settleMs: 0, configPath: defaultConfigPath() }).ok).toBe(
      true,
    );
    expect(removeLegacy(benchVault, { force: true }).removed).toBe(true);
    expect(existsSync(join(benchVault, "Brain", "preferences"))).toBe(false);

    const server = new MCPServer(
      { vault: benchVault, configPath: benchConfigPath },
      { reach: TRANSPORT_REACH.local },
    );
    await server.handleRequest({
      jsonrpc: JSONRPC_VERSION,
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "lifecycle-host-store-test", version: "0" },
      },
    });
    await server.handleRequest({ jsonrpc: JSONRPC_VERSION, method: "notifications/initialized" });
    const benchLifecycle = async (
      args: Record<string, unknown>,
    ): Promise<Record<string, unknown>> => {
      const res = (await server.handleRequest({
        jsonrpc: JSONRPC_VERSION,
        id: 2,
        method: "tools/call",
        params: { name: "brain_lifecycle", arguments: args },
      })) as { result?: { content?: Array<{ text?: string }> }; error?: { message: string } };
      expect(res.error).toBeUndefined();
      return JSON.parse(res.result!.content![0]!.text!) as Record<string, unknown>;
    };
    const benchReceiptActor = (subjectPart: string): string | undefined =>
      readDecisionChangeReceipts(benchVault, { configPath: benchConfigPath }).receipts.find((r) =>
        r.subject.includes(subjectPart),
      )?.actor;

    await benchLifecycle({
      action: "tombstone",
      path: "Brain/preferences/pref-vanished.md",
      reason: "no longer true",
    });
    const out = (await benchLifecycle({
      action: "correct",
      target: "Brain/preferences/pref-wrong.md",
      successor: "pref-right",
      reason: "corrected",
      dry_run: false,
    })) as { retarget: { rewritten: string[] } };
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
