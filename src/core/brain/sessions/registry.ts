/**
 * Session-adapter registry. The single place that knows about every
 * concrete session adapter.
 *
 * Same shape as the memory-backend registry
 * (`src/core/brain/agent-backend/registry.ts`), and for the same reason its
 * protocol states: "adding a runtime means adding ONE module that satisfies
 * this interface and registering it - no changes to the import core, CLI, or
 * MCP surfaces" (`src/core/brain/agent-backend/types.ts:9-11`). A frozen
 * id-keyed map, lookup by id, and an unknown id that fails loudly with the
 * registered set rather than falling back to a wrong parser.
 *
 * Adding a runtime is therefore:
 *
 *   1. Drop `sessions/<new>.ts` with a `SessionAdapter` export.
 *   2. Append it to {@link BUILTIN_SESSION_ADAPTERS}, and its id to
 *      `SESSION_ADAPTER_ID` so `--format` accepts it.
 *
 * Every lookup takes an optional registry, so a caller can resolve against
 * its own adapter set ({@link createSessionAdapterRegistry}) without the
 * built-in map knowing that set exists.
 */

import { claudeAdapter } from "./claude.ts";
import { codexAdapter } from "./codex.ts";
import { grokAdapter } from "./grok.ts";
import { hermesAdapter } from "./hermes.ts";
import { opencodeAdapter } from "./opencode.ts";
import { isSessionAdapterId } from "../../paths/index.ts";
import type { SessionAdapter } from "./types.ts";

/** An id-keyed adapter set. Insertion order is autodetect probe order. */
export type SessionAdapterRegistry = ReadonlyMap<string, SessionAdapter>;

const BUILTIN_SESSION_ADAPTERS: ReadonlyArray<SessionAdapter> = Object.freeze([
  claudeAdapter,
  codexAdapter,
  hermesAdapter,
  opencodeAdapter,
  grokAdapter,
]);

/**
 * Build a registry from an adapter list, preserving order. A repeated id is
 * refused: silently keeping one of two adapters claiming the same id would
 * decide which runtime's transcripts get parsed by insertion order alone.
 */
export function createSessionAdapterRegistry(
  adapters: ReadonlyArray<SessionAdapter>,
): SessionAdapterRegistry {
  const registry = new Map<string, SessionAdapter>();
  for (const adapter of adapters) {
    if (registry.has(adapter.id)) {
      throw new Error(`duplicate SessionAdapter id '${adapter.id}' in registry`);
    }
    registry.set(adapter.id, adapter);
  }
  return registry;
}

/** The adapters that ship in this tree, keyed by id. */
export const SESSION_ADAPTER_REGISTRY: SessionAdapterRegistry =
  createSessionAdapterRegistry(BUILTIN_SESSION_ADAPTERS);

/** Registered adapters in registration order. */
export function listSessionAdapters(
  registry: SessionAdapterRegistry = SESSION_ADAPTER_REGISTRY,
): ReadonlyArray<SessionAdapter> {
  return Object.freeze([...registry.values()]);
}

/**
 * Every shipped adapter, in registry order. Retained as the flat view the
 * cross-table tests and the CLI help enumerate.
 */
export const SESSION_ADAPTERS: ReadonlyArray<SessionAdapter> = listSessionAdapters();

export function sessionAdapterFormatChoices(
  registry: SessionAdapterRegistry = SESSION_ADAPTER_REGISTRY,
): string {
  return ["auto", ...registry.keys()].join("|");
}

/**
 * Probe each adapter's `detect()` in registry order, return the first
 * match. Adapters identify on structural fields rather than fuzzy
 * heuristics, so two adapters matching the same line would be a
 * design bug — `tests/core/brain.sessions.registry.test.ts` locks
 * the cross-table.
 */
export function detectAdapter(
  firstLine: string,
  registry: SessionAdapterRegistry = SESSION_ADAPTER_REGISTRY,
): SessionAdapter | null {
  for (const adapter of registry.values()) {
    if (adapter.detect(firstLine)) return adapter;
  }
  return null;
}

/**
 * Decide the adapter from the head's lines. The first line keeps its
 * priority: the adapter whose existing first-line rule accepts it wins, so
 * a Codex, Grok, Hermes or opencode log is decided exactly as before. Only
 * when no adapter accepts the first line is the head scanned for one line
 * the Claude rule accepts - current Claude Code writes metadata lines
 * (`session-owner`, `custom-title`, `tools-used`, `last-prompt`, `mode`,
 * `summary`) above the first message line, and the Claude rule accepts
 * `queue-operation` lines and lines holding `parentUuid`, `sessionId` and
 * `entrypoint`, so the scan answers Claude for those logs. The scan uses
 * only the registry it was given: a registry without the Claude adapter
 * answers no adapter for such a head, never a Claude entry the caller
 * excluded. The adapters
 * stay disjoint: a first line another adapter accepts is never
 * second-guessed.
 */
export function detectAdapterFromHead(
  lines: ReadonlyArray<string>,
  registry: SessionAdapterRegistry = SESSION_ADAPTER_REGISTRY,
): SessionAdapter | null {
  const first = lines[0] ?? "";
  for (const adapter of registry.values()) {
    if (adapter.detect(first)) return adapter;
  }
  const claude = registry.get("claude");
  if (claude === undefined) return null;
  for (const line of lines) {
    if (claude.detect(line)) return claude;
  }
  return null;
}

/** Adapter by id; throws with the registered list on an unknown id. */
export function getAdapter(
  id: string,
  registry: SessionAdapterRegistry = SESSION_ADAPTER_REGISTRY,
): SessionAdapter {
  const adapter = registry.get(id);
  if (adapter === undefined) {
    throw new Error(
      `no SessionAdapter registered with id '${id}' - registered: ${[...registry.keys()].join(", ")}`,
    );
  }
  return adapter;
}

/** What the head of a session log says of its session; a value it does not name is `null`. */
export interface RecordedSession {
  readonly session: string | null;
  readonly cwd: string | null;
}

/**
 * The session id and the working directory the head of a log names, by the
 * format of its adapter. The log of a subagent names its parent's session
 * and is not that session's, so it answers no id.
 */
export function recordedSession(adapterId: string, lines: ReadonlyArray<string>): RecordedSession {
  const rows = lines.flatMap((line) => {
    try {
      const row: unknown = JSON.parse(line);
      return isRow(row) ? [row] : [];
    } catch {
      return [];
    }
  });
  const text = (value: unknown): string | null =>
    typeof value === "string" && value.trim() !== "" ? value.trim() : null;
  const first = (read: (row: Readonly<Record<string, unknown>>) => unknown): string | null =>
    rows.map((row) => text(read(row))).find((value) => value !== null) ?? null;
  const inner = (row: Readonly<Record<string, unknown>>, key: string) => {
    const value = row[key];
    return isRow(value) ? value : {};
  };
  if (adapterId === "codex") {
    const meta = (row: Readonly<Record<string, unknown>>) =>
      row["type"] === "session_meta" ? inner(row, "payload") : {};
    return { session: first((row) => meta(row)["id"]), cwd: first((row) => meta(row)["cwd"]) };
  }
  if (adapterId === "grok") {
    return { session: first((row) => inner(row, "params")["sessionId"]), cwd: null };
  }
  const cwd = first((row) => row[adapterId === "opencode" ? "directory" : "cwd"]);
  if (rows.some((row) => row["isSidechain"] === true)) return { session: null, cwd };
  return { session: first((row) => row["sessionId"] ?? row["session_id"]), cwd };
}

function isRow(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
