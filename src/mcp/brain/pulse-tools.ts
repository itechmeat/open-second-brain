import { defaultConfigPath } from "../../core/config.ts";
/**
 * `brain_pulse` (design D8): the pulse board on the always-loaded
 * writer server. `read` shows the board (the caller's project, or every
 * project) or items by token; `write` replaces this session's work lines
 * and raises, edits, closes, withdraws and reopens items, relays an
 * owner's answer on an item named by its id (design D2, D6), renames
 * the project's letters on the agent's own word or relays the owner's
 * (design D3), and relays the owner's naming of the project (change
 * pulse-project-names, design D8), in one batch.
 *
 * The caller never names a project, an agent, a device or a session: the
 * project is resolved from the server's launch directory, the agent is the
 * token's or the server's, the session is the one the host started this
 * server for (none below local reach). Every change of an item carries
 * `change_text`, the sentence the owner reads as a notification (design
 * D15), written by the agent in the same call; so does a write that
 * changes the session's work lines, as `lines.change_text` (change
 * pulse-spoken-text). Both are read aloud by the owner's phone, so the
 * descriptions tell what a voice says well, and the handler refuses the
 * rest by an exact rule. The shape of the arguments
 * is checked here, at every level, before the store is touched; the values
 * and the outcomes are the shared handler's (`core/pulse/handler.ts`). A
 * write that relays a rename or a name reads the calling session's log
 * first, where the owner's words are looked for (`readCallerTranscript`).
 */

import { callerEnv } from "../../core/runtime/index.ts";
import { homedir } from "node:os";

import {
  PULSE_ACTIONS,
  PULSE_BATCH_MAX,
  PULSE_ITEM_KINDS,
  PULSE_LINES_MAX,
  PULSE_PREVIEW_BUDGET,
  PULSE_WAITING,
} from "../../core/pulse/constants.ts";
import { openPulse, type PulseCaller, type PulseWriteInput } from "../../core/pulse/index.ts";
import { PULSE_ASK_RULE } from "../../core/pulse/ask-rule.ts";
import { PULSE_LANGUAGE_RULE } from "../../core/pulse/language-rule.ts";
import { PULSE_NOTICE_RULE } from "../../core/pulse/notice-rule.ts";
import type { PulseChangeInput } from "../../core/pulse/index.ts";
import { PULSE_REPLACES_MAX } from "../../core/pulse/replace-plan.ts";
import { openInstall } from "../../core/install/index.ts";
import { openMaintenance } from "../../core/maintenance/index.ts";
import { TRANSPORT_REACH } from "../../core/paths/index.ts";
import { coerceStr, unknownOperationError } from "../coerce.ts";
import { MCPError } from "../protocol.ts";
import { INVALID_PARAMS } from "../../core/serving/index.ts";
import {
  contextReach,
  contextVault,
  type ServerContext,
  type ToolDefinition,
} from "../tool-contract.ts";

const TOOL = "brain_pulse";
const OPS = ["read", "write"] as const;

/**
 * The properties each action takes besides `action`: `string` and
 * `nullable` (a string or null) may be left out, `required` may not.
 * The schema advertises null for `waiting`, `meanwhile`, `details` and
 * `deadline`; on a raise and a reopen the handler takes null as absent.
 * Every change of an item requires `change_text` (design D15); an
 * `answer` names its item by the immutable id and carries the owner's
 * words (design D2, D6); a `rename` carries the new letters and the
 * owner's words that ask for them (design D3).
 */
const ACTION_PROPERTIES: Readonly<
  Record<string, Readonly<Record<string, "string" | "nullable" | "required" | "stringList">>>
