/**
 * Whether a release commit has trusted proof of a complete test run.
 *
 *   bun .github/scripts/release-eligibility.ts --repository <owner/name> --sha <commit>
 *
 * Exits 0 only when at least one run of this repository's CI workflow
 * (`.github/workflows/ci.yml`) on exactly that commit qualifies:
 *
 *   - its repository and head repository are this repository (no fork),
 *     its workflow is the CI workflow by id and path, and it ran for a
 *     push to `main`, the schedule on `main` or a dispatch on `main`;
 *   - its latest attempt completed successfully;
 *   - that attempt holds exactly one job named `full-suite`, completed
 *     and successful.
 *
 * Every page of runs and of jobs is read and counted against the total
 * the API states. A page that cannot be read or is incomplete, an API
 * error, a run or job whose identity contradicts the query, or a
 * candidate with two `full-suite` jobs fails the check. A partial or
 * failed attempt is no proof even when it holds a green job. Nothing is
 * written: the token needs `actions: read` and `contents: read` only.
 */

import { fetchGet, option, type Get } from "./github-get.ts";

export const CI_WORKFLOW_PATH = ".github/workflows/ci.yml";
export const PROOF_JOB = "full-suite";
const ELIGIBLE_EVENTS: ReadonlySet<string> = new Set(["push", "schedule", "workflow_dispatch"]);
const PROTECTED_BRANCH = "main";
const PER_PAGE = 100;

export interface Eligibility {
  readonly eligible: boolean;
  /** Ids of the runs that prove the commit. */
  readonly proofs: ReadonlyArray<number>;
  /** Why candidates were set aside, or why the check failed closed. */
  readonly notes: ReadonlyArray<string>;
  /** Set when the check failed closed: an error, not an absence of proof. */
  readonly error?: string;
}

class FailClosed extends Error {}

async function readJson(get: Get, path: string): Promise<Record<string, unknown>> {
  let answer;
  try {
    answer = await get(path);
  } catch (error) {
    throw new FailClosed(`no answer for ${path}: ${(error as Error).message}`);
  }
  if (answer.status !== 200) throw new FailClosed(`${path} answered ${answer.status}`);
  try {
    const value = JSON.parse(answer.body) as unknown;
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
  } catch {
    // Reported below.
  }
  throw new FailClosed(`${path} answered something that is not a JSON object`);
}

/** Every item of a paginated list, checked against the total the API states. */
async function readAll<T>(get: Get, path: string, key: string): Promise<T[]> {
  const items: T[] = [];
  let total: number | null = null;
  for (let page = 1; ; page += 1) {
    const separator = path.includes("?") ? "&" : "?";
    const body = await readJson(get, `${path}${separator}per_page=${PER_PAGE}&page=${page}`);
    const list = body[key];
    const count = body["total_count"];
    if (
      !Array.isArray(list) ||
      typeof count !== "number" ||
      !Number.isInteger(count) ||
      count < 0
    ) {
      throw new FailClosed(`page ${page} of ${path} has no ${key} list and total`);
    }
    if (total === null) total = count;
    else if (count !== total) throw new FailClosed(`the total of ${path} changed between pages`);
    items.push(...(list as T[]));
    if (items.length > total) throw new FailClosed(`${path} returned more items than its total`);
    if (items.length === total) return items;
    if (list.length === 0) {
      throw new FailClosed(
        `${path} stopped at ${items.length} of ${total} items: incomplete pages`,
      );
    }
  }
}

interface Run {
  readonly id?: unknown;
  readonly head_sha?: unknown;
  readonly head_branch?: unknown;
  readonly event?: unknown;
  readonly status?: unknown;
  readonly conclusion?: unknown;
  readonly workflow_id?: unknown;
  readonly path?: unknown;
  readonly run_attempt?: unknown;
  readonly repository?: { readonly full_name?: unknown };
  readonly head_repository?: { readonly full_name?: unknown } | null;
}

interface Job {
  readonly name?: unknown;
  readonly status?: unknown;
  readonly conclusion?: unknown;
  readonly run_id?: unknown;
  readonly run_attempt?: unknown;
}

function workflowPathOf(run: Run): string {
  return typeof run.path === "string" ? run.path.replace(/@.*$/, "") : "";
}

