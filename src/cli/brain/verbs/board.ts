/**
 * `o2b brain board [<action>] [<id>] [flags]` (change task-board, WP7;
 * design D9.2, D9.7, L2, L3, D27.5): this machine's private task board.
 *
 * The same actions as the MCP tool `brain_board`, served by the same
 * function, `runBoardAction`, with human authority on the `cli` channel:
 * `show` (the default), `open`, `why`, `export`, `check`, `capture` (and
 * `add`, a human capture of one card), `accept`, `dismiss`, `move`,
 * `close`, `reopen`, `defer`, `edit`, `merge`, `claim`, `release`, `note`,
 * `ack`, `undo`. The current project is resolved from the working
 * directory on every run (D27.5). `--json` prints the answer object the
 * text is rendered from, so the text and the JSON cannot read different
 * sources. A refusal (no private partition, an unknown item, ...) prints
 * its line and exits 1, having written nothing; on a machine without the
 * private partition it comes before the working directory is resolved. A
 * flag the subcommand does not read, a positional argument to `show`,
 * `open`, `export` or `check`, a second one to an item action or one beside
 * `--id`, and `--waiting-for` or `--waiting-on` on a `move` whose
 * `--column` is not `waiting` are usage errors (exit 2).
 *
 * `export` (design D9.7) is an egress path like every other export of the
 * product (registry entry `brain-board-export`): it renders the slice from
 * the one projection `show` computes, after that projection has passed the
 * shared egress guard as a tree (so a secret-shaped string in a card title
 * is redacted, and the CSV and JSON quoting is built afterwards and cannot
 * be disturbed by it), and prints it on standard output or writes it to
 * `--out <path>` under the destination rules of `o2b brain export --out`:
 * refused inside the vault while the migration gate is held, an existing
 * file kept unless `--force`, the file written atomically. Both checks run
 * before anything is read. The store keeps the title as it was written.
 */

import { declaredListSource } from "../../../core/config.ts";
import { existsSync } from "node:fs";
import { homedir } from "node:os";

import { boardStoreSource } from "../../../core/maintenance/board-store.ts";
import { openTopics } from "../../../core/topics/index.ts";
import {
  BOARD_ACTIONS,
  BOARD_FENCE_ORIGIN,
  COLUMN_WAITING,
  openBoard,
  REFUSAL_LOCAL_ONLY,
  type BoardAction,
  type BoardActionAnswer,
  type BoardActionContext,
  type BoardActionRequest,
  type BoardActionsGroup,
  type ExportFormat,
} from "../../../core/board/index.ts";
import { boardPages } from "../../../core/pages/html-state.ts";
import { fenceUntrustedContent } from "../../../core/text/index.ts";
import { privateWithheld } from "../../../core/store/caller-reach.ts";
import {
  EGRESS_OUTCOME,
  EGRESS_REDACTION_NOTICE,
  redactForEgress,
  declaredForExport,
} from "../../../core/egress/guard.ts";
import { atomicWriteFileSync } from "../../../core/fs-atomic.ts";
import { BOARD_HOST } from "../../../core/install/board-host.ts";
import { assertDestinationOutsideGatedVault } from "../../../core/migration-gate.ts";
import { assertDestinationOutsideView } from "../../helpers.ts";
import { brainVerbContext, parse, resolveBrainAgent, usageError } from "../helpers.ts";
import { refuseBlankValue, type FlagSpec } from "../../argparse.ts";
import { fail, ok } from "../../output.ts";

/** The line of every board action below local reach (design L3). */
const BOARD_LOCAL_REACH_LINE = "brain_board: the board is served at local reach only";

/** The egress registry entry of the export (`src/core/egress/registry.ts`). */
const EGRESS_SITE = "brain-board-export";

/** The formats of an export (design D9.7). */
const EXPORT_FORMATS: ReadonlyArray<ExportFormat> = Object.freeze(["text", "json", "csv"]);

/** The subcommands: every action of the tool, and `add` (a human capture, D9.2). */
export const BOARD_SUBCOMMANDS: ReadonlyArray<string> = Object.freeze([...BOARD_ACTIONS, "add"]);

/** The actions that name an item as their first argument. */
const ITEM_ACTIONS: ReadonlySet<string> = new Set([
  "why",
  "accept",
  "dismiss",
  "move",
  "close",
  "reopen",
  "defer",
  "edit",
  "merge",
  "claim",
  "release",
  "note",
  "ack",
  "undo",
]);

