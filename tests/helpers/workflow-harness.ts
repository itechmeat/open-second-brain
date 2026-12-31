/**
 * Runs a GitHub Actions workflow of this repository on a test machine.
 *
 * The workflow file itself decides: each job's `needs`, its `if` with
 * the real status functions, its matrix (expressions included), its
 * `env` and `outputs`, and for the jobs a scenario executes, each step's
 * `if`, its interpolated script in a real bash (a step of another shell
 * only when its body is one plain-word call of a CI script),
 * `$GITHUB_OUTPUT`, `$GITHUB_PATH`, `continue-on-error`, and the artifact handoff of
 * `actions/upload-artifact` and `actions/download-artifact` through a
 * store of this run. Only the runner infrastructure and external services
 * are substituted:
 *
 *  - `bun`, `python`, `npm`, `pwsh`, `sudo` and `gh` are stubs on PATH
 *    that write every invocation to a log, and `sleep` waits a moment
 *    whatever it is asked, so a polling loop does not hold a test. A stub `bun` passes the
 *    repository's own CI scripts (`.github/scripts/*.ts`), the selector
 *    commands that only read a plan (`verify`, `files`, `mcp-files`,
 *    `envelope`), the timing stage and the evidence recorder through to
 *    the real Bun, and
 *    stands in for test runs: a run writes the timings and observed files
 *    of what it was asked to run and exits with the scenario's code.
 *  - `git fetch` does nothing, for the workspace has no remote; every other
 *    git command is the real one.
 *  - the actions that set up tools or check out the tree do nothing; the
 *    workspace is the scenario's temporary repository.
 *  - a job a scenario does not execute takes its result, outputs and
 *    uploads from the scenario.
 *
 * Every script runs through `runShellCase` (`tests/helpers/shell-case.ts`):
 * a group of its own, a deadline, nothing left behind. POSIX only.
 */

import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
  appendFileSync,
  chmodSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";

import { runShellCase } from "./shell-case.ts";
import {
  condition,
  interpolate,
  interpolateValue,
  type Context,
  type Status,
  type Value,
} from "./workflow-expressions.ts";

export type Result = "success" | "failure" | "cancelled" | "skipped";

export interface Step {
  readonly name?: string;
  readonly id?: string;
  readonly if?: string | boolean;
  readonly run?: string;
  readonly uses?: string;
  readonly shell?: string;
  readonly with?: Record<string, Value>;
  readonly env?: Record<string, Value>;
  readonly "continue-on-error"?: boolean;
  readonly "working-directory"?: string;
  readonly parallel?: ReadonlyArray<Step>;
  readonly wait?: unknown;
  readonly cancel?: unknown;
}

export interface Job {
  readonly name?: string;
  readonly needs?: string | string[];
  readonly if?: string | boolean;
  readonly env?: Record<string, Value>;
  readonly outputs?: Record<string, string>;
  readonly permissions?: Record<string, string>;
  readonly strategy?: { readonly "fail-fast"?: boolean; readonly matrix?: Record<string, Value> };
  readonly steps?: ReadonlyArray<Step>;
  readonly "runs-on"?: string;
}

export interface Workflow {
  readonly on?: unknown;
  readonly env?: Record<string, Value>;
  readonly concurrency?: { group?: string; "cancel-in-progress"?: Value };
  readonly jobs: Record<string, Job>;
}

export function loadWorkflow(path: string): Workflow {
  return Bun.YAML.parse(readFileSync(path, "utf8")) as Workflow;
}

export function needsOf(job: Job): string[] {
  return [job.needs ?? []].flat();
}

/** A job's steps with the members of a `parallel` group in place of the group. */
export function flatSteps(job: Job): Step[] {
  return (job.steps ?? []).flatMap((step) => step.parallel ?? [step]);
}

/** What a job a scenario does not execute does. */
export interface Oracle {
  readonly result: Result;
  readonly outputs?: Record<string, string>;
  /** Artifacts the instance uploads: name to files (relative path to content). */
  readonly uploads?: Record<string, Record<string, string>>;
}

export interface Event {
  readonly name: "pull_request" | "push" | "schedule" | "workflow_dispatch";
  readonly sha: string;
  readonly repository?: string;
  readonly runId?: string;
  readonly attempt?: string;
  readonly ref?: string;
  readonly payload?: Record<string, Value>;
}

