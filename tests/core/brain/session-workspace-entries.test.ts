/**
 * Who writes the state of the checkout (change session-start-context,
 * design D4): the session end with the probe it made, the tools at local
 * reach alone, the commands from the folder they run in or the folder the
 * log names. And the two repairs of the same path: a handoff made from a
 * log carries the session id of the log, a digest written without a project
 * takes the folder's.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { listContinuityRecords } from "../../../src/core/audit/continuity/store.ts";
import { readDeviceId } from "../../../src/core/config.ts";
import { captureSessionLifecycleEvent } from "../../../src/core/brain/session-lifecycle.ts";
import { TRANSPORT_REACH, type TransportReach } from "../../../src/core/paths/index.ts";
import { processDirsEnv, restrictToOwner } from "../../../src/core/runtime/index.ts";
import { parseFrontmatterTextWithNotices } from "../../../src/core/vault.ts";
import { SYNTHESIS_TOOLS } from "../../../src/mcp/brain/synthesis-tools.ts";
import type { ServerContext } from "../../../src/mcp/tool-contract.ts";
import { checkout, commit, FIXTURE_PRIVATE_PARTS, git } from "../../helpers/checkout-fixture.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { searchOperations, stampReads } from "../../helpers/search-ports.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const SESSION = "0c1d2e3f-0000-4000-8000-000000000001";
/** The id the test preload gives this process. */
const DEVICE = readDeviceId()!;

let root: string;
let vault: string;
let repo: string;
let configPath: string;

