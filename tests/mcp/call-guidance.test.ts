/**
 * What a refused tool call says about the call that would have been
 * accepted: a call of the same tool to send, or the names it declares,
 * and never a value the caller sent.
 *
 * The laws run over every schema of the real tool table. The validator and
 * the filler below read the schemas on their own and share nothing with the
 * code under test, and they refuse a schema keyword they do not know, so a
 * schema that grows one fails here until the guidance is looked at again.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import * as fc from "fast-check";

import { openPolicy } from "../../src/core/brain/policy/index.ts";
import {
  INVALID_PARAMS,
  INVALID_REQUEST,
  type RequestIdentity,
} from "../../src/core/serving/index.ts";
import {
  assertKnownArguments,
  findUnknownArguments,
  withCallGuidance,
} from "../../src/mcp/argument-guard.ts";
import { resetFreezeMarkerCache } from "../../src/core/store/freeze-gate.ts";
import { MCPError } from "../../src/mcp/protocol.ts";
import type { ToolDefinition } from "../../src/mcp/tool-contract.ts";
import { TOOL_ERROR_CODE } from "../../src/mcp/tool-error-codes.ts";
import { buildToolTable } from "../../src/mcp/tools.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { mcpHarness } from "../helpers/in-process-mcp.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { treeSnapshot } from "../helpers/vault-digest.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

/** Generated calls for each tool of the table. */
const RUNS_PER_TOOL = 30;
const SEED = 20261225;

const mkTemp = tempDirs();
const TOOLS: ReadonlyArray<ToolDefinition> = buildToolTable();

/** Both stand in values the caller sends, and nowhere else. */
const CANARY = "CallerValue7043";
const CANARY_NUMBER = 704_370_437;

const NOTE_CALL = 'Send: brain_note {"text":"<string>"}';

// ----- The schemas, read apart from the code under test ---------------------

interface Schema {
  readonly type?: string | ReadonlyArray<string>;
  readonly enum?: ReadonlyArray<unknown>;
  readonly pattern?: string;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly minimum?: number;
  readonly exclusiveMinimum?: number;
  readonly maximum?: number;
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly items?: Schema;
  readonly required?: ReadonlyArray<string>;
  readonly dependentRequired?: Readonly<Record<string, ReadonlyArray<string>>>;
  readonly properties?: Readonly<Record<string, Schema>>;
  readonly additionalProperties?: boolean | Schema;
}

const KNOWN_KEYWORDS: ReadonlySet<string> = new Set([
  "type",
  "description",
  "enum",
  "pattern",
  "minLength",
  "maxLength",
  "minimum",
  "exclusiveMinimum",
  "maximum",
  "minItems",
  "maxItems",
  "items",
  "required",
  "dependentRequired",
  "properties",
  "additionalProperties",
]);

const schemaOf = (tool: ToolDefinition): Schema => tool.inputSchema as Schema;
const propertiesOf = (tool: ToolDefinition): Readonly<Record<string, Schema>> =>
  schemaOf(tool).properties ?? {};
const declaredBy = (tool: ToolDefinition): string[] => Object.keys(propertiesOf(tool));

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function hasType(type: string, value: unknown): boolean {
  if (type === "null") return value === null;
  if (type === "array") return Array.isArray(value);
  if (type === "object") return isRecord(value);
  if (type === "integer") return Number.isInteger(value);
  return typeof value === type;
}

const typesOf = (schema: Schema): ReadonlyArray<string> =>
  typeof schema.type === "string" ? [schema.type] : (schema.type ?? []);

/** Whether the value has a declared type and stands in the declared list. */
const fitsTop = (schema: Schema, value: unknown): boolean =>
  typesOf(schema).some((type) => hasType(type, value)) &&
  (schema.enum === undefined || schema.enum.includes(value));

