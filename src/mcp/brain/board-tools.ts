import { openMaintenance } from "../../core/maintenance/index.ts";
import { openTopics } from "../../core/topics/index.ts";
/**
 * `brain_board` (change task-board, WP7; design D9.1, D9.9, L2, L3, D27.5,
 * D27.6, D26 `BOARD_TOOLS`, `BOARD_LOCAL_REACH_ONLY`, `boardCallContext`):
 * the MCP twin of `o2b brain board`. Every action is served by
 * `runBoardAction`, the function behind the CLI verb as well.
 *
 *  - **Local reach only** (L3). After the action is named, a call below
 *    local reach is refused with `MCPError(INVALID_PARAMS,
 *    BOARD_LOCAL_REACH_ONLY)` before anything is read or written: no store,
 *    no git run, no board record. A loopback transport is local.
 *  - **Agent authority.** The tool has no authority property: every write
 *    is the agent's, on the `mcp` channel (D2).
 *  - **The workspace** (D27.5, D27.6). `workspace` names the directory the
 *    agent works in: an absolute path of an existing directory, one line,
 *    at most 4096 characters, else the call is refused
 *    `invalid-workspace`. The server remembers, per session id, only the
 *    directory a call of that session last named, for the life of its
 *    process; no resolution of a directory to a project is kept, so every
 *    call resolves it again. Without a workspace the server's start
 *    directory picks only the default level of a read and says so; a
 *    capture never gets its project from it.
 *  - **The answer.** The `BoardActionAnswer` with every camel-case key in
 *    snake case (`action_taken`, `project_via`); a refusal of the board is
 *    an answer with `refusal`, not an error.
 */

import { callerCwd, callerEnv, currentConnection } from "../../core/runtime/index.ts";
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute } from "node:path";

import {
  BOARD_ACTIONS,
  BOARD_SLICES,
  openBoard,
  type BoardAction,
  type BoardActionAnswer,
  type BoardActionRequest,
  type BoardCaptureProject,
  type BoardCurrentProject,
  type BoardProjectGroup,
  CLOSE_REASONS,
  COLUMN_DOING,
  COLUMN_TODO,
  COLUMN_WAITING,
  ORIGIN_KINDS,
  WAITING_ON,
} from "../../core/board/index.ts";
import { openPages } from "../../core/pages/index.ts";
import { resolveAgentName } from "../../core/config.ts";
import type { BoardStoreSource } from "../../core/board/index.ts";
import { TRANSPORT_REACH } from "../../core/paths/index.ts";
import { openInstall, type InstallBoardHostGroup } from "../../core/install/index.ts";
import { coerceStr, unknownOperationError } from "../coerce.ts";
import { MCP_PREVIEW_BUDGET } from "../preview-budget.ts";
import { MCPError } from "../protocol.ts";
import { INVALID_PARAMS } from "../../core/serving/index.ts";
import {
  contextReach,
  contextVault,
  type ServerContext,
  type ToolDefinition,
} from "../tool-contract.ts";
import { readableAtContextReach } from "./reach-readable.ts";

const TOOL = "brain_board";

/** The one refusal of every call below local reach (design D9.9, L3). */
export const BOARD_LOCAL_REACH_ONLY = "brain_board: the board is served at local reach only";
/** A `workspace` that is not an absolute path of an existing directory on one line. */
export const REFUSAL_INVALID_WORKSPACE = "invalid-workspace";

const WORKSPACE_MAX_CHARS = 4096;
/** How many sessions' directories one process remembers; the oldest is forgotten first. */
const SESSION_MEMORY_MAX = 1024;

/** The kinds a capture names (design D9.1): every origin but a candidate's and a manual card's. */
const CAPTURE_KINDS = ORIGIN_KINDS.filter((kind) => kind !== "candidate" && kind !== "manual");

/**
 * The directory a session last named as `workspace`, by connection and
 * session id, for this process. Keyed by the connection too: in the shared
 * MCP process one connection must not be served the folder another
 * connection's session named, whatever session id it passes.
 */
const sessionDirectories = new Map<string, string>();

/** The memory key of `session` for the connection of the call running now. */
function sessionKey(session: string): string {
  return `${currentConnection()?.id ?? ""}\0${session}`;
}

/** What `boardCallContext` gives a call: its workspace and the two projects (D26). */
export interface BoardCallContext {
  readonly workspace: string | null;
  readonly project: BoardCurrentProject | null;
  readonly captureProject: BoardCaptureProject | null;
}

