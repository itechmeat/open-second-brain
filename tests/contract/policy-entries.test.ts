/**
 * The registered entry points of policy: `brain freeze`, `brain unfreeze`,
 * `brain permissions`, `brain protect`, `brain unprotect`, `brain settings`
 * and the `brain_settings` tool, driven in process through `runCli` and
 * `mcpHarness`, one after the other, on an unswitched machine and on a
 * store-only one. Each case states what a route answers, writes and
 * leaves alone, so the routes keep their answers when they take the policy
 * door: the same verdicts, sources, refusal codes, exits and bytes.
 *
 * Fixtures are prepared on disk here (a document, a ledger shard, a
 * machine configuration); the file reaches no inner file of the module.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { BOARD_LOCAL_REACH_ONLY } from "../../src/mcp/brain/board-tools.ts";
import { TRANSPORT_REACH, type TransportReach } from "../../src/core/graph/transport-reach.ts";
import { SETTING_SET_KIND, SETTING_UNSET_KIND } from "../../src/core/store/constants.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { mcpHarness, type McpHarness } from "../helpers/in-process-mcp.ts";
import { runCli } from "../helpers/run-cli.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import {
  brainTreeDigest,
  partitionRecords,
  switchDevice,
} from "../core/brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";

// The command line runs share this process with the tool calls.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const mkTemp = tempDirs();

let env: StoreEnv | null = null;
let harness: McpHarness | null = null;
afterEach(() => {
  harness = null;
  env?.cleanup();
  env = null;
});

/** The machine of the running test. */
function machine(): StoreEnv {
  if (env === null) throw new Error("no machine was made for this test");
  return env;
}

/** The tool server of the running test. */
function server(): McpHarness {
  if (harness === null) throw new Error("no tool server was made for this test");
  return harness;
}

/** The command line against the configuration of this test's machine. */
function cli(args: ReadonlyArray<string>, extra: Record<string, string> = {}) {
  const configPath = harness?.configPath ?? machine().configPath;
  return runCli(args, { env: { OPEN_SECOND_BRAIN_CONFIG: configPath, ...extra } });
}

/** A machine switched to its store; its tool server works over `harness`. */
function switched(prefix: string, reach: TransportReach = TRANSPORT_REACH.local): StoreEnv {
  env = makeStoreEnv(prefix);
  switchDevice(env.storeRoot);
  harness = mcpHarness(mkTemp, { brain: false, runtime: { reach } });
  return env;
}

function sets(e: StoreEnv) {
  return partitionRecords(e.storeRoot, "shared")
    .filter((r) => r.kind === SETTING_SET_KIND)
    .map((r) => ({ agent: r.agent, body: r.body as Record<string, unknown> }));
}

interface Answer {
  readonly isError: boolean;
  readonly text: string;
  readonly structured: unknown;
}

async function call(args: Record<string, unknown>): Promise<Answer> {
  const out = await server().call("brain_settings", args);
  return { isError: out.isError, text: out.text, structured: out.structured };
}

const codeOf = (answer: Answer): unknown => (answer.structured as { code?: unknown } | null)?.code;

/** One dry-run row of the document below, as the command orders its rows. */
const decisionRow = (action: string, target: string, verdict: string, source: string) => ({
  agent: "codex",
  role: "reviewer",
  action,
  target,
  verdict,
  source,
});

/** The rows of one `brain permissions ledger --json` answer. */
const ledgerRows = (out: { stdout: string }): unknown[] =>
  (JSON.parse(out.stdout) as { rows: unknown[] }).rows;

/** The operator's document: one scoped deny rule beside a blanket allowance. */
const DOCUMENT = [
  "version: 1",
  "default_action: deny",
  "roles:",
  "  reviewer:",
  "    write: ask",
  "    ingest: deny",
  "agents:",
  "  codex:",
  "    role: reviewer",
  "    write: allow",
  "entries:",
  "  - id: freeze-notes",
  "    agent: codex",
  "    action: write",
  "    target: notes/foo.md",
  "    verdict: deny",
].join("\n");