export interface Scenario {
  readonly workflow: Workflow;
  readonly workspace: string;
  readonly event: Event;
  readonly cancelled?: boolean;
  /** Jobs whose steps run; every other job takes its oracle. */
  readonly execute: ReadonlySet<string>;
  /**
   * Jobs whose step conditions are evaluated without running a script:
   * each step that would run is recorded as an invocation
   * `["step", <name>, <script>]` and taken as passed.
   */
  readonly dry?: ReadonlySet<string>;
  readonly oracle?: (job: string, matrix: Record<string, Value>) => Oracle;
  /** Artifacts that exist before the first job, as uploaded by earlier jobs. */
  readonly artifacts?: Record<string, Record<string, string>>;
  /** An artifact download that loses the artifact, as a transfer fault. */
  readonly lose?: (artifact: string, job: string, matrix: Record<string, Value>) => boolean;
  /** The exit code of a test run a stub stands in for. */
  readonly testExit?: (job: string, matrix: Record<string, Value>) => number;
  /** Variables every executed step sees (`GITHUB_API_URL` for a fixture server). */
  readonly env?: Record<string, string>;
}

export interface StepRecord {
  readonly name: string;
  readonly ran: boolean;
  readonly outcome: Result;
  readonly stdout: string;
  readonly stderr: string;
  /** Wall-clock milliseconds the step took. */
  readonly ms: number;
}

export interface Instance {
  readonly matrix: Record<string, Value>;
  readonly result: Result;
  readonly steps: StepRecord[];
}

export interface JobRun {
  readonly result: Result;
  readonly outputs: Record<string, string>;
  readonly instances: Instance[];
}

export interface Invocation {
  readonly job: string;
  readonly matrix: string;
  readonly argv: string[];
}

export interface RunResult {
  readonly jobs: Map<string, JobRun>;
  readonly invocations: Invocation[];
  readonly artifacts: Map<string, string>;
  /** Jobs in the order they became runnable, each with the jobs complete at that moment. */
  readonly order: Array<{ job: string; complete: string[] }>;
}

/**
 * A step body that only runs one of the repository's CI scripts with plain
 * words: PowerShell and bash read it as the same command, so a step of
 * either shell runs it.
 */
const SHELL_NEUTRAL_CI_SCRIPT_RE = /^bun \.github\/scripts\/[\w-]+\.ts(?: [\w./=:-]+)*$/;

/** What `github.token` reads in a scenario: no credential, only a mark that one was passed. */
const JOB_TOKEN_PLACEHOLDER = "unset";

/** The action whose success populates the job's workspace. */
const CHECKOUT_ACTION = "actions/checkout";

const STUB_BUN = `#!/usr/bin/env bash
printf '%s\x1f' "bun" "$@" >> "$HARNESS_LOG"; printf '\n' >> "$HARNESS_LOG"
real="$HARNESS_REAL_BUN"
arg() { local want="$1"; shift; while [ "$#" -gt 0 ]; do [ "$1" = "$want" ] && { echo "$2"; return; }; shift; done; }
case "$1" in
  .github/scripts/*.ts) exec "$real" "$@" ;;
  scripts/test-timings.ts) exec "$real" "$@" ;;
  scripts/test-selection-evidence.ts|scripts/test-selection-audit.ts)
    [ -f "$1" ] && exec "$real" "$@"; exit 0 ;;
  scripts/test-selection.ts)
    case "$2" in
      verify|files|mcp-files|envelope) exec "$real" "$@" ;;
      select|full)
        out=$(arg --out "$@")
        [ -n "$HARNESS_CANNED_PLAN" ] && [ -f "$HARNESS_CANNED_PLAN" ] || exit 3
        cp "$HARNESS_CANNED_PLAN" "$out"; exit 0 ;;
      run)
        plan=$(arg --plan "$@"); platform=$(arg --platform "$@"); slice=$(arg --slice "$@")
        junit=$(arg --junit-dir "$@"); out=$(arg --timings-out "$@")
        mkdir -p "$junit" "$(dirname "$out")"
        "$real" scripts/test-selection.ts files --plan "$plan" --platform "$platform" --slice "$slice" > "$junit/observed.txt" || exit 4
        jq -R -n '{version: 1, files: ([inputs | select(. != "") | {(.): 1}] | add // {})}' < "$junit/observed.txt" > "$out"
        exit "\${HARNESS_TEST_EXIT:-0}" ;;
    esac ;;
  test)
    shard=""; timings=""
    for a in "$@"; do
      case "$a" in --shard=*) shard="\${a#--shard=}" ;; --timings=*) timings="\${a#--timings=}" ;; esac
    done
    if [ -n "$shard" ] && [ -n "$timings" ] && [ "\${HARNESS_TEST_EXIT:-0}" = 0 ]; then
      k="\${shard%/*}"; n="\${shard#*/}"
      git ls-files 'tests/*.test.ts' | LC_ALL=C sort | awk -v k="$k" -v n="$n" '(NR - 1) % n == k - 1' \
        | jq -R -n '{version: 1, files: ([inputs | select(. != "") | {(.): 1}] | add // {})}' > "$timings"
    fi
    exit "\${HARNESS_TEST_EXIT:-0}" ;;
  install|build) [ -n "$HARNESS_SENTINEL" ] && touch "$HARNESS_SENTINEL"; exit 0 ;;
esac
exit 0
`;