const USAGE =
  "usage: o2b brain board [show|open|why|export|check|capture|add|accept|dismiss|move|close|" +
  "reopen|defer|edit|merge|claim|release|note|ack|undo] [<id>] [flags]\n" +
  "       o2b brain board export [--format text|json|csv] [--out <path> [--force]]";

/** Flag name to request property, for the flags that are one string each. */
const STRING_FLAGS: ReadonlyArray<readonly [string, keyof BoardActionRequest]> = [
  ["board", "board"],
  ["slice", "slice"],
  ["view", "view"],
  ["layout", "layout"],
  ["surface", "surface"],
  ["format", "format"],
  ["project", "project"],
  ["session", "session"],
  ["column", "column"],
  ["reason", "reason"],
  ["relay", "relay"],
  ["evidence", "evidence"],
  ["until", "until"],
  ["condition", "condition"],
  ["waiting-for", "waitingFor"],
  ["waiting-on", "waitingOn"],
  ["title", "title"],
  ["due", "due"],
  ["topic", "topic"],
  ["parent", "parent"],
  ["progress", "progress"],
  ["remainder", "remainder"],
  ["into", "into"],
  ["id", "id"],
];

/** The flags of a capture's one item (`capture`, `add`), as the tool's item fields (design D9.1). */
const ITEM_FLAGS: ReadonlyArray<readonly [string, string]> = [
  ["kind", "kind"],
  ["title", "title"],
  ["quote", "quote"],
  ["due", "due"],
  ["waiting-for", "waiting_for"],
  ["waiting-on", "waiting_on"],
  ["discovered-from", "discovered_from"],
  ["ref", "ref"],
];

/** The subcommands that capture: their item comes from the flags, not the request. */
const CAPTURE_SUBCOMMANDS: ReadonlySet<string> = new Set(["capture", "add"]);

/** The item actions that write: every one but `why` takes the user's words (`--relay`). */
const WRITE_ITEM_ACTIONS: ReadonlyArray<string> = [...ITEM_ACTIONS].filter((a) => a !== "why");

/**
 * The subcommands that read each flag (review of WP6 and WP7, finding 2):
 * a flag given to a subcommand that does not read it is a usage error, so
 * nothing on the command line is dropped without a word. `--vault`,
 * `--agent` and `--json` apply to every subcommand. `capture` takes one
 * item (`--kind`, `--title`, `--quote` and the item's fields), `add` one
 * To do card of a person (its title, `--quote` and `--due`); both take
 * `--project` and `--session` (WP9).
 */
const FLAG_SUBCOMMANDS: Readonly<Record<string, ReadonlyArray<string>>> = {
  board: ["show", "open", "export"],
  slice: ["show", "open", "export"],
  view: ["show", "open"],
  layout: ["show", "open"],
  surface: ["open"],
  new: ["open"],
  format: ["export"],
  out: ["export"],
  force: ["export"],
  project: ["edit", "capture", "add"],
  session: ["check", "capture", "add"],
  kind: ["capture"],
  quote: ["capture", "add"],
  "discovered-from": ["capture"],
  ref: ["capture"],
  column: ["move"],
  reason: ["close"],
  relay: WRITE_ITEM_ACTIONS,
  evidence: ["close", "merge"],
  until: ["defer"],
  condition: ["defer"],
  "waiting-for": ["move", "edit", "capture"],
  "waiting-on": ["move", "edit", "capture"],
  title: ["edit", "capture"],
  due: ["edit", "capture", "add"],
  topic: ["edit"],
  parent: ["edit"],
  progress: ["note"],
  remainder: ["note"],
  into: ["close", "merge"],
  id: [...ITEM_ACTIONS],
};

/**
 * The subcommands where a blank value of a flag means "none": an edit
 * empties the field, a capture belongs to no project. The parser lets a
 * blank of these flags through; any other subcommand refuses it.
 */
const BLANK_MEANS_NONE: Readonly<Record<string, ReadonlyArray<string>>> = {
  project: ["edit", "capture", "add"],
  due: ["edit"],
  topic: ["edit"],
  parent: ["edit"],
  "waiting-for": ["edit"],
};

/** The parser's entry of one string flag. */
function stringFlag(flag: string): readonly [string, FlagSpec] {
  const blank = Object.hasOwn(BLANK_MEANS_NONE, flag);
  return [flag, { type: "string", ...(blank ? { blank: true as const } : {}) }];
}

