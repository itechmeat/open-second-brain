/**
 * The daily audit of a failed scheduled CI run, and the scheduled verdict.
 *
 *   bun scripts/test-selection-audit.ts --repository <owner/name> --run-id <n> --head <sha>
 *     --platform <linux|windows> --failures <dir> --jobs <file> [--good <rev>] --out <dir>
 *
 * `--jobs` names a JSON list of failed job names, or the JSON of the
 * `needs` context, whose jobs that neither succeeded nor were skipped count
 * as failed.
 *   bun scripts/test-selection-audit.ts verdict --event <name> --full-suite <result>
 *   bun scripts/test-selection-audit.ts should-audit --event <name> --full-suite <result>
 *
 * The audit writes `selection-audit.json` and `summary.md` into `--out` and
 * exits 0 once its verdicts are recorded, unattributed ones included; it
 * exits nonzero only on an internal error. It reads GitHub with GET
 * requests only, through the job token in `GITHUB_TOKEN`. `verdict` exits
 * 1 for a scheduled run whose complete result is missing or unsuccessful,
 * whatever the audit did; `should-audit` prints `true` or `false`.
 *
 * Options for a bounded or substituted replay: `--repo <dir>` (the checkout
 * with history, default the working directory), `--temp <dir>` (default
 * `RUNNER_TEMP` or the system temp directory), `--bun-version <x.y.z>`
 * (default 1.4.4), `--per-command-ms`, `--total-ms`, `--disk-bytes`,
 * `--install-command <json argv>|none`, `--test-command <json argv with
 * {file} and {report}>` and `--api-fixture <json file>` (a read-only answer
 * per request path, for a run without network access).
 */

import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";

import { hostPlatform, runAudit } from "./test-selection/audit/audit.ts";
import { fetchTransport, type ReadOnlyTransport } from "./test-selection/audit/github.ts";
import {
  bunTestCommand,
  DEFAULT_BUDGETS,
  frozenInstall,
  Replayer,
  type ReplayOptions,
} from "./test-selection/audit/replay.ts";
import { scheduledVerdict, shouldAudit } from "./test-selection/audit/verdict.ts";
import { parseFlags } from "./test-selection-evidence.ts";

/** The runner version CI pins. */
export const CI_BUN_VERSION = "1.4.4";

function required(flags: Map<string, string>, name: string): string {
  const value = flags.get(name);
  if (value === undefined || value === "") throw new Error(`--${name} is required`);
  return value;
}

/** A transport that answers from a file: `{ "<path>": { "status": n, "json": ..., "base64": "..." } }`. */
export function fixtureTransport(path: string): ReadOnlyTransport {
  const answers = JSON.parse(readFileSync(path, "utf8")) as Record<
    string,
    { status?: number; json?: unknown; base64?: string }
  >;
  return {
    async get(request) {
      const answer = answers[request];
      if (answer === undefined) return { status: 404, body: new Uint8Array() };
      const body =
        answer.base64 !== undefined
          ? new Uint8Array(Buffer.from(answer.base64, "base64"))
          : new TextEncoder().encode(JSON.stringify(answer.json ?? null));
      return { status: answer.status ?? 200, body };
    },
  };
}

function argv(json: string): string[] {
  const value: unknown = JSON.parse(json);
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    !value.every((part) => typeof part === "string")
  ) {
    throw new Error(`expected a JSON list of strings, got ${json}`);
  }
  return value;
}

function number(flags: Map<string, string>, name: string, fallback: number): number {
  const value = flags.get(name);
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0)
    throw new Error(`--${name} must be a positive number`);
  return parsed;
}

function replayOptions(flags: Map<string, string>): Omit<ReplayOptions, "repo"> {
  const install = flags.get("install-command");
  const test = flags.get("test-command");
  return {
    tempParent: flags.get("temp") ?? process.env["RUNNER_TEMP"] ?? tmpdir(),
    install:
      install === "none" ? null : install === undefined ? frozenInstall : () => argv(install),
    test:
      test === undefined
        ? bunTestCommand
        : (_dir, file, report) =>
            argv(test).map((part) =>
              part.replaceAll("{file}", file).replaceAll("{report}", report),
            ),
    budgets: {
      perCommandMs: number(flags, "per-command-ms", DEFAULT_BUDGETS.perCommandMs),
      totalMs: number(flags, "total-ms", DEFAULT_BUDGETS.totalMs),
      diskBytes: number(flags, "disk-bytes", DEFAULT_BUDGETS.diskBytes),
    },
  };
}

/** Results that mean a job did what it should. */
const PASSING_RESULTS: ReadonlySet<string> = new Set(["success", "skipped"]);

/**
 * The failed jobs named by `path`: a JSON list of job names, or the JSON of
 * the `needs` context, whose jobs with any result but success or skipped
 * are taken by id.
 */
export function readJobs(path: string): string[] {
  if (!existsSync(path)) return [];
  const value: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (Array.isArray(value)) {
    return value.map((entry) =>
      typeof entry === "string" ? entry : String((entry as { name?: unknown }).name ?? ""),
    );
  }
  if (typeof value !== "object" || value === null)
    throw new Error("--jobs must name a JSON list or object");
  return Object.entries(value as Record<string, unknown>)
    .filter(([, need]) => {
      const result =
        typeof need === "string" ? need : (need as { result?: unknown } | null)?.result;
      return !PASSING_RESULTS.has(String(result));
    })
    .map(([job]) => job)
    .toSorted();
}

async function audit(flags: Map<string, string>): Promise<number> {
  const platform = required(flags, "platform");
  if (platform !== "linux" && platform !== "windows")
    throw new Error(`unknown platform ${platform}`);
  const repo = flags.get("repo") ?? process.cwd();
  const fixture = flags.get("api-fixture");
  const transport =
    fixture === undefined ? fetchTransport(process.env["GITHUB_TOKEN"]) : fixtureTransport(fixture);
  const replay = replayOptions(flags);
  const replayer = new Replayer({ ...replay, repo });
  const stop = (code: number) => () => {
    replayer.close();
    process.exit(code);
  };
  process.once("SIGINT", stop(130));
  process.once("SIGTERM", stop(143));
  const good = flags.get("good");
  try {
    await runAudit(
      {
        repository: required(flags, "repository"),
        runId: required(flags, "run-id"),
        head: required(flags, "head"),
        platform,
        failuresDir: required(flags, "failures"),
        jobs: readJobs(required(flags, "jobs")),
        ...(good === undefined ? {} : { good }),
        out: required(flags, "out"),
        transport,
        repo,
        replay,
        nativePlatform: hostPlatform(),
        runner: { expected: flags.get("bun-version") ?? CI_BUN_VERSION, actual: Bun.version },
      },
      replayer,
    );
  } finally {
    replayer.close();
  }
  return 0;
}

export async function main(args: ReadonlyArray<string>): Promise<number> {
  const [first, ...rest] = args;
  try {
    if (first === "verdict" || first === "should-audit") {
      const flags = parseFlags(rest);
      const event = required(flags, "event");
      const fullSuite = flags.get("full-suite");
      if (first === "should-audit") {
        process.stdout.write(`${shouldAudit(event, fullSuite)}\n`);
        return 0;
      }
      const verdict = scheduledVerdict(event, fullSuite);
      process.stdout.write(`${verdict.message}\n`);
      return verdict.pass ? 0 : 1;
    }
    return await audit(parseFlags(args));
  } catch (error) {
    process.stderr.write(`test-selection-audit: ${(error as Error).message}\n`);
    return 2;
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