const LEDGER_ROWS = [
  {
    ts: "2026-10-10T10:00:00Z",
    actor: "codex",
    via: "token",
    action: "write",
    target: "notes/foo.md",
    verdict: "deny",
    source: "entry:freeze-notes",
    reason: "target-scoped entry freeze-notes",
  },
  {
    ts: "2026-10-10T11:00:00Z",
    actor: "gemini",
    via: "token",
    action: "ingest",
    target: "sources/x.pdf",
    verdict: "ask",
    source: "role:reviewer",
    reason: "role mapping",
  },
];

describe("brain permissions", () => {
  test("show renders a scoped rule and a blanket rule and writes no ledger row", async () => {
    env = makeStoreEnv("o2b-policy-entries-show-");
    writeFileSync(join(env.vault, "Brain", "_permissions.yaml"), `${DOCUMENT}\n`, "utf8");
    const ledger = join(env.vault, "Brain", "logs", "decisions");

    const shown = await cli(["brain", "permissions", "show", "--json"]);
    expect(shown.returncode).toBe(0);
    const payload = JSON.parse(shown.stdout) as {
      ok: boolean;
      document: { default_action: string; agents: unknown };
      decisions: Array<Record<string, string>>;
    };
    expect(payload.ok).toBe(true);
    expect(payload.document.default_action).toBe("deny");
    expect(payload.document.agents).toEqual({ codex: { role: "reviewer", write: "allow" } });
    // Rows are sorted by construction: actions in vocabulary order, the
    // scoped row of an action after its blanket row.
    expect(payload.decisions).toEqual([
      decisionRow("write", "", "allow", "agent:codex"),
      decisionRow("write", "notes/foo.md", "deny", "entry:freeze-notes"),
      decisionRow("ingest", "", "deny", "role:reviewer"),
      decisionRow("owner_write", "", "deny", "default"),
    ]);
    expect(existsSync(ledger)).toBe(false);
  });

  test("a document that does not load fails naming the field", async () => {
    env = makeStoreEnv("o2b-policy-entries-malformed-");
    writeFileSync(
      join(env.vault, "Brain", "_permissions.yaml"),
      "version: 1\ndefault_action: maybe\n",
      "utf8",
    );
    const shown = await cli(["brain", "permissions", "show"]);
    expect(shown.returncode).toBe(1);
    expect(shown.stderr).toContain("default_action");
  });

  test("ledger filters by actor and time, and refuses a limit that is not a positive integer", async () => {
    env = makeStoreEnv("o2b-policy-entries-ledger-");
    const dir = join(env.vault, "Brain", "logs", "decisions");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "2026-10.aaaa.jsonl"),
      LEDGER_ROWS.map((entry) => `${JSON.stringify(entry)}\n`).join(""),
      "utf8",
    );
    const all = await cli(["brain", "permissions", "ledger", "--json"]);
    expect(all.returncode).toBe(0);
    expect(ledgerRows(all)).toEqual(LEDGER_ROWS);

    const filtered = await cli(["brain", "permissions", "ledger", "--actor", "gemini", "--json"]);
    expect(ledgerRows(filtered)).toEqual([LEDGER_ROWS[1]]);

    const bounded = await cli([
      "brain",
      "permissions",
      "ledger",
      "--since",
      "2026-10-10T10:00:00Z",
      "--until",
      "2026-10-10T10:00:00Z",
      "--json",
    ]);
    expect(ledgerRows(bounded)).toEqual([LEDGER_ROWS[0]]);

    for (const limit of ["0", "abc", "-1"]) {
      // oxlint-disable-next-line no-await-in-loop -- one run at a time, in order
      const refused = await cli(["brain", "permissions", "ledger", "--limit", limit]);
      expect([limit, refused.returncode]).toEqual([limit, 2]);
      expect(refused.stderr).toContain("--limit must be a positive integer");
    }
  });
});

