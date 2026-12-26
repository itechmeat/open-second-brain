/**
 * `o2b` CLI entry point: the thin one (design o2b-y3bre).
 *
 * Every launcher, script and manifest names this file, so its path is
 * fixed. What it evaluates is not: this module answers what needs no
 * command body - no command (the usage banner), `-h`/`--help`, and
 * `--version`/`version` - and for every other command line it does the two
 * things that must happen before any handler runs (claims the origin
 * channel, decides the `--json` fallback envelope), then imports the body,
 * `dispatch.ts`, on demand. The body holds the command handlers and the
 * dispatcher; this file re-exports none of it, because a re-export would
 * evaluate the body for every invocation, `--version` included.
 *
 * What is imported statically here is evaluated by every `o2b` invocation
 * and stays light: the flag parser, the `--json` envelope, the version
 * verb, the origin channel and the stdout guard. A module that costs more
 * is imported where its one command needs it: the usage and help
 * renderers read the command manifest, which loads one registration file
 * per module, so the two arms that print help import them.
 * `tests/cli/entry-lazy.test.ts` pins that `--version`, `--help` and
 * `version` load neither the body nor the brain dispatcher nor the MCP
 * server.
 */

import { CliError } from "./argparse.ts";
import { exitWhenFlushed, installStdoutEpipeGuard, isEpipeError } from "./stdout-guard.ts";
import { ORIGIN_CHANNEL, setOriginChannel, type OriginChannel } from "../core/origin-channel.ts";
import { ownsInternalJson, wantsJsonFlag, withJsonFallback } from "./json-helpers.ts";
import { ROOT_VERSION_FLAG_TOKEN, cmdVersion } from "./version.ts";
import { ROOT_VERSION_FLAG } from "./registrations/compose.ts";

/** The command that hands this process over to the MCP transport. */
const MCP_COMMAND = "mcp";

/**
 * The verb the root `--version` flag is a synonym of.
 *
 * Read off the flag declaration rather than spelled again, because the
 * synonym is only a synonym while the two words agree. The dispatcher's
 * case for it stays a string literal, for the reason given there; that
 * the two spellings reach the same verb is what `tests/cli/version.test.ts`
 * pins.
 */
const VERSION_COMMAND = ROOT_VERSION_FLAG.name;

/**
 * Which origin channel this invocation is, derived from the command line
 * and from nothing else (Unit C, `src/core/origin-channel.ts`).
 *
 * Deriving it HERE, before any handler can run, is the point: there is no
 * flag that names the channel and no way to reach {@link setOriginChannel}
 * from a tool argument, so a record's channel is a fact about how the
 * process was started rather than a claim anyone made.
 *
 * `o2b tool-call` stays `cli` deliberately. It invokes an MCP tool
 * HANDLER, but the channel names the transport that carried the request,
 * and that transport was a shell.
 *
 * The import verbs are `brain.ts`'s to name (`BRAIN_IMPORT_VERB_PATHS`
 * lives beside the `switch` that dispatches them, so a renamed verb moves
 * both in one edit), so that dispatcher is imported for the one command
 * that can carry the `import` channel and for no other.
 */
async function originChannelForArgv(
  command: string,
  rest: ReadonlyArray<string>,
): Promise<OriginChannel> {
  if (command === MCP_COMMAND) return ORIGIN_CHANNEL.mcpTool;
  if (command === "brain" && (await import("./brain.ts")).isBrainImportVerb(rest)) {
    return ORIGIN_CHANNEL.import;
  }
  return ORIGIN_CHANNEL.cli;
}

/**
 * `o2b version` with the dispatcher's usage-error mapping, so the verb
 * answers here without the body and prints what `dispatchCommand` prints
 * for a usage error: `error: <message>` on stderr, exit 2, nothing on
 * stdout. Any other throw is the dispatcher's too: rethrown, loud.
 */
async function runVersion(rest: ReadonlyArray<string>): Promise<number> {
  try {
    return cmdVersion(rest);
  } catch (exc) {
    if (exc instanceof CliError) {
      process.stderr.write(`error: ${exc.message}\n`);
      return 2;
    }
    throw exc;
  }
}

