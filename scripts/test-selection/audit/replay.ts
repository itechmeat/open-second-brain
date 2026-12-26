/**
 * Bounded replay of one failed test file at one revision.
 *
 * Each revision is materialized and installed at most once, in temporary
 * storage under one root this replayer owns, with that revision's own
 * `scripts` first on PATH and the registry install required, as on CI.
 * Every command runs in a process group of its own under a per-command
 * bound and the audit's total time budget, and the temporary data is
 * measured against its disk budget. Closing or aborting kills every child
 * group still alive and removes the whole root, so nothing outlives the
 * audit, also when it is interrupted.
 */

import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { delimiter, join } from "node:path";

import { type FailedTest, readReport } from "./junit.ts";

export interface ReplayBudgets {
  /** The bound of each file run and each other command. */
  readonly perCommandMs: number;
  /** The bound of the whole audit, from the replayer's creation. */
  readonly totalMs: number;
  /** The bound of the temporary data of this platform. */
  readonly diskBytes: number;
}

export const DEFAULT_BUDGETS: ReplayBudgets = {
  perCommandMs: 120_000,
  totalMs: 20 * 60_000,
  diskBytes: 5 * 1024 ** 3,
};

export type Outcome =
  | { readonly kind: "pass" }
  | { readonly kind: "fail"; readonly failed: ReadonlyArray<FailedTest> }
  | { readonly kind: "absent" }
  | { readonly kind: "inconclusive"; readonly reason: string }
  | { readonly kind: "exhausted"; readonly reason: string };

export interface ReplayOptions {
  /** The repository with the history to materialize from. */
  readonly repo: string;
  /** The parent of the replayer's own temporary root. */
  readonly tempParent: string;
  /** The install command of a materialized revision, or `null` for none. */
  readonly install: ((dir: string) => string[]) | null;
  /** The command that runs one file and writes a JUnit report. */
  readonly test: (dir: string, file: string, report: string) => string[];
  readonly budgets?: ReplayBudgets;
  /** The environment the commands start from; this process's when absent. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly now?: () => number;
}

/** The default file command: the pinned runner on exactly that path, with a JUnit report. */
export function bunTestCommand(dir: string, file: string, report: string): string[] {
  void dir;
  return [
    process.execPath,
    "test",
    `./${file}`,
    "--reporter=junit",
    `--reporter-outfile=${report}`,
    "--timeout",
    "30000",
  ];
}

/** The default install: the revision's frozen dependencies. */
export function frozenInstall(dir: string): string[] {
  void dir;
  return [process.execPath, "install", "--frozen-lockfile"];
}

const POSIX = process.platform !== "win32";
const OUTPUT_LIMIT = 64 * 1024;

function killGroup(pid: number): void {
  if (POSIX) {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      // Nothing left in the group.
    }
    return;
  }
  spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
}

/** The size in bytes of every regular file below `path`, links not followed. */
export function treeBytes(path: string): number {
  const stats = lstatSync(path, { throwIfNoEntry: false });
  if (stats === undefined) return 0;
  if (!stats.isDirectory()) return stats.size;
  let total = 0;
  for (const name of readdirSync(path)) total += treeBytes(join(path, name));
  return total;
}

interface CommandResult {
  readonly code: number | null;
  readonly timedOut: boolean;
  readonly output: string;
}

type Revision = { readonly dir: string } | { readonly failed: Outcome };

export class Replayer {
  readonly root: string;
  /** How often each revision was installed, by full id. */
  readonly installs = new Map<string, number>();
  private readonly revisions = new Map<string, Revision>();
  private readonly children = new Set<ChildProcess>();
  private readonly budgets: ReplayBudgets;
  private readonly now: () => number;
  private readonly started: number;
  private diskExhausted = false;
  private reports = 0;
  private closed = false;

  constructor(private readonly options: ReplayOptions) {
    this.budgets = options.budgets ?? DEFAULT_BUDGETS;
    this.now = options.now ?? Date.now;
    this.started = this.now();
    mkdirSync(options.tempParent, { recursive: true });
    this.root = mkdtempSync(join(options.tempParent, "audit-"));
  }

  private remainingMs(): number {
    return this.budgets.totalMs - (this.now() - this.started);
  }

