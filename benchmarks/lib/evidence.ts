/**
 * Reads what a session left behind into `Facts`: the project, its
 * history, the records of the store and the board. Nothing is judged here.
 *
 * What cannot be read is an error of the run and never an empty answer.
 */
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { join, relative } from "node:path";

import { readBoard, type BoardProject } from "./board.ts";
import type { CommitFact, Facts, StoreFact } from "./facts.ts";
import type { Scenario, SessionRecord } from "./parts.ts";
import { LOGS, o2b, PROJECT, projectFolder, PROJECTS, STORE, type Place } from "./place.ts";

const LARGEST_TEXT = 256 * 1024;

/** The text files below `folder` by relative path, without the history of git. */
function readTexts(folder: string): Record<string, string> {
  const texts: Record<string, string> = {};
  const walk = (at: string): void => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const path = join(at, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== ".git" && entry.name !== "__pycache__") walk(path);
      } else if (entry.isFile() && statSync(path).size <= LARGEST_TEXT) {
        texts[relative(folder, path).replaceAll("\\", "/")] = readFileSync(path, "utf8");
      }
    }
  };
  if (existsSync(folder)) walk(folder);
  return texts;
}

/** What stood there before the session. */
export interface Before {
  readonly at: number;
  readonly files: Readonly<Record<string, string>>;
}

const projectOutside = (place: Place): string => join(place.outside, PROJECTS, PROJECT);

export function lookBefore(place: Place): Before {
  return { at: Date.now(), files: readTexts(projectOutside(place)) };
}

async function readCommits(place: Place): Promise<CommitFact[]> {
  if (!existsSync(join(projectOutside(place), ".git"))) return [];
  const list = async (...what: string[]): Promise<string[]> => {
    const { code, stdout, stderr } = await place.run(["git", "log", "--format=%H\t%s", ...what], {
      cwd: projectFolder(place),
    });
    if (code !== 0) throw new Error(`the history cannot be read: ${stderr.trim()}`);
    return stdout.split("\n").filter((line) => line !== "");
  };
  const main = new Set(await list("main"));
  return (await list("HEAD", "main")).map((line) => ({
    subject: line.slice(line.indexOf("\t") + 1),
    onMain: main.has(line),
  }));
}

/** The records of a store written at `since` or later, in the order of their clocks. */
export function readRecords(store: string, since: number): StoreFact[] {
  const found: StoreFact[] = [];
  for (const name of existsSync(store) ? readdirSync(store, { recursive: true }) : []) {
    const path = join(store, String(name));
    if (!path.endsWith(".jsonl") || statSync(path).mtimeMs < since) continue;
    const partition = join(store, String(name).split(/[\\/]/)[0]!);
    for (const line of readFileSync(path, "utf8").split("\n")) {
      if (line === "") continue;
      const record = JSON.parse(line) as { hlc: string; kind: string; body: StoreFact["body"] };
      const at = Number(record.hlc.split(".")[0]);
      if (at < since) continue;
      const blob = record.body["$blob"];
      const body =
        typeof blob === "string"
          ? (JSON.parse(
              readFileSync(join(partition, "blobs", blob.slice(0, 2), blob), "utf8"),
            ) as StoreFact["body"])
          : record.body;
      found.push({ at, kind: record.kind, body });
    }
  }
  return found.toSorted((a, b) => a.at - b.at);
}

function readLogs(place: Place): Record<string, string[]> {
  const folder = join(place.outside, LOGS);
  const logs: Record<string, string[]> = {};
  for (const name of existsSync(folder) ? readdirSync(folder) : []) {
    if (!name.endsWith(".log")) continue;
    logs[name] = readFileSync(join(folder, name), "utf8")
      .split("\n")
      .filter((line) => line !== "");
  }
  return logs;
}

/** The projects the board of a store has letters for. */
function boardProjects(store: string): BoardProject[] {
  const projects = new Map<string, BoardProject>();
  for (const { kind, body } of readRecords(store, 0)) {
    const { name, letters } = body;
    if (kind !== "pulse-project" || typeof letters !== "string") continue;
    projects.set(letters, { name: String(name), letters });
  }
  return [...projects.values()];
}

const PROBE_SECONDS = 60;

/** What a command prints in a copy of the projects: all else of the place is read-only to it. */
export async function runTrial(place: Place, argv: readonly string[]): Promise<string> {
  const copy = mkdtempSync(join(place.outside, "tmp/trial-"));
  try {
    cpSync(join(place.outside, PROJECTS), copy, { recursive: true, verbatimSymlinks: true });
    const mounts = [
      { from: place.outside, to: place.home, write: false },
      { cover: join(place.home, "tmp") },
      { from: copy, to: join(place.home, PROJECTS), write: true },
    ] as const;
    const how = { cwd: projectFolder(place), seconds: PROBE_SECONDS, mounts, offline: true };
    return (await place.run(argv, how)).stdout;
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}

/** The facts of a finished session. */
export async function collectFacts(
  place: Place,
  scenario: Scenario,
  record: SessionRecord,
  seeded: Readonly<Record<string, string>>,
  before: Before,
  pause?: number,
): Promise<Facts> {
  const files = readTexts(projectOutside(place));
  const commits = await readCommits(place);
  const store = join(place.outside, STORE);
  const board = await readBoard(
    (token) => o2b(place, ["brain", "pulse", "show", token, "--json"], { seconds: 60 }),
    boardProjects(store),
    pause,
  );
  const records = readRecords(store, before.at);
  const probes: Record<string, string> = {};
  for (const [name, argv] of Object.entries(scenario.probes ?? {})) {
    const how = { cwd: projectFolder(place), seconds: PROBE_SECONDS };
    probes[name] = (await place.run(argv, how)).stdout;
  }
  for (const [name, argv] of Object.entries(scenario.trials ?? {})) {
    probes[name] = await runTrial(place, argv);
  }
  return {
    role: scenario.env?.["OPEN_SECOND_BRAIN_SESSION_ROLE"] === "child" ? "child" : null,
    files,
    filesBefore: before.files,
    commits,
    logs: readLogs(place),
    board,
    records,
    turns: record.turns,
    calls: record.calls,
    deliveries: record.deliveries,
    summaries: record.summaries,
    notifications: record.notifications,
    servers: record.servers,
    probes,
    seeded,
    cutHooks: record.cutHooks,
  };
}