/** Every breach of the whole schema, nested members included. */
function breaches(schema: Schema, value: unknown, path = "$"): string[] {
  if (!fitsTop(schema, value)) return [`${path}: type or list`];
  const found: string[] = [];
  const need = (holds: boolean, what: string) => {
    if (!holds) found.push(`${path}: ${what}`);
  };
  if (typeof value === "string") {
    need(value.length >= (schema.minLength ?? 0), "minLength");
    need(value.length <= (schema.maxLength ?? Infinity), "maxLength");
    need(schema.pattern === undefined || new RegExp(schema.pattern).test(value), "pattern");
  }
  if (typeof value === "number") {
    need(value >= (schema.minimum ?? -Infinity), "minimum");
    need(value > (schema.exclusiveMinimum ?? -Infinity), "exclusiveMinimum");
    need(value <= (schema.maximum ?? Infinity), "maximum");
  }
  if (Array.isArray(value)) {
    need(value.length >= (schema.minItems ?? 0), "minItems");
    need(value.length <= (schema.maxItems ?? Infinity), "maxItems");
    for (const [index, item] of value.entries()) {
      if (schema.items) found.push(...breaches(schema.items, item, `${path}[${index}]`));
    }
  }
  if (isRecord(value)) {
    for (const name of schema.required ?? []) need(Object.hasOwn(value, name), `needs ${name}`);
    for (const [name, needed] of Object.entries(schema.dependentRequired ?? {})) {
      if (!Object.hasOwn(value, name)) continue;
      for (const other of needed) need(Object.hasOwn(value, other), `${name} needs ${other}`);
    }
    for (const [name, member] of Object.entries(value)) {
      const declared = Object.hasOwn(schema.properties ?? {}, name)
        ? schema.properties![name]
        : schema.additionalProperties;
      if (declared === false) found.push(`${path}.${name}: not declared`);
      else if (isRecord(declared)) found.push(...breaches(declared, member, `${path}.${name}`));
    }
  }
  return found;
}

/** A text that meets the schema of a text. */
function sampleText(schema: Schema): string {
  if (schema.pattern === undefined) return "x".repeat(Math.max(1, schema.minLength ?? 1));
  return schema.pattern
    .replaceAll(/\\d\{(\d+)\}/g, (_match, count: string) => "1".repeat(Number(count)))
    .replaceAll(/\[(\w)[^\]]*\]\{(\d+)\}/g, (_match, first: string, count: string) =>
      first.repeat(Number(count)),
    )
    .replaceAll(/[\^$]/g, "");
}

/**
 * The shown value with each text and flag placeholder replaced by a value
 * of the schema. Containers and numbers stay as shown, so what the schema
 * says of them is held against the placeholder itself.
 */
function filled(schema: Schema | undefined, shown: unknown): unknown {
  if (schema === undefined) return shown;
  if (typeof shown === "boolean") throw new Error("a flag is shown as a finished value");
  if (schema.type === "boolean") return shown === "<true|false>" ? false : shown;
  if (typeof shown === "string") {
    if (schema.enum === undefined) return shown === "<string>" ? sampleText(schema) : shown;
    const listed = schema.enum.filter((value) => typeof value === "string");
    return shown === listed.join("|") ? listed.at(-1) : shown;
  }
  if (Array.isArray(shown)) return shown.map((item) => filled(schema.items, item));
  if (!isRecord(shown)) return shown;
  return Object.fromEntries(
    Object.entries(shown).map(([name, value]) => [name, filled(schema.properties?.[name], value)]),
  );
}

// ----- Generated calls ------------------------------------------------------

const callerValue: fc.Arbitrary<unknown> = fc.constantFrom<unknown[]>(
  CANARY,
  CANARY_NUMBER,
  [CANARY],
  { [CANARY]: CANARY },
  { nested: [CANARY_NUMBER, CANARY] },
);

/** A declared name with one letter lost or doubled. */
const mistyped = (declared: ReadonlyArray<string>): fc.Arbitrary<string> =>
  fc
    .tuple(fc.constantFrom(...declared), fc.nat({ max: 30 }), fc.boolean())
    .map(([name, at, doubled]) => {
      const index = at % name.length;
      return doubled
        ? `${name.slice(0, index + 1)}${name.slice(index)}`
        : `${name.slice(0, index)}${name.slice(index + 1)}`;
    });

const strangeName = fc.oneof(
  fc.constantFrom("__proto__", "constructor", "toString", "length", "", "<string>", "wombat"),
  fc.string({ maxLength: 12 }),
);