const STUB_PYTHON = `#!/usr/bin/env bash
printf '%s\x1f' "python" "$@" >> "$HARNESS_LOG"; printf '\n' >> "$HARNESS_LOG"
case "$*" in
  *test_static_schemas*) echo "test_static_schemas_match_live_tools_list (test_static_schemas.T) ... ok" ;;
esac
exit 0
`;

const STUB_RECORDER = (name: string): string => `#!/usr/bin/env bash
printf '%s\x1f' "${name}" "$@" >> "$HARNESS_LOG"; printf '\n' >> "$HARNESS_LOG"
exit 0
`;

const STUB_GIT = `#!/usr/bin/env bash
if [ "$1" = fetch ]; then
  printf '%s\x1f' "git" "$@" >> "$HARNESS_LOG"; printf '\n' >> "$HARNESS_LOG"
  exit 0
fi
PATH="$(printf '%s' "$PATH" | tr ':' '\n' | grep -vxF "$(dirname "$0")" | paste -sd: -)" exec git "$@"
`;

/** The status of a job's `if`: its direct needs. */
function jobStatus(
  needs: ReadonlyArray<string>,
  jobs: Map<string, JobRun>,
  cancelled: boolean,
): Status {
  const results = needs.map((id) => jobs.get(id)?.result ?? "skipped");
  return {
    cancelled,
    success: results.every((r) => r === "success"),
    failure: results.some((r) => r === "failure"),
  };
}

function aggregate(results: ReadonlyArray<Result>): Result {
  if (results.length === 0) return "failure";
  if (results.some((r) => r === "failure")) return "failure";
  if (results.some((r) => r === "cancelled")) return "cancelled";
  return "success";
}

function expandMatrix(
  job: Job,
  context: Context,
  status: Status,
): Array<Record<string, Value>> | null {
  const matrix = job.strategy?.matrix;
  if (matrix === undefined) return [{}];
  let combos: Array<Record<string, Value>> = [{}];
  for (const [key, raw] of Object.entries(matrix)) {
    if (key === "include" || key === "exclude") continue;
    const values = interpolateValue(raw, context, status);
    if (!Array.isArray(values)) return null;
    combos = combos.flatMap((combo) => values.map((value) => ({ ...combo, [key]: value })));
  }
  const include = matrix["include"];
  if (Array.isArray(include)) {
    if (combos.length === 1 && Object.keys(combos[0]!).length === 0) combos = [];
    for (const entry of include) combos.push({ ...(entry as Record<string, Value>) });
  }
  return combos.length === 0 ? null : combos;
}

function parseOutputs(file: string): Record<string, string> {
  if (!existsSync(file)) return {};
  const outputs: Record<string, string> = {};
  const lines = readFileSync(file, "utf8").split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const heredoc = /^([^=<]+)<<(.+)$/.exec(line);
    if (heredoc !== null) {
      const body: string[] = [];
      for (i += 1; i < lines.length && lines[i] !== heredoc[2]; i += 1) body.push(lines[i]!);
      outputs[heredoc[1]!] = body.join("\n");
      continue;
    }
    const at = line.indexOf("=");
    if (at > 0) outputs[line.slice(0, at)] = line.slice(at + 1);
  }
  return outputs;
}

