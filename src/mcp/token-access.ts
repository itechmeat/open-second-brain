/**
 * What a token that may only read may call, and what a server started to
 * read only answers to anyone.
 *
 * A tool registered as `read` runs, unless {@link READ_CALLS} names an
 * argument of it that asks for a record and the call carries it. A tool
 * registered as anything else writes in at least one of its forms
 * (`tool-contract.ts` classifies a tool by its strongest form), so such a
 * call runs only when the table declares this very call a read: the tool
 * as a whole, or one value of the argument that selects its operation, and
 * only when the call carries no argument the entry names as writing.
 * Everything else is refused: a tool or an operation the table does not
 * know, a selecting argument that is missing or is no string, a writing
 * tool added later.
 *
 * What runs changes no page, no record of the brain store and no
 * configuration; a handler that keeps a record by itself keeps none when
 * `readerRequestRuns()` holds. `tests/mcp/token-access-reads.test.ts`,
 * `tests/mcp/token-access-read-tools.test.ts` and
 * `tests/mcp/read-only-server.test.ts` run every declared call and every
 * tool registered as `read` against a real brain and compare the bytes. An
 * operation that may write in some configuration is left out, and so are the
 * tools a read token never reaches at all: the one that uses stored secrets
 * and the one that changes which vault is served.
 *
 * The server loads this module on the first request that may only read, so
 * a server that never gets one never does. It loads no other file: the server
 * turns a refusal into the error of the protocol.
 */

import type { ToolCapabilityReport, ToolDefinition } from "./tool-contract.ts";

/**
 * One declared tool: every call of it reads, or the calls that select a
 * declared operation. A tool registered as `read` has an entry only for the
 * arguments it names as writing.
 */
export type ReadCallEntry = {
  /** Arguments that make a call write; a call that carries one is refused, whatever its value. */
  readonly writing?: ReadonlyArray<string>;
} & (
  | { readonly whole: true }
  | {
      /** The argument that selects the operation. */
      readonly by: string;
      /** Its values that read. */
      readonly reads: ReadonlyArray<string>;
      /** The operation the handler runs when the argument is missing. */
      readonly whenMissing?: string;
    }
);

/** Every call of a writing tool that reads, and the arguments that make a reading tool write. */
export const READ_CALLS: Readonly<Record<string, ReadCallEntry>> = Object.freeze({
  brain_analytics: {
    by: "view",
    reads: ["timeline", "belief_evolution", "concept_synthesis", "dedup"],
  },
  brain_bridges: { by: "operation", reads: ["list"] },
  brain_brief: { by: "view", reads: ["monthly", "today"] },
  brain_claims: {
    by: "operation",
    reads: ["current", "at", "history", "replaced", "contests"],
    whenMissing: "current",
  },
  brain_clusters: { by: "operation", reads: ["list"] },
  // Renders the digest in memory for such a request (`context-active-tools.ts`).
  brain_context: { whole: true },
  brain_context_pack: { whole: true, writing: ["receipt", "telemetry"] },
  brain_context_pack_outcome: { by: "operation", reads: ["list", "summary"] },
  brain_dead_ends: { by: "operation", reads: ["list"] },
  brain_decision: {
    by: "action",
    reads: ["show", "list", "compare", "similar", "history", "recall", "list_open", "show_open"],
  },
  brain_deep_synthesis: { whole: true, writing: ["triggers"] },
  brain_generation_reports: { by: "action", reads: ["list", "summary"] },
  brain_hygiene: { by: "mode", reads: ["archive_get"] },
  brain_idea_discovery: { whole: true, writing: ["triggers"] },
  brain_intention: { by: "operation", reads: ["show", "list"] },
  brain_labels: { by: "operation", reads: ["show"] },
  brain_lifecycle: { by: "action", reads: ["tip", "curator"] },
  brain_maintenance: { by: "operation", reads: ["status"] },
  brain_obligation: { by: "operation", reads: ["list", "show"] },
  brain_pinned_context: {
    by: "operation",
    reads: ["read"],
    whenMissing: "read",
    writing: ["operations"],
  },
  brain_pledge: { by: "operation", reads: ["list", "show"] },
  brain_pre_compress_pack: { whole: true, writing: ["receipt", "telemetry"] },
  brain_procedural_graph: { by: "operation", reads: ["show", "hints"] },
  brain_procedural_memory: { by: "operation", reads: ["list"] },
  brain_pulse: { by: "op", reads: ["read"] },
  brain_query: { whole: true, writing: ["telemetry"] },
  brain_receipts: { by: "mode", reads: ["scan"], whenMissing: "scan" },
  brain_recurrence: { by: "operation", reads: ["list", "show"] },
  brain_rules: { by: "action", reads: ["unclassified"] },
  brain_scaffold_stub: { by: "action", reads: ["list"] },
  // Records no use of a result for such a request (`search-tools.ts`).
  brain_search: { whole: true, writing: ["reinforce"] },
  brain_session_summary: { by: "operation", reads: ["get", "list"] },
  brain_settings: { by: "action", reads: ["get", "list"] },
  brain_skill_proposals: {
    by: "operation",
    reads: ["list", "evidence", "usage", "page_candidates"],
  },
  brain_tension: { by: "action", reads: ["list", "show"] },
  brain_tiers: { by: "operation", reads: ["check"] },
  brain_token_impact: { by: "operation", reads: ["list", "summary"] },
  brain_topic: { by: "action", reads: ["list", "show", "review"] },
  brain_trigger: { by: "operation", reads: ["list", "history"] },
  brain_truth: {
    by: "operation",
    reads: ["slots", "conflicts", "aggregate", "collisions", "events"],
  },
  brain_tune: { by: "operation", reads: ["status"] },
  brain_write_session: { by: "op", reads: ["status", "list"] },
});

