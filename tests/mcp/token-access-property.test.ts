/**
 * A token that may only read, over the whole tool table: every tool the
 * server registers at run time, with its handler replaced by one that
 * records the call, and generated arguments, unknown operations and wrong
 * types included.
 *
 * With such a token the handler runs exactly for a tool registered as
 * reading, unless the call asks it for a record, and for a call the access
 * table declares a read. For every other
 * caller the answers and the handler calls are the ones of a server without
 * the feature: the two argument gates, then the handler.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import * as fc from "fast-check";

import type { JsonRpcResponse, RequestIdentity } from "../../src/core/serving/index.ts";
import { assertKnownArguments } from "../../src/mcp/argument-guard.ts";
import { MCPError } from "../../src/mcp/protocol.ts";
import { assertNoCallerSuppliedReach } from "../../src/mcp/reach-refusal.ts";
import type { MCPServer } from "../../src/mcp/server.ts";
import { READ_CALLS, type ReadCallEntry } from "../../src/mcp/token-access.ts";
import type { ToolDefinition } from "../../src/mcp/tool-contract.ts";
import { mcpHarness } from "../helpers/in-process-mcp.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";

// A brain is built on disk for each test, which a loaded machine makes slow.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const RUNS = 1500;
const SEED = 20261224;

const mkTemp = tempDirs();

const READER: RequestIdentity = { agent: "ada", via: "token", readOnly: true };
/** Every caller that is no such token: none, the shared key, a token without a limit. */
const OTHERS: ReadonlyArray<RequestIdentity | undefined> = [
  undefined,
  { agent: "operator", via: "shared-key" },
  { agent: "ada", via: "token" },
];

interface Recorded {
  readonly name: string;
  readonly args: Record<string, unknown>;
}

interface RecordingServer {
  readonly server: MCPServer;
  readonly tools: ReadonlyArray<ToolDefinition>;
  readonly calls: Recorded[];
  readonly dayChecks: () => number;
}

/** A server over the real registry whose handlers only record that they ran. */
function recordingServer(extra: ReadonlyArray<ToolDefinition> = []): RecordingServer {
  const { server } = mcpHarness(mkTemp);
  const calls: Recorded[] = [];
  let dayChecks = 0;
  const tools = [...server.tools, ...extra].map((tool): ToolDefinition => {
    const { outputSchema: _schema, ...rest } = tool;
    return {
      ...rest,
      handler: async (_ctx, args) => {
        calls.push({ name: tool.name, args });
        return { ran: tool.name };
      },
    };
  });
  Object.assign(server, {
    tools,
    checkDreamDay: async () => {
      dayChecks += 1;
      return null;
    },
  });
  return { server, tools, calls, dayChecks: () => dayChecks };
}

async function call(
  server: MCPServer,
  tool: string,
  args: Record<string, unknown>,
  identity?: RequestIdentity,
): Promise<JsonRpcResponse> {
  const answer = await server.handleRequest(
    { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args } },
    identity,
  );
  return answer!;
}

const errorCode = (answer: JsonRpcResponse): unknown =>
  (answer.error?.data as { readonly code?: unknown } | undefined)?.code;

/** What the two argument gates refuse the call with, or `null` when they let it pass. */
function gateRefusal(tool: ToolDefinition, args: Record<string, unknown>): MCPError | null {
  try {
    assertNoCallerSuppliedReach(tool, args);
    assertKnownArguments(tool, args);
    return null;
  } catch (exc) {
    if (exc instanceof MCPError) return exc;
    throw exc;
  }
}

/** Whether the table's own words declare this call a read, spelled out apart from the code. */
function declaredRead(tool: ToolDefinition, args: Record<string, unknown>): boolean {
  const entry = Object.entries(READ_CALLS).find(([name]) => name === tool.name)?.[1];
  if (entry === undefined) return tool.kind === "read";
  const given = Object.entries(args).filter(([, value]) => value !== undefined);
  if (given.some(([name]) => (entry.writing ?? []).some((writing) => writing === name))) {
    return false;
  }
  if ("whole" in entry) return entry.whole;
  const selected = given.find(([name]) => name === entry.by);
  return selected === undefined
    ? entry.whenMissing !== undefined
    : entry.reads.some((read) => read === selected[1]);
}

interface PropertySchema {
  readonly enum?: ReadonlyArray<unknown>;
}