/** A `workspace` the call named that is not a directory the server may resolve. */
export class BoardWorkspaceError extends Error {
  readonly code = REFUSAL_INVALID_WORKSPACE;
  constructor(reason: string) {
    super(`${TOOL}: workspace ${reason}`);
    this.name = "BoardWorkspaceError";
  }
}

function checkedWorkspace(value: string): string {
  if (value.length > WORKSPACE_MAX_CHARS) {
    throw new BoardWorkspaceError(`is longer than ${WORKSPACE_MAX_CHARS} characters`);
  }
  if (/[\r\n\u2028\u2029]/u.test(value)) throw new BoardWorkspaceError("must be one line");
  if (!isAbsolute(value)) throw new BoardWorkspaceError("must be an absolute path");
  let directory = false;
  try {
    directory = existsSync(value) && statSync(value).isDirectory();
  } catch {
    directory = false;
  }
  if (!directory) throw new BoardWorkspaceError("must name an existing directory");
  return value;
}

function remember(session: string, directory: string): void {
  sessionDirectories.delete(session);
  sessionDirectories.set(session, directory);
  while (sessionDirectories.size > SESSION_MEMORY_MAX) {
    const oldest = sessionDirectories.keys().next().value;
    if (oldest === undefined) break;
    sessionDirectories.delete(oldest);
  }
}

/** The home folder as the environment names it (HOME, USERPROFILE on Windows), for the resolver. */
export function boardHomeDir(): string {
  return callerEnv()[process.platform === "win32" ? "USERPROFILE" : "HOME"] || homedir();
}

/**
 * The verified directory of one local call, unresolved (design D27.5): the
 * call's `workspace`, else the directory its session named earlier in this
 * process, else `null`. A capture resolves it itself, right before it
 * writes (D29 I3). Called only after the reach test. Throws
 * `BoardWorkspaceError` for a `workspace` that is not an absolute path of
 * an existing directory on one line.
 */
export function boardCallWorkspace(request: {
  readonly workspace?: string;
  readonly session?: string;
}): string | null {
  const session = request.session?.trim() ?? "";
  if (request.workspace !== undefined && request.workspace !== "") {
    const workspace = checkedWorkspace(request.workspace);
    if (session !== "") remember(sessionKey(session), workspace);
    return workspace;
  }
  return session !== "" ? (sessionDirectories.get(sessionKey(session)) ?? null) : null;
}

/**
 * The workspace and the projects of one local call (design D26, D27.5,
 * D27.6): the call's `workspace`, else the directory its session named
 * earlier in this process, resolved again now. Called only after the
 * reach test. Throws `BoardWorkspaceError` for a `workspace` that is not
 * an absolute path of an existing directory on one line.
 */
export function boardCallContext(
  resolveBoardProject: BoardProjectGroup["resolveBoardProject"],
  ctx: ServerContext,
  request: { readonly workspace?: string; readonly session?: string },
  source: BoardStoreSource,
  boardHost: InstallBoardHostGroup["BOARD_HOST"],
): BoardCallContext {
  const workspace = boardCallWorkspace(request);
  const options = {
    reach: TRANSPORT_REACH.local,
    homeDir: boardHomeDir(),
    boardHost,
    source,
  };
  const vault = contextVault(ctx);
  if (workspace !== null) {
    const resolved = resolveBoardProject(workspace, vault, options);
    return {
      workspace,
      project: resolved === null ? null : { ...resolved, fromServerStart: false },
      captureProject: resolved,
    };
  }
  // The server's start directory picks a read's default level only (D27.6).
  const started = resolveBoardProject(callerCwd(), vault, options);
  return {
    workspace: null,
    project: started === null ? null : { ...started, fromServerStart: true },
    captureProject: null,
  };
}

function optString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    throw new MCPError(INVALID_PARAMS, `${TOOL}: '${key}' must be a string`);
  }
  return value;
}