/** A call of the tool with at least one argument it does not declare. */
function callWithUnknown(tool: ToolDefinition): fc.Arbitrary<Record<string, unknown>> {
  const declared = declaredBy(tool);
  const unknownName = (
    declared.length === 0 ? strangeName : fc.oneof(mistyped(declared), strangeName)
  ).filter((name) => !declared.includes(name));
  return fc
    .tuple(
      fc.subarray(declared),
      fc.uniqueArray(unknownName, { minLength: 1, maxLength: 3 }),
      fc.array(callerValue, { minLength: declared.length + 3, maxLength: declared.length + 3 }),
      fc.boolean(),
    )
    .map(([known, unknown, values, unknownFirst]) => {
      const names = unknownFirst ? [...unknown, ...known] : [...known, ...unknown];
      return Object.fromEntries(names.map((name, index) => [name, values[index]]));
    });
}

/** The error a refusing function throws. */
function refusalOf(run: () => void): MCPError {
  try {
    run();
  } catch (exc) {
    if (exc instanceof MCPError) return exc;
    throw exc;
  }
  throw new Error("the call was not refused");
}

/**
 * Hold the guidance added to `present` against the law: which names it must
 * show, that nothing else is shown, and that the call passes once filled.
 */
function expectGuidance(
  tool: ToolDefinition,
  message: string,
  present: string,
  wanted: ReadonlyArray<string>,
): void {
  expect(message.startsWith(present)).toBe(true);
  const added = message.slice(present.length);
  expect(added).not.toContain(CANARY);
  expect(added).not.toContain(String(CANARY_NUMBER));

  const declared = declaredBy(tool);
  const needed = new Set([...(schemaOf(tool).required ?? []), ...wanted]);
  if (needed.size === 0) {
    expect(added).toBe(` Arguments: ${declared.length === 0 ? "none" : declared.join(", ")}`);
    return;
  }
  const lead = ` Send: ${tool.name} `;
  expect(added.startsWith(lead)).toBe(true);
  const shown = JSON.parse(added.slice(lead.length)) as Record<string, unknown>;
  const names = Object.keys(shown);
  for (const name of needed) expect(names).toContain(name);
  // What stands beside the needed names is there because one of the shown needs it.
  for (const [name, others] of Object.entries(schemaOf(tool).dependentRequired ?? {})) {
    if (names.includes(name)) for (const other of others) needed.add(other);
  }
  expect(names.filter((name) => !needed.has(name))).toEqual([]);

  const call = filled(schemaOf(tool), shown) as Record<string, unknown>;
  expect(breaches(schemaOf(tool), call)).toEqual([]);
  expect(() => assertKnownArguments(tool, call)).not.toThrow();
}

// ----- The laws -------------------------------------------------------------

describe("the schemas the guidance reads", () => {
  test("use no keyword the checks here do not know", () => {
    const unknown = new Set<string>();
    const walk = (schema: Schema) => {
      for (const key of Object.keys(schema)) if (!KNOWN_KEYWORDS.has(key)) unknown.add(key);
      for (const member of Object.values(schema.properties ?? {})) walk(member);
      if (schema.items) walk(schema.items);
      if (isRecord(schema.additionalProperties)) walk(schema.additionalProperties);
    };
    for (const tool of TOOLS) walk(schemaOf(tool));
    expect(TOOLS.length).toBeGreaterThan(100);
    expect([...unknown]).toEqual([]);
  });
});

describe("a call refused for an unknown argument", () => {
  test("shows declared names only, every needed one and no value of the caller, for every tool", async () => {
    for (const tool of TOOLS) {
      await fc.assert(
        fc.property(callWithUnknown(tool), (args) => {
          const refusal = refusalOf(() => assertKnownArguments(tool, args));
          expect(refusal.code).toBe(INVALID_PARAMS);
          const unknown = findUnknownArguments(schemaOf(tool), args);
          expect(refusal.data).toEqual({
            tool: tool.name,
            unknown_arguments: unknown,
            declared_arguments: declaredBy(tool).toSorted(),
            code: TOOL_ERROR_CODE.unknownArgument,
          });
          const present =
            `${tool.name}: unknown argument${unknown.length === 1 ? "" : "s"} ` +
            `${unknown
              .map(({ name, suggestion }) =>
                suggestion === undefined
                  ? `'${name}' (no close match)`
                  : `'${name}' (did you mean '${suggestion}'?)`,
              )
              .join(", ")}.`;
          const known = Object.keys(args).filter((name) => declaredBy(tool).includes(name));
          const suggested = unknown.flatMap(({ suggestion }) => suggestion ?? []);
          expectGuidance(tool, refusal.message, present, [...known, ...suggested]);
        }),
        { numRuns: RUNS_PER_TOOL, seed: SEED },
      );
    }
  });
});

