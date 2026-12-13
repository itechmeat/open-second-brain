/**
 * Read-only access to the CI history the audit needs: main runs of the CI
 * workflow, their jobs and the execution record each attempt uploaded.
 *
 * Every request is a GET through a {@link ReadOnlyTransport}, which tests
 * replace with a double. Nothing here can write, comment or publish. An
 * unreadable page or a failed request throws, and the caller turns that
 * into an unattributed verdict; history is never guessed.
 */

import { inflateRawSync } from "node:zlib";

import {
  type ExecutionRecord,
  isExecutionRecord,
  RECORD_ARTIFACT,
  RECORD_ARTIFACT_PREFIX,
} from "./evidence.ts";

export interface Response {
  readonly status: number;
  readonly body: Uint8Array;
}

/** The only operation the audit has on GitHub. */
export interface ReadOnlyTransport {
  get(path: string): Promise<Response>;
}

const API = "https://api.github.com";

/** The production transport: GET requests with the job token, redirects followed. */
export function fetchTransport(token: string | undefined): ReadOnlyTransport {
  return {
    async get(path) {
      const url = path.startsWith("https://") ? path : `${API}${path}`;
      const headers: Record<string, string> = {
        Accept: "application/vnd.github+json",
        "User-Agent": "test-selection-audit",
        "X-GitHub-Api-Version": "2022-11-28",
      };
      if (token !== undefined && token !== "") headers["Authorization"] = `Bearer ${token}`;
      const response = await fetch(url, { method: "GET", headers, redirect: "follow" });
      return { status: response.status, body: new Uint8Array(await response.arrayBuffer()) };
    },
  };
}

async function getJson(transport: ReadOnlyTransport, path: string): Promise<unknown> {
  const response = await transport.get(path);
  if (response.status !== 200) throw new Error(`GET ${path} answered ${response.status}`);
  try {
    return JSON.parse(new TextDecoder().decode(response.body));
  } catch {
    throw new Error(`GET ${path} returned no JSON`);
  }
}

/** The fields of a workflow run the audit reads. */
export interface Run {
  readonly id: number;
  readonly attempt: number;
  readonly event: string;
  readonly headSha: string;
  readonly createdAt: string;
  readonly conclusion: string | null;
  readonly status: string;
}

const PAGE = 100;
const MAX_PAGES = 10;
export const CI_WORKFLOW_PATH = ".github/workflows/ci.yml";

function runOf(value: unknown, repository: string): Run | null {
  if (typeof value !== "object" || value === null) return null;
  const run = value as Record<string, unknown>;
  const repo = (run["repository"] as { full_name?: unknown } | undefined)?.full_name;
  const headRepo = (run["head_repository"] as { full_name?: unknown } | undefined)?.full_name;
  if (repo !== repository || headRepo !== repository) return null;
  if (run["path"] !== CI_WORKFLOW_PATH || run["head_branch"] !== "main") return null;
  if (typeof run["id"] !== "number" || typeof run["head_sha"] !== "string") return null;
  return {
    id: run["id"],
    attempt: typeof run["run_attempt"] === "number" ? run["run_attempt"] : 1,
    event: String(run["event"]),
    headSha: run["head_sha"],
    createdAt: String(run["created_at"] ?? ""),
    conclusion: typeof run["conclusion"] === "string" ? run["conclusion"] : null,
    status: String(run["status"] ?? ""),
  };
}

/**
 * Trusted main runs of the CI workflow for one event, newest first, each
 * at its latest attempt. Pull requests and forks never qualify.
 */
export async function listMainRuns(
  transport: ReadOnlyTransport,
  repository: string,
  event: "push" | "schedule" | "workflow_dispatch",
): Promise<Run[]> {
  const runs: Run[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const body = (await getJson(
      transport,
      `/repos/${repository}/actions/workflows/ci.yml/runs?branch=main&event=${event}&per_page=${PAGE}&page=${page}`,
    )) as { workflow_runs?: unknown };
    if (!Array.isArray(body.workflow_runs))
      throw new Error(`page ${page} of ${event} runs is unreadable`);
    for (const value of body.workflow_runs) {
      const run = runOf(value, repository);
      if (run !== null && run.event === event) runs.push(run);
    }
    if (body.workflow_runs.length < PAGE) break;
  }
  return runs.toSorted((a, b) =>
    a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : b.id - a.id,
  );
}