function globToRegex(pattern: string): RegExp {
  return new RegExp(
    `^${pattern
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*/g, ".*")
      .replace(/\?/g, ".")}$`,
  );
}

function copyInto(source: string, target: string): void {
  mkdirSync(target, { recursive: true });
  for (const entry of readdirSync(source))
    cpSync(join(source, entry), join(target, entry), { recursive: true });
}

export class WorkflowRun {
  private readonly jobs = new Map<string, JobRun>();
  private readonly artifacts = new Map<string, string>();
  private readonly order: Array<{ job: string; complete: string[] }> = [];
  private readonly bin: string;
  private readonly log: string;
  private readonly store: string;
  private serial = 0;

  constructor(
    private readonly scenario: Scenario,
    private readonly scratch: string,
  ) {
    this.bin = join(scratch, "bin");
    this.store = join(scratch, "artifacts");
    this.log = join(scratch, "invocations.log");
    mkdirSync(this.bin, { recursive: true });
    mkdirSync(this.store, { recursive: true });
    writeFileSync(this.log, "");
    const stubs: Record<string, string> = {
      bun: STUB_BUN,
      python: STUB_PYTHON,
      npm: STUB_RECORDER("npm"),
      pwsh: STUB_RECORDER("pwsh"),
      sudo: STUB_RECORDER("sudo"),
      gh: STUB_RECORDER("gh"),
      git: STUB_GIT,
      // Polling loops (the test watchdog's) wait a moment, not seconds.
      sleep: '#!/usr/bin/env bash\nexec "$(PATH=/usr/bin:/bin command -v sleep)" 0.05\n',
    };
    for (const [name, body] of Object.entries(stubs)) {
      writeFileSync(join(this.bin, name), body);
      chmodSync(join(this.bin, name), 0o755);
    }
    for (const [name, files] of Object.entries(scenario.artifacts ?? {}))
      this.putArtifact(name, files);
  }

