/**
 * `brain_pulse` (design D8): the pulse board on the always-loaded
 * writer server. `read` shows the board (the caller's group, or every
 * group) or items by number; `write` replaces the group's work lines and
 * raises, edits, closes, withdraws and reopens items in one batch.
 *
 * The caller never names a project, an agent, a device or a session: the
 * group is resolved from the server's launch directory, the agent is the
 * token's or the server's, the session is the one the host started this
 * server for (none below local reach). The shape of the arguments is
 * checked here, at every level, before the store is touched; the values
 * and the outcomes are the shared handler's (`core/pulse/handler.ts`).
 */

import {
  PULSE_ACTIONS,
  PULSE_BATCH_MAX,
  PULSE_ITEM_KINDS,
  PULSE_LINES_MAX,
  PULSE_PREVIEW_BUDGET,
  PULSE_WAITING,
} from "../../core/pulse/constants.ts";
import { pulseRead, pulseWrite, type PulseCaller } from "../../core/pulse/handler.ts";
import { pulseGroupOf, pulseSessionOf } from "../../core/pulse/identity.ts";
import type { PulseChangeInput } from "../../core/pulse/outcomes.ts";
import { TRANSPORT_REACH } from "../../core/graph/transport-reach.ts";
import { coerceStr, unknownOperationError } from "../coerce.ts";
import { INVALID_PARAMS, MCPError } from "../protocol.ts";
import {
  contextReach,
  contextVault,
  type ServerContext,
  type ToolDefinition,
} from "../tool-contract.ts";

const TOOL = "brain_pulse";
const OPS = ["read", "write"] as const;

/** The properties each action takes besides `action`; `null` marks the ones that may be null. */
const ACTION_PROPERTIES: Readonly<Record<string, Readonly<Record<string, "string" | "nullable">>>> =
  {
    // The schema advertises null for `waiting`, `meanwhile`, `details` and
    // `deadline`; on a raise and a reopen the handler takes null as absent.
    raise: {
      kind: "string",
      summary: "string",
      waiting: "nullable",
      meanwhile: "nullable",
      key: "string",
      details: "nullable",
      deadline: "nullable",
    },
    edit: {
      number: "string",
      kind: "string",
      summary: "string",
      details: "nullable",
      waiting: "nullable",
      meanwhile: "nullable",
      deadline: "nullable",
    },
    close: { number: "string", answer: "string", keep_until: "string", checkpoint: "string" },
    withdraw: { number: "string", answer: "string", keep_until: "string", checkpoint: "string" },
    reopen: { number: "string", reason: "string", waiting: "nullable", meanwhile: "nullable" },
    checkpoint: { label: "string" },
  };

const shapeError = (message: string): MCPError =>
  new MCPError(INVALID_PARAMS, `${TOOL}: ${message}`);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function onlyKeys(value: Record<string, unknown>, allowed: ReadonlyArray<string>, at: string) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      throw shapeError(`${at === "" ? key : `${at}.${key}`} is not a property it takes`);
    }
  }
}

function stringList(value: unknown, path: string, min: number, max: number): string[] {
  if (!Array.isArray(value) || !value.every((v) => typeof v === "string"))
    throw shapeError(`${path} must be a list of strings`);
  if (value.length < min || value.length > max)
    throw shapeError(`${path} must hold ${min} to ${max} entries`);
  return value as string[];
}

/** The read arguments, shape-checked (design D8, layer 2). */
function readInput(args: Record<string, unknown>): {
  scope?: "project" | "all";
  numbers?: string[];
} {
  onlyKeys(args, ["op", "scope", "numbers"], "");
  const out: { scope?: "project" | "all"; numbers?: string[] } = {};
  if (args["scope"] !== undefined) {
    if (args["scope"] !== "project" && args["scope"] !== "all")
      throw shapeError("scope must be project or all");
    out.scope = args["scope"];
  }
  if (args["numbers"] !== undefined) {
    if (out.scope !== undefined) throw shapeError("scope and numbers cannot be given together");
    out.numbers = stringList(args["numbers"], "numbers", 1, PULSE_BATCH_MAX);
  }
  return out;
}

function linesInput(value: unknown): Record<string, unknown> {
  if (!isObject(value)) throw shapeError("lines must be an object");
  onlyKeys(value, ["now", "recent", "next"], "lines");
  if (value["now"] !== undefined && value["now"] !== null && typeof value["now"] !== "string")
    throw shapeError("lines.now must be a string or null");
  for (const key of ["recent", "next"]) {
    if (value[key] !== undefined) stringList(value[key], `lines.${key}`, 0, PULSE_LINES_MAX);
  }
  return value;
}

function changeInput(value: unknown, index: number): PulseChangeInput {
  const at = `changes[${index}]`;
  if (!isObject(value)) throw shapeError(`${at} must be an object`);
  const action = value["action"];
  if (typeof action !== "string") throw shapeError(`${at}.action must be a string`);
  // Checked against the list before any lookup, so a name `Object`'s
  // prototype holds (`toString`, `__proto__`) is no action either.
  if (
    !(PULSE_ACTIONS as ReadonlyArray<string>).includes(action) ||
    !Object.hasOwn(ACTION_PROPERTIES, action)
  )
    throw shapeError(`${at}.action must be one of ${PULSE_ACTIONS.join(", ")}`);
  const properties = ACTION_PROPERTIES[action]!;
  onlyKeys(value, ["action", ...Object.keys(properties)], at);
  for (const [key, type] of Object.entries(properties)) {
    const v = value[key];
    if (v === undefined || typeof v === "string" || (v === null && type === "nullable")) continue;
    throw shapeError(`${at}.${key} must be a string${type === "nullable" ? " or null" : ""}`);
  }
  return value as PulseChangeInput;
}

