/**
 * `o2b brain pulse` (design D9): the owner works the pulse board
 * from a terminal.
 *
 *  - bare, or `list`: every group; `--json` is the tool's read of every group;
 *  - `show <number>`: the full item, archived and displaced included;
 *  - `answer <number> <text>` (or `--text-file <path>`): the owner's answer;
 *  - `done <number>` and `withdraw <number>`, with `--note`, `--keep-until`
 *    and `--checkpoint`;
 *  - `reopen <number> --reason <text>`;
 *  - `checkpoint <label> --project <key>`: a label reached for a group;
 *  - `trigger test`: run this machine's change command once with a sample
 *    change and print its exit status and output (design D7);
 *  - `trigger run`: the change command's dispatcher, which a board change
 *    starts in the background on a machine with a command.
 *
 * Every write runs the shared handler with human authority, the tree's
 * rule for an `o2b` run, and is refused `child-session` in a child
 * session like the tool. The verb has no group rule: it may change any
 * item. Exit 0 on success, 1 on a refusal, 2 on a usage error.
 */

import { readFileSync, statSync } from "node:fs";

import {
  PULSE_TEXT_FILE_MAX_BYTES,
  PULSE_TRIGGER_TEST_BUFFER,
  PULSE_TRIGGER_TEST_OUTPUT_CHARS,
} from "../../../core/pulse/constants.ts";
import {
  pulseRead,
  pulseWrite,
  openPulseStore,
  type PulseCall,
  type PulseReadAnswer,
  type PulseRefusal,
  type PulseWriteAnswer,
} from "../../../core/pulse/handler.ts";
import type { PulseChangeInput, ChangeRefusal } from "../../../core/pulse/outcomes.ts";
import type { CompactItem, FullItem } from "../../../core/pulse/read.ts";
import {
  pulseCommandFailure,
  runPulseDispatcher,
  testPulseCommand,
} from "../../../core/pulse/trigger-run.ts";
import { defaultConfigPath } from "../../../core/config.ts";
import type { FlagsSchema } from "../../argparse.ts";
import { CliError, fail, ok, okJson, parse, usageError } from "../helpers.ts";

const WRITES = new Set(["answer", "done", "withdraw", "reopen", "checkpoint"]);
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
  answer: { ...JSON_FLAG, "text-file": { type: "string" } },
  done: CLOSE_FLAGS,
  withdraw: CLOSE_FLAGS,
  reopen: { ...JSON_FLAG, reason: { type: "string" } },
  checkpoint: { ...JSON_FLAG, project: { type: "string" } },
};

/** The text of `--text-file`, its final line break dropped, or a usage error message naming the path. */
function readTextFile(path: string): { readonly text: string } | { readonly error: string } {
  const cannot = (why: string) => ({ error: `--text-file ${path} cannot be read: ${why}` });
  try {
    const stat = statSync(path);
    if (!stat.isFile()) return cannot("it is not a file");
    if (stat.size > PULSE_TEXT_FILE_MAX_BYTES) {
      return cannot(
        `it holds ${stat.size} bytes, more than the ${PULSE_TEXT_FILE_MAX_BYTES} an answer can`,
      );
    }
    return { text: readFileSync(path, "utf8").replace(/\r?\n$/, "") };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return cannot(code ?? (err instanceof Error ? err.message : String(err)));
  }
}

const USAGE =
  "usage: o2b brain pulse [list|show|answer|done|withdraw|reopen|checkpoint|trigger] [args]; " +
  "see `o2b brain help pulse`";

const TRIGGER_USAGE = "usage: o2b brain pulse trigger test [--json] | trigger run";

/** The first characters of a captured stream, as `trigger test` prints them. */
const head = (text: string): string => text.slice(0, PULSE_TRIGGER_TEST_OUTPUT_CHARS);

/** `trigger test` and `trigger run` (design D7). */
async function cmdTrigger(argv: ReadonlyArray<string>): Promise<number> {
  const [sub, ...rest] = argv;
  const configPath = defaultConfigPath();
  if (sub === "run") {
    if (rest.length > 0) return usageError(TRIGGER_USAGE);
    const opened = openPulseStore(configPath);
    if (opened.store === null) return fail(`pulse trigger run: ${opened.cause}`);
    return await runPulseDispatcher(opened.store, { configPath, now: Date.now });
  }
  if (sub !== "test") return usageError(TRIGGER_USAGE);
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse([...rest], JSON_FLAG);
  } catch (err) {
    // A flag `trigger test` does not take is a usage error, as for every subcommand.
    if (!(err instanceof CliError)) throw err;
    return usageError(`pulse trigger test: ${err.message}; see \`o2b brain help pulse\``);
  }
  const { flags, positional } = parsed;
  if (positional.length > 0) return usageError(TRIGGER_USAGE);
  const opened = openPulseStore(configPath);
  const tested = await testPulseCommand(opened.store, configPath);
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
      return "<number>";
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
  return `${refusal.reason} (${flag}): ${message}`;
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

function itemLine(item: CompactItem): string {
  const waiting = item.waiting === null ? "" : ` ${item.waiting}`;
  const stale = item.stale ? " stale" : "";
  const deadline = item.deadline === null ? "" : ` (by ${item.deadline})`;
  return `  =${item.number} ${item.kind} ${item.state}${waiting}${stale}: ${item.summary}${deadline} [${item.agent}]`;
}