  private putArtifact(name: string, files: Record<string, string>): void {
    const dir = join(this.store, name);
    mkdirSync(dir, { recursive: true });
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), content);
    }
    this.artifacts.set(name, dir);
  }

  private githubContext(): Value {
    const event = this.scenario.event;
    return {
      event_name: event.name,
      sha: event.sha,
      repository: event.repository ?? "owner/repo",
      run_id: event.runId ?? "100",
      run_attempt: event.attempt ?? "1",
      ref: event.ref ?? (event.name === "pull_request" ? "refs/pull/7/merge" : "refs/heads/main"),
      token: JOB_TOKEN_PLACEHOLDER,
      workspace: this.scenario.workspace,
      event: event.payload ?? {},
    };
  }

  async run(): Promise<RunResult> {
    const pending = new Set(Object.keys(this.scenario.workflow.jobs));
    while (pending.size > 0) {
      const ready = [...pending].filter((id) =>
        needsOf(this.scenario.workflow.jobs[id]!).every((need) => this.jobs.has(need)),
      );
      if (ready.length === 0)
        throw new Error(`a cycle or a missing job among ${[...pending].join(", ")}`);
      for (const id of ready) {
        this.order.push({ job: id, complete: [...this.jobs.keys()] });
        this.jobs.set(id, await this.runJob(id));
        pending.delete(id);
      }
    }
    return {
      jobs: this.jobs,
      invocations: this.invocations(),
      artifacts: this.artifacts,
      order: this.order,
    };
  }

  private invocations(): Invocation[] {
    return readFileSync(this.log, "utf8")
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => {
        const [job, matrix, ...argv] = line
          .split("\x1f")
          .filter((part, i, all) => i < all.length - 1 || part !== "");
        return { job: job!, matrix: matrix!, argv };
      });
  }

  private needsContext(job: Job): Value {
    const needs: Record<string, Value> = {};
    for (const id of needsOf(job)) {
      const run = this.jobs.get(id)!;
      needs[id] = { result: run.result, outputs: run.outputs };
    }
    return needs;
  }

  private async runJob(id: string): Promise<JobRun> {
    const job = this.scenario.workflow.jobs[id]!;
    const needs = this.needsContext(job);
    const status = jobStatus(needsOf(job), this.jobs, this.scenario.cancelled === true);
    const base: Record<string, Value> = {
      github: this.githubContext(),
      needs,
      vars: {},
      inputs: {},
    };
    if (!condition(job.if, base, status)) return { result: "skipped", outputs: {}, instances: [] };
    const matrices = expandMatrix(job, base, status);
    if (matrices === null) return { result: "failure", outputs: {}, instances: [] };
    const instances: Instance[] = [];
    let outputs: Record<string, string> = {};
    for (const matrix of matrices) {
      if (this.scenario.execute.has(id) || this.scenario.dry?.has(id) === true) {
        const executed = await this.executeInstance(id, job, base, matrix);
        instances.push(executed.instance);
        outputs = { ...outputs, ...executed.outputs };
      } else {
        const oracle = this.scenario.oracle?.(id, matrix) ?? { result: "success" as Result };
        for (const [name, files] of Object.entries(oracle.uploads ?? {}))
          this.putArtifact(name, files);
        instances.push({ matrix, result: oracle.result, steps: [] });
        outputs = { ...outputs, ...oracle.outputs };
      }
    }
    return { result: aggregate(instances.map((i) => i.result)), outputs, instances };
  }

  private async executeInstance(
    id: string,
    job: Job,
    base: Record<string, Value>,
    matrix: Record<string, Value>,
  ): Promise<{ instance: Instance; outputs: Record<string, string> }> {
    this.serial += 1;
    const temp = join(this.scratch, `runner-${this.serial}`);
    mkdirSync(temp, { recursive: true });
    const cancelled = this.scenario.cancelled === true;
    const runner: Value = { temp, os: "Linux" };
    const ctxBase: Record<string, Value> = { ...base, matrix, runner, strategy: {}, job: {} };
    const jobStatusNow = jobStatus(needsOf(job), this.jobs, cancelled);
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(this.scenario.workflow.env ?? {}))
      env[k] = interpolate(String(v), ctxBase, jobStatusNow);
    for (const [k, v] of Object.entries(job.env ?? {})) {
      env[k] = interpolate(
        String(interpolateValue(v, { ...ctxBase, env }, jobStatusNow) ?? ""),
        ctxBase,
        jobStatusNow,
      );
    }
    const steps: Record<string, Value> = {};
    const records: StepRecord[] = [];
    const extraPath: string[] = [];
    let failed = false;
    // A runner's workspace is empty until the job checks the repository
    // out, so a script step before the checkout runs in an empty directory.
    const unchecked = join(temp, "workspace-before-checkout");
    mkdirSync(unchecked);
    let workspace = unchecked;
    const matrixLabel = JSON.stringify(matrix);
    for (const [index, step] of flatSteps(job).entries()) {
      const name = step.name ?? step.id ?? step.uses ?? `step ${index + 1}`;
      const status: Status = { cancelled, success: !failed, failure: failed };
      const ctx: Record<string, Value> = { ...ctxBase, env, steps };
      if (step.wait !== undefined || step.cancel !== undefined) {
        records.push({ name, ran: false, outcome: "success", stdout: "", stderr: "", ms: 0 });
        continue;
      }
      if (!condition(step.if, ctx, status)) {
        records.push({ name, ran: false, outcome: "skipped", stdout: "", stderr: "", ms: 0 });
        if (step.id !== undefined)
          steps[step.id] = { outcome: "skipped", conclusion: "skipped", outputs: {} };
        continue;
      }
      const stepEnv: Record<string, string> = { ...env };
      for (const [k, v] of Object.entries(step.env ?? {}))
        stepEnv[k] = interpolate(String(interpolateValue(v, ctx, status) ?? ""), ctx, status);
      const started = performance.now();
      let outcome: Result;
      let stepOutputs: Record<string, string> = {};
      let stdout = "";
      let stderr = "";
      if (this.scenario.dry?.has(id) === true) {
        const script =
          step.run === undefined ? (step.uses ?? "") : interpolate(step.run, ctx, status);
        appendFileSync(this.log, [id, matrixLabel, "step", name, script, ""].join("\x1f") + "\n");
        outcome = "success";
      } else if (step.uses !== undefined) {
        outcome = this.useAction(id, step, ctx, status, matrix);
        if (outcome === "success" && step.uses.startsWith(CHECKOUT_ACTION))
          workspace = this.scenario.workspace;
      } else if (step.run !== undefined) {
        const executed = await this.runScript(
          id,
          matrixLabel,
          step,
          ctx,
          status,
          stepEnv,
          temp,
          extraPath,
          workspace,
        );
        outcome = executed.outcome;
        stepOutputs = executed.outputs;
        stdout = executed.stdout;
        stderr = executed.stderr;
      } else {
        outcome = "success";
      }
      const conclusion: Result =
        outcome === "failure" && step["continue-on-error"] === true ? "success" : outcome;
      if (conclusion === "failure") failed = true;
      if (step.id !== undefined) steps[step.id] = { outcome, conclusion, outputs: stepOutputs };
      records.push({ name, ran: true, outcome, stdout, stderr, ms: performance.now() - started });
    }
    const outputs: Record<string, string> = {};
    const finalCtx: Record<string, Value> = { ...ctxBase, env, steps };
    for (const [key, expression] of Object.entries(job.outputs ?? {})) {
      outputs[key] = interpolate(expression, finalCtx, {
        cancelled,
        success: !failed,
        failure: failed,
      });
    }
    return {
      instance: { matrix, result: failed ? "failure" : "success", steps: records },
      outputs,
    };
  }

  private async runScript(
    job: string,
    matrixLabel: string,
    step: Step,
    ctx: Context,
    status: Status,
    stepEnv: Record<string, string>,
    temp: string,
    extraPath: string[],
    workspace: string,
  ): Promise<{ outcome: Result; outputs: Record<string, string>; stdout: string; stderr: string }> {
    const shell = step.shell ?? "bash";
    const script = interpolate(step.run!, ctx, status);
    this.serial += 1;
    const output = join(temp, `output-${this.serial}`);
    const pathFile = join(temp, `path-${this.serial}`);
    writeFileSync(output, "");
    writeFileSync(pathFile, "");
    if (shell !== "bash" && shell !== "sh" && !SHELL_NEUTRAL_CI_SCRIPT_RE.test(script.trim())) {
      // A Windows shell: the step is recorded, its body is runner infrastructure.
      appendFileSync(this.log, [job, matrixLabel, shell, script, ""].join("\x1f") + "\n");
      return { outcome: "success", outputs: {}, stdout: "", stderr: "" };
    }
    const github = ctx["github"] as Record<string, Value>;
    const env: Record<string, string | undefined> = {
      PATH: [...extraPath, this.bin, process.env["PATH"] ?? ""].join(":"),
      HOME: temp,
      TMPDIR: temp,
      LANG: "C.UTF-8",
      HARNESS_LOG: join(this.scratch, "raw.log"),
      HARNESS_REAL_BUN: process.execPath,
      HARNESS_TEST_EXIT: String(
        this.scenario.testExit?.(job, JSON.parse(matrixLabel) as Record<string, Value>) ?? 0,
      ),
      GITHUB_OUTPUT: output,
      GITHUB_PATH: pathFile,
      GITHUB_ENV: join(temp, "env"),
      GITHUB_STEP_SUMMARY: join(temp, "summary.md"),
      GITHUB_WORKSPACE: this.scenario.workspace,
      GITHUB_SHA: String(github["sha"]),
      GITHUB_REPOSITORY: String(github["repository"]),
      GITHUB_RUN_ID: String(github["run_id"]),
      GITHUB_RUN_ATTEMPT: String(github["run_attempt"]),
      GITHUB_EVENT_NAME: String(github["event_name"]),
      RUNNER_TEMP: temp,
      RUNNER_OS: "Linux",
      ...this.scenario.env,
      ...stepEnv,
    };
    writeFileSync(join(this.scratch, "raw.log"), "");
    const cwd =
      step["working-directory"] === undefined
        ? workspace
        : join(workspace, step["working-directory"]);
    const run = await runShellCase(script, {
      shell: "bash",
      shellArgs: ["--noprofile", "--norc", "-eo", "pipefail"],
      cwd,
      env,
      timeoutMs: 60_000,
    });
    // Tag each stub invocation with the job and matrix it ran under.
    for (const line of readFileSync(join(this.scratch, "raw.log"), "utf8").split("\n")) {
      if (line !== "") appendFileSync(this.log, `${job}\x1f${matrixLabel}\x1f${line}\n`);
    }
    for (const line of readFileSync(pathFile, "utf8").split("\n"))
      if (line !== "") extraPath.unshift(line);
    if (run.timedOut) throw new Error(`step '${step.name}' of ${job} outlived its deadline`);
    return {
      outcome: run.status === 0 ? "success" : "failure",
      outputs: parseOutputs(output),
      stdout: run.stdout,
      stderr: run.stderr,
    };
  }

  private useAction(
    job: string,
    step: Step,
    ctx: Context,
    status: Status,
    matrix: Record<string, Value>,
  ): Result {
    const action = step.uses!.split("@")[0]!;
    const inputs: Record<string, string> = {};
    for (const [k, v] of Object.entries(step.with ?? {}))
      inputs[k] = interpolate(String(v), ctx, status);
    if ([CHECKOUT_ACTION, "oven-sh/setup-bun", "actions/setup-python"].includes(action))
      return "success";
    if (action === "actions/upload-artifact") {
      const name = inputs["name"]!;
      if (this.artifacts.has(name)) return "failure";
      const paths = (inputs["path"] ?? "")
        .split("\n")
        .map((p) => p.trim())
        .filter((p) => p !== "");
      const dir = join(this.store, name);
      let found = 0;
      for (const path of paths) {
        const absolute = path.startsWith("/") ? path : join(this.scenario.workspace, path);
        if (!existsSync(absolute)) continue;
        if (statSync(absolute).isDirectory()) {
          if (readdirSync(absolute).length === 0) continue;
          copyInto(absolute, dir);
        } else {
          mkdirSync(dir, { recursive: true });
          cpSync(absolute, join(dir, absolute.split("/").at(-1)!));
        }
        found += 1;
      }
      if (found === 0) return inputs["if-no-files-found"] === "error" ? "failure" : "success";
      this.artifacts.set(name, dir);
      appendFileSync(this.log, `${job}\x1f${JSON.stringify(matrix)}\x1fupload\x1f${name}\n`);
      return "success";
    }
    if (action === "actions/download-artifact") {
      const target = inputs["path"] ?? this.scenario.workspace;
      const lost = (name: string) => this.scenario.lose?.(name, job, matrix) === true;
      if (inputs["name"] !== undefined && inputs["name"] !== "") {
        const name = inputs["name"];
        appendFileSync(this.log, `${job}\x1f${JSON.stringify(matrix)}\x1fdownload\x1f${name}\n`);
        const dir = this.artifacts.get(name);
        if (dir === undefined || lost(name)) return "failure";
        copyInto(dir, target);
        return "success";
      }
      const pattern = globToRegex(inputs["pattern"] ?? "*");
      for (const [name, dir] of this.artifacts) {
        if (!pattern.test(name) || lost(name)) continue;
        appendFileSync(this.log, `${job}\x1f${JSON.stringify(matrix)}\x1fdownload\x1f${name}\n`);
        copyInto(dir, join(target, name));
      }
      return "success";
    }
    throw new Error(`the harness does not know the action ${action}`);
  }
}

