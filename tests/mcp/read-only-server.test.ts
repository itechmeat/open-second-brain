/**
 * A server started to read only (`o2b mcp --read-only`), whoever asks: a
 * client on stdio, the shell bridge, a token that may write. Every declared
 * reading call, every tool registered as reading and every resource is run
 * against a real brain, and the vault, the brain store and the configuration
 * hold the same bytes before and after. Every other call is refused with
 * `server_read_only`, and the list holds no tool without a reading form.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as fc from "fast-check";

import { openPolicy } from "../../src/core/brain/policy/index.ts";
import {
  readerRequestRuns,
  TRANSPORT_REACH,
  type TransportReach,
} from "../../src/core/paths/index.ts";
import type { RequestIdentity } from "../../src/core/serving/index.ts";
import { assertVaultNotFrozen } from "../../src/core/store/freeze-gate.ts";
import { MCPError } from "../../src/mcp/protocol.ts";
import { MCPServer, type MCPServerRuntimeOptions } from "../../src/mcp/server.ts";
import { READ_CALLS, readServerNote, readTokenNote } from "../../src/mcp/token-access.ts";
import type { ToolDefinition } from "../../src/mcp/tool-contract.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { toolOutcome, type McpHarness } from "../helpers/in-process-mcp.ts";
import {
  READER,
  WRITER,
  changed,
  seededBrains,
  send,
  serverOf,
  withUntouchedConfig,
  type Args,
  type Seeded,
} from "../helpers/token-access-brain.ts";
import {
  DECLARED_ABSENT,
  DECLARED_CALLS,
  REGISTERED_ABSENT,
  REGISTERED_CALLS,
  RESOURCE_ADDRESSES,
} from "../helpers/token-access-calls.ts";

// A brain is built on disk for each test, which a loaded machine makes slow.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const SERVER_CODE = "server_read_only";
const CALLS: Readonly<Record<string, (seeded: Seeded) => Args>> = {
  ...DECLARED_CALLS,
  ...REGISTERED_CALLS,
};
const ABSENT = new Map([...DECLARED_ABSENT, ...REGISTERED_ABSENT]);

const LAYOUTS = [
  ["files of the vault", true],
  ["the brain store", false],
] as const;

/** Whoever reaches the server: nobody named, the shared key, a token that may write or only read. */
const CALLERS: ReadonlyArray<readonly [string, RequestIdentity | undefined]> = [
  ["no identity", undefined],
  ["the shared key", { agent: "operator", via: "shared-key" }],
  ["a token that may write", WRITER],
  ["a token that may only read", READER],
];

const seededBrain = seededBrains();

const readingServer = (
  h: McpHarness,
  reach: TransportReach = TRANSPORT_REACH.local,
  runtime: MCPServerRuntimeOptions = {},
): MCPServer =>
  new MCPServer(
    { vault: h.vault, configPath: h.configPath },
    { reach, ...runtime, readOnly: true },
  );

/** What a tool call answers, by the request or by the shell bridge. */
type Ask = (
  tool: string,
  args: Args,
) => Promise<{ readonly isError: boolean; readonly text: string }>;

const byRequest =
  (server: MCPServer, identity: RequestIdentity | undefined): Ask =>
  async (name, args) =>
    toolOutcome(await send(server, "tools/call", { name, arguments: args }, identity));

const byShell =
  (server: MCPServer): Ask =>
  async (name, args) => {
    try {
      await server.callTool(name, args);
      return { isError: false, text: "" };
    } catch (exc) {
      return { isError: true, text: (exc as Error).message };
    }
  };

/** What the reading calls changed, and which of them gave no answer. */
async function measure(
  brain: Awaited<ReturnType<typeof seededBrain>>,
  ask: Ask,
): Promise<{ readonly changes: string[]; readonly failures: string[] }> {
  const changes: string[] = [];
  const failures: string[] = [];
  let before = brain.bytes();
  for (const [name, argsOf] of Object.entries(CALLS)) {
    // oxlint-disable-next-line no-await-in-loop -- each call is measured by itself
    const outcome = await ask(name.split(" ")[0]!, argsOf(brain.seeded));
    const absent = ABSENT.get(name);
    if (
      absent === undefined ? outcome.isError : outcome.isError && !outcome.text.includes(absent)
    ) {
      failures.push(`${name}: ${outcome.text}`);
    }
    const after = brain.bytes();
    for (const path of changed(before, after)) changes.push(`${name}: ${path}`);
    before = after;
  }
  return { changes, failures };
}

