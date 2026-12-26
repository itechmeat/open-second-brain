/**
 * `o2b discipline` subcommand dispatcher.
 *
 * Routes the plain discipline report command.
 */

import { defaultConfigPath, resolveVault } from "../core/config.ts";
import { runDisciplineReport } from "../core/discipline/report.ts";
import { CliError, refuseBlankValue, vaultFolder } from "./argparse.ts";

const NO_VAULT_ERROR =
  "error: no vault configured. Pass --vault <path> explicitly, " +
  "set VAULT_DIR in the environment, or run " +
  "`o2b init --vault <path> ...` first to persist a default.";

function resolveDisciplineVault(flagVal: string | undefined, configPath: string | null): string {
  const vault = flagVal ?? resolveVault(configPath ?? undefined);
  if (vault === null || vault === undefined) {
    process.stderr.write(NO_VAULT_ERROR + "\n");
    throw new Error(NO_VAULT_ERROR);
  }
  return vault;
}

export async function disciplineReportVerb(vault: string): Promise<number> {
  const res = runDisciplineReport({ configPath: defaultConfigPath(), vault });
  if (res.status === "disabled") {
    process.stderr.write(
      "o2b discipline report: discipline_report disabled in Brain/_brain.yaml\n",
    );
    return 0;
  }
  process.stdout.write(res.text + "\n");
  return 0;
}

/** `--vault` and `--config`, in either spelling. */
const VALUE_FLAG_RE = /^--(vault|config)(?:=(.*))?$/s;

/**
 * The `--vault` of the command line, the last one when it is given twice.
 * `--config` is read by the router and only checked here: a blank value of
 * either is refused, as the flag parser of the other commands refuses it.
 */
function givenVault(argv: ReadonlyArray<string>): string | undefined {
  let vault: string | undefined;
  for (let i = 0; i < argv.length && argv[i] !== "--"; i++) {
    const match = VALUE_FLAG_RE.exec(argv[i]!);
    if (match === null) continue;
    const name = match[1]!;
    const value = match[2] ?? argv[++i];
    if (value === undefined) throw new CliError(`flag --${name} requires a value`);
    refuseBlankValue(name, value);
    if (name === "vault") vault = vaultFolder(value);
  }
  return vault;
}

export async function handleDisciplineSubcommand(argv: ReadonlyArray<string>): Promise<number> {
  const verb = argv[0];

  switch (verb) {
    case "report":
      return await disciplineReportVerb(
        resolveDisciplineVault(givenVault(argv), defaultConfigPath()),
      );
    default:
      process.stderr.write(`error: unknown discipline subcommand: ${verb ?? "(none)"}\n`);
      return 2;
  }
}