> = {
  raise: {
    kind: "string",
    summary: "string",
    waiting: "nullable",
    meanwhile: "nullable",
    key: "string",
    details: "nullable",
    deadline: "nullable",
    replaces: "stringList",
    change_text: "required",
    spoken_text: "string",
  },
  edit: {
    number: "string",
    kind: "string",
    summary: "string",
    details: "nullable",
    waiting: "nullable",
    meanwhile: "nullable",
    deadline: "nullable",
    replaces: "stringList",
    change_text: "required",
    spoken_text: "string",
  },
  close: {
    number: "string",
    answer: "string",
    keep_until: "string",
    checkpoint: "string",
    change_text: "required",
    spoken_text: "string",
  },
  withdraw: {
    number: "string",
    answer: "string",
    keep_until: "string",
    checkpoint: "string",
    change_text: "required",
    spoken_text: "string",
  },
  reopen: {
    number: "string",
    reason: "string",
    waiting: "nullable",
    meanwhile: "nullable",
    change_text: "required",
    spoken_text: "string",
  },
  answer: { item: "required", text: "required", change_text: "required", spoken_text: "string" },
  rename: { letters: "required", quote: "string" },
  name: { name: "required", quote: "required" },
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
  tokens?: string[];
} {
  onlyKeys(args, ["op", "scope", "tokens"], "");
  const out: { scope?: "project" | "all"; tokens?: string[] } = {};
  if (args["scope"] !== undefined) {
    if (args["scope"] !== "project" && args["scope"] !== "all")
      throw shapeError("scope must be project or all");
    out.scope = args["scope"];
  }
  if (args["tokens"] !== undefined) {
    if (out.scope !== undefined) throw shapeError("scope and tokens cannot be given together");
    out.tokens = stringList(args["tokens"], "tokens", 1, PULSE_BATCH_MAX);
  }
  return out;
}

function linesInput(value: unknown): Record<string, unknown> {
  if (!isObject(value)) throw shapeError("lines must be an object");
  onlyKeys(value, ["now", "recent", "next", "change_text", "spoken_text"], "lines");
  if (value["now"] !== undefined && value["now"] !== null && typeof value["now"] !== "string")
    throw shapeError("lines.now must be a string or null");
  // Whether the lines need it is the handler's to judge (refused `invalid`
  // naming `lines.change_text`): lines equal to the session's block do not.
  if (value["change_text"] !== undefined && typeof value["change_text"] !== "string")
    throw shapeError("lines.change_text must be a string");
  if (value["spoken_text"] !== undefined && typeof value["spoken_text"] !== "string")
    throw shapeError("lines.spoken_text must be a string");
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
    if (v === undefined && type === "required") {
      throw shapeError(
        key === "change_text"
          ? `${at}.change_text is required: one short sentence the owner reads as a notification of this change`
          : `${at}.${key} is required`,
      );
    }
    if (type === "stringList") {
      if (v === undefined) continue;
      if (!Array.isArray(v) || !v.every((entry) => typeof entry === "string"))
        throw shapeError(`${at}.${key} must be a list of strings`);
      // Its length (1 to 10) and tokens are the handler's to judge (refused `invalid` with board).
      continue;
    }
    if (v === undefined || typeof v === "string" || (v === null && type === "nullable")) continue;
    throw shapeError(`${at}.${key} must be a string${type === "nullable" ? " or null" : ""}`);
  }
  return value as PulseChangeInput;
}

