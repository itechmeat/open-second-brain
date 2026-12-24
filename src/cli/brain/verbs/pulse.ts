/**
 * `o2b brain pulse` (design D9): the owner works the pulse board
 * from a terminal.
 *
 *  - bare, or `list`: every project; `--json` is the tool's read of every project;
 *  - `show <token>`: the full item, archived and displaced included;
 *  - `answer <token> <text>` (or `--text-file <path>`): the owner's answer;
 *    `--item <id>` names the item meant when the token names several;
 *  - `done <token>` and `withdraw <token>`, with `--note`, `--keep-until`
 *    and `--checkpoint`;
 *  - `reopen <token> --reason <text>`;
 *  - `checkpoint <label> --project <letters|key>`: a label reached for a project;
 *  - `rename <old> <new>`: a project's letters, the owner's own word (design D3);
 *  - `order <project>...` and `order --clear`: the owner's order of the
 *    projects, by letters, name, id or `q` (change pulse-project-order,
 *    design D4);
 *  - `trigger test`: run this machine's change command once with a sample
 *    change and print its exit status and output (design D7);
 *  - `trigger run`: the change command's dispatcher, which a board change
 *    starts in the background on a machine with a command;
 *  - `watch` and `watch status`: the watch service in the foreground and
 *    its state; `open`: the live web page in the browser, the service
 *    started detached when none runs (design D10, D13; `pulse-watch.ts`).
 *
 * Every write runs the shared handler with human authority, the tree's
 * rule for an `o2b` run, and is refused `child-session` in a child
 * session like the tool. The verb has no group rule: it may change any
 * item. Exit 0 on success, 1 on a refusal, 2 on a usage error.
 */

import { readFileSync, statSync } from "node:fs";

import {
  openPulse,
  type ChangeRefusal,
  type CompactItem,
  type FullItem,
  type PulseCall,
  type PulseChangeInput,
  type PulseGroupsOf,
  type PulseReadAnswer,
  type PulseRefusal,
  type PulseStrings,
  type PulseWriteAnswer,
} from "../../../core/pulse/index.ts";
import { defaultConfigPath } from "../../../core/config.ts";
import {
  PULSE_HOST_FACTS,
  pulseViewOperations,
} from "../../../core/maintenance/pulse-operations.ts";
import { OWNER_STATEMENT_FLAG } from "../../../core/store/constants.ts";
import { heldBrain, heldCommandSettings } from "../../../core/pages/index.ts";
import { cmdPulseOpen, cmdPulseWatch } from "./pulse-watch.ts";
import type { McpSharedOps } from "../../mcp-shared.ts";
import { cmdPulseAdopt, cmdPulseMove, cmdPulseName, cmdPulseOrder } from "./pulse-owner.ts";
import type { FlagsSchema } from "../../argparse.ts";
import { CliError } from "../../argparse.ts";
import { fail, ok, okJson } from "../../output.ts";
import { parse, usageError } from "../helpers.ts";

/** The members of the board that word the listing. */
type Listing = PulseGroupsOf<"listing">;

const WRITES = new Set(["answer", "done", "withdraw", "reopen", "checkpoint", "rename"]);
const READS = new Set(["list", "show"]);

const JSON_FLAG: FlagsSchema = { json: { type: "boolean" } };
const CLOSE_FLAGS: FlagsSchema = {
  ...JSON_FLAG,
  note: { type: "string" },
  "keep-until": { type: "string" },
  checkpoint: { type: "string" },
};

/** The flags each subcommand takes; any other is a usage error naming it. */
const SUB_FLAGS: Readonly<Record<string, FlagsSchema>> = {
  list: JSON_FLAG,
  show: JSON_FLAG,
  answer: { ...JSON_FLAG, "text-file": { type: "string" }, item: { type: "string" } },
  done: CLOSE_FLAGS,
  withdraw: CLOSE_FLAGS,
  reopen: { ...JSON_FLAG, reason: { type: "string" } },
  checkpoint: { ...JSON_FLAG, project: { type: "string" } },
  rename: JSON_FLAG,
};