/** Run a scenario in `scratch`, a directory the caller owns. */
export function runWorkflow(scenario: Scenario, scratch: string): Promise<RunResult> {
  return new WorkflowRun(scenario, scratch).run();
}

/**
 * The invocations of `program` whose first argument is `first` and whose
 * arguments contain each of `words`.
 */
export function invocationsOf(
  result: RunResult,
  program: string,
  first: string,
  ...words: string[]
): Invocation[] {
  return result.invocations.filter(
    (call) =>
      call.argv[0] === program &&
      call.argv[1] === first &&
      words.every((word) => call.argv.some((arg) => arg.includes(word))),
  );
}

/** A script line that starts tests or a live probe. */
const TEST_COMMAND =
  /\bbun test\b|test-selection\.ts run\b|test-mcp-modes|unittest|--print-socket|o2b\.cmd/;

/** Whether an invocation starts tests: a test runner, a test slice, the MCP modes, a Python test run. */
export function isTestInvocation(call: Invocation): boolean {
  const [program, ...args] = call.argv;
  if (program === "bun") {
    if (args[0] === "test") return true;
    if (args[0] === "scripts/test-selection.ts" && args[1] === "run") return true;
    if (args.some((arg) => arg.includes("test-mcp-modes"))) return true;
  }
  if (program === "python") return args.includes("unittest");
  if (program === "step" || program === "bash" || program === "cmd" || program === "pwsh") {
    return args.some((arg) => TEST_COMMAND.test(arg));
  }
  return false;
}

/** A path relative to the workspace, for messages. */
export function rel(scenario: Scenario, path: string): string {
  return relative(scenario.workspace, path);
}
