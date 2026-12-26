/**
 * Minimal argv parser used by the `o2b` CLI.
 *
 * Intentionally not a full argparse port — the CLI grammar is small and
 * stable, so a hand-written parser keeps the binary dependency-free
 * (KISS, parity with the legacy Python no-deps stance).
 *
 * Conventions:
 *   - Long flags only (`--name`, `--name=value`, `--name value`).
 *   - Boolean flags are recognised by name (no value follows).
 *   - Repeatable flags collect into arrays.
 *   - Positional args are returned as `_`.
 *
 * Throws `CliError` on bad input (unknown flag, missing required arg), and
 * `BlankValueError`, a `CliError`, for a flag given an empty value.
 */

import { homedir } from "node:os";
import { join, resolve, win32 } from "node:path";

export class CliError extends Error {}

/**
 * A flag was given an empty value or one of white space only, as an unset
 * shell variable does. Read as "not given", it would let the command act on
 * more than was asked for. The message names the flag and no value.
 */
export class BlankValueError extends CliError {
  constructor(flag: string) {
    super(`--${flag} was given without a value; give it one or leave the flag out`);
  }
}

/** Refuse a blank `value` of `flag`; for a command that reads its arguments itself. */
export function refuseBlankValue(flag: string, value: string): void {
  if (value.trim() === "") throw new BlankValueError(flag);
}

/**
 * The folder `--vault` names. A shell leaves the tilde of `--vault=~/notes`
 * as it is, and a host that starts `o2b` from a list of arguments runs no
 * shell, so a leading `~` arrives here. It is the home folder, as it is in
 * the configuration; read as a name it would be a folder `~` of whatever
 * directory the command runs in. The rule is the one of `expandTilde` in
 * `core/paths`, which the parser does not load.
 *
 * A relative one is made a full path, as the core does it for a vault of
 * the configuration (`fullVaultRoot` in `core/config.ts` has the reason). A
 * blank one stays blank for the command to refuse: it is no folder, and
 * least of all the one the command runs in.
 */
export function vaultFolder(given: string): string {
  if (given === "~") return homedir();
  const below = given.startsWith("~/") || (process.platform === "win32" && given.startsWith("~\\"));
  if (below) return join(homedir(), given.slice(2));
  const named = given.trimStart();
  if (named === "" || win32.isAbsolute(given)) return given;
  // White space before a full path is none of it; in a relative name it is part of the name.
  return resolve(win32.isAbsolute(named) ? named : given);
}

export interface FlagSpec {
  readonly type: "string" | "boolean" | "string-array";
  readonly required?: boolean;
  /** Default value for `string` flags. */
  readonly default?: string;
  /**
   * A blank value of this flag means something of its own (records without a
   * device, a field that is emptied) and reaches the command. Without the
   * mark a blank is refused.
   */
  readonly blank?: true;
}

export type FlagsSchema = Record<string, FlagSpec>;

export interface ParsedArgs {
  readonly flags: Record<string, string | boolean | string[] | undefined>;
  readonly positional: string[];
}

/** The `--config` the router read for this command line, or `undefined` when it routed none. */
let routedConfig: () => { readonly given?: string | undefined } | undefined = () => undefined;

/**
 * Tell the parser where the router keeps the config of the command line.
 * The dispatcher does it when it loads: the parser itself is loaded by
 * every command, `--version` included, and stays free of the core.
 */
export function readRoutedConfigFrom(read: typeof routedConfig): void {
  routedConfig = read;
}

/**
 * Refuse a command line on which this parse and the router see two values
 * of `--config`. The router reads it before any command is known, without
 * the command's flags: a flag that takes `--` or `--config` itself as its
 * value makes the two disagree, and the run would stand under one brain
 * while the command acts on another.
 */
function refuseAmbiguousConfig(parsed: unknown): void {
  const line = routedConfig();
  if (line === undefined || line.given === parsed) return;
  throw new CliError(
    "--config cannot be read here: another flag takes `--` or `--config` as its value; " +
      "write that value as --<flag>=<value>",
  );
}

/**
 * Parse argv-tail for one subcommand. `argv` should be everything AFTER the
 * subcommand name. Unknown flags raise `CliError`, a blank value of a flag
 * its schema does not mark `blank` raises `BlankValueError`.
 */
export function parseFlags(argv: ReadonlyArray<string>, schema: FlagsSchema): ParsedArgs {
  const effectiveSchema: FlagsSchema =
    schema["json"] !== undefined ? schema : { ...schema, json: { type: "boolean" } };
  const flags: Record<string, string | boolean | string[] | undefined> = {};
  const positional: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i]!;
    if (tok === "--") {
      for (let j = i + 1; j < argv.length; j++) positional.push(argv[j]!);
      break;
    }
    if (tok.startsWith("--")) {
      const eqIdx = tok.indexOf("=");
      const name = eqIdx === -1 ? tok.slice(2) : tok.slice(2, eqIdx);
      const inlineVal = eqIdx === -1 ? null : tok.slice(eqIdx + 1);
      // Own names only: `--constructor` or `--__proto__` is an unknown flag.
      const spec = Object.hasOwn(effectiveSchema, name) ? effectiveSchema[name] : undefined;
      if (!spec) {
        throw new CliError(`unknown flag: --${name}`);
      }
      if (spec.type === "boolean") {
        if (inlineVal !== null) {
          throw new CliError(`flag --${name} does not accept a value`);
        }
        flags[name] = true;
        continue;
      }
      let value: string;
      if (inlineVal !== null) {
        value = inlineVal;
      } else {
        const next = argv[++i];
        if (next === undefined) throw new CliError(`flag --${name} requires a value`);
        value = next;
      }
      if (spec.blank !== true) refuseBlankValue(name, value);
      if (spec.type === "string") {
        flags[name] = name === "vault" ? vaultFolder(value) : value;
      } else {
        const arr = (flags[name] as string[] | undefined) ?? [];
        arr.push(value);
        flags[name] = arr;
      }
      continue;
    }
    positional.push(tok);
  }
  refuseAmbiguousConfig(flags["config"]);

  // Apply defaults and check required flags.
  for (const [name, spec] of Object.entries(effectiveSchema)) {
    if (flags[name] === undefined) {
      if (spec.type === "string" && spec.default !== undefined) {
        flags[name] = spec.default;
      } else if (spec.required) {
        throw new CliError(`missing required flag: --${name}`);
      }
    }
  }
  return { flags, positional };
}