export async function main(argv: ReadonlyArray<string>): Promise<number> {
  if (argv.length === 0) {
    // No command named: the terse banner, not the complete index. The
    // index is two hundred lines and would bury the fact that nothing
    // was asked for; the banner names where the index is.
    process.stdout.write((await import("./help-render.ts")).renderUsage());
    return 2;
  }
  if (argv[0] === "-h" || argv[0] === "--help") {
    process.stdout.write((await import("./help-render.ts")).renderHelp());
    return 0;
  }
  // The synonym of `o2b version`, REWRITTEN to the verb rather than
  // handled beside it. Routing both spellings through the one arm below
  // is what makes them answer identically: an arm of the flag's own also
  // skipped the usage-error mapping, so `o2b version latest` said
  // "error: version takes no positional arguments" and exited 2 while
  // `o2b --version latest` printed a stack trace and exited 1.
  const command = argv[0] === ROOT_VERSION_FLAG_TOKEN ? VERSION_COMMAND : argv[0]!;
  const rest = argv.slice(1);

  // Claim the origin channel for this process before anything can write.
  // The two help arms above return without writing, so they need none.
  setOriginChannel(await originChannelForArgv(command, rest));

  // Per-command --help support: print the dedicated help line plus generic.
  // The `brain` subcommand has its own dispatcher with per-verb help, so we
  // skip the generic shortcut and hand control over directly.
  if (
    rest.length === 1 &&
    (rest[0] === "-h" || rest[0] === "--help") &&
    command !== "aider" &&
    command !== "brain" &&
    command !== "vault" &&
    command !== "topic" &&
    // `view` prints its usage and how the owner runs `accept`.
    command !== "view" &&
    // `secrets` has its own two-line help (the env fallback's name read
    // is spelled there), so the generic URL stub would only bury it.
    command !== "secrets"
  ) {
    process.stdout.write(`${command}: see https://github.com/itechmeat/open-second-brain\n`);
    if (command === "uninstall") {
      process.stdout.write(
        "Read-only by default. Prints the Hermes commands you must run yourself " +
          "(this tool never touches ~/.hermes/config.yaml or the installed plugin). " +
          "With --apply-local it may remove the machine-local Open Second Brain " +
          "config directory only. Your vault and Markdown notes are never removed. " +
          "With --remove-cli it also removes the o2b, o2b-hook, o2b-mcp and vault-log " +
          "symlinks created by 'o2b install-cli'.\n",
      );
    }
    // The flags with which these commands are the owner's.
    const seat = command === "install" || command === "setup";
    const owners = command === "bootstrap" ? "--token and --rotate" : "--allow-writes with --apply";
    if (seat || command === "bootstrap") {
      const { OWNER_CALL_HELP } = await import("../core/store/constants.ts");
      process.stdout.write(`Of ${owners}:\n${OWNER_CALL_HELP}`);
    }
    return 0;
  }

  // `o2b version` is answered here, from the verb's own module, without
  // the body: it needs one constant, and the dispatcher it would run
  // through is the most expensive import in the CLI. It loses nothing by
  // skipping the envelope decision below: `version` renders its own JSON
  // and is never wrapped (`COMMANDS_WITH_INTERNAL_JSON`).
  if (command === VERSION_COMMAND) return await runVersion(rest);

  const { dispatchCommand } = await import("./dispatch.ts");
  const run = () => dispatchCommand(command, rest);
  if (wantsJsonFlag(rest) && !ownsInternalJson(command, rest)) {
    return await withJsonFallback(command, run);
  }
  return await run();
}

if (import.meta.main) {
  // O1 (t_2ed754d1): an early-closed stdout pipe (`o2b <listing> | head -1`)
  // must exit clean. The listener catches Bun's asynchronous closed-pipe
  // `error` event; the `.catch` covers a synchronous EPIPE throw. Every other
  // error keeps its existing loud failure.
  installStdoutEpipeGuard();
  main(process.argv.slice(2))
    // Exit only once stdout has handed its output over: an exit straight
    // after a large write cut it short in a pipe. stderr stays open.
    .then((code) => exitWhenFlushed(code))
    .catch((err: unknown) => {
      if (isEpipeError(err)) process.exit(0);
      throw err;
    });
}
