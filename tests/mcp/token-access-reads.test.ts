/**
 * A call answered for a token that may only read changes no content: every
 * read the access table declares is run once against a real brain, with
 * arguments that get past validation, and the vault, the brain store and
 * the configuration hold the same bytes before and after. The brain is
 * kept both ways a machine keeps it, as files in the vault and in the
 * store, and every switch that makes a call record something is on.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { openPolicy } from "../../src/core/brain/policy/index.ts";
import { DEVICE_ID_ENV, TRANSPORT_REACH } from "../../src/core/paths/index.ts";
import type { RequestIdentity } from "../../src/core/serving/index.ts";
import { assertVaultNotFrozen } from "../../src/core/store/freeze-gate.ts";
import type { MCPServer } from "../../src/mcp/server.ts";
import type { ToolDefinition } from "../../src/mcp/tool-contract.ts";
import { READ_CALLS, readTokenNote } from "../../src/mcp/token-access.ts";
import { toolOutcome, type McpHarness } from "../helpers/in-process-mcp.ts";
import {
  READER,
  RULE,
  WRITER,
  changed,
  seededBrains,
  send,
  serverOf,
  withUntouchedConfig,
  type Args,
  type Seeded,
} from "../helpers/token-access-brain.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";

// A brain is built on disk for each test, which a loaded machine makes slow.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const READ_NOTE = readTokenNote("token_read_only");

const seededBrain = seededBrains();

const DAY = "2026-12-20";

/** Freezes the vault of `h` as its operator does. */
async function freeze(h: McpHarness): Promise<void> {
  const policy = openPolicy({
    vault: h.vault,
    configPath: h.configPath,
    deviceProvider: () => "test-device",
  });
  (await policy.freeze()).freezeVault({ agent: "@operator", reason: "test" });
}

/** The reads whose record the seed does not hold; their answer says so. */
const NOTHING_SEEDED = new Map([
  ["brain_skill_proposals evidence", "skill proposal not found"],
  ["brain_tension show", "no tension"],
]);