describe("brain freeze and brain unfreeze", () => {
  test("freeze, a repeated freeze and two unfreezes report their transitions", async () => {
    env = makeStoreEnv("o2b-policy-entries-freeze-");
    const marker = join(env.vault, "Brain", ".state", "frozen.json");
    const before = readFileSync(env.configPath, "utf8");

    const frozen = await cli(["brain", "freeze", "--reason", "migrating", "--json"]);
    expect(frozen.returncode).toBe(0);
    const first = JSON.parse(frozen.stdout) as Record<string, unknown>;
    expect(first).toMatchObject({ ok: true, changed: true, frozen: true, reason: "migrating" });
    expect(typeof first["frozen_at"]).toBe("string");
    expect(existsSync(marker)).toBe(true);

    const again = await cli(["brain", "freeze", "--reason", "second", "--json"]);
    expect(JSON.parse(again.stdout)).toMatchObject({ changed: false, reason: "migrating" });

    const lifted = await cli(["brain", "unfreeze", "--json"]);
    expect(JSON.parse(lifted.stdout)).toMatchObject({
      changed: true,
      frozen: false,
      reason: "migrating",
    });
    expect(existsSync(marker)).toBe(false);

    const open = await cli(["brain", "unfreeze", "--json"]);
    expect(JSON.parse(open.stdout)).toMatchObject({ changed: false, frozen: false });

    const text = await cli(["brain", "freeze", "--reason", "again"]);
    expect(text.stdout).toContain("frozen: set at");
    expect(readFileSync(env.configPath, "utf8")).toBe(before);
  });

  test("a device id that cannot be resolved is recorded as the empty string", async () => {
    env = makeStoreEnv("o2b-policy-entries-nodevice-");
    const before = readFileSync(env.configPath, "utf8");
    const frozen = await cli(["brain", "freeze", "--reason", "x", "--json"], { O2B_DEVICE_ID: "" });
    expect(frozen.returncode).toBe(0);
    const payload = JSON.parse(frozen.stdout) as { changed: boolean; device_id: string };
    expect([payload.changed, payload.device_id]).toEqual([true, ""]);
    expect(readFileSync(env.configPath, "utf8")).toBe(before);
  });
});

describe("brain protect and brain unprotect", () => {
  test("a preview writes nothing, an apply without consent is refused, a consented apply writes", async () => {
    env = makeStoreEnv("o2b-policy-entries-protect-");
    const settings = join(env.vault, ".claude", "settings.json");

    const preview = await cli(["brain", "protect", "--target", "claudecode", "--json"]);
    expect(preview.returncode).toBe(0);
    const shown = JSON.parse(preview.stdout) as {
      target: string;
      destination: string;
      body: string;
    };
    expect(shown.target).toBe("claudecode");
    expect(shown.destination).toBe(settings);
    expect(shown.body).toContain("Brain/preferences/**");
    expect(existsSync(settings)).toBe(false);

    const refused = await cli(["brain", "protect", "--target", "claudecode", "--apply", "--json"]);
    expect(refused.returncode).toBe(1);
    expect(JSON.parse(refused.stdout)).toMatchObject({
      consent: "headless-refused",
      written: false,
    });
    expect(existsSync(settings)).toBe(false);

    const applied = await cli([
      "brain",
      "protect",
      "--target",
      "claudecode",
      "--apply",
      "--yes",
      "--json",
    ]);
    expect(applied.returncode).toBe(0);
    expect(JSON.parse(applied.stdout)).toMatchObject({
      consent: "yes-flag",
      target: "claudecode",
      changed: true,
      backup: null,
    });
    expect(existsSync(settings)).toBe(true);

    const unrefused = await cli([
      "brain",
      "unprotect",
      "--target",
      "claudecode",
      "--apply",
      "--json",
    ]);
    expect(unrefused.returncode).toBe(1);
    expect(JSON.parse(unrefused.stdout)).toMatchObject({ consent: "headless-refused" });
    expect(existsSync(settings)).toBe(true);

    const previewed = await cli(["brain", "unprotect", "--target", "claudecode", "--json"]);
    expect(JSON.parse(previewed.stdout)).toMatchObject({
      preview: true,
      changed: true,
      target: "claudecode",
    });

    const removed = await cli([
      "brain",
      "unprotect",
      "--target",
      "claudecode",
      "--apply",
      "--yes",
      "--json",
    ]);
    expect(removed.returncode).toBe(0);
    expect(JSON.parse(removed.stdout)).toMatchObject({ consent: "yes-flag", changed: true });

    const repeated = await cli([
      "brain",
      "unprotect",
      "--target",
      "claudecode",
      "--apply",
      "--yes",
    ]);
    expect(repeated.stdout).toContain("no changes");
  });

  test("--yes without --apply on unprotect changes nothing and says why", async () => {
    env = makeStoreEnv("o2b-policy-entries-unprotect-yes-");
    const refused = await cli(["brain", "unprotect", "--target", "codex", "--yes"]);
    expect(refused.returncode).toBe(1);
    expect(refused.stderr).toContain("--yes requires --apply");
  });

  test("an unknown target is refused before any vault is resolved", async () => {
    // A configuration that resolves no vault: resolving it would fail first.
    const bare = join(mkTemp("o2b-policy-entries-noconfig-"), "config.yaml");
    writeFileSync(bare, "device_id: unconfigured-device\n", "utf8");
    for (const verb of ["protect", "unprotect"]) {
      // oxlint-disable-next-line no-await-in-loop -- one run at a time, in order
      const refused = await runCli(["brain", verb, "--target", "nope"], {
        env: { OPEN_SECOND_BRAIN_CONFIG: bare },
      });
      expect([verb, refused.returncode]).toEqual([verb, 1]);
      expect(refused.stderr).toContain(
        `brain ${verb}: unknown --target "nope"; supported targets: claudecode, codex`,
      );
    }
  });
});