const propertiesOf = (tool: ToolDefinition): Readonly<Record<string, PropertySchema>> =>
  (tool.inputSchema as { readonly properties?: Record<string, PropertySchema> }).properties ?? {};

/** Values no tool declares: near misses of an operation, names of `Object`, wrong types. */
const strangeValue = fc.oneof(
  fc.constantFrom<unknown[]>(
    "",
    " read",
    "read ",
    "READ",
    "Read",
    "list\n",
    "toString",
    "__proto__",
    "constructor",
    "unknown-operation",
    "write",
  ),
  fc.constantFrom<unknown[]>(null, true, false, 0, 1, [], ["read"], ["list"], { read: true }, {}),
  fc.string({ maxLength: 12 }),
);

/** Arguments of `tool`: each declared one present or not, with a declared or a strange value. */
function argumentsOf(tool: ToolDefinition): fc.Arbitrary<Record<string, unknown>> {
  const known: Record<string, fc.Arbitrary<unknown>> = {};
  for (const [name, schema] of Object.entries(propertiesOf(tool))) {
    known[name] =
      schema.enum === undefined
        ? strangeValue
        : fc.oneof({ weight: 4, arbitrary: fc.constantFrom(...schema.enum) }, strangeValue);
  }
  // One call in ten also carries an argument no tool declares.
  const unknown = fc.option(fc.constantFrom("wombat", "readOnly", "access"), { freq: 9 });
  const entry: ReadCallEntry | undefined = READ_CALLS[tool.name];
  return fc
    .tuple(fc.record(known, { requiredKeys: [] }), unknown, fc.boolean())
    .map(([args, extra, bare]) => {
      // Half of the calls hold the selecting argument alone, so an operation
      // is also met without a writing argument beside it.
      const kept =
        bare && entry !== undefined && "by" in entry
          ? Object.fromEntries(Object.entries(args).filter(([name]) => name === entry.by))
          : args;
      // `null` holds for one call in ten, so it is the common case turned round.
      return { ...kept, ...(extra === null || !bare ? {} : { [extra]: "x" }) };
    });
}

const { server, tools, calls, dayChecks } = recordingServer();

const anyCall = fc
  .constantFrom(...tools)
  .chain((tool) => argumentsOf(tool).map((args) => ({ tool, args })));

describe("a token that may only read, over every registered tool", () => {
  test("the handler runs exactly for a registered or a declared read", async () => {
    let answered = 0;
    let refused = 0;
    await fc.assert(
      fc.asyncProperty(anyCall, async ({ tool, args }) => {
        calls.length = 0;
        const answer = await call(server, tool.name, args, READER);
        if (!declaredRead(tool, args)) {
          refused += 1;
          expect({ code: errorCode(answer), ran: calls.length }).toEqual({
            code: "token_read_only",
            ran: 0,
          });
          expect(answer.error?.message).toStartWith(tool.name);
          return;
        }
        const gate = gateRefusal(tool, args);
        if (gate !== null) {
          expect(answer.error?.message).toBe(gate.message);
          expect(calls).toEqual([]);
          return;
        }
        answered += 1;
        expect(answer.error).toBeUndefined();
        expect(calls).toEqual([{ name: tool.name, args }]);
      }),
      { seed: SEED, numRuns: RUNS },
    );
    // Both halves were met, and no call of such a token looked at the day.
    expect(answered).toBeGreaterThan(RUNS / 10);
    expect(refused).toBeGreaterThan(RUNS / 10);
    expect(dayChecks()).toBe(0);
  });

  test("every other caller gets the answers and the handler calls of a server without limits", async () => {
    await fc.assert(
      fc.asyncProperty(anyCall, async ({ tool, args }) => {
        const gate = gateRefusal(tool, args);
        const answers: string[] = [];
        for (const identity of OTHERS) {
          calls.length = 0;
          const before = dayChecks();
          const answer = await call(server, tool.name, args, identity);
          answers.push(JSON.stringify(answer));
          expect(calls).toEqual(gate === null ? [{ name: tool.name, args }] : []);
          expect(answer.error?.message).toBe(gate?.message as string);
          expect(dayChecks()).toBe(before + 1);
        }
        expect(new Set(answers).size).toBe(1);
      }),
      { seed: SEED, numRuns: RUNS },
    );
  });

  test("a call through the command line bridge carries no token and runs", async () => {
    calls.length = 0;
    await server.callTool("brain_append_note", { path: "a.md", content: "x" });
    expect(calls).toHaveLength(1);
  });
});