/** The write arguments, shape-checked (design D8, layer 2). */
function writeInput(args: Record<string, unknown>): {
  lines?: Record<string, unknown>;
  changes?: PulseChangeInput[];
  owner_language?: string;
} {
  onlyKeys(args, ["op", "lines", "changes", "owner_language"], "");
  if (args["lines"] === undefined && args["changes"] === undefined)
    throw shapeError("a write takes lines, changes or both");
  const out: {
    lines?: Record<string, unknown>;
    changes?: PulseChangeInput[];
    owner_language?: string;
  } = {};
  // Optional and never refused (change pulse-writing-language): the
  // handler records it as the tag of the write's changes when it is a
  // tag; any other value is accepted and tags nothing.
  if (typeof args["owner_language"] === "string") out.owner_language = args["owner_language"];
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

/** Whether the caller is local: no transport below local reach and no token. */
const isLocal = (ctx: ServerContext): boolean =>
  contextReach(ctx) === TRANSPORT_REACH.local && ctx.requestIdentity === undefined;

/**
 * The caller as the server stamps it: the project of the server's launch
 * directory and that folder's 2.2.0 key, the token's agent or the
 * server's, and the session the host started this server for (none below
 * local reach or under a token).
 */
async function callerOf(ctx: ServerContext): Promise<PulseCaller> {
  const { PULSE_HOST_FACTS } = await openMaintenance().pulse();
  const { pulseEarlierProjectOf, pulseFolderKeyOf, pulseProjectOf, pulseSessionOf } =
    await openPulse().call();
  const session = isLocal(ctx) ? pulseSessionOf(callerEnv(), ctx.ruleScope?.harness ?? null) : null;
  const agent = ctx.requestIdentity?.via === "token" ? ctx.requestIdentity.agent : ctx.agentName;
  const dir = ctx.ruleScope?.workspaceDir ?? null;
  const vault = contextVault(ctx);
  return {
    project: pulseProjectOf(dir, vault, PULSE_HOST_FACTS),
    // The 2.2.0 key of the same folder, whose old group a write adopts (design D4.3).
    folderKey: pulseFolderKeyOf(dir, vault, PULSE_HOST_FACTS),
    // The group an earlier release gave the folder, kept while the board holds it.
    earlier: pulseEarlierProjectOf(dir, vault, PULSE_HOST_FACTS),
    ...(agent !== undefined ? { agent } : {}),
    session,
    authority: "agent",
  };
}

/** The home folder as the environment names it (HOME, USERPROFILE on Windows). */
const homeDir = (): string =>
  callerEnv()[process.platform === "win32" ? "USERPROFILE" : "HOME"] || homedir();

/**
 * The calling session's log, read only for a write that relays a rename
 * (design D3) or a name (change pulse-project-names, D8): where the host
 * names it to a local caller, else `null`, so the relayed change is
 * refused naming `quote`.
 */
async function transcriptFor(ctx: ServerContext, input: PulseWriteInput) {
  const { pulseQuoteOperations, PULSE_HOST_FACTS } = await openMaintenance().pulse();
  const { BOARD_HOST } = await openInstall().boardHost();
  if (!(input.changes ?? []).some((c) => c.action === "rename" || c.action === "name"))
    return undefined;
  if (!isLocal(ctx)) return { transcript: null };
  const { readCallerTranscript } = await openPulse().quote();
  const quotes = await pulseQuoteOperations();
  const transcript = await readCallerTranscript({
    env: callerEnv(),
    harness: ctx.ruleScope?.harness ?? null,
    home: homeDir(),
    sessions: BOARD_HOST.sessions,
    quotes,
    host: PULSE_HOST_FACTS,
    ...(ctx.configPath !== null ? { configPath: ctx.configPath } : {}),
  });
  return { transcript, quotes };
}

async function toolBrainPulse(ctx: ServerContext, args: Record<string, unknown>): Promise<unknown> {
  const { pulseViewOperations, pulseSettingsOperations } = await openMaintenance().pulse();
  const op = coerceStr(args, "op", true)!;
  if (!(OPS as ReadonlyArray<string>).includes(op))
    throw unknownOperationError(`${TOOL}: 'op' must be one of ${OPS.join(", ")}`);
  const configPath = { configPath: ctx.configPath ?? defaultConfigPath() };
  const { pulseRead, pulseWrite } = await openPulse().call();
  if (op === "read")
    return pulseRead(
      { caller: await callerOf(ctx), ...configPath, view: await pulseViewOperations() },
      readInput(args),
    );
  const input = writeInput(args);
  const relay = await transcriptFor(ctx, input);
  const caller = await callerOf(ctx);
  // A relayed display name is the one change that writes a setting.
  const settings = (input.changes ?? []).some((c) => c.action === "name")
    ? { settings: await pulseSettingsOperations({ vault: contextVault(ctx), ...configPath }) }
    : {};
  return pulseWrite(
    {
      caller: relay === undefined ? caller : { ...caller, transcript: relay.transcript },
      ...(relay?.quotes !== undefined ? { quotes: relay.quotes } : {}),
      ...configPath,
      view: await pulseViewOperations(),
      ...settings,
      vault: contextVault(ctx),
    },
    input,
  );
}

const nullableString = { type: ["string", "null"] } as const;

export const PULSE_TOOLS: ReadonlyArray<ToolDefinition> = Object.freeze([
  {
    name: TOOL,
    kind: "write",
    // The head is the notice rule's wording for the tool (design D1 of
    // change pulse-notices); op, scope and tokens describe every read.
    description: `Pulse board: ${PULSE_NOTICE_RULE.tool}; ${PULSE_ASK_RULE.toolAsk}. write: lines, changes (change_text, spoken_text; rename: letters, quote; name: name, quote). '=<token> text' replies, '?' shows, '!' answers from another project.`,
    inputSchema: {
      type: "object",
      properties: {
        op: { type: "string", enum: [...OPS], description: PULSE_ASK_RULE.op },
        scope: {
          type: "string",
          enum: ["project", "all"],
          description: "read: this project (default) or every project.",
        },
        tokens: {
          type: "array",
          items: { type: "string" },
          minItems: 1,
          maxItems: PULSE_BATCH_MAX,
          description:
            "read: full items by token (o2b4, q3, a 2.2.0 number such as 2.1), archived included; one naming several items lists them all.",
        },
        lines: {
          type: "object",
          additionalProperties: false,
          description:
            "write: this session's work lines, replacing its previous ones; a write that changes them needs change_text; refused where the host gives the session no identity.",
          properties: {
            now: {
              ...nullableString,
              description: "What the agents work on now (one line).",
            },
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
            change_text: {
              type: "string",
              description:
                "One sentence on what changed in the session's work, under change_text's rule; required whenever lines change the session's block, or clear it.",
            },
            spoken_text: {
              type: "string",
              description:
                "Required with change_text: a short sentence for the ear on what changed and what it concerns, max 160; numbers, names as words; no address, file, token, code or mark.",
            },
          },
        },
        owner_language: {
          type: "string",
          // The one instruction on the language of the board's texts (change
          // pulse-writing-language), told where the language is named: the
          // tool's own description is held to 300 characters.
          description: `${PULSE_LANGUAGE_RULE} write, optional: its tag, such as en or en-GB; sets nothing.`,
        },
        changes: {
          type: "array",
          minItems: 1,
          maxItems: PULSE_BATCH_MAX,
          description:
            "write: changes in order; any refusal refuses the batch. raise, edit, close, withdraw, reopen, answer need change_text, spoken_text; no reference to earlier messages.",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["action"],
            properties: {
              action: {
                type: "string",
                enum: [...PULSE_ACTIONS],
                description:
                  "raise, edit, close, withdraw, reopen, answer (the owner's words on an item named by id), rename (letters and quote only), name (name and quote only), or checkpoint.",
              },
              number: {
                type: "string",
                description:
                  "edit, close, withdraw, reopen: the item's token; a token naming several items is refused invalid.",
              },
              change_text: {
                type: "string",
                description:
                  "All but rename, name, checkpoint: read aloud: a raise's gist, else what changed and for what; one line, max 140; no addresses, files, tokens, ids, code.",
              },
              spoken_text: {
                type: "string",
                description:
                  "Required with change_text: a short sentence for the ear on what changed and what it concerns, max 160; numbers, names as words; no address, file, token, code or mark.",
              },
              item: {
                type: "string",
                description:
                  "answer: the immutable id of the item the owner answers: a listed choice, or the item of a '=<token> !' reply from another project.",
              },
              text: {
                type: "string",
                description:
                  "answer: the owner's words, as the owner wrote them (after the ! of an insisting reply).",
              },
              letters: {
                type: "string",
                description:
                  "rename: the project's new letters, two to four lower-case letters and digits, the last a letter.",
              },
              name: {
                type: "string",
                description:
                  "name: this project's display name the owner gave, 1 to 64 code points, written in quote as it is; a clear is the owner's command.",
              },
              quote: {
                type: "string",
                description:
                  "name; rename relaying the owner: the owner's own words asking for the name or the new letters, as they stand in this session. A rename without it is your own.",
              },
              kind: {
                type: "string",
                enum: [...PULSE_ITEM_KINDS],
                description: PULSE_NOTICE_RULE.kind,
              },
              summary: {
                type: "string",
                description:
                  "raise, edit: one line, at most 120: only the essence, result first. No quotations, addresses or lists of names: they go to details.",
              },
              details: {
                ...nullableString,
                description:
                  "raise, edit: at most 1500 (null clears). Drawn: lists, tables, [text](https://...), **bold**, `code` (names with _ or *), quotes, headings. Number options, one a line.",
              },
              waiting: {
                type: ["string", "null"],
                enum: [...PULSE_WAITING, null],
                description: PULSE_ASK_RULE.waiting,
              },
              meanwhile: {
                ...nullableString,
                description: PULSE_ASK_RULE.meanwhile,
              },
              deadline: {
                ...nullableString,
                description: "raise, edit (not notice): YYYY-MM-DD (null clears).",
              },
              key: {
                type: "string",
                description:
                  "raise: a stable key for a retry of the same occurrence; 1 to 64 lower-case letters, digits and hyphens, starting with a letter or digit. A new outcome is a new item.",
              },
              replaces: {
                type: "array",
                items: { type: "string" },
                minItems: 1,
                maxItems: PULSE_REPLACES_MAX,
                description:
                  "raise/edit: open, unanswered notice tokens of this project. Read fully with op:read,tokens; keep all facts still true. Ends them in the same write.",
              },
              answer: {
                type: "string",
                description: "close, withdraw: the answer it ends with.",
              },
              keep_until: {
                type: "string",
                description: "close, withdraw: keep it on the board until this day (YYYY-MM-DD).",
              },
              checkpoint: {
                type: "string",
                description: "close, withdraw: keep it until this label is declared reached.",
              },
              reason: {
                type: "string",
                description: "reopen: why the item is open again.",
              },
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
