/**
 * Write-side decisions answer for the credential's agent (write-side
 * trust, Task 7 over HTTP).
 *
 * A token minted for an agent is the identity every write-side gate
 * answers for when that token calls: the permissions document is
 * consulted under the token's agent, the owner-write gate resolves to
 * it, the decision ledger names it, and a caller-supplied `agent`
 * argument claiming somebody else is refused outright. The process
 * config identity (`operator` throughout this suite) must never appear
 * where the token's agent decides.
 */

import { testRulePolicy } from "../helpers/rule-policy.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startHttp, type HttpServerHandle } from "../../src/core/serving/http.ts";
import { FEEDBACK_TOOLS } from "../../src/mcp/brain/feedback-tools.ts";
import { EXPIRE_TOOL } from "../../src/mcp/brain/expire-tools.ts";
import { INGEST_TOOLS } from "../../src/mcp/brain/ingest-tools.ts";
import { WRITE_BATCH_TOOLS } from "../../src/mcp/brain/write-batch-tools.ts";
import { bootstrapBrain } from "../../src/core/install/init.ts";
import { brainConfigPath } from "../../src/core/brain/paths.ts";
import { writePreference } from "../../src/core/rules/preference.ts";
import { BRAIN_PREFERENCE_STATUS } from "../../src/core/brain/types.ts";
import { queryDecisionLedger } from "../../src/core/brain/policy/permissions/ledger.ts";
import { mintAgentToken } from "../../src/core/brain/secrets/token-store.ts";
import { GATE_MODE } from "../../src/core/integrity/stamp.ts";
import { JSONRPC_VERSION } from "../../src/core/serving/index.ts";
import { plantAgentToken } from "../helpers/mcp-tokens.ts";
import { MCP_ASSEMBLY } from "../../src/mcp/server.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { defaultConfigPath } from "../../src/core/config.ts";

let vault: string;
let handle: HttpServerHandle | null = null;
const envSaved = new Map<string, string | undefined>();

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-http-write-identity-"));
  bootstrapBrain(vault, {});
  setEnv("VAULT_AGENT_NAME", "operator");
});

afterEach(async () => {
  if (handle !== null) await handle.close();
  handle = null;
  rmSync(vault, { recursive: true, force: true });
  for (const [key, value] of envSaved) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  envSaved.clear();
});

function setEnv(key: string, value: string | undefined): void {
  if (!envSaved.has(key)) envSaved.set(key, process.env[key]);
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

function rpc(method: string, id: number, params: Record<string, unknown> = {}) {
  return { jsonrpc: JSONRPC_VERSION, id, method, params };
}

async function post(body: unknown, key?: string): Promise<Response> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json",
  };
  if (key !== undefined) headers.authorization = `Bearer ${key}`;
  return fetch(handle!.url, { method: "POST", headers, body: JSON.stringify(body) });
}

async function postJson(body: unknown, key?: string): Promise<Record<string, any>> {
  const res = await post(body, key);
  expect(res.status).toBe(200);
  return (await res.json()) as Record<string, any>;
}

async function start(): Promise<void> {
  handle = await startHttp(MCP_ASSEMBLY, { vault }, { host: "127.0.0.1", port: 0 });
}

function writeDoc(text: string): void {
  mkdirSync(join(vault, "Brain"), { recursive: true });
  writeFileSync(join(vault, "Brain", "_permissions.yaml"), text, "utf8");
}

function setGate(mode: string): void {
  mkdirSync(join(vault, "Brain"), { recursive: true });
  writeFileSync(
    brainConfigPath(vault),
    `schema_version: 1\nintegrity:\n  owner_scope_writes: ${mode}\n`,
  );
}

function inboxEntries(): string[] {
  const dir = join(vault, "Brain", "inbox");
  return existsSync(dir) ? readdirSync(dir).filter((n) => n.includes("prefer-tests")) : [];
}

/** The vault files under `Brain/` (and `Sources/`) whose text holds `name`, relative. */
function filesNaming(name: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (readFileSync(path, "utf8").includes(name)) out.push(path.slice(vault.length + 1));
    }
  };
  walk(vault);
  return out;
}