/** The text of `--text-file`, its final line break dropped, or a usage error message naming the path. */
function readTextFile(
  path: string,
  maxBytes: number,
): { readonly text: string } | { readonly error: string } {
  const cannot = (why: string) => ({ error: `--text-file ${path} cannot be read: ${why}` });
  try {
    const stat = statSync(path);
    if (!stat.isFile()) return cannot("it is not a file");
    if (stat.size > maxBytes) {
      return cannot(`it holds ${stat.size} bytes, more than the ${maxBytes} an answer can`);
    }
    return { text: readFileSync(path, "utf8").replace(/\r?\n$/, "") };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return cannot(code ?? (err instanceof Error ? err.message : String(err)));
  }
}

const USAGE =
  "usage: o2b brain pulse [list|show|answer|done|withdraw|reopen|checkpoint|rename|name|order|adopt|move|trigger|watch|open] [args]; " +
  "see `o2b brain pulse --help`";

const TRIGGER_USAGE = "usage: o2b brain pulse trigger test [--json] | trigger run";

/** `trigger test` and `trigger run` (design D7). */
async function cmdTrigger(argv: ReadonlyArray<string>): Promise<number> {
  const [sub, ...rest] = argv;
  const configPath = defaultConfigPath();
  const dispatcherHost = async () => {
    const { loadPulseDispatcher } = await import("../../../core/runtime/index.ts");
    return (await loadPulseDispatcher()).pulseDispatcherHost();
  };
  if (sub === "run") {
    if (rest.length > 0) return usageError(TRIGGER_USAGE);
    const { openPulseStore, runPulseDispatcher } = await openPulse().groups("call", "dispatch");
    const opened = openPulseStore(configPath, PULSE_HOST_FACTS);
    if (opened.store === null) return fail(`pulse trigger run: ${opened.cause}`);
    return await runPulseDispatcher(opened.store, {
      configPath,
      now: Date.now,
      host: await dispatcherHost(),
      // The command of the brain whose queue this is, also after a switch of the config.
      settings: heldCommandSettings(PULSE_HOST_FACTS, heldBrain(opened.store, configPath)),
    });
  }
  if (sub !== "test") return usageError(TRIGGER_USAGE);
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse([...rest], JSON_FLAG);
  } catch (err) {
    // A flag `trigger test` does not take is a usage error, as for every subcommand.
    if (!(err instanceof CliError)) throw err;
    return usageError(`pulse trigger test: ${err.message}; see \`o2b brain pulse --help\``);
  }
  const { flags, positional } = parsed;
  if (positional.length > 0) return usageError(TRIGGER_USAGE);
  const {
    openPulseStore,
    pulseCommandFailure,
    PULSE_TRIGGER_TEST_BUFFER,
    PULSE_TRIGGER_TEST_OUTPUT_CHARS,
    testPulseCommand,
  } = await openPulse().groups("call", "dispatch");
  // The first characters of a captured stream are printed.
  const head = (text: string): string => text.slice(0, PULSE_TRIGGER_TEST_OUTPUT_CHARS);
  const opened = openPulseStore(configPath, PULSE_HOST_FACTS);
  const tested = await testPulseCommand(
    opened.store,
    configPath,
    await dispatcherHost(),
    PULSE_HOST_FACTS,
  );
  if (tested.kind === "no-command") {
    return fail(
      `pulse trigger test: no pulse_command is set in the machine config (${configPath})`,
    );
  }
  const { run, timeoutMs } = tested;
  const failure = pulseCommandFailure(run, timeoutMs);
  if (flags["json"]) {
    okJson({
      status: run.status,
      signal: run.signal,
      timed_out: run.timedOut,
      error: run.error,
      truncated: run.truncated,
      timeout_ms: timeoutMs,
      stdout: head(run.stdout),
      stderr: head(run.stderr),
    });
  } else {
    // A failure line goes to stderr, as every other failure of the verb;
    // the command's own output stays on stdout.
    if (failure === null) ok("pulse command exit status 0");
    else process.stderr.write(`${failure}\n`);
    if (run.stdout !== "") ok(`stdout:\n${head(run.stdout)}`);
    if (run.stderr !== "") ok(`stderr:\n${head(run.stderr)}`);
    if (run.truncated) ok(`output past ${PULSE_TRIGGER_TEST_BUFFER} bytes of a stream was dropped`);
  }
  return failure === null ? 0 : 1;
}

