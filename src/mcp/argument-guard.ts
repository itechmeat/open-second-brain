/**
 * Unknown-argument gate (evidence-at-the-boundary, task C3).
 *
 * All 108 advertised tools declare `additionalProperties: false` and the
 * server enforced it on none. `tools/call` checked that the name was a
 * string and the arguments were a non-array object, then handed the raw
 * record to the handler, which read the keys it knew about and ignored
 * the rest. So `{"quiery": "x"}` on `brain_search` came back as a normal
 * success envelope computed entirely from defaults, and the single place
 * the unknown key was observed was a telemetry field (`argKeys`) that the
 * caller never sees. A silently ignored argument is the worst kind of
 * fallback: it produces an answer to a question nobody asked.
 *
 * This module is the request-path half of the pair. Its test-time twin,
 * `./registry-guard.ts`, is what makes the read below safe: the closure
 * flag is READ from each schema rather than assumed, and the completeness
 * audit is what guarantees the read never lands on an open one.
 *
 * The suggestion is pure string distance over the schema's own property
 * names (`core/text/nearest-name.ts`) - never a curated synonym table,
 * which would encode one language's habits and go stale on the first
 * rename.
 *
 * RECORDED LIMIT: top-level closure only. Fifteen nested object nodes in
 * the live table declare `additionalProperties: false` of their own -
 * `usage` on `brain_generation_reports`, the `operations` entries, the
 * `entities` and `relations` entries - and this gate does not enforce
 * them. That is a stated boundary, not a fallback pretending to work: a
 * nested unknown key still reaches the handler unremarked, exactly as it
 * did before. Widening the gate means walking the argument tree against
 * the schema tree, which is a validator, and this is not one.
 *
 * A refusal also shows the way: after its own sentence stands a call the
 * tool would accept, or the names it declares when no call can be shown.
 * The call is built from the schema and the argument NAMES of the refused
 * one, so no value of the caller is repeated. It promises what the schema
 * declares; what one operation of a tool demands beyond that, the tool says
 * itself.
 */

import { nearestName } from "../core/text/index.ts";
import { MCPError } from "./protocol.ts";
import { INVALID_PARAMS } from "../core/serving/index.ts";
import type { ToolDefinition } from "./tool-contract.ts";
import { TOOL_ERROR_CODE, type ToolErrorCode } from "./tool-error-codes.ts";
import type { RulesSubjectsGroup } from "../core/rules/index.ts";

/** The refusal of a rule's subject, whose code the registry does not list. */
type SubjectRefusal = InstanceType<RulesSubjectsGroup["RuleSubjectRefusedError"]>;

/** One argument the caller sent that the tool never declared. */
export interface UnknownArgument {
  readonly name: string;
  /** The declared name it is closest to, when one is close enough. */
  readonly suggestion?: string;
}

/** The structured payload attached to the refusal, for machine callers. */
export interface UnknownArgumentData {
  readonly tool: string;
  readonly unknown_arguments: ReadonlyArray<UnknownArgument>;
  /** Every argument the tool does declare, sorted, so the fix is in hand. */
  readonly declared_arguments: ReadonlyArray<string>;
  /** The boundary error code, last, after the members it summarises. */
  readonly code: typeof TOOL_ERROR_CODE.unknownArgument;
}

/** What the caller is told when no declared name is near enough to name. */
const NO_CLOSE_MATCH = "no close match";

/**
 * The names one schema declares, or undefined when the schema does not
 * close itself over them.
 *
 * Own keys only: `name in properties` walks the prototype chain, so an
 * argument called `constructor` or `toString` would be treated as
 * declared by a schema that declares nothing of the sort.
 */
function declaredArgumentNames(schema: unknown): ReadonlyArray<string> | undefined {
  if (schema === null || typeof schema !== "object" || Array.isArray(schema)) return undefined;
  const node = schema as Record<string, unknown>;
  // The closure is read, never assumed. An open schema accepts extra
  // arguments by its own declaration, and refusing them would break a
  // contract this server publishes.
  if (node["additionalProperties"] !== false) return undefined;
  const properties = node["properties"];
  if (properties === null || typeof properties !== "object" || Array.isArray(properties)) {
    return undefined;
  }
  return Object.keys(properties);
}

