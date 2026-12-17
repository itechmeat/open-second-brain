import { defaultConfigPath } from "../../src/core/config.ts";
/**
 * `brain_context` carries the pulse block of the server's group
 * (design D11; spec `pulse-session` "Hosts without hooks get the block
 * from brain_context"): the same text on each of its three return paths,
 * and an empty string without items, without a group or without a store.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { join, resolve } from "node:path";

import { pulseWrite } from "../../src/core/pulse/handler.ts";
import { PULSE_NOTICE_RULE } from "../../src/core/pulse/notice-rule.ts";
import { withChangeText } from "../core/pulse/fixtures/change-text.ts";
import { TRANSPORT_REACH } from "../../src/core/graph/transport-reach.ts";
import { toolBrainContext } from "../../src/mcp/brain/context-active-tools.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import type { ServerContext } from "../../src/mcp/tool-contract.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { repoProject } from "../core/pulse/fixtures/project.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { PULSE_VIEW_OPERATIONS } from "../../src/core/maintenance/pulse-operations.ts";

let env: StoreEnv;
let alpha: string;
const restore: Array<() => void> = [];

function setup(options: Parameters<typeof makeStoreEnv>[1] = {}): void {
  env = makeStoreEnv("o2b-brain-context-pulse-", options);
  alpha = join(env.parent, "work", "alpha");
  // A repository: a plain folder is outside projects.
  fs.mkdirSync(join(alpha, ".git"), { recursive: true });
}

beforeEach(() => setup());
afterEach(() => {
  for (const undo of restore.splice(0)) undo();
  env.cleanup();
});

function raise(summary: string): void {
  const answer = pulseWrite(
    {
      view: PULSE_VIEW_OPERATIONS,
      caller: {
        project: repoProject("alpha"),
        agent: "agent-1",
        session: null,
        authority: "agent",
      },
      configPath: defaultConfigPath(),
    },
    withChangeText({
      changes: [{ action: "raise", kind: "question", summary, waiting: "blocked" }],
    }),
  );
  if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
}

async function context(workspaceDir: string | null = alpha): Promise<Record<string, unknown>> {
  const server = new MCPServer(
    { vault: env.vault, configPath: env.configPath },
    {
      reach: TRANSPORT_REACH.local,
      ...(workspaceDir !== null ? { workspaceDir } : {}),
    },
  );
  return (await server.callTool("brain_context", {}))["structuredContent"] as Record<
    string,
    unknown
  >;
}

/** A stat of `path` refused, as for a folder this process cannot traverse. */
function denyStatOf(path: string): void {
  const real = fs.statSync;
  const spy = spyOn(fs, "statSync").mockImplementation(((p: fs.PathLike, ...rest: unknown[]) => {
    if (resolve(String(p)) === resolve(path)) {
      throw Object.assign(new Error(`EACCES: permission denied, stat '${path}'`), {
        code: "EACCES",
      });
    }
    return (real as (...a: unknown[]) => unknown)(p, ...rest);
  }) as typeof fs.statSync);
  restore.push(() => spy.mockRestore());
}

describe("brain_context's pulse field", () => {
  test("holds the same block on all three return paths", async () => {
    raise("Which database?");
    const present = await context();
    expect(present["present"]).toBe(true);
    const block = present["pulse"] as string;
    expect(block).toContain('<untrusted_source origin="pulse-board">');
    expect(block).toContain("Pulse board, project alpha: 1 open, 0 answered, 0 notices, 0 stale.");
    expect(block).toContain("=al1 question blocked: Which database?");

    // A vault whose memory cannot be examined: its Brain/ refuses a stat.
    const ctx: ServerContext = {
      protectToOwner: restrictToOwner,
      vault: env.vault,
      configPath: env.configPath,
      repoRoot: null,
      reach: TRANSPORT_REACH.local,
      ruleScope: { workspaceDir: alpha, harness: null },
    };
    denyStatOf(join(env.vault, "Brain"));
    const unexamined = await toolBrainContext(ctx);
    for (const undo of restore.splice(0)) undo();
    expect(unexamined["error"]).toBeDefined();
    expect(unexamined["pulse"]).toBe(block);

    // A vault folder that is not there, on a machine that has not switched.
    fs.rmSync(env.vault, { recursive: true, force: true });
    const absent = await context();
    expect(absent["present"]).toBe(false);
    expect(absent["pulse"]).toBe(block);
  });

  test("is empty without items and without a group", async () => {
    // Change pulse-notices, D11: an empty board still carries the block with
    // the turn reminder.
    const empty = (await context())["pulse"] as string;
    expect(empty).toContain("Pulse board, project alpha: 0 open, 0 answered");
    expect(empty).toContain(PULSE_NOTICE_RULE.footer);
    expect(empty).not.toContain("=al");
    raise("Which database?");
    // No group at all still gives nothing.
    expect((await context(null))["pulse"]).toBe("");
  });

  test("is empty without a store", async () => {
    env.cleanup();
    setup({ partitions: [] });
    expect((await context())["pulse"]).toBe("");
  });
});