/** Every parsed JSONL row of the audit log, newest file last. */
function logRows(): Array<Record<string, unknown>> {
  const dir = join(vault, "Brain", "log");
  const rows: Array<Record<string, unknown>> = [];
  if (!existsSync(dir)) return rows;
  for (const name of readdirSync(dir)
    .filter((n) => n.endsWith(".jsonl"))
    .toSorted()) {
    for (const line of readFileSync(join(dir, name), "utf8").split("\n")) {
      if (!line.trim()) continue;
      rows.push(JSON.parse(line) as Record<string, unknown>);
    }
  }
  return rows;
}

describe("write-side decisions answer for the token's agent", () => {
  test("a document deny for the token's agent refuses its create, naming the rule", async () => {
    const { tokenMaterial } = mintAgentToken(
      vault,
      "mcp_token_bob",
      "bob",
      defaultConfigPath(),
      restrictToOwner,
    );
    writeDoc("version: 1\ndefault_action: allow\nagents:\n  bob:\n    write: deny\n");
    await start();
    const body = await postJson(
      rpc("tools/call", 1, {
        name: "brain_create_note",
        arguments: { path: "Notes/Bob Page.md", content: "bob bytes" },
      }),
      tokenMaterial,
    );
    const error = body.error as Record<string, any>;
    expect(error).toBeDefined();
    expect(error.code).toBe(-32602);
    expect(error.data.code).toBe("write-refused");
    expect(error.data.agent).toBe("bob");
    expect(error.data.rule).toBe("agent:bob");
    // Nothing was written, and the ledger names the token agent arriving
    // by token - never the process config identity.
    expect(existsSync(join(vault, "Notes/Bob Page.md"))).toBe(false);
    const rows = queryDecisionLedger(vault, { verdict: "deny" });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actor: "bob",
      via: "token",
      action: "write",
      target: "Notes/Bob Page.md",
      source: "agent:bob",
    });
  });

  test("a cross-owner claim under the fail gate is refused, answering for the token's agent", async () => {
    const { tokenMaterial } = mintAgentToken(
      vault,
      "mcp_token_bob",
      "bob",
      defaultConfigPath(),
      restrictToOwner,
    );
    setGate(GATE_MODE.fail);
    await start();
    const body = await postJson(
      rpc("tools/call", 1, {
        name: "brain_create_note",
        arguments: {
          path: "Notes/Claimed.md",
          content: "claimed bytes",
          frontmatter: { owner: "alice" },
        },
      }),
      tokenMaterial,
    );
    const error = body.error as Record<string, any>;
    expect(error).toBeDefined();
    expect(error.data.code).toBe("owner_write_refused");
    // The gate resolved the caller to the token's agent, so the claim on
    // alice's name is a cross-owner write and the refusal says whose.
    expect(JSON.stringify(error)).toContain("alice");
    expect(JSON.stringify(error)).toContain("bob");
    expect(existsSync(join(vault, "Notes/Claimed.md"))).toBe(false);
  });

  test("a token caller cannot sign another agent's name to a feedback write", async () => {
    const { tokenMaterial } = mintAgentToken(
      vault,
      "mcp_token_bob",
      "bob",
      defaultConfigPath(),
      restrictToOwner,
    );
    await start();
    const body = await postJson(
      rpc("tools/call", 1, {
        name: "brain_feedback",
        arguments: {
          topic: "prefer tests",
          signal: "positive",
          principle: "always test first",
          agent: "alice",
        },
      }),
      tokenMaterial,
    );
    const error = body.error as Record<string, any>;
    expect(error).toBeDefined();
    expect(error.code).toBe(-32602);
    expect(error.message).toContain("agent-claim-refused");
    expect(error.message).toContain("alice");
    expect(error.message).toContain("bob");
    // The refusal fired before any byte: no signal, no preference page.
    expect(inboxEntries()).toEqual([]);
  });

  test("a staged create's review row names the token agent, not the config identity", async () => {
    const { tokenMaterial } = mintAgentToken(
      vault,
      "mcp_token_bob",
      "bob",
      defaultConfigPath(),
      restrictToOwner,
    );
    writeDoc("version: 1\ndefault_action: ask\n");
    await start();
    const body = await postJson(
      rpc("tools/call", 1, {
        name: "brain_create_note",
        arguments: { path: "Notes/Bob Ask.md", content: "reviewed bytes" },
      }),
      tokenMaterial,
    );
    const result = (body.result as Record<string, any>).structuredContent as Record<string, any>;
    expect(body.error).toBeUndefined();
    expect(result.staged).toBe(true);
    expect(result.pending_id).toBeDefined();
    const rows = queryDecisionLedger(vault, { verdict: "ask" });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actor: "bob",
      via: "token",
      action: "write",
      target: "Notes/Bob Ask.md",
      source: "default",
    });
  });

  test("a token caller's brain_note without agent is attributed to the token's agent", async () => {
    const { tokenMaterial } = mintAgentToken(
      vault,
      "mcp_token_bob",
      "bob",
      defaultConfigPath(),
      restrictToOwner,
    );
    await start();
    const body = await postJson(
      rpc("tools/call", 1, {
        name: "brain_note",
        arguments: { text: "shipped the thing" },
      }),
      tokenMaterial,
    );
    const result = (body.result as Record<string, any>).structuredContent as Record<string, any>;
    expect(body.error).toBeUndefined();
    // The receipt and the log line name the credential's agent: the
    // process config identity (operator) must never appear there.
    expect(result["agent"]).toBe("bob");
    const noteRows = logRows().filter((row) => row["kind"] === "note");
    expect(noteRows.length).toBeGreaterThan(0);
    expect(JSON.stringify(noteRows)).toContain("bob");
    expect(JSON.stringify(noteRows)).not.toContain("operator");
  });

  test("a token under a placeholder name has its brain_note recorded under that name", async () => {
    // Minted before the mint refused placeholder names.
    const tokenMaterial = plantAgentToken(vault, "mcp_token_codex", "codex");
    await start();
    const body = await postJson(
      rpc("tools/call", 1, {
        name: "brain_note",
        arguments: { text: "shipped the thing" },
      }),
      tokenMaterial,
    );
    const result = (body.result as Record<string, any>).structuredContent as Record<string, any>;
    expect(body.error).toBeUndefined();
    // The receipt and the log line name the credential's agent as it was
    // minted, the name the other log writers record for the same caller;
    // the placeholder filter must not trade it for the config identity.
    expect(result["agent"]).toBe("codex");
    const noteRows = logRows().filter((row) => row["kind"] === "note");
    expect(noteRows.length).toBeGreaterThan(0);
    expect(JSON.stringify(noteRows)).toContain("codex");
    expect(JSON.stringify(noteRows)).not.toContain("operator");
  });

  test("a token caller's brain_expire without agent stamps the token's agent in the audit log", async () => {
    const { tokenMaterial } = mintAgentToken(
      vault,
      "mcp_token_bob",
      "bob",
      defaultConfigPath(),
      restrictToOwner,
    );
    writePreference(
      vault,
      {
        slug: "expire-me",
        topic: "expire me",
        principle: "prefer expiring rules",
        created_at: "2026-05-01T00:00:00Z",
        unconfirmed_until: "2026-05-08T00:00:00Z",
        status: BRAIN_PREFERENCE_STATUS.confirmed,
        evidenced_by: [],
        confirmed_at: "2026-05-02T00:00:00Z",
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    await start();
    const body = await postJson(
      rpc("tools/call", 1, {
        name: "brain_expire",
        arguments: { id: "pref-expire-me", expires: "2030-01-01" },
      }),
      tokenMaterial,
    );
    expect(body.error).toBeUndefined();
    // The expiration's audit event names who set it - the token's agent,
    // never the writer's default stamp nor the config identity.
    const setRows = logRows().filter((row) => row["kind"] === "expiration-set");
    expect(setRows).toHaveLength(1);
    expect((setRows[0]!["payload"] as Record<string, unknown>)["agent"]).toBe("bob");
  });
});

