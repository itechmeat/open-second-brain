/**
 * The stamp of the writing session on the events of the log (change
 * session-start-context, design D5): a note, a decision and the end of a
 * session join one session; a child session and a caller that is not the
 * host's session leave none; the `session` planning counts by is untouched.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { listLogDates, readLogDay } from "../../../src/core/brain/log-jsonl.ts";
import { writerOrigin } from "../../../src/core/brain/record-origin.ts";
import { captureSessionLifecycleEvent } from "../../../src/core/brain/session-lifecycle.ts";
import { readDeviceId } from "../../../src/core/config.ts";
import { TRANSPORT_REACH } from "../../../src/core/paths/index.ts";
import { openPulse } from "../../../src/core/pulse/index.ts";
import { processDirsEnv, restrictToOwner } from "../../../src/core/runtime/index.ts";
import { SESSION_ENV, sessionKey } from "../../../src/core/text/index.ts";
import { buildToolTable } from "../../../src/mcp/tools.ts";
import type { ServerContext } from "../../../src/mcp/tool-contract.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { searchOperations, stampReads } from "../../helpers/search-ports.ts";

const HOST_SESSION = "0c1d2e3f-0000-4000-8000-000000000001";
const NAMED = "launcher-named-session";
const ROLE = "OPEN_SECOND_BRAIN_SESSION_ROLE";
const VARIABLES = [SESSION_ENV, "CLAUDE_CODE_SESSION_ID", ROLE];

let root: string;
let vault: string;
let configPath: string;
let outer: Readonly<Record<string, string | undefined>>;

beforeEach(() => {
  outer = Object.fromEntries(VARIABLES.map((name) => [name, process.env[name]]));
  for (const name of VARIABLES) delete process.env[name];
  root = mkdtempSync(join(tmpdir(), "o2b-writer-session-"));
  vault = join(root, "vault");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  configPath = join(root, "config.yaml");
  writeFileSync(configPath, `vault: ${vault}\n`);
});
afterEach(() => {
  for (const name of VARIABLES) {
    if (outer[name] === undefined) delete process.env[name];
    else process.env[name] = outer[name];
  }
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** The `writer_session` of every event of `kind`, `undefined` where it has none. */
function stamps(kind: string): ReadonlyArray<unknown> {
  return listLogDates(vault)
    .flatMap((date) => readLogDay(vault, date).entries)
    .filter((entry) => entry.eventType === kind)
    .map((entry) => (entry.body as Record<string, unknown>)["writer_session"]);
}

function context(over: Partial<ServerContext> = {}): ServerContext {
  return {
    protectToOwner: restrictToOwner,
    vault,
    configPath,
    repoRoot: null,
    agentName: "agent-a",
    reach: TRANSPORT_REACH.local,
    ruleScope: { workspaceDir: root, harness: "claude-code" },
    ...over,
  };
}

async function call(ctx: ServerContext, name: string, args: Record<string, unknown>) {
  return buildToolTable("full")
    .find((tool) => tool.name === name)!
    .handler(ctx, args);
}

const note = (ctx: ServerContext) => call(ctx, "brain_note", { text: "wired the gate" });

describe("the stamp of the writing session", () => {
  test("a note and a decision of one session carry one stamp, and no `session`", async () => {
    process.env["CLAUDE_CODE_SESSION_ID"] = HOST_SESSION;
    await note(context());
    await call(context(), "brain_decision", {
      action: "record",
      title: "Use one stamp",
      chosen: "the session stamp",
      agent: "agent-a",
    });
    expect(stamps("note")).toEqual([sessionKey(HOST_SESSION)]);
    expect(stamps("decision-record")).toEqual([sessionKey(HOST_SESSION)]);
    const text = JSON.stringify(readLogDay(vault, listLogDates(vault)[0]!).entries);
    expect(text).not.toContain('"session"');
    expect(text).not.toContain(HOST_SESSION);
  });

  test("a child session, a session nobody names and a call that is not the host's leave none", async () => {
    await note(context());
    process.env["CLAUDE_CODE_SESSION_ID"] = HOST_SESSION;
    await note(context({ reach: TRANSPORT_REACH.remote }));
    await note(context({ requestIdentity: { agent: "agent-b", via: "token" } }));
    await note(context({ ruleScope: { workspaceDir: root, harness: null } }));
    process.env[ROLE] = "child";
    await note(context());
    expect(stamps("note")).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });

  test("the command stamps from the variable a launcher names the session with", async () => {
    const run = (env: Record<string, string>) =>
      runCli(["brain", "note", "wired the gate", "--vault", vault], {
        env: { OPEN_SECOND_BRAIN_CONFIG: configPath, ...env },
      });
    await run({ [SESSION_ENV]: NAMED });
    await run({});
    expect(stamps("note")).toEqual([sessionKey(NAMED), undefined]);
  });

  test("the end of a session carries the stamp of its notes where a launcher names the session", async () => {
    const end = (env: Record<string, string>) =>
      captureSessionLifecycleEvent(
        vault,
        { hook_event_name: "SessionEnd", session_id: HOST_SESSION },
        {
          searchOperations,
          stampReads,
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          readDeviceId,
          protectToOwner: restrictToOwner,
          configPath,
          env,
          agent: "agent-a",
        },
      );
    await end({ [SESSION_ENV]: NAMED });
    await end({});
    expect(stamps("session-lifecycle")).toEqual([sessionKey(NAMED), undefined]);
  });

  test("a child session is the one the board knows", async () => {
    const { isChildSession } = await openPulse().call();
    for (const role of ["child", "parent", ""]) {
      const env = { [SESSION_ENV]: NAMED, [ROLE]: role };
      expect(writerOrigin({ env }).writerSession === undefined).toBe(isChildSession(env));
    }
  });
});