/** The verb's flag or argument for a refused property (design D9). */
function flagFor(sub: string, field: string | null): string {
  switch (field) {
    case "answer":
      return "--note";
    case "keep_until":
      return "--keep-until";
    case "checkpoint":
      return "--checkpoint";
    case "reason":
      return "--reason";
    case "project":
      return "--project";
    case "text":
      return "<text>";
    case "label":
      return "<label>";
    case "number":
      return "<token>";
    case "item":
      return "--item";
    case "from":
      return "<old>";
    case "letters":
      return "<new>";
    default:
      return field ?? sub;
  }
}

function refusalLine(sub: string, refusal: ChangeRefusal): string {
  const flag = flagFor(sub, refusal.field);
  const message =
    refusal.field !== null && refusal.message.startsWith(`${refusal.field} `)
      ? `${flag}${refusal.message.slice(refusal.field.length)}`
      : refusal.message;
  // A spelling that names several items (design D2): the owner answers the
  // one meant by naming its id with the spelling.
  const choice =
    sub === "answer" && refusal.candidates !== undefined
      ? `; to answer one of them, run o2b brain pulse answer --item <item> ${refusal.number ?? "<token>"} <text> ${OWNER_STATEMENT_FLAG}`
      : "";
  return `${refusal.reason} (${flag}): ${message}${choice}`;
}

function refuse(sub: string, answer: PulseRefusal, json: boolean): number {
  if (json) {
    okJson({ ...answer });
    return 1;
  }
  const first = answer.refusals[0];
  return fail(
    `pulse ${sub} refused: ${first === undefined ? `${answer.reason}: ${answer.message}` : refusalLine(sub, first)}`,
  );
}

/**
 * One item of the listing: its token with the marks of the token
 * ("number is changing", "was <token>"; design D2, D7.4), never a device
 * id, then its kind, state, waiting, stale mark, summary, deadline and agent.
 */
function itemLine(item: CompactItem, listing: Listing): string {
  const w = listing.PULSE_STRINGS;
  const marks = listing.pulseTokenMarks(item, w);
  const marked = marks.length === 0 ? "" : ` (${marks.join(", ")})`;
  const waiting = item.waiting === null ? "" : ` ${w.waiting[item.waiting]}`;
  const stale = item.stale ? ` ${w.stale}` : "";
  const deadline = item.deadline === null ? "" : ` (${w.deadline(item.deadline)})`;
  return `  =${item.token}${marked} ${w.kind[item.kind]} ${w.state[item.state]}${waiting}${stale}: ${item.summary}${deadline} [${item.agent}]`;
}

/**
 * The listing (design D9): a first line naming the board, then every group with its work lines and its items in the
 * page's order. Fixed words are English; record texts are printed as
 * written.
 */
function printBoard(answer: Extract<PulseReadAnswer, { scope: unknown }>, listing: Listing): void {
  const w = listing.PULSE_STRINGS;
  ok(w.title);
  if (answer.groups.length === 0) ok(w.emptyBoard);
  for (const group of answer.groups) {
    // A project's display name in place of its key (change pulse-project-names, D6).
    ok(listing.pulseShownName(group.project_name) ?? group.project);
    // Each block of work lines (design D11), a labelled one under its agent's name.
    for (const block of group.sessions) {
      let indent = "  ";
      if (block.label !== null) {
        ok(`  ${block.label}${block.tag === null ? "" : ` (${block.tag})`}:`);
        indent = "    ";
      }
      const { now, recent, next } = block.lines;
      if (now !== null) ok(`${indent}${w.line.now}: ${now}`);
      if (recent.length > 0) ok(`${indent}${w.line.recent}: ${recent.join("; ")}`);
      if (next.length > 0) ok(`${indent}${w.line.next}: ${next.join("; ")}`);
    }
    if (group.more_sessions > 0) ok(`  ${w.moreSessions(group.more_sessions)}`);
    for (const item of group.items) ok(itemLine(item, listing));
    if (group.more > 0) ok(`  ${w.blockMore(group.more)}`);
  }
  if (answer.incomplete !== undefined) {
    // A partial read is a warning beside the board, on stderr.
    process.stderr.write(
      `warning: ${answer.incomplete.join(", ")} could not be read whole, so the board may be ` +
        "incomplete; run `o2b brain doctor`\n",
    );
  }
}