/** Refuse a blank the parser let through to a subcommand that has no meaning for it. */
function refuseUselessBlank(subcommand: string, flags: Readonly<Record<string, unknown>>): void {
  for (const [flag, readers] of Object.entries(BLANK_MEANS_NONE)) {
    const value = flags[flag];
    if (typeof value === "string" && !readers.includes(subcommand)) refuseBlankValue(flag, value);
  }
}

/** The subcommands that take no positional argument (lead ruling on the report of WP8; `capture`, WP9). */
const NO_ARGUMENT: ReadonlySet<string> = new Set(["show", "open", "export", "check", "capture"]);

/**
 * The usage error of an argument a subcommand would drop, decided from
 * argv before anything is read (lead ruling on the report of WP8): a
 * positional argument to a subcommand that takes none, a second one to an
 * item action or one beside `--id`, and a waiting flag on a move to a
 * column other than Waiting, which the move does not write.
 */
function droppedArgument(
  subcommand: string,
  flags: Readonly<Record<string, unknown>>,
  positional: ReadonlyArray<string>,
): string | null {
  if (NO_ARGUMENT.has(subcommand) && positional.length > 0) {
    return `${subcommand} takes no argument: ${positional.join(" ")}`;
  }
  if (subcommand === "add" && positional.length !== 1) {
    return "add takes one argument, the card's title: o2b brain board add <title>";
  }
  // An item action names one card: by position or by --id, never both, never two
  // (lead ruling 10 on the review of the WP8 fixes).
  if (ITEM_ACTIONS.has(subcommand) && positional.length > (flags["id"] === undefined ? 1 : 0)) {
    return `${subcommand} names one card, by position or by --id: ${positional.join(" ")}`;
  }
  if (subcommand === "capture" && (flags["kind"] === undefined || flags["title"] === undefined)) {
    return "capture takes --kind and --title (and --quote, the words that ground it)";
  }
  const waiting = flags["waiting-for"] !== undefined || flags["waiting-on"] !== undefined;
  if (subcommand === "move" && waiting && flags["column"] !== COLUMN_WAITING) {
    return `--waiting-for and --waiting-on apply to move --column ${COLUMN_WAITING}`;
  }
  return null;
}

/** The usage error of the first flag `subcommand` does not read, or `null`. */
function unreadFlag(subcommand: string, flags: Readonly<Record<string, unknown>>): string | null {
  for (const [flag, readers] of Object.entries(FLAG_SUBCOMMANDS)) {
    if (flags[flag] !== undefined && !readers.includes(subcommand)) {
      return `--${flag} applies to ${readers.join(", ")}`;
    }
  }
  if (flags["force"] !== undefined && flags["out"] === undefined) {
    return "--force applies to export --out";
  }
  return null;
}

/** The home folder as the environment names it (HOME, USERPROFILE on Windows). */
function homeDir(): string {
  return process.env[process.platform === "win32" ? "USERPROFILE" : "HOME"] || homedir();
}