describe("brain settings and brain_settings on a store-only machine", () => {
  test("get, list, set and unset through both routes; the operator's value stays in force", async () => {
    env = switched("o2b-policy-entries-settings-");
    const written = await cli(["brain", "settings", "set", "dream.heal_enrich_enabled", "true"]);
    expect(written.returncode).toBe(0);
    expect(written.stdout).toContain("dream.heal_enrich_enabled: null -> true (record ");
    expect(sets(env)).toHaveLength(1);
    expect(sets(env)[0]?.body).toMatchObject({
      authority: "human",
      key: "brain.dream.heal_enrich_enabled",
      value: true,
    });

    const refusedSet = await call({
      action: "set",
      name: "dream.heal_enrich_enabled",
      value: false,
    });
    expect(codeOf(refusedSet)).toBe("human_value_in_force");
    const refusedUnset = await call({ action: "unset", name: "dream.heal_enrich_enabled" });
    expect(codeOf(refusedUnset)).toBe("human_value_in_force");
    expect(sets(env)).toHaveLength(1);
    expect(
      partitionRecords(env.storeRoot, "shared").filter((r) => r.kind === SETTING_UNSET_KIND),
    ).toEqual([]);

    const set = await call({
      action: "set",
      name: "guardrails.derived_fact_synthesis",
      value: true,
    });
    expect(set.isError).toBe(false);
    expect(set.structured).toMatchObject({ changed: true, mode: "store", value: true });
    const got = await call({ action: "get", name: "guardrails.derived_fact_synthesis" });
    expect(got.structured).toMatchObject({ set: true, value: true, authority: "agent" });
    const listed = await call({ action: "list" });
    expect((listed.structured as { settings: unknown[] }).settings).toHaveLength(2);
    const unset = await call({ action: "unset", name: "guardrails.derived_fact_synthesis" });
    expect(unset.structured).toMatchObject({ changed: true, value: null });

    const cliGet = await cli(["brain", "settings", "get", "dream.heal_enrich_enabled", "--json"]);
    expect(JSON.parse(cliGet.stdout)).toMatchObject({
      name: "dream.heal_enrich_enabled",
      set: true,
      value: true,
      authority: "human",
      source: "store",
    });
    const cliList = await cli(["brain", "settings", "list", "--json"]);
    expect((JSON.parse(cliList.stdout) as { settings: unknown[] }).settings).toHaveLength(1);
    const cliUnset = await cli(["brain", "settings", "unset", "dream.heal_enrich_enabled"]);
    expect(cliUnset.stdout).toContain("dream.heal_enrich_enabled: unset, the default applies");
  });

  test("a write is attributed to the identity the transport minted", async () => {
    env = switched("o2b-policy-entries-attributed-");
    await call({ action: "set", name: "guardrails.derived_fact_synthesis", value: true });
    const minted = await server().server.handleRequest(
      {
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: {
          name: "brain_settings",
          arguments: { action: "set", name: "dream.apply_drafts", value: "review" },
        },
      },
      { agent: "edge-agent", via: "token" },
    );
    expect(minted).not.toHaveProperty("error");
    expect(sets(env).map((r) => r.agent)).toEqual(["agent", "edge-agent"]);
  });

  test("an operator-only setting is refused with its code and the bytes stay", async () => {
    env = switched("o2b-policy-entries-operator-");
    const before = brainTreeDigest(env.storeRoot);
    const set = await call({ action: "set", name: "integrity.owner_scope_delivery", value: "off" });
    expect(codeOf(set)).toBe("operator_only_setting");
    expect(set.text).toContain("o2b brain settings set integrity.owner_scope_delivery");
    const unset = await call({ action: "unset", name: "integrity.owner_scope_delivery" });
    expect(codeOf(unset)).toBe("operator_only_setting");
    expect(brainTreeDigest(env.storeRoot)).toEqual(before);
  });

  test("a board key spelled with a prefix or spaces is refused below local reach, nothing written", async () => {
    env = switched("o2b-policy-entries-board-", TRANSPORT_REACH.remote);
    const before = brainTreeDigest(env.storeRoot);
    for (const name of ["brain.board.capture", " board.capture "]) {
      // oxlint-disable-next-line no-await-in-loop -- one run at a time, in order
      const set = await call({ action: "set", name, value: "off" });
      expect({ name, text: set.text }).toEqual({ name, text: BOARD_LOCAL_REACH_ONLY });
    }
    expect(brainTreeDigest(env.storeRoot)).toEqual(before);
  });

  test("a store that cannot be opened is reported without the partition or the remedy", async () => {
    env = switched("o2b-policy-entries-lost-", TRANSPORT_REACH.remote);
    rmSync(join(env.storeRoot, "private", "store.json"));
    const before = brainTreeDigest(env.storeRoot);
    const set = await call({ action: "set", name: "dream.heal_enrich_enabled", value: true });
    expect(codeOf(set)).toBe("settings_unreadable");
    expect(set.text).not.toContain("private/");
    expect(set.text).not.toContain("partition leave");
    expect(brainTreeDigest(env.storeRoot)).toEqual(before);
  });
});