/** The tool input as the request of `runBoardAction` (camel case, D9.1). */
function requestOf(args: Record<string, unknown>, action: BoardAction): BoardActionRequest {
  const names: ReadonlyArray<readonly [string, string]> = [
    ["id", "id"],
    ["into", "into"],
    ["board", "board"],
    ["slice", "slice"],
    ["view", "view"],
    ["layout", "layout"],
    ["surface", "surface"],
    ["format", "format"],
    ["project", "project"],
    ["workspace", "workspace"],
    ["session", "session"],
    ["column", "column"],
    ["reason", "reason"],
    ["relay", "relay"],
    ["evidence", "evidence"],
    ["until", "until"],
    ["condition", "condition"],
    ["waiting_for", "waitingFor"],
    ["waiting_on", "waitingOn"],
    ["title", "title"],
    ["due", "due"],
    ["topic", "topic"],
    ["parent", "parent"],
    ["progress", "progress"],
    ["remainder", "remainder"],
    ["agent", "agent"],
  ];
  const request: Record<string, unknown> = { action };
  for (const [from, to] of names) {
    const value = optString(args, from);
    if (value !== undefined) request[to] = value;
  }
  const fresh = args["new"];
  if (fresh !== undefined && fresh !== null) {
    if (typeof fresh !== "boolean") {
      throw new MCPError(INVALID_PARAMS, `${TOOL}: 'new' must be a boolean`);
    }
    request["new"] = fresh;
  }
  const items = args["items"];
  if (items !== undefined && items !== null) {
    if (!Array.isArray(items) || !items.every((i) => typeof i === "object" && i !== null)) {
      throw new MCPError(INVALID_PARAMS, `${TOOL}: 'items' must be a list of objects`);
    }
    request["items"] = items;
  }
  return request as unknown as BoardActionRequest;
}

const CAMEL_KEY = /^[a-z][a-z0-9]*(?:[A-Z][a-z0-9]*)+$/u;

/** `value` with every camel-case key in snake case; a key that is data (an id) stays. */
function snakeKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(snakeKeys);
  if (value === null || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    const name = CAMEL_KEY.test(key) ? key.replace(/[A-Z]/gu, (c) => `_${c.toLowerCase()}`) : key;
    out[name] = snakeKeys(inner);
  }
  return out;
}

/** The tool's answer: the `BoardActionAnswer` in snake case (see the module docblock). */
export function serializeBoardAnswer(answer: BoardActionAnswer): Record<string, unknown> {
  return snakeKeys(answer) as Record<string, unknown>;
}

/** The agent a record is written under: the token's agent, else the server's. */
function agentOf(ctx: ServerContext): string {
  if (ctx.requestIdentity?.via === "token") return ctx.requestIdentity.agent;
  return ctx.agentName ?? resolveAgentName(ctx.configPath ?? undefined);
}

async function toolBrainBoard(
  ctx: ServerContext,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const { boardStoreSource } = await openMaintenance().boardStore();
  const { BOARD_HOST } = await openInstall().boardHost();
  const { boardPages } = await openPages().boardPage();
  const action = coerceStr(args, "action", true)!;
  if (!(BOARD_ACTIONS as ReadonlyArray<string>).includes(action)) {
    throw unknownOperationError(`${TOOL}: 'action' must be one of ${BOARD_ACTIONS.join(", ")}`);
  }
  // Below local reach: one fixed line, before anything is read or written (L3).
  if (contextReach(ctx) !== TRANSPORT_REACH.local) {
    throw new MCPError(INVALID_PARAMS, BOARD_LOCAL_REACH_ONLY);
  }
  const request = requestOf(args, action as BoardAction);
  const board = await openBoard().groups("actions", "project");
  const topics = await openTopics().groups("reads", "writes");
  // Without the private partition: the refusal before the workspace is resolved (L2).
  const source = await boardStoreSource(ctx.configPath ?? undefined);
  if (!board.boardHeldHere(source, BOARD_HOST.view)) {
    return serializeBoardAnswer(board.boardNotHeldAnswer(request.action));
  }
  let call: BoardCallContext;
  try {
    // A capture resolves its directory itself, right before it writes (D29 I3).
    call =
      request.action === "capture"
        ? { workspace: boardCallWorkspace(request), project: null, captureProject: null }
        : boardCallContext(board.resolveBoardProject, ctx, request, source, BOARD_HOST);
  } catch (err) {
    if (!(err instanceof BoardWorkspaceError)) throw err;
    return serializeBoardAnswer({
      action: request.action,
      changed: [],
      answer: null,
      text: err.message,
      refusal: { code: err.code, message: err.message, names: [] },
    });
  }
  const session = request.session?.trim();
  const answer = board.runBoardAction(contextVault(ctx), request, {
    readable: readableAtContextReach(ctx),
    authority: "agent",
    agent: agentOf(ctx),
    channel: "mcp",
    now: new Date(),
    project: call.project,
    captureProject: call.captureProject,
    directory: call.workspace,
    homeDir: boardHomeDir(),
    boardHost: BOARD_HOST,
    topics: {
      readTopics: topics.readTopics,
      readTopicsOf: topics.readTopicsOf,
      topicBodyRejection: topics.topicBodyRejection,
      topicsUnreadable: topics.topicsUnreadable,
      writeTopicEvents: topics.writeTopicEvents,
    },
    pages: boardPages(),
    source,
    ...(session !== undefined && session !== "" ? { session } : {}),
  });
  return serializeBoardAnswer(answer);
}