/** One call that reads, by `<tool> <operation>`; the ids come from the seed. */
const CALLS: Readonly<Record<string, (seeded: Seeded) => Args>> = {
  "brain_analytics timeline": () => ({ view: "timeline" }),
  "brain_analytics belief_evolution": () => ({ view: "belief_evolution", topic: RULE }),
  "brain_analytics concept_synthesis": () => ({ view: "concept_synthesis", id: `pref-${RULE}` }),
  "brain_analytics dedup": () => ({ view: "dedup" }),
  "brain_bridges list": () => ({ operation: "list" }),
  "brain_brief monthly": () => ({ view: "monthly", month: "2026-12" }),
  "brain_brief today": () => ({ view: "today" }),
  "brain_claims current": () => ({}),
  "brain_claims at": () => ({ operation: "at", at: DAY }),
  "brain_claims history": () => ({ operation: "history", id: `pref-${RULE}` }),
  "brain_claims replaced": () => ({ operation: "replaced", id: `pref-${RULE}` }),
  "brain_claims contests": () => ({ operation: "contests", id: `pref-${RULE}` }),
  "brain_clusters list": () => ({ operation: "list" }),
  brain_context: () => ({}),
  "brain_context_pack_outcome list": () => ({ operation: "list" }),
  "brain_context_pack_outcome summary": () => ({ operation: "summary" }),
  "brain_dead_ends list": () => ({ operation: "list" }),
  "brain_decision show": () => ({ action: "show", slug: "use-lattice-widgets" }),
  "brain_decision list": () => ({ action: "list" }),
  "brain_decision compare": () => ({
    action: "compare",
    slugs: ["use-lattice-widgets", "use-plain-widgets"],
  }),
  "brain_decision similar": () => ({ action: "similar", title: "Use lattice widgets" }),
  "brain_decision history": () => ({ action: "history" }),
  "brain_decision recall": () => ({ action: "recall", prompt: "lattice widgets" }),
  "brain_decision list_open": () => ({ action: "list_open" }),
  "brain_decision show_open": ({ open }) => ({ action: "show_open", id: open }),
  brain_deep_synthesis: () => ({ topic: "lattice widgets" }),
  "brain_generation_reports list": () => ({ action: "list" }),
  "brain_generation_reports summary": () => ({ action: "summary" }),
  "brain_hygiene archive_get": () => ({ mode: "archive_get", hash: "a".repeat(64) }),
  brain_idea_discovery: () => ({}),
  "brain_intention show": () => ({ operation: "show", scope: "widgets" }),
  "brain_intention list": () => ({ operation: "list" }),
  "brain_labels show": () => ({ operation: "show", path: "notes/lattice.md" }),
  "brain_lifecycle tip": () => ({ action: "tip", id: `pref-${RULE}` }),
  "brain_lifecycle curator": () => ({ action: "curator" }),
  "brain_maintenance status": () => ({ operation: "status" }),
  "brain_obligation list": () => ({ operation: "list" }),
  "brain_obligation show": () => ({ operation: "show", slug: "count-widgets" }),
  "brain_pinned_context read": () => ({}),
  "brain_pledge list": () => ({ operation: "list" }),
  "brain_pledge show": () => ({ operation: "show", slug: "deliver-widgets" }),
  "brain_procedural_graph show": () => ({ operation: "show" }),
  "brain_procedural_graph hints": () => ({ operation: "hints" }),
  "brain_procedural_memory list": () => ({ operation: "list" }),
  "brain_pulse read": () => ({ op: "read", scope: "all" }),
  "brain_receipts scan": () => ({}),
  "brain_recurrence list": () => ({ operation: "list" }),
  "brain_recurrence show": () => ({ operation: "show", content_hash: "b".repeat(64) }),
  "brain_rules unclassified": () => ({ action: "unclassified" }),
  "brain_scaffold_stub list": () => ({ action: "list" }),
  brain_search: () => ({ query: "lattice widgets", record_access: true, telemetry: true }),
  "brain_session_summary get": () => ({ operation: "get", session_id: "sess-1" }),
  "brain_session_summary list": () => ({ operation: "list" }),
  "brain_settings get": () => ({ action: "get", name: "primary_agent" }),
  "brain_settings list": () => ({ action: "list" }),
  "brain_skill_proposals list": () => ({ operation: "list" }),
  "brain_skill_proposals evidence": () => ({ operation: "evidence", slug: "lattice" }),
  "brain_skill_proposals usage": () => ({ operation: "usage" }),
  "brain_skill_proposals page_candidates": () => ({ operation: "page_candidates" }),
  "brain_tension list": () => ({ action: "list" }),
  "brain_tension show": () => ({ action: "show", slug: "no-such-tension" }),
  "brain_tiers check": () => ({ operation: "check" }),
  "brain_token_impact list": () => ({ operation: "list" }),
  "brain_token_impact summary": () => ({ operation: "summary" }),
  "brain_topic list": () => ({ action: "list" }),
  "brain_topic show": ({ topic }) => ({ action: "show", topic, held: true }),
  "brain_topic review": () => ({ action: "review" }),
  "brain_trigger list": () => ({ operation: "list" }),
  "brain_trigger history": () => ({ operation: "history" }),
  "brain_truth slots": () => ({ operation: "slots" }),
  "brain_truth conflicts": () => ({ operation: "conflicts" }),
  "brain_truth aggregate": () => ({ operation: "aggregate", entity: "widget", action: "ships" }),
  "brain_truth collisions": () => ({ operation: "collisions" }),
  "brain_truth events": () => ({ operation: "events" }),
  "brain_tune status": () => ({ operation: "status" }),
  "brain_write_session status": ({ session }) => ({ op: "status", session_id: session }),
  "brain_write_session list": () => ({ op: "list" }),
};

/**
 * Every declared read of `server` as the keys of {@link CALLS} name it. A
 * tool registered as reading is measured in `token-access-read-tools.test.ts`.
 */
const declaredReads = (server: MCPServer): string[] => {
  const reading = new Set(server.tools.filter((t) => t.kind === "read").map((t) => t.name));
  return Object.entries(READ_CALLS)
    .filter(([name]) => !reading.has(name))
    .flatMap(([name, entry]) =>
      "whole" in entry ? [name] : entry.reads.map((read) => `${name} ${read}`),
    );
};