/** What a handler refuses a wrong argument with today, by code. */
const ARGUMENT_REFUSALS: ReadonlyArray<object | undefined> = [
  undefined,
  { detail: 1 },
  { code: TOOL_ERROR_CODE.unknownOperation },
  { code: TOOL_ERROR_CODE.invalidStatus },
  { code: TOOL_ERROR_CODE.sessionIdRequired },
  { code: "INVALID_INPUT" },
  { code: "invalid_operation" },
  { code: "invalid_action" },
  { code: "invalid_target" },
  { code: "invalid_subject" },
];

/** Refusals for another reason, whatever arguments they name. */
const OTHER_REFUSALS: ReadonlyArray<object> = [
  { code: "vault_frozen" },
  { code: "migration_in_progress" },
  { code: TOOL_ERROR_CODE.tokenReadOnly },
  { code: TOOL_ERROR_CODE.argumentForbidden },
  { code: "outside_vault" },
];

/** Values of every kind, each holding something of the caller. */
const ANY_KIND: ReadonlyArray<unknown> = [
  CANARY,
  CANARY_NUMBER,
  CANARY_NUMBER + 0.5,
  [CANARY],
  { [CANARY]: CANARY },
  true,
  null,
];

/** A call whose arguments fit the schema: every required one, and some of the others. */
function fittingCall(tool: ToolDefinition): fc.Arbitrary<Record<string, unknown>> {
  const required = schemaOf(tool).required ?? [];
  const pairs = schemaOf(tool).dependentRequired ?? {};
  return fc.subarray(declaredBy(tool)).map((chosen) => {
    const names = new Set([...required, ...chosen]);
    for (const name of names) for (const other of pairs[name] ?? []) names.add(other);
    return Object.fromEntries(
      [...names].map((name) => {
        const schema = propertiesOf(tool)[name]!;
        const value =
          schema.enum?.[0] ?? ANY_KIND.find((candidate) => fitsTop(schema, candidate)) ?? null;
        return [name, value];
      }),
    );
  });
}

/** A fitting call with one fault, and the name of the argument at fault. */
function faultyCall(
  tool: ToolDefinition,
): fc.Arbitrary<{ readonly args: Record<string, unknown>; readonly at: string }> {
  const required = schemaOf(tool).required ?? [];
  return fc
    .tuple(fittingCall(tool), fc.constantFrom(...declaredBy(tool)), fc.nat({ max: 60 }))
    .map(([args, at, pick]) => {
      const schema = propertiesOf(tool)[at]!;
      const { [at]: _dropped, ...rest } = args;
      const wrong = ANY_KIND.filter((value) => !fitsTop(schema, value)).map((value) => ({
        ...rest,
        [at]: value,
      }));
      const missing = required.includes(at) ? [rest, { ...rest, [at]: "  " }] : [];
      const faults = [...missing, ...wrong];
      return { args: faults[pick % faults.length]!, at };
    });
}

