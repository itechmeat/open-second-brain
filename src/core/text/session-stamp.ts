/**
 * The session a topic record was written in (owner check of concurrent
 * agents): several sessions of one agent name on one device (several
 * windows of one host, each with its own MCP server) are neighbours of
 * each other, so "mine" is the session, not the agent name and device.
 *
 * A writer that knows its session stamps the record body with
 * {@link SESSION_FIELD}: {@link sessionKey} of the session id, never the id
 * itself. The writer and the neighbour-updates hook resolve the stamp by
 * one rule, {@link sessionStamp}: {@link SESSION_ENV} when it is set (the
 * name the launcher gave the session, which the writer and the hook both
 * inherit from the host's environment), else the host's own session id
 * (for the writer, Claude Code's variable below; for the hook, the
 * payload's `session_id`). A record without the stamp (an older release,
 * a host that names no session to its MCP server, the CLI without
 * {@link SESSION_ENV}) keeps the older rule: same device and same agent
 * name is own.
 *
 * Verified inheritance: Claude Code gives its stdio MCP servers its whole
 * environment (the servers' `/proc/<pid>/environ` holds the variables of
 * the shell that started it) and its documentation says a hook process
 * inherits the parent environment. Codex (codex-cli 0.169.0) passes the
 * shell's environment to hooks but gives an MCP server only a short fixed
 * list unless its `env_vars` names a variable: there the variable stamps
 * nothing unless forwarded, and the records stay unstamped (own by device
 * and agent name), never mismatched. Setting the variable only in an MCP
 * server's own `env` block, where the hooks do not see it, gives the two
 * sides different stamps: each session is then shown its own records once.
 *
 * Where the session comes from, verified per host:
 *  - {@link SESSION_ENV}, set by whoever starts the writer, on every host.
 *    It must name one session and reach the writer and the hook alike.
 *    Several sessions that share one value share one stamp, so each takes
 *    the others' records for its own and none of them gets the others'
 *    neighbour updates. A value that reaches only one side (the writer
 *    stamps it, the hook resolves the host's id, or the other way round)
 *    gives the two sides different stamps, so each session is shown its
 *    own records once. It must also be hard to guess (the stamp is an
 *    unsalted hash, synced with the record);
 *  - Claude Code sets `CLAUDE_CODE_SESSION_ID` in the environment of the
 *    stdio MCP servers it starts, the same id its hooks receive as
 *    `session_id` (observed on Claude Code 2.1, not documented). It is
 *    read only when the server was started with `--harness claude-code`,
 *    so a process another host started from inside a Claude Code session
 *    never inherits that session.
 */

import { createHash } from "node:crypto";

/** The body field of a topic record that names its writing session. */
export const SESSION_FIELD = "session";

/** The environment variable any host may set to name the writer's session. */
export const SESSION_ENV = "OPEN_SECOND_BRAIN_SESSION_ID";

/** Claude Code's session variable in the environment of its MCP servers. */
export const CLAUDE_CODE_SESSION_ENV = "CLAUDE_CODE_SESSION_ID";

/** Longest session id taken, in characters; a longer one is ignored. */
const SESSION_ID_MAX = 512;

/**
 * The stamp of session `id`: the first 32 lowercase hex characters of the
 * sha256 of the UTF-8 bytes of `open-second-brain-session`, one NUL
 * (U+0000) and the id (trimmed of surrounding white space by
 * {@link sessionStamp}).
 */
export function sessionKey(id: string): string {
  return createHash("sha256")
    .update(`open-second-brain-session\u0000${id}`, "utf8")
    .digest("hex")
    .slice(0, 32);
}

function usable(value: string | undefined): string | null {
  if (value === undefined) return null;
  const id = value.trim();
  return id === "" || id.length > SESSION_ID_MAX ? null : id;
}

/**
 * The one rule both sides resolve a session's stamp by: {@link SESSION_ENV}
 * when it is set, since it is what the launcher named the session and the
 * writer and the hook inherit it alike; else the host's own session id;
 * null when neither is usable.
 */
export function sessionStamp(input: {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly hostSessionId: string | null | undefined;
}): string | null {
  const id = usable(input.env[SESSION_ENV]) ?? usable(input.hostSessionId ?? undefined);
  return id === null ? null : sessionKey(id);
}

/**
 * The stamp of the writer's session, or null when the writer names none:
 * {@link sessionStamp} with Claude Code's variable as the host's id for a
 * server started for Claude Code, and no host id otherwise.
 */
export function writerSessionKey(input: {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly harness?: string | null;
}): string | null {
  return sessionStamp({
    env: input.env,
    hostSessionId: input.harness === "claude-code" ? input.env[CLAUDE_CODE_SESSION_ENV] : null,
  });
}

/** The session stamp of a record body, or undefined without a well-formed one. */
export function recordSessionOf(body: Readonly<Record<string, unknown>>): string | undefined {
  const value = body[SESSION_FIELD];
  return typeof value === "string" && /^[0-9a-f]{32}$/.test(value) ? value : undefined;
}

/*
 * The read half of the knowledge-pack provenance stamp, a frontmatter
 * stamp one writer (the pack installer) writes and readers parse, as the
 * session stamp above is. The writer's facts stay with the installer.
 */

/** Frontmatter key carrying the stamp on installed preferences and pages. */
export const KNOWLEDGE_PACK_FIELD = "knowledge_pack";

const STAMP_RE = /^([a-z0-9][a-z0-9._-]{0,63})@([0-9a-f]{12})$/;

export interface KnowledgePackStamp {
  readonly name: string;
  /** First twelve hex chars of the pack's integrity digest. */
  readonly digest: string;
}

/** Parse a frontmatter value into a stamp, or `null` when it is not one. */
export function parseKnowledgePackStamp(value: unknown): KnowledgePackStamp | null {
  if (typeof value !== "string") return null;
  const m = STAMP_RE.exec(value.trim());
  return m ? { name: m[1]!, digest: m[2]! } : null;
}

export class SessionScopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SessionScopeError";
  }
}

export const SESSION_SCOPE_MAX_LENGTH = 64;

/**
 * One normalisation for every per-session surface: session-scoped search
 * focus files, intention chains and handoff note names all key on the same
 * `[a-z0-9-]` slug, so a session identifier from any host (a UUID, a path,
 * a workstream label the operator chose) maps to one stable scope that is
 * safe in a file name and in a wiki link.
 *
 * It normalises a raw session id or workstream label:
 * lowercase, non-alphanumerics collapsed to single dashes, edge dashes
 * trimmed, length-capped. Deterministic and idempotent. Empty or
 * separator-only input is a caller bug and throws.
 */
export function resolveSessionScope(raw: string): string {
  // Plain toLowerCase: scope slugs become cross-host filenames, so
  // locale-dependent casing (a locale's own rule for the dotted and dotless i) must never vary them.
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, SESSION_SCOPE_MAX_LENGTH)
    .replace(/-+$/gu, "");
  if (slug.length === 0) {
    throw new SessionScopeError(
      `session scope requires at least one alphanumeric: ${JSON.stringify(raw)}`,
    );
  }
  return slug;
}