/** Check commit `sha` of `repository` through `get`; never throws. */
export async function releaseEligibility(
  get: Get,
  repository: string,
  sha: string,
): Promise<Eligibility> {
  const notes: string[] = [];
  try {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) throw new FailClosed("no valid repository");
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new FailClosed("no valid commit");
    const workflow = await readJson(get, `/repos/${repository}/actions/workflows/ci.yml`);
    const workflowId = workflow["id"];
    if (typeof workflowId !== "number" || workflow["path"] !== CI_WORKFLOW_PATH) {
      throw new FailClosed("the CI workflow has no id or another path");
    }
    const runs = await readAll<Run>(
      get,
      `/repos/${repository}/actions/workflows/${workflowId}/runs?head_sha=${sha}`,
      "workflow_runs",
    );
    const proofs: number[] = [];
    for (const run of runs) {
      const id = run.id;
      if (typeof id !== "number") throw new FailClosed("a run has no id");
      if (run.head_sha !== sha) throw new FailClosed(`run ${id} is for another commit`);
      if (run.workflow_id !== workflowId || workflowPathOf(run) !== CI_WORKFLOW_PATH) {
        throw new FailClosed(`run ${id} belongs to another workflow`);
      }
      if (run.repository?.full_name !== repository) {
        throw new FailClosed(`run ${id} belongs to another repository`);
      }
      if (run.head_repository?.full_name !== repository) {
        notes.push(`run ${id}: from a fork`);
        continue;
      }
      if (typeof run.event !== "string" || !ELIGIBLE_EVENTS.has(run.event)) {
        notes.push(`run ${id}: event ${String(run.event)} cannot prove a release`);
        continue;
      }
      if (run.head_branch !== PROTECTED_BRANCH) {
        notes.push(`run ${id}: ran on ${String(run.head_branch)}, not ${PROTECTED_BRANCH}`);
        continue;
      }
      if (run.status !== "completed" || run.conclusion !== "success") {
        notes.push(
          `run ${id}: its latest attempt is ${String(run.status)}/${String(run.conclusion)}`,
        );
        continue;
      }
      const attempt = run.run_attempt;
      if (typeof attempt !== "number" || !Number.isInteger(attempt) || attempt < 1) {
        throw new FailClosed(`run ${id} has no attempt number`);
      }
      const jobs = await readAll<Job>(
        get,
        `/repos/${repository}/actions/runs/${id}/attempts/${attempt}/jobs`,
        "jobs",
      );
      for (const job of jobs) {
        if (job.run_id !== undefined && job.run_id !== id) {
          throw new FailClosed(`a job listed for run ${id} belongs to run ${String(job.run_id)}`);
        }
        if (job.run_attempt !== undefined && job.run_attempt !== attempt) {
          throw new FailClosed(
            `a job listed for attempt ${attempt} of run ${id} is from another attempt`,
          );
        }
      }
      const named = jobs.filter((job) => job.name === PROOF_JOB);
      if (named.length > 1)
        throw new FailClosed(`run ${id} holds ${named.length} jobs named ${PROOF_JOB}`);
      const proof = named[0];
      if (proof === undefined) {
        notes.push(`run ${id}: no ${PROOF_JOB} job, so not a complete run`);
        continue;
      }
      if (proof.status !== "completed" || proof.conclusion !== "success") {
        notes.push(
          `run ${id}: ${PROOF_JOB} is ${String(proof.status)}/${String(proof.conclusion)}`,
        );
        continue;
      }
      proofs.push(id);
    }
    return { eligible: proofs.length > 0, proofs, notes };
  } catch (error) {
    if (!(error instanceof FailClosed)) throw error;
    return { eligible: false, proofs: [], notes, error: error.message };
  }
}

/** What a maintainer does when the check fails. */
export function remedy(sha: string): string {
  return (
    `No trusted complete CI run proves ${sha}. Make sure main points at this commit, ` +
    "dispatch the CI workflow on main (gh workflow run ci.yml --ref main), wait for its " +
    "full-suite job to pass, then run this release verification again."
  );
}

async function main(argv: ReadonlyArray<string>): Promise<number> {
  const repository = option(argv, "repository") ?? "";
  const sha = option(argv, "sha") ?? "";
  const result = await releaseEligibility(fetchGet(), repository, sha);
  for (const note of result.notes) console.log(note);
  if (result.eligible) {
    console.log(`${sha} is proven by complete CI run(s) ${result.proofs.join(", ")}`);
    return 0;
  }
  if (result.error !== undefined) console.error(`verification failed closed: ${result.error}`);
  console.error(remedy(sha));
  return 1;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