export async function cmdBrainBoard(argv: string[]): Promise<number> {
  const first = argv[0];
  const named = first !== undefined && !first.startsWith("-");
  const subcommand = named ? first : "show";
  if (!BOARD_SUBCOMMANDS.includes(subcommand)) return usageError(USAGE);
  const { flags, positional } = parse(named ? argv.slice(1) : argv, {
    vault: { type: "string" },
    agent: { type: "string" },
    json: { type: "boolean" },
    new: { type: "boolean" },
    out: { type: "string" },
    force: { type: "boolean" },
    ...Object.fromEntries([...STRING_FLAGS, ...ITEM_FLAGS].map(([flag]) => stringFlag(flag))),
  });
  const action: BoardAction = subcommand === "add" ? "capture" : (subcommand as BoardAction);
  const unread = unreadFlag(subcommand, flags);
  if (unread !== null) return usageError(unread);
  refuseUselessBlank(subcommand, flags);
  const dropped = droppedArgument(subcommand, flags, positional);
  if (dropped !== null) return usageError(dropped);
  const outPath = typeof flags["out"] === "string" ? flags["out"] : undefined;
  const format = flags["format"];
  if (
    action === "export" &&
    format !== undefined &&
    !EXPORT_FORMATS.includes(format as ExportFormat)
  ) {
    return usageError(`--format must be one of ${EXPORT_FORMATS.join("|")}`);
  }
  const request: Record<string, unknown> = { action };
  const capture = CAPTURE_SUBCOMMANDS.has(subcommand);
  for (const [flag, property] of STRING_FLAGS) {
    const value = flags[flag];
    if (typeof value === "string" && !(capture && ITEM_FLAGS.some(([f]) => f === flag))) {
      // A blank that came this far means "none", however it is written.
      request[property] = value.trim() === "" ? "" : value;
    }
  }
  if (capture) {
    const { CAPTURE_MANUAL } = await openBoard().capture();
    request["items"] = [captureItemOf(subcommand, flags, positional, CAPTURE_MANUAL)];
  }
  if (ITEM_ACTIONS.has(action) && request["id"] === undefined && positional[0] !== undefined) {
    request["id"] = positional[0];
  }
  if (flags["new"] === true) request["new"] = true;
  const json = flags["json"] === true;
  if (outPath !== undefined) {
    // A destination the caller names is no way past a migration gate, and
    // an existing file is kept unless asked: both known from argv alone,
    // so they are asked before anything is read (as `o2b brain export`).
    assertDestinationOutsideGatedVault(outPath);
    await assertDestinationOutsideView(outPath);
    if (existsSync(outPath) && flags["force"] !== true) {
      return fail(`${outPath} exists; pass --force to overwrite`);
    }
  }
  // A capture below local reach: the refusal before anything is read (L3).
  if (capture && privateWithheld()) {
    return refusedRun(
      {
        action,
        changed: [],
        answer: null,
        text: BOARD_LOCAL_REACH_LINE,
        refusal: { code: REFUSAL_LOCAL_ONLY, message: BOARD_LOCAL_REACH_LINE, names: [] },
      },
      json,
    );
  }
  const board = await openBoard().groups("actions", "project");
  const topics = await openTopics().groups("reads", "writes");
  const { config, vault } = brainVerbContext(flags, { vault: "optional" });
  const source = await boardStoreSource(config);
  try {
    // Without the private partition: the refusal before the working directory is resolved (L2).
    if (!board.boardHeldHere(source, BOARD_HOST.view))
      return refusedRun(board.boardNotHeldAnswer(action), json);
    // The current project of this run: its working directory, resolved now (D27.5);
    // a capture resolves it itself, right before it writes (D29 I3).
    const resolved = capture
      ? null
      : board.resolveBoardProject(process.cwd(), vault, {
          reach: "local",
          homeDir: homeDir(),
          boardHost: BOARD_HOST,
          source,
        });
    const context: BoardActionContext = {
      readable: () => true,
      authority: "human",
      agent: resolveBrainAgent(flags, config),
      channel: "cli",
      now: new Date(),
      project: resolved === null ? null : { ...resolved, fromServerStart: false },
      captureProject: resolved,
      source,
      boardHost: BOARD_HOST,
      topics: {
        readTopics: topics.readTopics,
        readTopicsOf: topics.readTopicsOf,
        topicBodyRejection: topics.topicBodyRejection,
        topicsUnreadable: topics.topicsUnreadable,
        writeTopicEvents: topics.writeTopicEvents,
      },
      pages: boardPages(),
      ...(capture ? { directory: process.cwd(), homeDir: homeDir() } : {}),
    };
    const typed = request as unknown as BoardActionRequest;
    if (action === "export")
      return await deliverExport(board.runBoardAction, vault, typed, context, outPath, json);
    const answer = board.runBoardAction(vault, typed, context);
    if (answer.refusal !== null) return refusedRun(answer, json);
    // A capture any of whose items was refused exits 1; the text names each (lead ruling 7 on the review of WP9).
    const refused = capture ? refusedItems(answer) : "none";
    if (refused !== "none") {
      if (json) process.stdout.write(`${JSON.stringify(answer.answer, null, 2)}\n`);
      else if (refused === "all") process.stderr.write(`${answer.text}\n`);
      else process.stdout.write(`${answer.text}\n`);
      return 1;
    }
    if (json) {
      process.stdout.write(`${JSON.stringify(answer.answer, null, 2)}\n`);
      return 0;
    }
    ok(answer.text);
    return 0;
  } catch (err) {
    return fail((err as Error).message ?? String(err));
  }
}