describe("the declared reads against a real brain", () => {
  test("every declared read has one call here, and every call here is declared", async () => {
    const { h } = await seededBrain(true);
    expect(Object.keys(CALLS).toSorted()).toEqual(declaredReads(h.server).toSorted());
  });

  for (const [layout, files] of [
    ["files of the vault", true],
    ["the brain store", false],
  ] as const) {
    test(`kept in ${layout}: no declared read changes a page, a record or the configuration`, async () => {
      const { h, seeded, bytes } = await seededBrain(files);
      const changes: string[] = [];
      const failures: string[] = [];
      await withUntouchedConfig(h, async () => {
        let before = bytes();
        for (const reach of [TRANSPORT_REACH.local, TRANSPORT_REACH.remote]) {
          const server = serverOf(h, reach);
          for (const [name, argsOf] of Object.entries(CALLS)) {
            const answer = await send(
              server,
              "tools/call",
              { name: name.split(" ")[0], arguments: argsOf(seeded) },
              READER,
            );
            const outcome = toolOutcome(answer);
            const absent = NOTHING_SEEDED.get(name);
            if (absent === undefined ? outcome.isError : !outcome.text.includes(absent)) {
              failures.push(`${reach} ${name}: ${outcome.text}`);
            }
            const after = bytes();
            for (const path of changed(before, after)) changes.push(`${reach} ${name}: ${path}`);
            before = after;
          }
        }
      });
      expect(changes).toEqual([]);
      expect(failures).toEqual([]);
    }, 120_000);
  }
});

/** The digest file of a brain kept as files, with a rule the brain does not hold. */
const STALE_STAMP = "2026-01-01T00:00:00Z";
const STALE = `---\ngenerated_at: ${STALE_STAMP}\n---\n\n# Old digest\n\n- an old rule\n`;
const activeOf = (h: McpHarness): string => join(h.vault, "Brain", "active.md");

const contextFor = async (server: MCPServer, identity: RequestIdentity): Promise<Args> => {
  const params = { name: "brain_context", arguments: {} };
  const outcome = toolOutcome(await send(server, "tools/call", params, identity));
  expect(outcome.isError).toBe(false);
  return outcome.structured as Args;
};

describe("the context of a token that may only read", () => {
  for (const reach of [TRANSPORT_REACH.local, TRANSPORT_REACH.remote]) {
    test(`at ${reach} reach a stale digest is answered with the current rules and keeps its bytes`, async () => {
      const { h } = await seededBrain(true);
      const server = serverOf(h, reach);
      writeFileSync(activeOf(h), STALE);
      const read = await contextFor(server, READER);
      expect(String(read["content"])).toContain(RULE);
      expect(String(read["content"])).not.toContain("an old rule");
      expect(read["counts"]).toMatchObject({ confirmed: 1 });
      // The file does not hold this digest, so its stamp is not this one's.
      expect(typeof read["generated_at"]).toBe("string");
      expect(read["generated_at"]).not.toBe(STALE_STAMP);
      expect(String(read["content"])).not.toContain(STALE_STAMP);
      expect(read["error"]).toBeUndefined();
      expect(readFileSync(activeOf(h), "utf8")).toBe(STALE);

      // The same call of a token that may write brings the file up to date.
      const written = await contextFor(server, WRITER);
      expect(readFileSync(activeOf(h), "utf8")).toContain(RULE);
      expect(written["counts"]).toEqual(read["counts"]);

      // A file that says what a render says now keeps its stamp. Below local
      // reach the stamp is the call's own: one that depended on the file would
      // tell that a rule this reader cannot see changed.
      const current = readFileSync(activeOf(h), "utf8");
      writeFileSync(
        activeOf(h),
        current.replace(/^generated_at: .*$/mu, `generated_at: ${STALE_STAMP}`),
      );
      const again = (await contextFor(server, READER))["generated_at"];
      if (reach === TRANSPORT_REACH.local) expect(again).toBe(STALE_STAMP);
      else expect(Date.parse(String(again))).toBeGreaterThan(Date.parse(STALE_STAMP));
    });
  }

  test("a missing digest is answered and not written", async () => {
    const { h } = await seededBrain(true);
    rmSync(activeOf(h), { force: true });
    const read = await contextFor(serverOf(h, TRANSPORT_REACH.local), READER);
    expect(String(read["content"])).toContain(RULE);
    expect(existsSync(activeOf(h))).toBe(false);
  });

  test("no device id is minted into the configuration", async () => {
    const { h } = await seededBrain(true);
    const saved = process.env[DEVICE_ID_ENV];
    delete process.env[DEVICE_ID_ENV];
    try {
      const before = readFileSync(h.configPath, "utf8");
      const server = serverOf(h, TRANSPORT_REACH.local);
      await contextFor(server, READER);
      expect(readFileSync(h.configPath, "utf8")).toBe(before);
      await contextFor(server, WRITER);
      expect(readFileSync(h.configPath, "utf8")).toContain("device_id:");
    } finally {
      if (saved !== undefined) process.env[DEVICE_ID_ENV] = saved;
    }
  });
});