  private baseEnv(): Record<string, string> {
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(this.options.env ?? process.env)) {
      if (value !== undefined) env[key] = value;
    }
    return env;
  }

  /** The environment of commands in `dir`: its `scripts` first on PATH, the registry install required. */
  private envFor(dir: string): Record<string, string> {
    const env = this.baseEnv();
    const pathKey = Object.keys(env).find((key) => key.toUpperCase() === "PATH") ?? "PATH";
    env[pathKey] = [join(dir, "scripts"), env[pathKey] ?? ""]
      .filter((part) => part !== "")
      .join(delimiter);
    env["O2B_REQUIRE_REGISTRY_INSTALL"] = "1";
    return env;
  }

  private command(
    argv: ReadonlyArray<string>,
    cwd: string,
    env: Record<string, string>,
  ): Promise<CommandResult | Outcome> {
    const remaining = this.remainingMs();
    if (this.closed) return Promise.resolve({ kind: "exhausted", reason: "the audit was stopped" });
    if (remaining <= 0) {
      return Promise.resolve({ kind: "exhausted", reason: "the audit time budget is exhausted" });
    }
    const bound = Math.min(this.budgets.perCommandMs, remaining);
    const byTotal = bound < this.budgets.perCommandMs;
    return new Promise((resolve) => {
      const child = spawn(argv[0]!, argv.slice(1), {
        cwd,
        env,
        detached: POSIX,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
      this.children.add(child);
      let output = "";
      const take = (chunk: string): void => {
        if (output.length < OUTPUT_LIMIT) output += chunk;
      };
      // Each stream decodes across its own pieces.
      child.stdout?.setEncoding("utf8").on("data", take);
      child.stderr?.setEncoding("utf8").on("data", take);
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        if (child.pid !== undefined) killGroup(child.pid);
      }, bound);
      const finish = (code: number | null): void => {
        clearTimeout(timer);
        if (child.pid !== undefined) killGroup(child.pid);
        this.children.delete(child);
        if (this.closed) {
          resolve({ kind: "exhausted", reason: "the audit was stopped" });
        } else if (timedOut) {
          resolve({
            kind: byTotal ? "exhausted" : "inconclusive",
            reason: byTotal
              ? "the audit time budget is exhausted"
              : `${argv.join(" ")} exceeded the ${this.budgets.perCommandMs} ms bound`,
          });
        } else {
          resolve({ code, timedOut, output });
        }
      };
      child.once("error", (error) => {
        output += error.message;
        finish(null);
      });
      child.once("close", (code) => finish(code));
    });
  }

  private async git(
    args: ReadonlyArray<string>,
    env?: Record<string, string>,
  ): Promise<CommandResult | Outcome> {
    return this.command(
      ["git", "-C", this.options.repo, ...args],
      this.options.repo,
      env ?? this.baseEnv(),
    );
  }

  private async materialize(revision: string): Promise<Revision> {
    const resolved = await this.git(["rev-parse", "--verify", "--quiet", `${revision}^{commit}`]);
    if ("kind" in resolved) return { failed: resolved };
    if (resolved.code !== 0)
      return {
        failed: { kind: "inconclusive", reason: `revision ${revision} is not in the history` },
      };
    const sha = resolved.output.trim();
    const known = this.revisions.get(sha);
    if (known !== undefined) return known;
    if (this.diskExhausted)
      return { failed: { kind: "exhausted", reason: "the temporary data budget is exhausted" } };
    const dir = join(this.root, sha.slice(0, 16));
    mkdirSync(dir, { recursive: true });
    const env = { ...this.baseEnv(), GIT_INDEX_FILE: join(this.root, `${sha.slice(0, 16)}.index`) };
    let entry: Revision = { dir };
    for (const args of [
      ["read-tree", sha],
      [`--work-tree=${dir}`, "checkout-index", "-a", "-f"],
    ]) {
      const step = await this.git(args, env);
      if ("kind" in step) entry = { failed: step };
      else if (step.code !== 0)
        entry = { failed: { kind: "inconclusive", reason: `materializing ${sha} failed` } };
      if ("failed" in entry) break;
    }
    rmSync(env.GIT_INDEX_FILE, { force: true });
    if ("dir" in entry && this.options.install !== null) {
      this.installs.set(sha, (this.installs.get(sha) ?? 0) + 1);
      const installed = await this.command(this.options.install(dir), dir, this.envFor(dir));
      if ("kind" in installed) entry = { failed: installed };
      else if (installed.code !== 0) {
        entry = {
          failed: {
            kind: "inconclusive",
            reason: `installing ${sha} failed (exit ${installed.code})`,
          },
        };
      }
    }
    if (treeBytes(this.root) > this.budgets.diskBytes) {
      this.diskExhausted = true;
      entry = { failed: { kind: "exhausted", reason: "the temporary data budget is exhausted" } };
    }
    if ("failed" in entry)
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    this.revisions.set(sha, entry);
    return entry;
  }

  /** The outcome of `file` at `revision` on this platform. */
  async run(revision: string, file: string): Promise<Outcome> {
    const entry = await this.materialize(revision);
    if ("failed" in entry) return entry.failed;
    if (!existsSync(join(entry.dir, ...file.split("/")))) return { kind: "absent" };
    this.reports += 1;
    const report = join(this.root, `report-${this.reports}.xml`);
    const ran = await this.command(
      this.options.test(entry.dir, file, report),
      entry.dir,
      this.envFor(entry.dir),
    );
    if ("kind" in ran) return ran;
    if (!existsSync(report)) {
      return {
        kind: "inconclusive",
        reason: `no report for ${file} (exit ${ran.code}): a runner or setup error`,
      };
    }
    const reading = readReport(readFileSync(report, "utf8"));
    rmSync(report, { force: true });
    if (!reading.ok) return { kind: "inconclusive", reason: reading.problem };
    const outcome = reading.files.find(
      (candidate) => candidate.file.replaceAll("\\", "/") === file,
    );
    if (outcome === undefined)
      return { kind: "inconclusive", reason: `the report does not name ${file}` };
    if (outcome.failed.length > 0) return { kind: "fail", failed: outcome.failed };
    if (ran.code === 0 && outcome.tests > 0) return { kind: "pass" };
    return { kind: "inconclusive", reason: `exit ${ran.code} without a reported failure` };
  }

  /** Kill every child group still alive and remove the temporary root. Safe to call twice. */
  close(): void {
    this.closed = true;
    for (const child of this.children) if (child.pid !== undefined) killGroup(child.pid);
    this.children.clear();
    rmSync(this.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
