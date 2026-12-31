/**
 * `o2b tool-call` hands the shell's working folder to the tools that answer
 * for a project (change lighter-faster-context, design D13 and D14; spec
 * `pulse-owner-asks`, "The shell bridge writes the board for the shell's
 * project"): `brain_context` and `brain_pinned_context` beside `brain_pulse`.
 * Every other tool gets none.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";

import { TRANSPORT_REACH } from "../../src/core/paths/index.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { recordsOfKind, repository } from "../helpers/pinned-note.ts";
import { runCli } from "../helpers/run-cli.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const NOTE = "Step three of the move is next.";

let env: StoreEnv;
let alpha: string;
let beta: string;
beforeEach(() => {
  env = makeStoreEnv("o2b-tool-call-context-", { legacyTree: false });
  [alpha, beta] = ["alpha", "beta"].map((name) => repository(join(env.parent, "work", name))) as [
    string,
    string,
  ];
});
afterEach(() => env.cleanup());

type Json = Record<string, any>;

/** The answer the bridge prints for `tool` run from `cwd`. */
async function bridge(
  cwd: string,
  tool: string,
  args: Json = {},
  role: "" | "child" = "",
): Promise<Json> {
  const run = await runCli(
    [
      "tool-call",
      tool,
      ...Object.entries(args).flatMap(([name, value]) => ["--tool-arg", `${name}=${value}`]),
    ],
    {
      cwd,
      env: { OPEN_SECOND_BRAIN_CONFIG: env.configPath, OPEN_SECOND_BRAIN_SESSION_ROLE: role },
    },
  );
  expect(run.stderr).toBe("");
  expect(run.returncode).toBe(0);
  const printed = JSON.parse(run.stdout) as Json;
  return printed["structuredContent"] ?? printed;
}

describe("the folder of the shell", () => {
  test("brain_pinned_context writes and reads the note of its project", async () => {
    await bridge(alpha, "brain_pinned_context", { operation: "write", content: NOTE });
    expect((await bridge(alpha, "brain_pinned_context"))["content"]).toBe(NOTE);
    expect((await bridge(beta, "brain_pinned_context"))["content"]).toBe("");
  });

  test("brain_pinned_context of a declared child session writes as an agent", async () => {
    const authority = () =>
      recordsOfKind(env.storeRoot, "private", "pinned-project-set", "pinned-project-clear").map(
        ({ body }) => body["authority"],
      );
    const operations = JSON.stringify([{ op: "append", content: "more" }]);
    for (const args of [
      { operation: "write", content: NOTE },
      { operation: "append", content: "x" },
      { operations },
      { operation: "clear" },
    ]) {
      await bridge(alpha, "brain_pinned_context", args, "child");
    }
    expect(authority()).toEqual(["agent", "agent", "agent", "agent"]);
    await bridge(alpha, "brain_pinned_context", { operation: "write", content: NOTE });
    expect(authority().at(-1)).toBe("human");
  });

  test("brain_context answers for its project", async () => {
    await bridge(alpha, "brain_pinned_context", { operation: "write", content: NOTE });
    const own = await bridge(alpha, "brain_context");
    expect(own["rules"]).toMatchObject({ scope: "project", project: "alpha" });
    expect(own["content"]).toContain(NOTE);
    const other = await bridge(beta, "brain_context", { scope: "all" });
    expect(other["rules"]["scope"]).toBe("all");
    expect(other["content"]).not.toContain(NOTE);
  });

  test("another tool gets none", async () => {
    const rule = { topic: "plain-words", signal: "positive", principle: "Use plain words." };
    const origins = () =>
      recordsOfKind(env.storeRoot, "shared", "signal").map(
        (record) => (record.body["frontmatter"] as Json)["project"],
      );
    await bridge(alpha, "brain_feedback", rule);
    expect(origins()).toEqual([undefined]);
    // The control: a server that knows the folder stamps its project.
    const server = new MCPServer(
      { vault: env.vault, configPath: env.configPath },
      { reach: TRANSPORT_REACH.local, workspaceDir: alpha },
    );
    await server.callTool("brain_feedback", { ...rule, topic: "short-words" });
    expect(origins()).toEqual([undefined, "alpha"]);
  });
});