/** Whether a call reads, and for a refused one the operation to name. */
export type CallAccess =
  | { readonly reads: true }
  | { readonly reads: false; readonly operation: string | null };

const READS: CallAccess = Object.freeze({ reads: true });

/** The arguments that select an operation in the tools the table does not hold. */
const SELECTING_ARGUMENTS = Object.freeze(["operation", "action", "op", "mode", "view"]);

/** An operation as a refusal may repeat it: a short plain word, never other text of the caller. */
const OPERATION_WORD = /^[a-z][a-z0-9_-]{0,63}$/u;

const holds = (args: Readonly<Record<string, unknown>>, name: string): boolean =>
  Object.hasOwn(args, name) && args[name] !== undefined;

/** `name=value` of the first of `names` the call holds as a plain word, or `null`. */
function namedOperation(
  args: Readonly<Record<string, unknown>>,
  names: ReadonlyArray<string>,
): string | null {
  for (const name of names) {
    const value = holds(args, name) ? args[name] : undefined;
    if (typeof value === "string" && OPERATION_WORD.test(value)) return `${name}=${value}`;
  }
  return null;
}

/** Whether the call of `tool` with `args` reads. Pure: it looks at nothing but its arguments. */
export function callAccess(
  tool: Pick<ToolDefinition, "name" | "kind">,
  args: Readonly<Record<string, unknown>>,
): CallAccess {
  const entry = Object.hasOwn(READ_CALLS, tool.name) ? READ_CALLS[tool.name] : undefined;
  if (entry === undefined) {
    if (tool.kind === "read") return READS;
    return { reads: false, operation: namedOperation(args, SELECTING_ARGUMENTS) };
  }
  const writing = entry.writing?.find((name) => holds(args, name));
  if (writing !== undefined) return { reads: false, operation: writing };
  if ("whole" in entry) return READS;
  const selected = holds(args, entry.by) ? args[entry.by] : entry.whenMissing;
  if (typeof selected === "string" && entry.reads.includes(selected)) return READS;
  return { reads: false, operation: namedOperation(args, [entry.by]) };
}

/** Why a caller may only read, as its refusals word it, and the code they carry. */
export interface ReadOnlyCause<Code extends string> {
  readonly code: Code;
  readonly reason: string;
}

/** The reason of a token that may only read, whichever server it reaches. */
export const TOKEN_READS_ONLY = "the token presented may only read";
/** The reason of a server started to read only, whoever asks. */
export const SERVER_READS_ONLY = "this server was started to read only";

/** What the refusal of a call says and carries. */
export interface TokenRefusal<Code extends string> {
  readonly message: string;
  readonly data: { readonly code: Code; readonly tool: string; readonly operation?: string };
}

/** The refusal of a call that is no read, naming the tool and the operation, or `null`. */
export function tokenRefusal<Code extends string>(
  tool: Pick<ToolDefinition, "name" | "kind">,
  args: Readonly<Record<string, unknown>>,
  cause: ReadOnlyCause<Code>,
): TokenRefusal<Code> | null {
  const access = callAccess(tool, args);
  if (access.reads) return null;
  const { operation } = access;
  const call = operation === null ? tool.name : `${tool.name} ${operation}`;
  return {
    message: `${call}: refused, ${cause.reason} and this call may write`,
    data: {
      code: cause.code,
      tool: tool.name,
      ...(operation === null ? {} : { operation }),
    },
  };
}

/** Whether any call of `tool` reads. */
const hasReadingForm = (tool: Pick<ToolDefinition, "name" | "kind">): boolean =>
  tool.kind === "read" || Object.hasOwn(READ_CALLS, tool.name);

/** The tools of a server and its report of them. */
export interface ServedSurface {
  readonly tools: ReadonlyArray<ToolDefinition>;
  readonly report: ToolCapabilityReport;
}

/**
 * `surface` as a server started to read only offers it: the tools with at
 * least one reading form, the others withheld in the report with the reason
 * and without a way to them, which would write.
 */
export function readingSurface(surface: ServedSurface): ServedSurface {
  const { withheld_remedy: _way, ...report } = surface.report;
  const tools = surface.tools.filter(hasReadingForm);
  const kept = new Set(tools.map((tool) => tool.name));
  const advertised = tools.filter((tool) => tool.hidden !== true).length;
  const { host_ceiling: ceiling } = report;
  const available = report.available.filter((entry) => kept.has(entry.name));
  return {
    tools,
    report: {
      ...report,
      available_tool_count: available.length,
      advertised_tool_count: advertised,
      host_ceiling:
        ceiling.max_tools === null
          ? ceiling
          : { ...ceiling, within_ceiling: advertised <= ceiling.max_tools },
      available,
      withheld: [
        ...report.withheld,
        ...report.available
          .filter((entry) => !kept.has(entry.name))
          .map(({ name }) => ({ name, reason: SERVER_READS_ONLY })),
      ],
    },
  };
}

/** The sentence of the handshake for the holder of such a token; `code` is the one of the refusal. */
export const readTokenNote = (code: string): string =>
  `The token of this connection may only read: a call that writes is refused with ${code}, so do ` +
  "not retry it.";

/** The same sentence of a server started to read only, for whoever connects to it. */
export const readServerNote = (code: string): string =>
  `This server was started to read only: a call that writes is refused with ${code}, so do ` +
  "not retry it.";