/** The write arguments, shape-checked (design D8, layer 2). */
function writeInput(args: Record<string, unknown>): {
  lines?: Record<string, unknown>;
  changes?: PulseChangeInput[];
} {
  onlyKeys(args, ["op", "lines", "changes"], "");
  if (args["lines"] === undefined && args["changes"] === undefined)
    throw shapeError("a write takes lines, changes or both");
  const out: { lines?: Record<string, unknown>; changes?: PulseChangeInput[] } = {};
  if (args["lines"] !== undefined) out.lines = linesInput(args["lines"]);
  if (args["changes"] !== undefined) {
    const changes = args["changes"];
    if (!Array.isArray(changes)) throw shapeError("changes must be a list");
    if (changes.length < 1 || changes.length > PULSE_BATCH_MAX)
      throw shapeError(`changes must hold 1 to ${PULSE_BATCH_MAX} entries`);
    out.changes = changes.map((c, i) => changeInput(c, i));
  }
  return out;
}

/**
 * The caller as the server stamps it: the group of the server's launch
 * directory, the token's agent or the server's, and the session the host
 * started this server for (none below local reach or under a token).
 */
function callerOf(ctx: ServerContext): PulseCaller {
  const local = contextReach(ctx) === TRANSPORT_REACH.local && ctx.requestIdentity === undefined;
  const session = local ? pulseSessionOf(process.env, ctx.ruleScope?.harness ?? null) : null;
  const agent = ctx.requestIdentity?.via === "token" ? ctx.requestIdentity.agent : ctx.agentName;
  return {
    group: pulseGroupOf(ctx.ruleScope?.workspaceDir ?? null, contextVault(ctx)),
    ...(agent !== undefined ? { agent } : {}),
    session,
    authority: "agent",
  };
}

function toolBrainPulse(ctx: ServerContext, args: Record<string, unknown>): unknown {
  const op = coerceStr(args, "op", true)!;
  if (!(OPS as ReadonlyArray<string>).includes(op))
    throw unknownOperationError(`${TOOL}: 'op' must be one of ${OPS.join(", ")}`);
  const call = {
    caller: callerOf(ctx),
    ...(ctx.configPath !== null ? { configPath: ctx.configPath } : {}),
  };
  return op === "read" ? pulseRead(call, readInput(args)) : pulseWrite(call, writeInput(args));
}

const nullableString = { type: ["string", "null"] } as const;

export const PULSE_TOOLS: ReadonlyArray<ToolDefinition> = Object.freeze([
  {
    name: TOOL,
    kind: "write",
    description:
      "Pulse board: what this project's agents need from the owner. read: the board (scope project or all) or items by number. write: replace work lines and raise, edit, close, withdraw, reopen items in one batch. A line '=<number>' from the owner is a reply to that item.",
    inputSchema: {
      type: "object",
      properties: {
        op: { type: "string", enum: [...OPS], description: "read the board, or write to it." },
        scope: {
          type: "string",
          enum: ["project", "all"],
          description: "read: this project's group (default) or every group.",
        },
        numbers: {
          type: "array",
          items: { type: "string" },
          minItems: 1,
          maxItems: PULSE_BATCH_MAX,
          description: "read: full items by number (12, 2.1, or 1@dev-b for a displaced one).",
        },
        lines: {
          type: "object",
          additionalProperties: false,
          description: "write: the group's work lines, replacing the previous ones.",
          properties: {
            now: { ...nullableString, description: "What the agents work on now (one line)." },
            recent: {
              type: "array",
              items: { type: "string" },
              maxItems: PULSE_LINES_MAX,
              description: "Up to three lines done recently.",
            },
            next: {
              type: "array",
              items: { type: "string" },
              maxItems: PULSE_LINES_MAX,
              description: "Up to three lines planned next.",
            },
          },
        },
        changes: {
          type: "array",
          minItems: 1,
          maxItems: PULSE_BATCH_MAX,
          description: "write: item changes, applied in order; any refusal refuses the batch.",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["action"],
            properties: {
              action: {
                type: "string",
                enum: [...PULSE_ACTIONS],
                description:
                  "raise, edit, close, withdraw, reopen, or checkpoint (a label reached).",
              },
              number: { type: "string", description: "edit, close, withdraw, reopen: the item." },
              kind: {
                type: "string",
                enum: [...PULSE_ITEM_KINDS],
                description: "raise, edit: what the owner is asked for.",
              },
              summary: { type: "string", description: "raise, edit: one line, at most 400." },
              details: {
                ...nullableString,
                description:
                  "raise, edit: Markdown, at most 1500, no headings or images (null clears).",
              },
              waiting: {
                type: ["string", "null"],
                enum: [...PULSE_WAITING, null],
                description:
                  "raise (not notice), edit, reopen: blocked, or continuing with meanwhile.",
              },
              meanwhile: {
                ...nullableString,
                description: "What the agent does while it waits (with continuing).",
              },
              deadline: {
                ...nullableString,
                description: "raise, edit: YYYY-MM-DD (null clears).",
              },
              key: {
                type: "string",
                description: "raise: a stable key; raising it again restates that item.",
              },
              answer: { type: "string", description: "close, withdraw: the answer it ends with." },
              keep_until: {
                type: "string",
                description: "close, withdraw: keep it on the board until this day (YYYY-MM-DD).",
              },
              checkpoint: {
                type: "string",
                description: "close, withdraw: keep it until this label is declared reached.",
              },
              reason: { type: "string", description: "reopen: why the item is open again." },
              label: { type: "string", description: "checkpoint: the label reached." },
            },
          },
        },
      },
      required: ["op"],
      additionalProperties: false,
    },
    previewBudget: PULSE_PREVIEW_BUDGET,
    handler: toolBrainPulse,
  },
]);