/** Whether the latest attempt of `run` holds exactly one completed successful `full-suite` job. */
export async function hasCompleteGreenProof(
  transport: ReadOnlyTransport,
  repository: string,
  run: Run,
): Promise<boolean> {
  if (run.status !== "completed" || run.conclusion !== "success") return false;
  const names: { name: string; status: string; conclusion: string | null }[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const body = (await getJson(
      transport,
      `/repos/${repository}/actions/runs/${run.id}/attempts/${run.attempt}/jobs?per_page=${PAGE}&page=${page}`,
    )) as { jobs?: unknown };
    if (!Array.isArray(body.jobs))
      throw new Error(`page ${page} of run ${run.id} jobs is unreadable`);
    for (const job of body.jobs as Record<string, unknown>[]) {
      names.push({
        name: String(job["name"]),
        status: String(job["status"]),
        conclusion: typeof job["conclusion"] === "string" ? job["conclusion"] : null,
      });
    }
    if (body.jobs.length < PAGE) break;
  }
  const gates = names.filter((job) => job.name === "full-suite");
  return (
    gates.length === 1 && gates[0]!.status === "completed" && gates[0]!.conclusion === "success"
  );
}

/** One stored entry of a zip archive, by name. */
export function readZipEntry(archive: Uint8Array, wanted: string): Uint8Array | null {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  let end = -1;
  for (let at = archive.length - 22; at >= Math.max(0, archive.length - 65_557); at -= 1) {
    if (view.getUint32(at, true) === 0x06054b50) {
      end = at;
      break;
    }
  }
  if (end < 0) throw new Error("not a zip archive");
  const entries = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  for (let index = 0; index < entries; index += 1) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error("broken zip directory");
    const method = view.getUint16(at + 10, true);
    const compressed = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(archive.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + extraLength + commentLength;
    if (name !== wanted) continue;
    if (view.getUint32(local, true) !== 0x04034b50) throw new Error("broken zip entry");
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = archive.subarray(start, start + compressed);
    if (method === 0) return data;
    if (method === 8) return new Uint8Array(inflateRawSync(data));
    throw new Error(`unsupported zip method ${method}`);
  }
  return null;
}

/** The names of the zip entries of an archive. */
export function zipEntryNames(archive: Uint8Array): string[] {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  let end = -1;
  for (let at = archive.length - 22; at >= Math.max(0, archive.length - 65_557); at -= 1) {
    if (view.getUint32(at, true) === 0x06054b50) {
      end = at;
      break;
    }
  }
  if (end < 0) throw new Error("not a zip archive");
  const names: string[] = [];
  let at = view.getUint32(end + 16, true);
  for (let index = 0; index < view.getUint16(end + 10, true); index += 1) {
    const nameLength = view.getUint16(at + 28, true);
    names.push(new TextDecoder().decode(archive.subarray(at + 46, at + 46 + nameLength)));
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return names;
}

/**
 * The execution record the latest attempt of `run` uploaded, or `null`
 * when it left none. A run keeps one record artifact per attempt, named
 * `test-selection-evidence` or `test-selection-evidence-<attempt>`, holding
 * one JSON file; only a record of exactly that run, attempt and head counts.
 */
export async function recordOf(
  transport: ReadOnlyTransport,
  repository: string,
  run: Run,
): Promise<ExecutionRecord | null> {
  const records: ExecutionRecord[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const body = (await getJson(
      transport,
      `/repos/${repository}/actions/runs/${run.id}/artifacts?per_page=${PAGE}&page=${page}`,
    )) as { artifacts?: { name?: unknown; expired?: unknown; archive_download_url?: unknown }[] };
    if (!Array.isArray(body.artifacts))
      throw new Error(`the artifacts of run ${run.id} are unreadable`);
    for (const artifact of body.artifacts) {
      const name = typeof artifact.name === "string" ? artifact.name : "";
      if (name !== RECORD_ARTIFACT && !name.startsWith(RECORD_ARTIFACT_PREFIX)) continue;
      if (artifact.expired === true || typeof artifact.archive_download_url !== "string") continue;
      const archive = await transport.get(artifact.archive_download_url);
      if (archive.status !== 200)
        throw new Error(`the record of run ${run.id} answered ${archive.status}`);
      const entries = zipEntryNames(archive.body).filter((entry) => entry.endsWith(".json"));
      if (entries.length !== 1) continue;
      const value: unknown = JSON.parse(
        new TextDecoder().decode(readZipEntry(archive.body, entries[0]!)!),
      );
      if (!isExecutionRecord(value)) continue;
      if (
        value.runId === String(run.id) &&
        value.attempt === String(run.attempt) &&
        value.head === run.headSha
      ) {
        records.push(value);
      }
    }
    if (body.artifacts.length < PAGE) break;
  }
  return records.length === 1 ? records[0]! : null;
}