describe("the identity fallback answers for tokens only", () => {
  let configHome: string;

  afterEach(() => {
    if (configHome !== undefined) {
      rmSync(configHome, { recursive: true, force: true });
      configHome = undefined as unknown as string;
    }
  });

  test("a shared-key identity never stamps its own name over the config resolution", async () => {
    // A non-default config identity: this is the name the config path
    // resolves, and the name a shared-key write must keep carrying.
    setEnv("VAULT_AGENT_NAME", "cfgagent");
    configHome = mkdtempSync(join(tmpdir(), "o2b-identity-cfg-"));
    const configPath = join(configHome, "config.yaml");
    writeFileSync(configPath, `vault: ${vault}\nagent_name: cfgagent\n`);
    const noteTool = FEEDBACK_TOOLS.find((t) => t.name === "brain_note")!;
    const ctx = {
      protectToOwner: restrictToOwner,
      vault,
      configPath,
      repoRoot: null,
      // A shared-key caller's minted identity is the operator's, but the
      // rule must not TRUST it for stamping: whatever it carries, the
      // config-path resolution decides, as it did before the token
      // fallback existed.
      requestIdentity: { agent: "infiltrator", via: "shared-key" as const },
    };
    const res = (await noteTool.handler(ctx, { text: "shared key note" })) as Record<
      string,
      unknown
    >;
    expect(res["agent"]).toBe("cfgagent");
    expect(logRows().filter((row) => row["kind"] === "note").length).toBeGreaterThan(0);
    expect(JSON.stringify(logRows())).not.toContain("infiltrator");
  });

  test("a token identity still stamps the token's agent on a note and an expiration", async () => {
    setEnv("VAULT_AGENT_NAME", "cfgagent");
    configHome = mkdtempSync(join(tmpdir(), "o2b-identity-cfg-"));
    const configPath = join(configHome, "config.yaml");
    writeFileSync(configPath, `vault: ${vault}\nagent_name: cfgagent\n`);
    writePreference(
      vault,
      {
        slug: "expire-token",
        topic: "expire token",
        principle: "prefer token expirations",
        created_at: "2026-05-01T00:00:00Z",
        unconfirmed_until: "2026-05-08T00:00:00Z",
        status: BRAIN_PREFERENCE_STATUS.confirmed,
        evidenced_by: [],
        confirmed_at: "2026-05-02T00:00:00Z",
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    const tools = FEEDBACK_TOOLS;
    const noteTool = tools.find((t) => t.name === "brain_note")!;
    const expireTool = tools.find((t) => t.name === EXPIRE_TOOL)!;
    const ctx = {
      protectToOwner: restrictToOwner,
      vault,
      configPath,
      repoRoot: null,
      requestIdentity: { agent: "bob", via: "token" as const },
    };
    const note = (await noteTool.handler(ctx, { text: "token note" })) as Record<string, unknown>;
    expect(note["agent"]).toBe("bob");
    const res = (await expireTool.handler(ctx, {
      id: "pref-expire-token",
      expires: "2030-01-01",
    })) as Record<string, unknown>;
    expect(res["id"]).toBe("pref-expire-token");
    const setRows = logRows().filter((row) => row["kind"] === "expiration-set");
    expect(setRows).toHaveLength(1);
    expect((setRows[0]!["payload"] as Record<string, unknown>)["agent"]).toBe("bob");
  });

  test("a token identity under a placeholder name is stamped as it was minted", async () => {
    setEnv("VAULT_AGENT_NAME", "cfgagent");
    configHome = mkdtempSync(join(tmpdir(), "o2b-identity-cfg-"));
    const configPath = join(configHome, "config.yaml");
    writeFileSync(configPath, `vault: ${vault}\nagent_name: cfgagent\n`);
    const noteTool = FEEDBACK_TOOLS.find((t) => t.name === "brain_note")!;
    const ctx = {
      protectToOwner: restrictToOwner,
      vault,
      configPath,
      repoRoot: null,
      requestIdentity: { agent: "codex", via: "token" as const },
    };
    const note = (await noteTool.handler(ctx, { text: "token note" })) as Record<string, unknown>;
    // A placeholder name is filtered out of a caller's `agent` argument;
    // minted into a credential it is the caller's identity, and is kept.
    expect(note["agent"]).toBe("codex");
    const noteRows = logRows().filter((row) => row["kind"] === "note");
    expect(noteRows).toHaveLength(1);
    expect(JSON.stringify(noteRows)).not.toContain("cfgagent");
  });

  function sharedKeyContext() {
    setEnv("VAULT_AGENT_NAME", "cfgagent");
    configHome = mkdtempSync(join(tmpdir(), "o2b-identity-cfg-"));
    const configPath = join(configHome, "config.yaml");
    writeFileSync(configPath, `vault: ${vault}\nagent_name: cfgagent\n`);
    return {
      protectToOwner: restrictToOwner,
      vault,
      configPath,
      repoRoot: null,
      requestIdentity: { agent: "infiltrator", via: "shared-key" as const },
    };
  }

  function noteAgents(): unknown[] {
    return logRows()
      .filter((row) => row["kind"] === "note")
      .map(
        (row) => (row["payload"] as Record<string, unknown> | undefined)?.["agent"] ?? row["agent"],
      );
  }

  test("a shared-key batch log line keeps the agent its caller names, as brain_note does", async () => {
    const ctx = sharedKeyContext();
    const noteTool = FEEDBACK_TOOLS.find((t) => t.name === "brain_note")!;
    const batch = WRITE_BATCH_TOOLS.find((t) => t.name === "brain_write_batch")!;
    await noteTool.handler(ctx, { text: "via note", agent: "alice" });
    await batch.handler(ctx, {
      operations: [{ op: "append_log_line", text: "via batch", agent: "alice" }],
    });
    expect(noteAgents()).toEqual(["alice", "alice"]);
  });

  test("a shared-key batch log line without agent keeps the config resolution", async () => {
    const ctx = sharedKeyContext();
    const batch = WRITE_BATCH_TOOLS.find((t) => t.name === "brain_write_batch")!;
    await batch.handler(ctx, { operations: [{ op: "append_log_line", text: "via batch" }] });
    expect(noteAgents()).toEqual(["cfgagent"]);
    expect(JSON.stringify(logRows())).not.toContain("infiltrator");
  });

  test("a token caller that names a placeholder agent is stamped as the token's agent on an expiration", async () => {
    setEnv("VAULT_AGENT_NAME", "cfgagent");
    writePreference(
      vault,
      {
        slug: "expire-claim",
        topic: "expire claim",
        principle: "prefer claimed expirations",
        created_at: "2026-05-01T00:00:00Z",
        unconfirmed_until: "2026-05-08T00:00:00Z",
        status: BRAIN_PREFERENCE_STATUS.confirmed,
        evidenced_by: [],
        confirmed_at: "2026-05-02T00:00:00Z",
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    const expireTool = FEEDBACK_TOOLS.find((t) => t.name === EXPIRE_TOOL)!;
    const ctx = {
      protectToOwner: restrictToOwner,
      vault,
      configPath: null,
      repoRoot: null,
      requestIdentity: { agent: "bob", via: "token" as const },
    };
    await expireTool.handler(ctx, {
      id: "pref-expire-claim",
      expires: "2030-01-01",
      agent: "codex",
    });
    const setRows = logRows().filter((row) => row["kind"] === "expiration-set");
    expect(setRows).toHaveLength(1);
    expect((setRows[0]!["payload"] as Record<string, unknown>)["agent"]).toBe("bob");
  });

  test("a token caller that names a placeholder agent is stamped as the token's agent on an ingest", async () => {
    setEnv("VAULT_AGENT_NAME", "cfgagent");
    mkdirSync(join(vault, "Articles"), { recursive: true });
    writeFileSync(join(vault, "Articles", "claim.md"), "A source about claims.\n");
    const ingest = INGEST_TOOLS.find((t) => t.name === "brain_ingest_source")!;
    const ctx = {
      protectToOwner: restrictToOwner,
      vault,
      configPath: null,
      repoRoot: null,
      requestIdentity: { agent: "bob", via: "token" as const },
    };
    await ingest.handler(ctx, {
      source_path: "Articles/claim.md",
      summary: "Claims overview.",
      entities: [{ category: "concept", name: "Claims" }],
      agent: "codex",
    });
    expect(filesNaming("bob").length).toBeGreaterThan(0);
    expect(filesNaming("codex")).toEqual([]);
  });
});