describe("a call a handler refused", () => {
  const withArguments = TOOLS.filter((tool) => declaredBy(tool).length > 0);

  test("shows the call when the refusal names the argument at fault, for every tool", async () => {
    for (const tool of withArguments) {
      await fc.assert(
        fc.property(
          faultyCall(tool),
          fc.constantFrom(...ARGUMENT_REFUSALS),
          fc.boolean(),
          ({ args, at }, data, stop) => {
            const present = `${tool.name}: '${at}' is refused${stop ? "." : ""}`;
            const refused = new MCPError(INVALID_PARAMS, present, data);
            const guided = withCallGuidance(tool, args, refused) as MCPError;
            expect(guided).toBeInstanceOf(MCPError);
            expect(guided.code).toBe(INVALID_PARAMS);
            expect(guided.data).toBe(refused.data);
            const known = Object.keys(args);
            expectGuidance(tool, guided.message, stop ? present : `${present}.`, [at, ...known]);
          },
        ),
        { numRuns: RUNS_PER_TOOL, seed: SEED },
      );
    }
  });

  test("is left as it was when the call has no fault or the refusal has another reason", async () => {
    for (const tool of withArguments) {
      const everyName = `refused: ${declaredBy(tool).join(", ")}`;
      await fc.assert(
        fc.property(
          fittingCall(tool),
          faultyCall(tool),
          fc.constantFrom(...ARGUMENT_REFUSALS),
          fc.constantFrom(...OTHER_REFUSALS),
          (fitting, { args: faulty }, argumentData, otherData) => {
            const untouched: ReadonlyArray<readonly [Record<string, unknown>, Error]> = [
              [fitting, new MCPError(INVALID_PARAMS, everyName, argumentData)],
              [faulty, new MCPError(INVALID_PARAMS, "this feature is switched off", argumentData)],
              [faulty, new MCPError(INVALID_PARAMS, everyName, otherData)],
              [faulty, new MCPError(INVALID_REQUEST, everyName, argumentData)],
              [faulty, new Error(everyName)],
            ];
            for (const [args, refused] of untouched) {
              const { message } = refused;
              expect(withCallGuidance(tool, args, refused)).toBe(refused);
              expect(refused.message).toBe(message);
            }
          },
        ),
        { numRuns: RUNS_PER_TOOL, seed: SEED },
      );
    }
  });
});

// ----- The scenarios, through the server ------------------------------------