test("a search with a token that may only read answers and records no use, one that may write does", async () => {
  const { h, bytes } = await seededBrain(true);
  const server = serverOf(h, TRANSPORT_REACH.local);
  const params = {
    name: "brain_search",
    arguments: { query: "lattice widgets", record_access: true, telemetry: true },
  };
  const before = bytes();
  const read = toolOutcome(await send(server, "tools/call", params, READER)).structured as Args;
  expect((read["results"] as unknown[]).length).toBeGreaterThan(0);
  expect(read["telemetry_id"]).toBeUndefined();
  expect(changed(before, bytes())).toEqual([]);

  const written = toolOutcome(await send(server, "tools/call", params, WRITER)).structured as Args;
  expect(typeof written["telemetry_id"]).toBe("string");
  expect(changed(before, bytes()).some((path) => path.includes("/search/activation"))).toBe(true);
});

describe("the resources of a token that may only read", () => {
  const DIGESTS = ["active.md", "lessons.md"];

  /** One address for every template the server lists. */
  const ADDRESSES: Readonly<Record<string, (seeded: Seeded) => string>> = {
    "o2b://preference/{id}": () => `o2b://preference/pref-${RULE}`,
    "o2b://rule-topic/{slug}": () => `o2b://rule-topic/${RULE}`,
    "o2b://topic/{id}": ({ topic }) => `o2b://topic/${topic}`,
    "o2b://log/{date}": () => `o2b://log/${new Date().toISOString().slice(0, 10)}`,
    "o2b://backlinks/{id}": () => `o2b://backlinks/pref-${RULE}`,
  };

  const textOf = async (
    server: MCPServer,
    uri: string,
    identity: RequestIdentity,
  ): Promise<string> => {
    const answer = await send(server, "resources/read", { uri }, identity);
    expect([uri, answer.error]).toEqual([uri, undefined]);
    return (answer.result as { contents: ReadonlyArray<{ text: string }> }).contents[0]!.text;
  };

  /** The address of every resource the server lists, the templates included. */
  async function addresses(server: MCPServer, seeded: Seeded): Promise<string[]> {
    const listed = (await send(server, "resources/list", {}, READER)).result as {
      readonly resources: ReadonlyArray<{ readonly uri: string }>;
    };
    const templates = (await send(server, "resources/templates/list", {}, READER)).result as {
      readonly resourceTemplates: ReadonlyArray<{ readonly uriTemplate: string }>;
    };
    const named = templates.resourceTemplates.map((template) => template.uriTemplate);
    expect(named.toSorted()).toEqual(Object.keys(ADDRESSES).toSorted());
    return [
      ...listed.resources.map((resource) => resource.uri),
      ...named.map((template) => ADDRESSES[template]!(seeded)),
    ];
  }

  for (const [layout, files] of [
    ["files of the vault", true],
    ["the brain store", false],
  ] as const) {
    test(`kept in ${layout}: every resource is answered and changes nothing`, async () => {
      const { h, seeded, bytes } = await seededBrain(files);
      const digests = DIGESTS.map((file) => join(h.vault, "Brain", file));
      for (const reach of [TRANSPORT_REACH.local, TRANSPORT_REACH.remote]) {
        const server = serverOf(h, reach);
        // The digests of a vault are first absent, then stale.
        for (const held of files ? [null, STALE] : [null]) {
          for (const path of files ? digests : []) {
            if (held === null) rmSync(path, { force: true });
            else writeFileSync(path, held);
          }
          await withUntouchedConfig(h, async () => {
            const before = bytes();
            for (const uri of await addresses(server, seeded)) {
              const text = await textOf(server, uri, READER);
              expect([uri, text.includes("an old rule")]).toEqual([uri, false]);
              expect([uri, text.includes(STALE_STAMP)]).toEqual([uri, false]);
            }
            expect(changed(before, bytes())).toEqual([]);
          });
        }
      }
    });
  }

  test("a digest is answered with the text a token that may write gets", async () => {
    const { h } = await seededBrain(true);
    const server = serverOf(h, TRANSPORT_REACH.local);
    for (const file of DIGESTS) rmSync(join(h.vault, "Brain", file), { force: true });
    for (const uri of ["o2b://preferences/active", "o2b://lessons"]) {
      const written = await textOf(server, uri, WRITER);
      expect(written).toContain("generated_at: ");
      expect(await textOf(server, uri, READER)).toBe(written);
    }
  });

  test("the stamp of a current digest reaches a local reader and no remote one", async () => {
    const { h } = await seededBrain(true);
    const texts = [];
    for (const [file, uri] of [
      ["active.md", "o2b://preferences/active"],
      ["lessons.md", "o2b://lessons"],
    ] as const) {
      const local = serverOf(h, TRANSPORT_REACH.local);
      await textOf(local, uri, WRITER);
      const path = join(h.vault, "Brain", file);
      const recent = new Date(Date.now() - 3_600_000).toISOString().replace(/\.\d+Z$/u, "Z");
      const current = readFileSync(path, "utf8");
      writeFileSync(path, current.replace(/^generated_at: .*$/mu, `generated_at: ${recent}`));
      const remote = serverOf(h, TRANSPORT_REACH.remote);
      texts.push([
        uri,
        (await textOf(local, uri, READER)).includes(recent),
        (await textOf(remote, uri, READER)).includes(recent),
      ]);
    }
    expect(texts).toEqual([
      ["o2b://preferences/active", true, false],
      ["o2b://lessons", true, false],
    ]);
  });
});