describe("the board check of brain_settings comes before the writer", () => {
  test("a board write below local reach is refused while the writer cannot be resolved", async () => {
    switched("o2b-policy-entries-board-writer-", TRANSPORT_REACH.remote);
    // The configuration path now names a directory, so resolving the
    // writer of a stdio call fails; the board check does not need the
    // writer and answers first, as it always did.
    rmSync(server().configPath);
    mkdirSync(server().configPath);
    const set = await call({ action: "set", name: "board.capture", value: "off" });
    expect({ isError: set.isError, text: set.text }).toEqual({
      isError: true,
      text: BOARD_LOCAL_REACH_ONLY,
    });
  });
});

describe("brain set-primary, vault status and vault inspect", () => {
  test("set-primary records the primary agent with human authority and clears it", async () => {
    env = makeStoreEnv("o2b-policy-entries-primary-");
    switchDevice(env.storeRoot);
    const before = brainTreeDigest(env.vault);
    const set = await cli(["brain", "set-primary", "claude", "--json"]);
    expect(set.returncode).toBe(0);
    expect(JSON.parse(set.stdout)).toMatchObject({ previous: null, next: "claude", changed: true });
    const records = sets(env).filter((r) => r.body["key"] === "brain.primary_agent");
    expect(records.map((r) => [r.body["value"], r.body["authority"]])).toEqual([
      ["claude", "human"],
    ]);
    expect(brainTreeDigest(env.vault)).toBe(before);
    const got = await cli(["brain", "settings", "get", "primary_agent", "--json"]);
    expect(JSON.parse(got.stdout)).toMatchObject({ value: "claude" });
    const clear = await cli(["brain", "set-primary", "--clear", "--json"]);
    expect(JSON.parse(clear.stdout)).toMatchObject({
      previous: "claude",
      next: null,
      changed: true,
    });
  });

  test("status and inspect answer the vault scope and the separate write binding", async () => {
    env = makeStoreEnv("o2b-policy-entries-vault-");
    writeFileSync(
      join(env.vault, "Brain", "_brain.yaml"),
      'schema_version: 1\nvault:\n  ignore_paths:\n    - Archive\nwrite_binding:\n  path_prefixes:\n    - "Notes"\n',
      "utf8",
    );
    for (const dir of ["Notes", "Other", "Archive"])
      mkdirSync(join(env.vault, dir), { recursive: true });
    writeFileSync(join(env.vault, "Notes", "a.md"), "a\n", "utf8");
    writeFileSync(join(env.vault, "Other", "b.md"), "b\n", "utf8");
    writeFileSync(join(env.vault, "Archive", "c.md"), "c\n", "utf8");

    const status = await cli(["vault", "status", "--vault", env.vault, "--json"]);
    expect(status.returncode).toBe(0);
    const walk = JSON.parse(status.stdout) as {
      ignore_source: string;
      rules: Array<{ raw: string }>;
      excluded: { dirs: Array<{ rel_path: string }> };
    };
    expect(walk.ignore_source).toBe("_brain.yaml");
    expect(walk.rules.map((r) => r.raw)).toContain("Archive");
    expect(walk.excluded.dirs.map((d) => d.rel_path)).toContain("Archive");

    const inside = await cli(["vault", "inspect", "Notes/a.md", "--vault", env.vault, "--json"]);
    expect(JSON.parse(inside.stdout)).toMatchObject({
      status: "included",
      write_binding: { declared: true, admits: true, path_prefixes: ["Notes"] },
    });
    // In scope, outside the binding: scope alone grants no write.
    const outside = await cli(["vault", "inspect", "Other/b.md", "--vault", env.vault, "--json"]);
    expect(JSON.parse(outside.stdout)).toMatchObject({
      status: "included",
      write_binding: { declared: true, admits: false, path_prefixes: ["Notes"] },
    });
    const ignored = await cli(["vault", "inspect", "Archive/c.md", "--vault", env.vault, "--json"]);
    expect(JSON.parse(ignored.stdout)).toMatchObject({
      status: "excluded",
      matched_rule: { raw: "Archive" },
    });
  });
});