function printItem(item: FullItem, listing: Listing): void {
  const w = listing.PULSE_STRINGS;
  const l = w.itemLabels;
  ok(
    `=${item.token} ${w.kind[item.kind]}, ${w.state[item.state]} (${l.round} ${item.round}), ` +
      `${l.project} ${listing.pulseShownName(item.project_name) ?? item.project}`,
  );
  ok(`  ${l.summary}: ${item.summary}`);
  if (item.details !== null) ok(`  ${l.details}: ${item.details.replaceAll("\n", "\n    ")}`);
  if (item.waiting !== null) ok(`  ${l.waiting}: ${w.waiting[item.waiting]}`);
  if (item.meanwhile !== null) ok(`  ${l.meanwhile}: ${item.meanwhile}`);
  if (item.deadline !== null) ok(`  ${l.deadline}: ${item.deadline}`);
  if (item.key !== null) ok(`  ${l.key}: ${item.key}`);
  ok(
    `  ${l.agent}: ${item.agent}; ${l.raised} ${item.raised_at}, ` +
      `${l.updated} ${item.updated_at}`,
  );
  if (item.former_tokens.length > 0) ok(`  ${l.formerNumbers}: ${item.former_tokens.join(", ")}`);
  if (item.displaced) ok(`  ${l.displaced}`);
  if (item.was !== null) ok(`  ${w.was(item.was)}`);
  if (item.stale) ok(`  ${l.stale}`);
  if (item.archived) ok(`  ${l.archived}`);
  if (item.keep_until !== null) ok(`  ${l.keptUntil}: ${item.keep_until}`);
  if (item.checkpoint !== null) ok(`  ${l.keptUntilCheckpoint}: ${item.checkpoint}`);
  for (const answer of item.answers) {
    const who = answer.authority === "human" ? l.human : l.byAgent;
    ok(`  ${l.answer}, ${l.round} ${answer.round}, ${who}, ${answer.at}: ${answer.text}`);
  }
}

/** The change a write subcommand asks for, or a usage error message. */
function changeOf(
  sub: string,
  positional: ReadonlyArray<string>,
  flags: Record<string, unknown>,
  textFileMaxBytes: number,
): PulseChangeInput | string {
  const str = (name: string): string | undefined =>
    typeof flags[name] === "string" ? (flags[name] as string) : undefined;
  switch (sub) {
    case "answer": {
      const file = str("text-file");
      if (positional.length !== (file === undefined ? 2 : 1))
        return "usage: o2b brain pulse answer [--item <item>] <token> <text> | --text-file <path>";
      // The listed choice of a spelling that names several items (design D2).
      const item = str("item") === undefined ? {} : { item: str("item") };
      if (file === undefined)
        return { action: "answer", number: positional[0]!, text: positional[1]!, ...item };
      const read = readTextFile(file, textFileMaxBytes);
      if ("error" in read) return read.error;
      return { action: "answer", number: positional[0]!, text: read.text, ...item };
    }
    case "done":
    case "withdraw": {
      if (positional.length !== 1)
        return `usage: o2b brain pulse ${sub} <token> [--note <text>] [--keep-until <YYYY-MM-DD>] [--checkpoint <label>]`;
      return {
        action: sub === "done" ? "close" : "withdraw",
        number: positional[0]!,
        ...(str("note") !== undefined ? { answer: str("note") } : {}),
        ...(str("keep-until") !== undefined ? { keep_until: str("keep-until") } : {}),
        ...(str("checkpoint") !== undefined ? { checkpoint: str("checkpoint") } : {}),
      };
    }
    case "reopen":
      if (positional.length !== 1 || str("reason") === undefined)
        return "usage: o2b brain pulse reopen <token> --reason <text>";
      return { action: "reopen", number: positional[0]!, reason: str("reason") };
    case "rename":
      // The owner's own word (design D3): no quote is asked for.
      if (positional.length !== 2) return "usage: o2b brain pulse rename <old> <new>";
      return { action: "rename", from: positional[0]!, letters: positional[1]! };
    default:
      if (positional.length !== 1 || str("project") === undefined)
        return "usage: o2b brain pulse checkpoint <label> --project <letters|key>";
      return { action: "checkpoint", label: positional[0]!, project: str("project") };
  }
}