test("a read that meets a frozen vault is refused without an event of its own", async () => {
  const { h, bytes } = await seededBrain(true);
  const server = serverOf(h, TRANSPORT_REACH.local);
  const reading: ToolDefinition = {
    name: "brain_frozen_reader",
    kind: "read",
    description: "meets the freeze",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    handler: async () => {
      assertVaultNotFrozen(h.vault);
      return {};
    },
  };
  Object.assign(server, { tools: [...server.tools, reading] });
  await freeze(h);
  const params = { name: reading.name, arguments: {} };
  const before = bytes();
  const read = toolOutcome(await send(server, "tools/call", params, READER));
  expect([read.isError, read.text.includes("frozen")]).toEqual([true, true]);
  expect(changed(before, bytes())).toEqual([]);

  // Any other caller's refusal stays an event of the log.
  await send(server, "tools/call", params, WRITER);
  expect(changed(before, bytes()).some((path) => path.includes("/Brain/log/"))).toBe(true);
});

test("the digests of a frozen vault are read at either reach", async () => {
  const { h, bytes } = await seededBrain(true);
  const server = serverOf(h, TRANSPORT_REACH.local);
  const digests = ["o2b://preferences/active", "o2b://lessons"];
  // A caller that may write makes the files before the freeze.
  for (const uri of digests) await send(server, "resources/read", { uri }, WRITER);
  await freeze(h);
  const before = bytes();
  for (const reach of [TRANSPORT_REACH.local, TRANSPORT_REACH.remote]) {
    for (const [caller, identity] of [
      ["reader", READER],
      ["writer", WRITER],
    ] as const) {
      for (const uri of digests) {
        // eslint-disable-next-line no-await-in-loop
        const { error } = await send(serverOf(h, reach), "resources/read", { uri }, identity);
        expect([reach, caller, uri, error?.message]).toEqual([reach, caller, uri, undefined]);
      }
    }
  }
  expect(changed(before, bytes())).toEqual([]);
});

test("the handshake tells a token that may only read so, in one sentence more", async () => {
  const { h } = await seededBrain(true);
  const params = { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t" } };
  const greet = async (identity: RequestIdentity | undefined): Promise<Args> => {
    const server = serverOf(h, TRANSPORT_REACH.remote);
    return (await send(server, "initialize", params, identity)).result as Args;
  };
  const read = await greet(READER);
  const written = await greet(WRITER);
  expect(String(read["instructions"])).toContain(READ_NOTE);
  expect(JSON.stringify(written)).not.toContain(READ_NOTE);
  expect(String(read["instructions"]).startsWith(String(written["instructions"]))).toBe(true);
});