describe("the reading calls of a server that only reads", () => {
  for (const [layout, files] of LAYOUTS) {
    test(`kept in ${layout}: each is answered and changes nothing`, async () => {
      const brain = await seededBrain(files);
      const ways: ReadonlyArray<readonly [string, Ask]> = [
        ["stdio", byRequest(readingServer(brain.h), undefined)],
        ["shell", byShell(readingServer(brain.h))],
        ["network", byRequest(readingServer(brain.h, TRANSPORT_REACH.remote), WRITER)],
      ];
      for (const [way, ask] of ways) {
        // oxlint-disable-next-line no-await-in-loop -- one way in after the other over one brain
        const found = await withUntouchedConfig(brain.h, () => measure(brain, ask));
        expect({ way, ...found }).toEqual({ way, changes: [], failures: [] });
      }
    }, 240_000);
  }

  test("a search is answered and leaves no use of a result, whatever it asks for", async () => {
    const { h, bytes } = await seededBrain(true);
    const params = {
      name: "brain_search",
      arguments: { query: "lattice widgets", record_access: true, telemetry: true },
    };
    const before = bytes();
    const read = toolOutcome(await send(readingServer(h), "tools/call", params, undefined))
      .structured as Args;
    expect((read["results"] as unknown[]).length).toBeGreaterThan(0);
    expect(read["telemetry_id"]).toBeUndefined();
    expect(changed(before, bytes())).toEqual([]);

    // The same call of the same client on another server leaves both.
    const other = serverOf(h, TRANSPORT_REACH.local);
    const written = toolOutcome(await send(other, "tools/call", params, undefined))
      .structured as Args;
    expect(typeof written["telemetry_id"]).toBe("string");
    expect(changed(before, bytes())).not.toEqual([]);
  });

  test("the storage report says that it recorded no sample", async () => {
    const { h } = await seededBrain(true);
    const sampled = async (server: MCPServer): Promise<unknown> => {
      const { structured } = await byRequestStructured(server, "brain_storage", {});
      return (structured as { sample: { appended: boolean } }).sample.appended;
    };
    expect(await sampled(readingServer(h))).toBe(false);
    expect(await sampled(serverOf(h, TRANSPORT_REACH.local))).toBe(true);
  });

  test("the pulse board still knows the session the server was started for", async () => {
    const { h } = await seededBrain(false);
    const SESSION_ENV = "OPEN_SECOND_BRAIN_SESSION_ID";
    const saved = process.env[SESSION_ENV];
    process.env[SESSION_ENV] = "session-of-the-host";
    try {
      const folder = { workspaceDir: h.root };
      const writing = new MCPServer(
        { vault: h.vault, configPath: h.configPath },
        { reach: TRANSPORT_REACH.local, ...folder },
      );
      const board = async (server: MCPServer, args: Args): Promise<unknown> => {
        const outcome = await byRequestStructured(server, "brain_pulse", args);
        expect(outcome.isError).toBe(false);
        return outcome.structured;
      };
      await board(writing, {
        op: "write",
        owner_language: "en",
        lines: {
          now: "Counting lattice widgets",
          change_text: "The count of the widgets began",
          spoken_text: "The count of the widgets began",
        },
      });
      const read = await board(readingServer(h, TRANSPORT_REACH.local, folder), { op: "read" });
      expect(JSON.stringify(read)).toContain("Counting lattice widgets");
      expect(read).toEqual(await board(writing, { op: "read" }));
    } finally {
      if (saved === undefined) delete process.env[SESSION_ENV];
      else process.env[SESSION_ENV] = saved;
    }
  });

  // An identity stands for a caller other than the session of the host, and
  // the board, the topics and the owner's quotes treat it as one.
  test("a handler gets the mark and no invented identity, by a request and by the shell", async () => {
    const { h } = await seededBrain(true);
    const server = readingServer(h);
    const given: unknown[] = [];
    const tools = server.tools.map((tool): ToolDefinition => ({
      ...tool,
      handler: async (ctx) => {
        given.push([ctx.reach, ctx.requestIdentity, readerRequestRuns()]);
        return {};
      },
    }));
    Object.assign(server, { tools });
    await byRequest(server, undefined)("brain_pulse", { op: "read" });
    await byShell(server)("brain_pulse", { op: "read" });
    const expected = [TRANSPORT_REACH.local, undefined, true];
    expect(given).toEqual([expected, expected]);
  });

  test("the topics are answered as on a plain server, those of this machine alone included", async () => {
    const { h, seeded } = await seededBrain(false);
    const plain = serverOf(h, TRANSPORT_REACH.local);
    const title = "Kept on this machine";
    const made = await byRequestStructured(plain, "brain_topic", { action: "create", title });
    expect(made.isError).toBe(false);
    const reading = readingServer(h);
    for (const args of [
      { action: "list" },
      { action: "review" },
      { action: "show", topic: seeded.topic, held: true },
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one question after the other
      const answer = await byRequestStructured(reading, "brain_topic", args);
      expect([args, answer.isError]).toEqual([args, false]);
      // oxlint-disable-next-line no-await-in-loop -- as above
      expect(answer).toEqual(await byRequestStructured(plain, "brain_topic", args));
      if (args.action === "list") expect(answer.text).toContain(title);
    }
  });
});

const byRequestStructured = async (server: MCPServer, name: string, args: Args) =>
  toolOutcome(await send(server, "tools/call", { name, arguments: args }, undefined));

/** A server whose handlers only record that they ran. */
function recordingServer(h: McpHarness): { readonly server: MCPServer; readonly ran: string[] } {
  const server = readingServer(h);
  const ran: string[] = [];
  const tools = server.tools.map((tool): ToolDefinition => {
    const { outputSchema: _schema, ...rest } = tool;
    return {
      ...rest,
      handler: async () => {
        ran.push(tool.name);
        return {};
      },
    };
  });
  Object.assign(server, { tools });
  return { server, ran };
}

describe("a call that may write", () => {
  test("creates no note: the refusal has its own code and speaks of the server", async () => {
    const { h, bytes } = await seededBrain(true);
    const args = { path: "notes/new.md", frontmatter: { title: "New" }, content: "text" };
    const before = bytes();
    for (const [caller, identity] of CALLERS) {
      const params = { name: "brain_create_note", arguments: args };
      // oxlint-disable-next-line no-await-in-loop -- one caller after the other over one brain
      const { error } = await send(readingServer(h), "tools/call", params, identity);
      expect<unknown>([caller, error?.data]).toEqual([
        caller,
        { code: SERVER_CODE, tool: "brain_create_note" },
      ]);
      expect(error?.message).toContain("this server was started to read only");
      expect(error?.message).not.toContain("token");
    }
    expect(changed(before, bytes())).toEqual([]);
  });

  test("is refused by the shell bridge in the same words", async () => {
    const { h, bytes } = await seededBrain(true);
    const before = bytes();
    const args = { path: "notes/new.md", content: "text" };
    const refused = await readingServer(h)
      .callTool("brain_create_note", args)
      .catch((exc: unknown) => exc);
    expect(refused).toBeInstanceOf(MCPError);
    expect<unknown>((refused as MCPError).data).toEqual({
      code: SERVER_CODE,
      tool: "brain_create_note",
    });
    expect(changed(before, bytes())).toEqual([]);
  });

  test("reaches no handler, whichever tool, operation, caller and way in", async () => {
    const { h } = await seededBrain(true);
    const { server, ran } = recordingServer(h);
    // A tool that reads as a whole and has no writing argument is never refused.
    const alwaysReads = (name: string): boolean => {
      const entry = READ_CALLS[name];
      return entry !== undefined && "whole" in entry && entry.writing === undefined;
    };
    const refusable = server.tools.filter((t) => t.kind !== "read" && !alwaysReads(t.name));
    const anyCall = fc.constantFrom(...refusable).chain((tool) => {
      const entry = READ_CALLS[tool.name];
      const by = entry !== undefined && "by" in entry ? entry.by : "operation";
      const reads = entry !== undefined && "by" in entry ? entry.reads : [];
      const declared = (
        tool.inputSchema as { properties?: Record<string, { enum?: ReadonlyArray<string> }> }
      ).properties?.[by]?.enum;
      const others = [...(declared ?? []), "unknown-operation"].filter((o) => !reads.includes(o));
      const args =
        entry !== undefined && "whole" in entry
          ? fc.constantFrom(...(entry.writing ?? [])).map((name): Args => ({ [name]: true }))
          : fc.constantFrom(...others).map((operation): Args => ({ [by]: operation }));
      return fc.record({ tool: fc.constant(tool.name), args });
    });
    await fc.assert(
      fc.asyncProperty(
        anyCall,
        fc.constantFrom(...CALLERS.map(([, identity]) => identity)),
        async ({ tool, args }, identity) => {
          const answer = await send(
            server,
            "tools/call",
            { name: tool, arguments: args },
            identity,
          );
          expect<unknown>(answer.error?.data).toMatchObject({ code: SERVER_CODE, tool });
          const shell = await server.callTool(tool, args).catch((exc: unknown) => exc);
          expect<unknown>((shell as MCPError).data).toMatchObject({ code: SERVER_CODE, tool });
          expect(ran).toEqual([]);
        },
      ),
      { numRuns: 400 },
    );
  });
});

describe("the resources of a server that only reads", () => {
  const STALE = "---\ngenerated_at: 2026-01-01T00:00:00Z\n---\n\n- an old rule\n";
  const DIGESTS = ["active.md", "lessons.md"];

  for (const [layout, files] of LAYOUTS) {
    test(`kept in ${layout}: every one is answered and changes nothing`, async () => {
      const { h, seeded, bytes } = await seededBrain(files);
      const digests = files ? DIGESTS.map((file) => join(h.vault, "Brain", file)) : [];
      const server = readingServer(h);
      const listed = (await send(server, "resources/list", {}, undefined)).result as {
        readonly resources: ReadonlyArray<{ readonly uri: string }>;
      };
      const uris = [
        ...listed.resources.map((resource) => resource.uri),
        ...Object.values(RESOURCE_ADDRESSES).map((address) => address(seeded)),
      ];
      for (const held of files ? [null, STALE] : [null]) {
        for (const path of digests) {
          if (held === null) rmSync(path, { force: true });
          else writeFileSync(path, held);
        }
        // oxlint-disable-next-line no-await-in-loop -- one state of the digests after the other
        await withUntouchedConfig(h, async () => {
          const before = bytes();
          for (const [caller, identity] of CALLERS) {
            for (const uri of uris) {
              // oxlint-disable-next-line no-await-in-loop -- each read is judged by itself
              const answer = await send(server, "resources/read", { uri }, identity);
              expect([caller, uri, answer.error]).toEqual([caller, uri, undefined]);
              expect(JSON.stringify(answer.result)).not.toContain("an old rule");
            }
          }
          expect(changed(before, bytes())).toEqual([]);
        });
      }
    });
  }
});

describe("what such a server says it can do", () => {
  const listOf = async (server: MCPServer, identity?: RequestIdentity): Promise<string[]> =>
    (
      (await send(server, "tools/list", {}, identity)).result as {
        readonly tools: ReadonlyArray<{ readonly name: string }>;
      }
    ).tools.map((tool) => tool.name);

  test("the list holds the tools with a reading form and no other", async () => {
    const { h } = await seededBrain(true);
    const all = serverOf(h, TRANSPORT_REACH.local);
    const expected = all.tools
      .filter((tool) => tool.hidden !== true)
      .filter((tool) => tool.kind === "read" || Object.hasOwn(READ_CALLS, tool.name))
      .map((tool) => tool.name);
    const listed = await listOf(readingServer(h));
    expect(listed).toEqual(expected);
    expect(listed).toContain("brain_search");
    for (const name of ["brain_create_note", "brain_switch_vault", "brain_secrets"]) {
      expect(listed).not.toContain(name);
      expect(await listOf(all, READER)).toContain(name);
    }
  });

  test("the second pass of the catalog profile brings no other tool back", async () => {
    const { h } = await seededBrain(true);
    const server = readingServer(h, TRANSPORT_REACH.local, { scope: "catalog" });
    expect(await listOf(server)).toContain("tool_hydrate");
    expect(await listOf(server)).not.toContain("brain_note");
    const whole = (await byRequestStructured(server, "tool_hydrate", {})).structured as {
      readonly catalog: ReadonlyArray<{ readonly name: string }>;
    };
    const names = whole.catalog.map((entry) => entry.name);
    expect(names).toContain("brain_search");
    expect(names).not.toContain("brain_create_note");
    const asked = (
      await byRequestStructured(server, "tool_hydrate", {
        names: ["brain_search", "brain_create_note"],
      })
    ).structured as {
      readonly tools: ReadonlyArray<{ readonly name: string }>;
      readonly unknown: ReadonlyArray<string>;
    };
    expect(asked.tools.map((tool) => tool.name)).toEqual(["brain_search"]);
    expect(asked.unknown).toEqual(["brain_create_note"]);
  });

  test("its report withholds the other tools and says why", async () => {
    const { h } = await seededBrain(true);
    const server = readingServer(h);
    const report = (await byRequestStructured(server, "second_brain_capabilities", {}))
      .structured as {
      readonly available: ReadonlyArray<{ readonly name: string }>;
      readonly withheld: ReadonlyArray<{ readonly name: string; readonly reason: string }>;
      readonly available_tool_count: number;
      readonly advertised_tool_count: number;
    };
    expect(report.available.map((entry) => entry.name)).not.toContain("brain_create_note");
    expect(report.available_tool_count).toBe(report.available.length);
    expect(report.advertised_tool_count).toBe((await listOf(server)).length);
    expect(report.withheld).toContainEqual({
      name: "brain_create_note",
      reason: "this server was started to read only",
    });
  });

  /** The characters of the instructions a host is known to keep. */
  const HOST_KEEPS = 2048;

  test("the handshake says that the server reads only, whoever asks", async () => {
    const { h } = await seededBrain(true);
    const params = { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t" } };
    for (const [caller, identity] of CALLERS) {
      // oxlint-disable-next-line no-await-in-loop -- one caller after the other over one brain
      const answer = await send(readingServer(h), "initialize", params, identity);
      const instructions = String((answer.result as Args)["instructions"]);
      expect([caller, instructions.startsWith(readServerNote(SERVER_CODE))]).toEqual([
        caller,
        true,
      ]);
      expect(instructions).not.toContain(readTokenNote("token_read_only"));
      // Where a host cuts the text, the sentence is whole.
      expect(readServerNote(SERVER_CODE).length).toBeLessThan(HOST_KEEPS);
    }
  });
});

/** The memory of which record files the handshake has checked: a cache of this machine. */
const CHECKED_FILES = /^state\/stores\/[^/]+\/verified-prefixes-[0-9a-f]+\.json$/u;

describe("what a server does by itself", () => {
  test("its start and its handshake leave old parked answers and the dream day alone", async () => {
    const { h, bytes } = await seededBrain(true);
    const run = join(h.vault, "Brain", ".artifacts", "run-of-an-earlier-server");
    const old = new Date("2026-01-01T00:00:00Z");
    mkdirSync(run, { recursive: true });
    writeFileSync(join(run, "parked.json"), "{}");
    utimesSync(run, old, old);
    const greet = { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t" } };
    await withUntouchedConfig(h, async () => {
      const before = bytes();
      const server = readingServer(h, TRANSPORT_REACH.local, { keepsOutdatedMark: true });
      let looks = 0;
      Object.assign(server, {
        checkDreamDay: async () => {
          looks += 1;
          return null;
        },
      });
      await send(server, "initialize", greet, undefined);
      await send(server, "tools/list", {}, undefined);
      await byRequestStructured(server, "brain_status", {});
      expect(looks).toBe(0);
      expect(changed(before, bytes()).filter((path) => !CHECKED_FILES.test(path))).toEqual([]);
    });
    expect(existsSync(run)).toBe(true);
    // Another server clears them at its start.
    serverOf(h, TRANSPORT_REACH.local);
    expect(existsSync(run)).toBe(false);
  });

  test("a read that meets a frozen vault is refused without an event", async () => {
    const { h, bytes } = await seededBrain(true);
    const server = readingServer(h);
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
    const policy = openPolicy({
      vault: h.vault,
      configPath: h.configPath,
      deviceProvider: () => "test-device",
    });
    (await policy.freeze()).freezeVault({ agent: "@operator", reason: "test" });
    const before = bytes();
    const read = await byRequestStructured(server, reading.name, {});
    expect([read.isError, read.text.includes("frozen")]).toEqual([true, true]);
    const shell = await byShell(server)(reading.name, {});
    expect([shell.isError, shell.text.includes("frozen")]).toEqual([true, true]);
    expect(changed(before, bytes())).toEqual([]);
  });
});