/**
 * Every argument the caller sent that `schema` does not declare, in the
 * caller's own key order, each with a suggestion where the distance
 * supports one. Empty for a schema that is not closed at the top level.
 */
export function findUnknownArguments(
  schema: unknown,
  args: Record<string, unknown>,
): ReadonlyArray<UnknownArgument> {
  const declared = declaredArgumentNames(schema);
  if (declared === undefined) return Object.freeze([]);
  const known = new Set(declared);
  const unknown: UnknownArgument[] = [];
  for (const name of Object.keys(args)) {
    if (known.has(name)) continue;
    const suggestion = nearestName(name, declared);
    unknown.push(Object.freeze(suggestion === undefined ? { name } : { name, suggestion }));
  }
  return Object.freeze(unknown);
}

type SchemaNode = Readonly<Record<string, unknown>>;

function isNode(value: unknown): value is SchemaNode {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The members a schema declares, by name, whether or not it is closed. */
function membersOf(schema: unknown): SchemaNode {
  const properties = isNode(schema) ? schema["properties"] : undefined;
  return isNode(properties) ? properties : {};
}

/** The names a schema's `required` lists. */
function requiredBy(schema: unknown): ReadonlyArray<string> {
  const required = isNode(schema) ? schema["required"] : undefined;
  return Array.isArray(required) ? required : [];
}

/**
 * The declared arguments a call holding `names` needs or keeps, in the
 * order of the schema: its own, the required ones, and those another one
 * requires beside itself (`dependentRequired`).
 */
function argumentsToSend(tool: ToolDefinition, names: Iterable<string>): string[] {
  const schema = tool.inputSchema;
  const dependent = new Map(
    Object.entries((schema?.["dependentRequired"] ?? {}) as Record<string, ReadonlyArray<string>>),
  );
  const wanted = new Set([...requiredBy(schema), ...names]);
  // A set visits what is added to it on the way, so a chain is followed.
  for (const name of wanted) for (const other of dependent.get(name) ?? []) wanted.add(other);
  return Object.keys(membersOf(schema)).filter((name) => wanted.has(name));
}

/**
 * A stand-in for a value of `schema`. A text and a flag are marks to fill
 * in: a flag shown as `true` would turn the preview somebody asked for into
 * the deletion itself. A list, an object and a number are values the schema
 * accepts as they are, down to the members a nested object requires.
 */
function placeholder(schema: unknown): unknown {
  const node = isNode(schema) ? schema : {};
  const listed = node["enum"];
  if (Array.isArray(listed)) return listed.filter((value) => typeof value === "string").join("|");
  const declared = node["type"];
  switch (Array.isArray(declared) ? declared[0] : declared) {
    case "integer":
    case "number":
      return Math.max(1, Number(node["minimum"] ?? 1));
    case "boolean":
      return "<true|false>";
    case "array":
      return [placeholder(node["items"])];
    case "object": {
      const members = membersOf(node);
      return Object.fromEntries(requiredBy(node).map((name) => [name, placeholder(members[name])]));
    }
    default:
      return "<string>";
  }
}

/**
 * The call to send instead of a refused one that held `names`, or the names
 * the tool declares when that call would be empty.
 */
function callGuidance(tool: ToolDefinition, names: Iterable<string>): string {
  const declared = membersOf(tool.inputSchema);
  const shown = argumentsToSend(tool, names);
  if (shown.length === 0) return `Arguments: ${Object.keys(declared).join(", ") || "none"}`;
  const call = Object.fromEntries(shown.map((name) => [name, placeholder(declared[name])]));
  return `Send: ${tool.name} ${JSON.stringify(call)}`;
}

/** Whether `value` is of the JSON Schema type `type`. */
function isOfType(type: unknown, value: unknown): boolean {
  switch (type) {
    case "null":
      return value === null;
    case "array":
      return Array.isArray(value);
    case "object":
      return isNode(value);
    case "integer":
      return Number.isInteger(value);
    default:
      return typeof value === type;
  }
}

/** Whether a sent value misses the declared type or the declared list. */
function isMistyped(schema: unknown, value: unknown): boolean {
  if (!isNode(schema)) return false;
  const { type, enum: listed } = schema;
  if (Array.isArray(listed) && !listed.includes(value)) return true;
  const types = Array.isArray(type) ? type : [type];
  return type !== undefined && !types.some((one) => isOfType(one, value));
}

/**
 * The arguments of a refused call that break the top level of the schema:
 * a needed one that is missing or blank, and a sent one of a wrong type or
 * outside its list.
 */
function faultyArguments(
  tool: ToolDefinition,
  args: Record<string, unknown>,
  sent: ReadonlyArray<string>,
): string[] {
  const declared = membersOf(tool.inputSchema);
  const required = requiredBy(tool.inputSchema);
  return argumentsToSend(tool, sent).filter((name) => {
    if (!sent.includes(name)) return true;
    const value = args[name];
    if (typeof value === "string" && value.trim() === "" && required.includes(name)) return true;
    return isMistyped(declared[name], value);
  });
}

/**
 * The codes a handler gives a refusal of an argument that is missing or
 * wrong. Any other code states another reason (a frozen vault, a running
 * migration, an argument of another action), and such a refusal is left as
 * it is.
 */
const ARGUMENT_FAULT_CODES: ReadonlySet<unknown> = new Set<
  ToolErrorCode | SubjectRefusal["code"] | undefined
>([
  undefined,
  TOOL_ERROR_CODE.unknownOperation,
  TOOL_ERROR_CODE.invalidStatus,
  TOOL_ERROR_CODE.sessionIdRequired,
  "INVALID_INPUT",
  "invalid_operation",
  "invalid_action",
  "invalid_target",
  "invalid_subject",
]);

/**
 * The refusal of a handler with the call to send after its sentence, when
 * the call breaks the schema's top level and the refusal names an argument
 * that does. Anything else comes back as it is. Runs only after a refusal,
 * so an accepted call costs nothing and nothing new is refused.
 */
export function withCallGuidance(
  tool: ToolDefinition,
  args: Record<string, unknown>,
  exc: unknown,
): unknown {
  if (!(exc instanceof MCPError) || exc.code !== INVALID_PARAMS) return exc;
  const { code } = (exc.data ?? {}) as { readonly code?: unknown };
  if (!ARGUMENT_FAULT_CODES.has(code)) return exc;
  const words = new Set(exc.message.split(/[^\p{L}\p{N}_]+/u));
  const sent = Object.keys(args).filter((name) => args[name] !== undefined);
  if (!faultyArguments(tool, args, sent).some((name) => words.has(name))) return exc;
  const end = /\p{Sentence_Terminal}$/u.test(exc.message) ? "" : ".";
  return new MCPError(exc.code, `${exc.message}${end} ${callGuidance(tool, sent)}`, exc.data);
}

/** `'quiery' (did you mean 'query'?)` or the honest absence of one. */
function renderUnknown(entry: UnknownArgument): string {
  return entry.suggestion === undefined
    ? `'${entry.name}' (${NO_CLOSE_MATCH})`
    : `'${entry.name}' (did you mean '${entry.suggestion}'?)`;
}

/**
 * Refuse a call carrying arguments the tool never declared.
 *
 * Every undeclared argument is named in one message - reporting only the
 * first would send the caller round the loop once per typo - and the same
 * list rides along as structured `data`, which `MCPError` carries and the
 * JSON-RPC error response already forwards.
 */
export function assertKnownArguments(tool: ToolDefinition, args: Record<string, unknown>): void {
  const unknown = findUnknownArguments(tool.inputSchema, args);
  if (unknown.length === 0) return;
  const declared = declaredArgumentNames(tool.inputSchema) ?? [];
  const noun = unknown.length === 1 ? "unknown argument" : "unknown arguments";
  const message =
    `${tool.name}: ${noun} ${unknown.map(renderUnknown).join(", ")}. ` +
    callGuidance(tool, [
      ...Object.keys(args),
      ...unknown.flatMap(({ suggestion }) => suggestion ?? []),
    ]);
  const data: UnknownArgumentData = Object.freeze({
    tool: tool.name,
    unknown_arguments: unknown,
    declared_arguments: Object.freeze(declared.toSorted()),
    code: TOOL_ERROR_CODE.unknownArgument,
  });
  throw new MCPError(INVALID_PARAMS, message, data);
}