const text = (description: string) => ({ type: "string", description });

export const BOARD_TOOLS: ReadonlyArray<ToolDefinition> = Object.freeze([
  {
    name: TOOL,
    kind: "write",
    description:
      "This machine's private task board, at local reach only: show, open, why, export, check; capture; accept, dismiss, move, close, reopen, defer, edit, merge, claim, release, note, ack, undo. Writes are yours (agent). Pass workspace, your working directory. Claim a card before work; note progress.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: [...BOARD_ACTIONS], description: "Action to perform." },
        id: text(
          "An item: a card (c-…, or a short prefix), pledge:…, obligation:…@<date> or milestone:<topic>/<item>.",
        ),
        into: text("merge, and close as superseded or merged: the card it goes into."),
        board: text("show, open, export: common, project:<name>, no-project or topic:<id>."),
        slice: {
          type: "string",
          enum: [...BOARD_SLICES],
          description: "show, open, export: a slice.",
        },
        view: {
          type: "string",
          enum: ["board", "project", "portfolio"],
          description: "show: project groups by topic; portfolio counts per project.",
        },
        layout: {
          type: "string",
          enum: ["lists", "table"],
          description: "show, open: lists (default) or one table.",
        },
        surface: {
          type: "string",
          enum: ["auto", "vault", "html", "text"],
          description: "open: where to show the board.",
        },
        new: {
          type: "boolean",
          description:
            "open: ask for a new tab; honoured for a person at the command line only, an agent's request opens at most once per reuse window.",
        },
        format: {
          type: "string",
          enum: ["text", "json", "csv"],
          description: "export: the format; the export is returned in the answer.",
        },
        items: {
          type: "array",
          description: "capture: the items, each with kind, title and the quote that grounds it.",
          items: {
            type: "object",
            properties: {
              kind: { type: "string", enum: CAPTURE_KINDS, description: "The kind of item." },
              title: text("A short title."),
              quote: text("The words in the conversation that ground it."),
              due: text("The due date YYYY-MM-DD, when one was said."),
              waiting_for: text("waiting: what it waits for."),
              waiting_on: {
                type: "string",
                enum: [...WAITING_ON],
                description: "waiting: who has the ball.",
              },
              discovered_from: text("discovered: the card the work came from."),
              ref: text("The pledge:, obligation: or milestone: identity this item restates."),
            },
            required: ["kind", "title", "quote"],
            additionalProperties: false,
          },
        },
        project: text(
          "capture, edit: a project name, or empty for no project; absent: resolved from workspace.",
        ),
        workspace: text(
          "The absolute path of the directory you work in; the board resolves its project.",
        ),
        session: text("capture, check: your session id; it also keeps your workspace."),
        column: {
          type: "string",
          enum: [COLUMN_TODO, COLUMN_DOING, COLUMN_WAITING],
          description: "move: the column.",
        },
        reason: {
          type: "string",
          enum: [...CLOSE_REASONS],
          description: "close: why (done by default).",
        },
        relay: text("The user's own words, for a write that needs them."),
        evidence: text("close as done: what shows it is done."),
        until: text("defer: the date YYYY-MM-DD."),
        condition: text("defer: the condition that brings it back."),
        waiting_for: text("move to waiting, edit: what it waits for."),
        waiting_on: {
          type: "string",
          enum: [...WAITING_ON],
          description: "move to waiting, edit: who has the ball.",
        },
        title: text("edit: the new title."),
        due: text("edit: the due date YYYY-MM-DD, or empty to clear it."),
        topic: text("edit: the topic id."),
        parent: text("edit: the parent card."),
        progress: text("note: what is done."),
        remainder: text("note: what is left."),
        agent: { type: "string", description: "Your agent name; the server's when absent." },
      },
      required: ["action"],
      additionalProperties: false,
    },
    previewBudget: MCP_PREVIEW_BUDGET,
    handler: toolBrainBoard,
  },
]);