/** The one item of a `capture` or an `add` from its flags (an `add`'s title is its argument). */
function captureItemOf(
  subcommand: string,
  flags: Readonly<Record<string, unknown>>,
  positional: ReadonlyArray<string>,
  manualKind: string,
): Record<string, unknown> {
  const item: Record<string, unknown> = {};
  for (const [flag, field] of ITEM_FLAGS) {
    if (typeof flags[flag] === "string") item[field] = flags[flag];
  }
  if (subcommand === "add") {
    // A person's own card: their words are its title unless they give a quote.
    item["kind"] = manualKind;
    item["title"] = positional[0];
    if (item["quote"] === undefined) item["quote"] = positional[0];
  }
  return item;
}

/** Which items of a capture's answer were refused: none, some or all (the run exits 1 on any). */
function refusedItems(answer: BoardActionAnswer): "none" | "some" | "all" {
  const results = (answer.answer?.["results"] ?? []) as ReadonlyArray<{ result?: string }>;
  const refused = results.filter((r) => r.result === "refused").length;
  return refused === 0 ? "none" : refused === results.length ? "all" : "some";
}

/** A refused run: its line, or `{ refusal }` under `--json`, exit 1, nothing written. */
function refusedRun(answer: BoardActionAnswer, json: boolean): number {
  if (json) {
    process.stdout.write(`${JSON.stringify({ refusal: answer.refusal }, null, 2)}\n`);
    return 1;
  }
  return fail(answer.refusal?.message ?? "brain board: refused");
}

/** The fields of an item whose words are the program's own, and which the renderers compare. */
const ITEM_WORDS = ["column", "kind", "state", "reasons", "change"] as const;

/**
 * `shown` with the time, columns and states of `scanned`, whatever words are
 * declared. The level stays hidden: it holds the name of a project or topic.
 */
function withBoardWords<T extends Readonly<Record<string, unknown>>>(scanned: T, shown: T): T {
  const items = scanned["items"];
  const hidden = shown["items"];
  return {
    ...shown,
    ...("slice" in scanned ? { slice: scanned["slice"] } : {}),
    ...("computedAt" in scanned ? { computedAt: scanned["computedAt"] } : {}),
    ...(Array.isArray(items) && Array.isArray(hidden)
      ? {
          items: hidden.map((item: object, k) => ({
            ...item,
            ...Object.fromEntries(
              ITEM_WORDS.filter((name) => name in items[k]).map((name) => [name, items[k][name]]),
            ),
          })),
        }
      : {}),
  };
}

/**
 * `export`: the slice of the one projection `show` computes (as the
 * `export` action renders it), redacted as a tree by the shared egress
 * guard, then rendered and delivered to standard output or to `outPath`.
 * A refused verdict writes nothing; a redaction is named on stderr.
 */
async function deliverExport(
  runBoardAction: BoardActionsGroup["runBoardAction"],
  vault: string | null,
  request: BoardActionRequest,
  context: BoardActionContext,
  outPath: string | undefined,
  json: boolean,
): Promise<number> {
  const { exportSlice } = await openBoard().export();
  const shown = runBoardAction(vault, { ...request, action: "show" }, context);
  if (shown.refusal !== null || shown.answer === null) {
    return refusedRun({ ...shown, action: request.action }, json);
  }
  const declared = declaredForExport(declaredListSource());
  const verdict = redactForEgress(EGRESS_SITE, shown.answer, {
    declared: declared.hide,
    programWords: withBoardWords,
  });
  if (verdict.outcome !== EGRESS_OUTCOME.released) return fail(verdict.detail);
  const exported = exportSlice(verdict.payload, request.format ?? "text");
  const answer = { ...exported, computedAt: verdict.payload["computedAt"] ?? null };
  if (outPath !== undefined) {
    try {
      atomicWriteFileSync(outPath, exported.content);
    } catch (err) {
      return fail(`failed to write ${outPath}: ${(err as Error).message ?? err}`);
    }
    const { content: _written, ...rest } = answer;
    if (json) process.stdout.write(`${JSON.stringify({ ...rest, out: outPath }, null, 2)}\n`);
    else ok(`${exported.note}\nwrote ${outPath}`);
  } else if (json) {
    process.stdout.write(`${JSON.stringify(answer, null, 2)}\n`);
  } else {
    const body =
      exported.format === "text"
        ? exported.content
        : fenceUntrustedContent(exported.content, BOARD_FENCE_ORIGIN);
    ok(`${exported.note}\n${body}`);
  }
  if (verdict.redacted) process.stderr.write(EGRESS_REDACTION_NOTICE);
  process.stderr.write(declared.notice());
  return 0;
}