describe("through the server", () => {
  test("a mistyped name is shown as the name it was meant to be", async () => {
    const h = mcpHarness(mkTemp);
    const refused = await h.call("brain_note", { txt: CANARY });
    expect(refused.response.error?.code).toBe(INVALID_PARAMS);
    expect(refused.text).toBe(
      `brain_note: unknown argument 'txt' (did you mean 'text'?). ${NOTE_CALL}`,
    );
  });

  test("a name close to nothing shows the same call, for a command too", async () => {
    const h = mcpHarness(mkTemp);
    const message = `brain_note: unknown argument 'message' (no close match). ${NOTE_CALL}`;
    expect((await h.call("brain_note", { message: CANARY })).text).toBe(message);
    await expect(h.server.callTool("brain_note", { message: CANARY })).rejects.toThrow(message);
  });

  test("a value outside its list, a missing argument and a wrong type show the call", async () => {
    const h = mcpHarness(mkTemp);
    const feedback =
      'Send: brain_feedback {"topic":"<string>","signal":"positive|negative","principle":"<string>"}';
    const outside = await h.call("brain_feedback", {
      topic: "tea",
      signal: "good",
      principle: "Serve the tea before the meeting begins.",
    });
    expect(outside.isError).toBe(true);
    expect(outside.text).toEndWith(feedback);
    const subject = await h.call("brain_feedback", {
      topic: "tea",
      signal: "positive",
      principle: "Serve the tea before the meeting begins.",
      about: "user",
    });
    expect(subject.text).toContain('"about":"person|project|environment"');
    for (const wrong of [{ action: "remove" }, { target: "notes" }]) {
      const bridged = await h.call("brain_memory_bridge", {
        action: "add",
        target: "memory",
        content: CANARY,
        ...wrong,
      });
      expect(bridged.text).toEndWith(
        'Send: brain_memory_bridge {"action":"add|replace","target":"memory|user","content":"<string>"}',
      );
    }
    const missing = await h.call("brain_feedback", {});
    expect(missing.text).toBe(`brain_feedback missing required field: topic. ${feedback}`);
    const blank = await h.call("brain_note", { text: "  " });
    expect(blank.text).toBe(`missing required argument: text. ${NOTE_CALL}`);
    const wrongType = await h.call("brain_search", { query: "tea", limit: CANARY });
    expect(wrongType.text).toEndWith('Send: brain_search {"query":"<string>","limit":1}');
    expect(wrongType.text).not.toContain(CANARY);
  });

  test("a flag the caller left off is not shown as switched on", async () => {
    const h = mcpHarness(mkTemp);
    const refused = await h.call("brain_delete_by_source", {
      source_file: "notes/tea.md",
      confirm: false,
      include_originals: false,
      sorce: CANARY,
    });
    expect(refused.text).toEndWith(
      'Send: brain_delete_by_source {"source_file":"<string>",' +
        '"confirm":"<true|false>","include_originals":"<true|false>"}',
    );
  });

  test("a refusal is guided the same way when the route is measured", async () => {
    const h = mcpHarness(mkTemp, { config: "mcp_route_metrics_enabled: true" });
    expect((await h.call("brain_note", {})).text).toBe(
      `missing required argument: text. ${NOTE_CALL}`,
    );
  });

  test("a tool without required arguments lists the names it declares", async () => {
    const h = mcpHarness(mkTemp);
    const refused = await h.call("brain_query", { pref: CANARY });
    const query = TOOLS.find((tool) => tool.name === "brain_query")!;
    expect(refused.text).toBe(
      "brain_query: unknown argument 'pref' (no close match). " +
        `Arguments: ${declaredBy(query).join(", ")}`,
    );
    for (const name of ["preference", "ids", "topic", "since"]) {
      expect(declaredBy(query)).toContain(name);
    }
    const none = await h.call("brain_sources", { wombat: 1 });
    expect(none.text).toBe(
      "brain_sources: unknown argument 'wombat' (no close match). Arguments: none",
    );
  });

  test("one unknown argument among the required ones refuses the call and writes nothing", async () => {
    const h = mcpHarness(mkTemp);
    // The first call of a day may start upkeep of its own, so one goes before.
    await h.call("brain_note", {});
    const before = treeSnapshot(h.root);
    const refused = await h.call("brain_note", { text: CANARY, wombat: true });
    expect(refused.text).toBe(
      `brain_note: unknown argument 'wombat' (no close match). ${NOTE_CALL}`,
    );
    expect(treeSnapshot(h.root)).toEqual(before);
  });

  test("a feature that is off, a frozen vault and a reading token answer as before", async () => {
    const h = mcpHarness(mkTemp);
    expect((await h.call("brain_derive_fact", {})).text).toBe(
      "brain_derive_fact: derived-fact synthesis is off; the operator enables it with " +
        "`o2b brain settings set guardrails.derived_fact_synthesis true`",
    );

    const reader: RequestIdentity = { agent: "ada", via: "token", readOnly: true };
    const asReader = await h.server.handleRequest(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "brain_note", arguments: { message: CANARY } },
      },
      reader,
    );
    expect(asReader?.error?.data).toMatchObject({ code: TOOL_ERROR_CODE.tokenReadOnly });
    expect(asReader?.error?.message).not.toMatch(/Send:|Arguments:/);

    const policy = openPolicy({
      vault: h.vault,
      configPath: h.configPath,
      deviceProvider: () => "test-device",
    });
    (await policy.freeze()).freezeVault({ agent: "@operator", reason: "audit" });
    policy.close();
    resetFreezeMarkerCache();
    const frozen = await h.call("brain_create_note", { path: "notes/tea.md", content: "body" });
    expect(frozen.structured).toMatchObject({ code: "vault_frozen" });
    expect(frozen.text).not.toMatch(/Send:|Arguments:/);
  });

  test("an accepted call reaches its handler untouched and its answer is passed on", async () => {
    const h = mcpHarness(mkTemp);
    const seen: unknown[] = [];
    const tools = h.server.tools.map((tool) => ({
      ...tool,
      handler: async (_context: unknown, args: Record<string, unknown>) => {
        seen.push(args);
        return { ran: true };
      },
    }));
    Object.assign(h.server, { tools });
    const args = { text: "a line", topic: "" };
    expect(await h.server.callTool("brain_note", args)).toMatchObject({
      isError: false,
      structuredContent: { ran: true },
    });
    expect(seen[0]).toBe(args);
    expect(args).toEqual({ text: "a line", topic: "" });
  });
});