describe("a tool the access table does not know", () => {
  const tomorrow = (name: string, kind: ToolDefinition["kind"]): ToolDefinition => ({
    name,
    kind,
    description: "registered after the table was written",
    inputSchema: {
      type: "object",
      properties: { operation: { type: "string", enum: ["list", "add"] } },
      additionalProperties: false,
    },
    handler: async () => ({}),
  });
  const added = recordingServer([
    tomorrow("brain_added_writer", "write"),
    tomorrow("brain_added_reader", "read"),
    // A definition that cast its kind away is judged as a writing one.
    { ...tomorrow("brain_added_kindless", "write"), kind: undefined as never },
    tomorrow("toString", "write"),
  ]);

  test("a writing tool registered without an entry is refused, a reading one runs", async () => {
    for (const name of ["brain_added_writer", "brain_added_kindless", "toString"]) {
      for (const args of [{}, { operation: "list" }]) {
        const answer = await call(added.server, name, args, READER);
        expect([name, errorCode(answer)]).toEqual([name, "token_read_only"]);
      }
    }
    expect(added.calls).toEqual([]);
    await call(added.server, "brain_added_reader", { operation: "list" }, READER);
    expect(added.calls.map((c) => c.name)).toEqual(["brain_added_reader"]);
  });

  test("the refusal names the tool and the operation, and never other text of the caller", async () => {
    const named = await call(added.server, "brain_added_writer", { operation: "add" }, READER);
    expect(named.error?.message).toContain("brain_added_writer operation=add");
    expect<unknown>(named.error?.data).toEqual({
      code: "token_read_only",
      tool: "brain_added_writer",
      operation: "operation=add",
    });
    const odd = await call(server, "brain_pulse", { op: "add this\nplease" }, READER);
    expect(errorCode(odd)).toBe("token_read_only");
    expect(odd.error?.message).not.toContain("please");
    const argument = await call(
      server,
      "brain_search",
      { query: "x", reinforce: ["a.md"] },
      READER,
    );
    expect(argument.error?.message).toContain("brain_search reinforce");
  });
});

describe("the access table", () => {
  const byName = new Map(server.tools.map((tool) => [tool.name, tool]));

  test("a tool registered as reading has an entry exactly for the records it can be asked for", () => {
    const asked = server.tools
      .filter((tool) => tool.kind === "read")
      .map((tool) => ({
        name: tool.name,
        entry: {
          whole: true,
          writing: ["receipt", "telemetry"].filter((name) => name in propertiesOf(tool)),
        },
      }))
      .filter(({ entry }) => entry.writing.length > 0);
    expect(asked.length).toBeGreaterThan(0);
    for (const { name, entry } of asked)
      expect<unknown>([name, READ_CALLS[name]]).toEqual([name, entry]);
  });

  test("every entry names a registered tool and arguments and operations it has", () => {
    expect(Object.keys(READ_CALLS).length).toBeGreaterThan(0);
    for (const [name, entry] of Object.entries(READ_CALLS)) {
      const tool = byName.get(name);
      expect([name, tool !== undefined]).toEqual([name, true]);
      // A reading tool is declared only for what an argument makes it write.
      if (tool!.kind === "read") {
        expect([name, "whole" in entry, entry.writing?.length !== 0]).toEqual([name, true, true]);
      }
      const properties = propertiesOf(tool!);
      for (const writing of entry.writing ?? []) {
        expect([name, writing in properties]).toEqual([name, true]);
      }
      if ("whole" in entry) continue;
      const declared = properties[entry.by]?.enum ?? [];
      const missing = [...entry.reads, ...(entry.whenMissing ? [entry.whenMissing] : [])].filter(
        (read) => !declared.includes(read),
      );
      expect([name, missing]).toEqual([name, []]);
      if (entry.whenMissing !== undefined) expect(entry.reads).toContain(entry.whenMissing);
    }
  });

  test("the tools that use stored secrets or change the served vault are in no entry", () => {
    for (const name of ["brain_secrets", "brain_switch_vault"]) {
      expect(byName.has(name)).toBe(true);
      expect(Object.keys(READ_CALLS)).not.toContain(name);
    }
  });
});