function printWrite(
  sub: string,
  answer: Extract<PulseWriteAnswer, { status: "ok" }>,
  w: PulseStrings,
): void {
  for (const result of answer.results) {
    const what =
      result.letters !== undefined
        ? result.letters
        : result.token === null
          ? `checkpoint`
          : `=${result.token}`;
    ok(`${what} ${sub}: ${w.written(result.outcome)}`);
  }
  // A write that stands while its board could not be rebuilt: a warning on stderr.
  if (answer.board_error !== undefined) process.stderr.write(`warning: ${answer.board_error}\n`);
}

export async function cmdBrainPulse(
  argv: string[],
  loadMcpShared: () => Promise<McpSharedOps>,
): Promise<number> {
  const first = argv[0];
  if (first === "trigger") return await cmdTrigger(argv.slice(1));
  if (first === "watch") return await cmdPulseWatch(argv.slice(1), loadMcpShared);
  if (first === "open") return await cmdPulseOpen(argv.slice(1));
  if (first === "order") return await cmdPulseOrder(argv.slice(1));
  if (first === "name") return await cmdPulseName(argv.slice(1));
  if (first === "adopt") return await cmdPulseAdopt(argv.slice(1));
  if (first === "move") return await cmdPulseMove(argv.slice(1));
  const sub = first === undefined || first.startsWith("--") ? "list" : first;
  if (!READS.has(sub) && !WRITES.has(sub)) return usageError(USAGE);
  const rest = first === undefined || first.startsWith("--") ? argv : argv.slice(1);
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(rest, SUB_FLAGS[sub]!);
  } catch (err) {
    // A flag another subcommand takes is never dropped silently.
    if (!(err instanceof CliError)) throw err;
    return usageError(`pulse ${sub}: ${err.message}; see \`o2b brain pulse --help\``);
  }
  const { flags, positional } = parsed;
  const json = Boolean(flags["json"]);
  const call: PulseCall = {
    caller: { project: null, session: null, authority: "human" },
    configPath: defaultConfigPath(),
    view: await pulseViewOperations(),
  };

  if (sub === "list") {
    if (positional.length > 0) return usageError("usage: o2b brain pulse [list] [--json]");
    const { pulseRead, ...listing } = await openPulse().groups("call", "listing");
    const answer = pulseRead(call, { scope: "all" });
    if (answer.status === "refused") return refuse(sub, answer, json);
    if (json) okJson({ ...answer });
    else if ("scope" in answer) printBoard(answer, listing);
    return 0;
  }
  if (sub === "show") {
    if (positional.length !== 1) return usageError("usage: o2b brain pulse show <token> [--json]");
    const { pulseRead, ...listing } = await openPulse().groups("call", "listing");
    const answer = pulseRead(call, { tokens: positional });
    if (answer.status === "refused") return refuse(sub, answer, json);
    if (!("items" in answer) || answer.items.length === 0) {
      const message = listing.PULSE_STRINGS.noSuchNumber(positional[0]!);
      // The refusal shape every other refusal of the verb prints.
      const unknown: PulseRefusal = {
        status: "refused",
        reason: "unknown-number",
        message,
        refusals: [
          {
            index: null,
            action: "show",
            number: positional[0]!,
            reason: "unknown-number",
            field: "number",
            message,
          },
        ],
      };
      return json ? refuse(sub, unknown, true) : fail(`pulse show: ${message}`);
    }
    if (json) {
      okJson({ ...answer });
      return 0;
    }
    for (const item of answer.items) printItem(item, listing);
    return 0;
  }

  const { pulseWrite, PULSE_STRINGS, PULSE_TEXT_FILE_MAX_BYTES } = await openPulse().groups(
    "call",
    "listing",
  );
  const change = changeOf(sub, positional, flags, PULSE_TEXT_FILE_MAX_BYTES);
  if (typeof change === "string") return usageError(change);
  const answer = pulseWrite(call, { changes: [change] });
  if (answer.status === "refused") return refuse(sub, answer, json);
  if (json) okJson({ ...answer });
  else printWrite(sub, answer, PULSE_STRINGS);
  return 0;
}
