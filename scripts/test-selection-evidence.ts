/**
 * Execution evidence of a CI run.
 *
 *   bun scripts/test-selection-evidence.ts shard --platform <linux|windows> --shard <k>
 *     --mode <affected|full|recovery> --junit-dir <d> [--observed <file>] --exit-code <n>
 *     --out <evidence-shard.json>
 *   bun scripts/test-selection-evidence.ts record --plan <file|absent> --envelope <file|absent>
 *     --shards-dir <dir> --results <json|file> [--base <sha>] --out <file>
 *
 * `shard` turns one shard's per-invocation JUnit reports and its exit code
 * into evidence; in-flight records of `O2B_TEST_INFLIGHT_DIR` become
 * suspects when the run stopped or left no report. `record` binds one
 * attempt's plan to what its shards observed. The identity of the run
 * comes from `--repository`, `--workflow`, `--event`, `--run-id`,
 * `--attempt` and `--head`, or from the GitHub Actions environment. A
 * record that cannot be built is written as unavailable, never guessed.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import {
  buildRecord,
  INFLIGHT_DIR_ENV,
  readShardEvidence,
  type RecordIdentity,
  shardEvidence,
  UNKNOWN_EXIT,
  unavailableRecord,
} from "./test-selection/audit/evidence.ts";

/** Flags of the form `--name value`; a flag given twice is an error. */
export function parseFlags(args: ReadonlyArray<string>): Map<string, string> {
  const flags = new Map<string, string>();
  for (let index = 0; index < args.length; index += 2) {
    const name = args[index]!;
    const value = args[index + 1];
    if (!name.startsWith("--") || value === undefined)
      throw new Error(`expected --flag value at ${name}`);
    if (flags.has(name.slice(2))) throw new Error(`${name} was given twice`);
    flags.set(name.slice(2), value);
  }
  return flags;
}

function required(flags: Map<string, string>, name: string): string {
  const value = flags.get(name);
  if (value === undefined || value === "") throw new Error(`--${name} is required`);
  return value;
}

function write(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function readOptional(path: string): string | null {
  return path === "absent" || !existsSync(path) ? null : readFileSync(path, "utf8");
}

function identityOf(flags: Map<string, string>): RecordIdentity {
  const env = process.env;
  const pick = (flag: string, variable: string): string => flags.get(flag) ?? env[variable] ?? "";
  return {
    repository: pick("repository", "GITHUB_REPOSITORY"),
    workflow: pick("workflow", "GITHUB_WORKFLOW_REF"),
    event: pick("event", "GITHUB_EVENT_NAME"),
    runId: pick("run-id", "GITHUB_RUN_ID"),
    attempt: pick("attempt", "GITHUB_RUN_ATTEMPT"),
    head: pick("head", "GITHUB_SHA"),
  };
}

function shard(flags: Map<string, string>): number {
  const platform = required(flags, "platform");
  if (platform !== "linux" && platform !== "windows")
    throw new Error(`unknown platform ${platform}`);
  const id = Number(required(flags, "shard"));
  // An exit status the step could not capture (`unknown`) is kept as -1,
  // which makes the evidence incomplete rather than failing to record it.
  const given = Number(required(flags, "exit-code"));
  const exitCode = Number.isInteger(given) ? given : UNKNOWN_EXIT;
  if (!Number.isInteger(id) || id < 1) throw new Error("--shard must be a positive integer");
  const observed = flags.get("observed");
  write(
    required(flags, "out"),
    shardEvidence({
      platform,
      shard: id,
      mode: required(flags, "mode"),
      junitDir: required(flags, "junit-dir"),
      exitCode,
      ...(observed === undefined ? {} : { observedFile: observed }),
      inflightDir: process.env[INFLIGHT_DIR_ENV],
    }),
  );
  return 0;
}

function record(flags: Map<string, string>): number {
  const out = required(flags, "out");
  const identity = identityOf(flags);
  try {
    const { shards, problems } = readShardEvidence(required(flags, "shards-dir"));
    // `--results` is the JSON of the `needs` context, or the path of a file holding it.
    const given = required(flags, "results");
    const results = JSON.parse(existsSync(given) ? readFileSync(given, "utf8") : given) as Record<
      string,
      unknown
    >;
    const base = flags.get("base");
    const built = buildRecord({
      identity,
      planBytes: readOptional(required(flags, "plan")),
      envelopeBytes: readOptional(required(flags, "envelope")),
      shards,
      results,
      ...(base === undefined || base === "" ? {} : { base }),
    });
    write(
      out,
      problems.length === 0
        ? built
        : { ...built, planProblems: [...built.planProblems, ...problems] },
    );
  } catch (error) {
    write(out, unavailableRecord(identity, (error as Error).message));
  }
  return 0;
}

export function main(args: ReadonlyArray<string>): number {
  const [command, ...rest] = args;
  try {
    const flags = parseFlags(rest);
    if (command === "shard") return shard(flags);
    if (command === "record") return record(flags);
    throw new Error(`unknown command ${String(command)}; expected shard or record`);
  } catch (error) {
    process.stderr.write(`test-selection-evidence: ${(error as Error).message}\n`);
    return 2;
  }
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