function printBoard(answer: Extract<PulseReadAnswer, { scope: unknown }>): void {
  if (answer.groups.length === 0) ok("the pulse board is empty");
  for (const group of answer.groups) {
    ok(group.project);
    if (group.lines.now !== null) ok(`  now: ${group.lines.now}`);
    if (group.lines.recent.length > 0) ok(`  recent: ${group.lines.recent.join("; ")}`);
    if (group.lines.next.length > 0) ok(`  next: ${group.lines.next.join("; ")}`);
    for (const item of group.items) ok(itemLine(item));
    if (group.more > 0) ok(`  +${group.more} more`);
  }
  if (answer.incomplete !== undefined) {
    // A partial read is a warning beside the board, on stderr.
    process.stderr.write(
      `warning: ${answer.incomplete.join(", ")} could not be read whole, so the board may be ` +
        "incomplete; run `o2b brain doctor`\n",
    );
  }
}

function printItem(item: FullItem): void {
  ok(`=${item.number} ${item.kind}, ${item.state} (round ${item.round}), project ${item.project}`);
  ok(`  summary: ${item.summary}`);
  if (item.details !== null) ok(`  details: ${item.details.replaceAll("\n", "\n    ")}`);
  if (item.waiting !== null) ok(`  waiting: ${item.waiting}`);
  if (item.meanwhile !== null) ok(`  meanwhile: ${item.meanwhile}`);
  if (item.deadline !== null) ok(`  deadline: ${item.deadline}`);
  if (item.key !== null) ok(`  key: ${item.key}`);
  ok(
    `  agent: ${item.agent} on ${item.device}; raised ${item.raised_at}, updated ${item.updated_at}`,
  );
  if (item.former_numbers.length > 0) ok(`  former numbers: ${item.former_numbers.join(", ")}`);
  if (item.displaced) ok("  displaced: its device renumbers it at its next board write");
  if (item.stale) ok("  stale");
  if (item.archived) ok("  archived");
  if (item.keep_until !== null) ok(`  kept until: ${item.keep_until}`);
  if (item.checkpoint !== null) ok(`  kept until checkpoint: ${item.checkpoint}`);
  for (const answer of item.answers) {
    ok(`  answer, round ${answer.round}, ${answer.authority}, ${answer.at}: ${answer.text}`);
  }
}

/** The change a write subcommand asks for, or a usage error message. */
function changeOf(
  sub: string,
  positional: ReadonlyArray<string>,
  flags: Record<string, unknown>,
): PulseChangeInput | string {
  const str = (name: string): string | undefined =>
    typeof flags[name] === "string" ? (flags[name] as string) : undefined;
  switch (sub) {
    case "answer": {
      const file = str("text-file");
      if (positional.length !== (file === undefined ? 2 : 1))
        return "usage: o2b brain pulse answer <number> <text> | --text-file <path>";
      if (file === undefined)
        return { action: "answer", number: positional[0]!, text: positional[1]! };
      const read = readTextFile(file);
      if ("error" in read) return read.error;
      return { action: "answer", number: positional[0]!, text: read.text };
    }
    case "done":
    case "withdraw": {
      if (positional.length !== 1)
        return `usage: o2b brain pulse ${sub} <number> [--note <text>] [--keep-until <YYYY-MM-DD>] [--checkpoint <label>]`;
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
        return "usage: o2b brain pulse reopen <number> --reason <text>";
      return { action: "reopen", number: positional[0]!, reason: str("reason") };
    default:
      if (positional.length !== 1 || str("project") === undefined)
        return "usage: o2b brain pulse checkpoint <label> --project <key>";
      return { action: "checkpoint", label: positional[0]!, project: str("project") };
  }
}

function printWrite(sub: string, answer: Extract<PulseWriteAnswer, { status: "ok" }>): void {
  for (const result of answer.results) {
    const what = result.number === null ? `checkpoint` : `=${result.number}`;
    ok(`${what} ${sub}: ${result.outcome}`);
  }
  // A write that stands while its board could not be rebuilt: a warning on stderr.
  if (answer.board_error !== undefined) process.stderr.write(`warning: ${answer.board_error}\n`);
}

export async function cmdBrainPulse(argv: string[]): Promise<number> {
  const first = argv[0];
  if (first === "trigger") return await cmdTrigger(argv.slice(1));
  const sub = first === undefined || first.startsWith("--") ? "list" : first;
  if (!READS.has(sub) && !WRITES.has(sub)) return usageError(USAGE);
  const rest = first === undefined || first.startsWith("--") ? argv : argv.slice(1);
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(rest, SUB_FLAGS[sub]!);
  } catch (err) {
    // A flag another subcommand takes is never dropped silently.
    if (!(err instanceof CliError)) throw err;
    return usageError(`pulse ${sub}: ${err.message}; see \`o2b brain help pulse\``);
  }
  const { flags, positional } = parsed;
  const json = Boolean(flags["json"]);
  const call: PulseCall = {
    caller: { group: null, session: null, authority: "human" },
    configPath: defaultConfigPath(),
  };

  if (sub === "list") {
    if (positional.length > 0) return usageError("usage: o2b brain pulse [list] [--json]");
    const answer = pulseRead(call, { scope: "all" });
    if (answer.status === "refused") return refuse(sub, answer, json);
    if (json) okJson({ ...answer });
    else if ("scope" in answer) printBoard(answer);
    return 0;
  }
  if (sub === "show") {
    if (positional.length !== 1) return usageError("usage: o2b brain pulse show <number> [--json]");
    const answer = pulseRead(call, { numbers: positional });
    if (answer.status === "refused") return refuse(sub, answer, json);
    if (!("items" in answer) || answer.items.length === 0) {
      const message = `no item has the number ${positional[0]}`;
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
    for (const item of answer.items) printItem(item);
    return 0;
  }

  const change = changeOf(sub, positional, flags);
  if (typeof change === "string") return usageError(change);
  const answer = pulseWrite(call, { changes: [change] });
  if (answer.status === "refused") return refuse(sub, answer, json);
  if (json) okJson({ ...answer });
  else printWrite(sub, answer);
  return 0;
}
