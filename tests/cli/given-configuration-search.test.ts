/**
 * What a search loads is decided by its configuration: a reranker of the
 * decision model or a referenced key asks for operations a plain file does
 * not. With two brains whose files ask for different ones, a command or a
 * server given the one loads for that one, and the other keeps every byte
 * (change `given-config-path`).
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { TRANSPORT_REACH } from "../../src/core/graph/transport-reach.ts";
import { MCPServer } from "../../src/mcp/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli, type RunResult } from "../helpers/run-cli.ts";
import { brainEntries, makeTwoBrains, type TwoBrains } from "../helpers/two-brains.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

/** A file whose search asks for the decision model; nothing answers at its address. */
const DECISION_RERANKER = [
  'search_rerank_enabled: "true"',
  "search_rerank_kind: decision-model",
  'decision_model_enabled: "true"',
  "decision_model_provider: compatible",
  "decision_model_base_url: http://127.0.0.1:9",
  "decision_model_id: none",
  "",
].join("\n");

let brains: TwoBrains | null = null;

afterEach(() => {
  brains?.cleanup();
  brains = null;
});

/** Two brains with a page each; the file of `asking` alone asks for the decision model. */
function twoBrains(asking: "given" | "other"): TwoBrains {
  const b = (brains = makeTwoBrains());
  for (const name of ["given", "other"] as const) {
    const page = `# Page ${name}\n\nWords of the ${name} page, see [[Missing]].\n`;
    writeFileSync(join(b[name].vault, "Page.md"), page);
  }
  appendFileSync(b[asking].configPath, DECISION_RERANKER);
  return b;
}

/** Run one command on the given brain; the other keeps every byte and lends no word. */
async function onGiven(b: TwoBrains, args: ReadonlyArray<string>): Promise<RunResult> {
  const before = brainEntries(b.other);
  const run = await runCli([...args, "--config", b.given.configPath], {
    env: { OPEN_SECOND_BRAIN_CONFIG: b.other.configPath },
  });
  expect({ args, code: run.returncode, stderr: run.stderr }).toMatchObject({ code: 0 });
  expect(brainEntries(b.other)).toEqual(before);
  expect(run.stdout).not.toContain("the other page");
  expect(run.stdout).not.toContain(b.other.vault);
  return run;
}

for (const asking of ["given", "other"] as const) {
  describe(`only the ${asking} configuration asks for the decision model`, () => {
    test("the search commands load for the given one", async () => {
      const b = twoBrains(asking);
      await onGiven(b, ["search", "index"]);
      expect((await onGiven(b, ["search", "query", "words"])).stdout).toContain("the given page");
      for (const args of [
        ["search", "status"],
        ["search", "check"],
        ["search", "plan", "words"],
        ["search", "weights"],
        ["search", "vector-backfill"],
        ["search", "event-anchor-backfill"],
        ["search", "reindex"],
      ]) {
        await onGiven(b, args);
      }
    });

    test("the commands that read the index beside search load for the given one", async () => {
      const b = twoBrains(asking);
      await onGiven(b, ["search", "index", "--force"]);
      const missing = await onGiven(b, ["brain", "scaffold-stub", "list"]);
      expect(missing.stdout).toContain("Missing");
      for (const args of [["status"], ["onboarding"], ["decision-model", "check"]]) {
        await onGiven(b, args);
      }
      const rename = ["brain", "note-lifecycle", "rename", "Page.md", "Page2.md"];
      await onGiven(b, [...rename, "--apply", "--confirm"]);
    });

    test("the tools of a server started with the given one load for it", async () => {
      const b = twoBrains(asking);
      await onGiven(b, ["search", "index"]);
      const before = brainEntries(b.other);
      const server = new MCPServer(
        { vault: b.given.vault, configPath: b.given.configPath },
        { reach: TRANSPORT_REACH.local },
      );
      const call = async (name: string, args: Record<string, unknown>) =>
        JSON.stringify(await server.callTool(name, args));
      expect(await call("brain_search", { query: "words" })).toContain("the given page");
      for (const [name, args] of [
        ["brain_context_pack", { query: "words", max_tokens: 500 }],
        ["brain_health", {}],
        ["second_brain_status", {}],
        ["brain_append_note", { path: "Page.md", content: "One more line." }],
      ] as const) {
        const answer = await call(name, args);
        expect(answer).not.toContain("the other page");
        expect(answer).not.toContain(b.other.vault);
        expect(answer).not.toContain("requires the policy operation");
      }
      expect(brainEntries(b.other)).toEqual(before);
    });
  });
}