describe("the policy imports of the eight handler files", () => {
  const HANDLERS = [
    "src/cli/brain/verbs/freeze.ts",
    "src/cli/brain/verbs/permissions.ts",
    "src/cli/brain/verbs/protect.ts",
    "src/cli/brain/verbs/settings.ts",
    "src/cli/brain/verbs/set-primary.ts",
    "src/cli/vault/verbs/status.ts",
    "src/cli/vault/verbs/inspect.ts",
    "src/mcp/brain/settings-tools.ts",
  ] as const;
  const REPO = join(import.meta.dir, "..", "..");

  test("each takes the door by a literal dynamic import and names no inner file", () => {
    for (const file of HANDLERS) {
      const text = readFileSync(join(REPO, file), "utf8");
      const specifiers = [
        ...text.matchAll(/(?:from|import\()\s*"([^"]*core\/brain\/policy\/[^"]*)"/g),
      ]
        .map((m) => m[1]!)
        .map((spec) => spec.replace(/^(\.\.\/)+/, ""));
      expect([file, [...new Set(specifiers)]]).toEqual([file, ["core/brain/policy/index.ts"]]);
      expect([file, /await import\("[./]*core\/brain\/policy\/index\.ts"\)/.test(text)]).toEqual([
        file,
        true,
      ]);
      const statics = [
        ...text.matchAll(/^import (type )?[^;]*from "[./]*core\/brain\/policy\/index\.ts";/gm),
      ];
      expect([file, statics.every((m) => m[1] === "type ")]).toEqual([file, true]);
    }
  });
});