const RECORDED = {
  repository: expect.stringMatching(/^app-one@[0-9a-f]{8}$/),
  branch: expect.stringMatching(/^[0-9a-f]{12}$/),
  commit: expect.stringMatching(/^[0-9a-f]{40}$/),
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "o2b-workspace-entries-"));
  vault = join(root, "vault");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  repo = checkout(join(root, "clone"));
  configPath = join(root, "config.yaml");
  writeFileSync(configPath, `vault: ${vault}\n`);
});
afterEach(() => {
  delete process.env["OPEN_SECOND_BRAIN_SESSION_HANDOFF"];
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function payloads(): ReadonlyArray<Readonly<Record<string, unknown>>> {
  return listContinuityRecords(vault, { kind: "session_summary_digest" }).map((r) => r.payload);
}

function fieldsOf(path: string): Record<string, unknown> {
  const text = readFileSync(path, "utf8");
  for (const part of FIXTURE_PRIVATE_PARTS) expect(text).not.toContain(part);
  return parseFrontmatterTextWithNotices(text)[0] as Record<string, unknown>;
}

/** A Claude Code log of one exchange that ran in `cwd`. */
function transcript(cwd: string, name = `${SESSION}.jsonl`): string {
  const row = (role: string, text: string) =>
    JSON.stringify({
      parentUuid: null,
      isSidechain: false,
      type: role,
      message: { role, content: text },
      uuid: `u-${role}`,
      timestamp: "2026-06-03T11:00:00.000Z",
      entrypoint: "cli",
      cwd,
      sessionId: SESSION,
    });
  const path = join(root, name);
  writeFileSync(path, `${row("user", "Add the gate")}\n${row("assistant", "Done.")}\n`);
  return path;
}

describe("the end of a session", () => {
  const end = async (cwd: string): Promise<Record<string, unknown>> => {
    process.env["OPEN_SECOND_BRAIN_SESSION_HANDOFF"] = "true";
    const result = await captureSessionLifecycleEvent(
      vault,
      {
        hook_event_name: "SessionEnd",
        session_id: SESSION,
        cwd,
        transcript_path: transcript(cwd),
      },
      {
        searchOperations,
        stampReads,
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
        protectToOwner: restrictToOwner,
        configPath,
        env: process.env,
        agent: "agent-a",
      },
    );
    return fieldsOf(result.handoff_path!);
  };

  test("a handoff of a session in a repository records its project, repository, branch, commit and device", async () => {
    expect(await end(repo)).toMatchObject({
      session_id: SESSION,
      project: "app-one",
      workspace_repository: RECORDED.repository,
      workspace_branch: RECORDED.branch,
      workspace_commit: git(repo, "rev-parse", "HEAD"),
      workspace_device: DEVICE,
    });
  });

  test("one of a session outside a repository records none of them", async () => {
    const plain = join(root, "plain");
    mkdirSync(plain);
    const fields = await end(plain);
    expect(Object.keys(fields).filter((key) => key.startsWith("workspace"))).toEqual([]);
    expect("project" in fields).toBe(false);
  });

  test("a session that ends again outside a repository leaves nothing of the checkout it ended in before", async () => {
    const plain = join(root, "plain");
    mkdirSync(plain);
    expect(await end(repo)).toHaveProperty("workspace_commit");
    const fields = await end(plain);
    expect(Object.keys(fields).filter((key) => key.startsWith("workspace"))).toEqual([]);
    expect("project" in fields).toBe(false);
  });
});

describe("the session tools", () => {
  const call = async (
    name: string,
    args: Record<string, unknown>,
    reach: TransportReach = TRANSPORT_REACH.local,
  ): Promise<Record<string, unknown>> => {
    const ctx: ServerContext = {
      protectToOwner: restrictToOwner,
      vault,
      configPath,
      repoRoot: null,
      agentName: "agent-a",
      reach,
      ruleScope: { workspaceDir: repo, harness: "claude-code" },
    };
    const tool = SYNTHESIS_TOOLS.find((t) => t.name === name)!;
    return (await tool.handler(ctx, args)) as Record<string, unknown>;
  };
  const DIGEST = { session_id: SESSION, request: "Add the gate" };

  test("a digest records the folder's project and checkout, and the answer shows no checkout", async () => {
    const answer = await call("brain_session_summary", { operation: "write", ...DIGEST });
    expect(payloads()[0]).toMatchObject({
      project: "app-one",
      workspace: { ...RECORDED, device: DEVICE },
    });
    expect(answer["digest"]).toMatchObject({ project: "app-one" });
    for (const operation of ["get", "list"]) {
      const read = await call("brain_session_summary", { operation, session_id: SESSION });
      expect(JSON.stringify([answer, read])).not.toContain("workspace");
    }
  });

  test("a named project stays the caller's; the checkout is the folder's all the same", async () => {
    await call("brain_session_summary", { operation: "write", ...DIGEST, project_scope: "other" });
    expect(payloads()[0]).toMatchObject({ project: "other", workspace: RECORDED });
  });

  test("a checkpoint records the checkout, and a retry after a commit is still the same checkpoint", async () => {
    const first = await call("brain_session_checkpoint", DIGEST);
    commit(repo, "second");
    const again = await call("brain_session_checkpoint", DIGEST);
    expect(again["deduped"]).toBe(true);
    expect(payloads()).toHaveLength(1);
    expect(payloads()[0]).toMatchObject({ project: "app-one", workspace: RECORDED });
    expect(JSON.stringify([first, again])).not.toContain("workspace");
  });

  test("below local reach nothing of the server's folder is recorded", async () => {
    await call("brain_session_summary", { operation: "write", ...DIGEST }, TRANSPORT_REACH.remote);
    await call(
      "brain_session_checkpoint",
      { ...DIGEST, request: "Another request" },
      TRANSPORT_REACH.remote,
    );
    expect(payloads()).toHaveLength(2);
    for (const payload of payloads()) {
      expect("workspace" in payload).toBe(false);
      expect("project" in payload).toBe(false);
    }
  });
});

describe("the commands", () => {
  const run = async (args: ReadonlyArray<string>, cwd: string) => {
    const result = await runCli(["brain", ...args, "--vault", vault, "--json"], {
      env: { OPEN_SECOND_BRAIN_CONFIG: configPath },
      cwd,
    });
    expect(result.returncode, result.stderr).toBe(0);
    return JSON.parse(result.stdout) as Record<string, unknown>;
  };

  test("a digest written by the command records the folder's project and checkout, shown by none of its answers", async () => {
    const written = await run(
      ["session-summary", "write", "--session", SESSION, "--request", "Add the gate"],
      repo,
    );
    expect(payloads()[0]).toMatchObject({
      project: "app-one",
      workspace: { ...RECORDED, device: DEVICE },
    });
    const read = await run(["session-summary", "get", "--session", SESSION], repo);
    expect(JSON.stringify([written, read])).not.toContain("workspace");
  });

  test("a handoff made from a log carries the log's session id, and the project of the log's folder", async () => {
    const plain = join(root, "plain");
    mkdirSync(plain);
    const { path } = await run(["handoff", transcript(repo, "copied-log.jsonl")], plain);
    expect(fieldsOf(path as string)).toMatchObject({
      session_id: SESSION,
      project: "app-one",
      workspace_repository: RECORDED.repository,
      workspace_device: DEVICE,
    });
  });

  test("a handoff made by the command outlives the log it came from", async () => {
    const log = transcript(repo, "exported-log.jsonl");
    const { path } = await run(["handoff", log], root);
    rmSync(log);
    await run(["refresh", "--stale"], root);
    expect(existsSync(path as string)).toBe(true);
  });

  test("where the log names no folder, the one the command runs in fills an empty place and replaces none", async () => {
    const log = join(import.meta.dir, "..", "..", "fixtures", "sessions", "grok-minimal.jsonl");
    const plain = join(root, "plain");
    mkdirSync(plain);
    const place = async (cwd: string): Promise<Record<string, unknown>> => {
      const fields = fieldsOf((await run(["handoff", log], cwd))["path"] as string);
      return Object.fromEntries(
        Object.entries(fields).filter(([key]) => /^(?:project|workspace_.*)$/.test(key)),
      );
    };
    expect(await place(plain)).toEqual({});
    const filled = await place(repo);
    expect(filled).toMatchObject({
      project: "app-one",
      workspace_repository: RECORDED.repository,
      workspace_commit: git(repo, "rev-parse", "HEAD"),
    });
    commit(repo, "second");
    expect(await place(repo)).toEqual(filled);
    expect(await place(plain)).toEqual(filled);
  });

  test("the folder of an OpenCode log is the one it names", async () => {
    const fixture = join(import.meta.dir, "..", "..", "fixtures", "sessions");
    const rows = readFileSync(join(fixture, "opencode-minimal.jsonl"), "utf8").split("\n");
    const log = join(root, "opencode.jsonl");
    const head = { ...JSON.parse(rows[0]!), directory: repo };
    writeFileSync(log, [JSON.stringify(head), ...rows.slice(1)].join("\n"));
    const plain = join(root, "plain");
    mkdirSync(plain);
    const { path } = await run(["handoff", log], plain);
    expect(fieldsOf(path as string)).toMatchObject({
      session_id: "ses_oc_0001",
      project: "app-one",
      workspace_repository: RECORDED.repository,
    });
  });

  test("a log that names no session gives the file's name without its extension", async () => {
    const path = join(root, "evening-talk.jsonl");
    writeFileSync(
      path,
      [
        { role: "session_meta", tools: [] },
        { role: "user", content: "Add the gate", timestamp: "2026-06-03T11:00:00" },
      ]
        .map((row) => `${JSON.stringify(row)}\n`)
        .join(""),
    );
    const { path: page } = await run(["handoff", path], repo);
    expect(fieldsOf(page as string)["session_id"]).toBe("evening-talk");
  });
});
