/**
 * The view pass of a session start runs beside the start (change
 * session-start-context, design D10): the hook decides whether a pass is
 * due, starts one process for it and renders nothing itself; the pages are
 * those of a pass in place.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative } from "node:path";

import { openView } from "../../src/core/view/index.ts";
import { STORE_LOCK_STALE_MS } from "../../src/core/store/local-lock.ts";
import { AUTO_NOW, makeAutoViewEnv, seedWriterStore } from "../core/view/fixtures/auto-env.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { VIEW_PORTS } from "../helpers/view-ports.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const HOOK = join(import.meta.dir, "..", "..", "hooks", "view-render.ts");
const PRELOAD = join(import.meta.dir, "fixtures", "record-view-worker-preload.ts");

interface ProcessLine {
  readonly event: "start" | "end";
  readonly pid: number;
  readonly args: ReadonlyArray<string>;
}

let env: ReturnType<typeof makeAutoViewEnv>;
let log: string;
let go: string;

beforeEach(async () => {
  env = makeAutoViewEnv("o2b-view-worker-");
  log = join(env.parent, "processes.jsonl");
  go = join(env.parent, "go");
  seedWriterStore(env.root);
  // The fresh claim's one catch-up of wait, so the pass of a start renders.
  const view = await openView().auto();
  expect(
    view.runAutoViewPass({
      ...VIEW_PORTS,
      trigger: "worker",
      boardPage: null,
      now: () => AUTO_NOW,
    })?.status,
  ).toBe("waiting-for-claim");
});
afterEach(() => env.cleanup());

function processes(): ProcessLine[] {
  if (!existsSync(log)) return [];
  return readFileSync(log, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as ProcessLine);
}

/** Every page under `dir`, by its path. */
function pagesOf(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    out[relative(dir, path)] = readFileSync(path, "utf8");
  }
  return out;
}

/** The processes started beside the hooks. */
const beside = (event: ProcessLine["event"]): ProcessLine[] =>
  processes().filter((line) => line.event === event && line.args.length > 0);

/** The record of the hour's pass, which the hook writes before it starts a process; `null` without one. */
function hourTaken(): string | null {
  const state = pagesOf(join(env.parent, "state"));
  const path = Object.keys(state).find((name) => basename(name) === "last-auto-pass.json");
  return path === undefined ? null : state[path]!;
}

async function start(worker = "on", extra: Record<string, string> = {}): Promise<void> {
  const proc = Bun.spawn([process.execPath, "run", HOOK], {
    stdin: Buffer.from(JSON.stringify({ hook_event_name: "SessionStart", source: "startup" })),
    stdout: "pipe",
    stderr: "ignore",
    env: {
      ...process.env,
      BUN_OPTIONS: `--preload=${PRELOAD}`,
      OPEN_SECOND_BRAIN_VIEW_WORKER: worker,
      O2B_TEST_VIEW_PROCESSES: log,
      O2B_TEST_VIEW_GO: go,
      ...extra,
    },
  });
  expect(await new Response(proc.stdout).text()).toBe("");
  expect(await proc.exited).toBe(0);
}

/** Let the waiting pass run, and wait for its end. */
async function finishPass(): Promise<void> {
  writeFileSync(go, "");
  const deadline = Date.now() + 20_000;
  while (beside("end").length < beside("start").length || beside("end").length === 0) {
    if (Date.now() > deadline) throw new Error("the pass beside the start did not end");
    await Bun.sleep(20);
  }
}

describe("the view pass of a session start", () => {
  test("a pass due starts one process and renders nothing itself; the pages are those of a pass in place; none starts within the hour", async () => {
    const copy = mkdtempSync(join(tmpdir(), "o2b-view-in-place-"));
    try {
      cpSync(env.parent, copy, { recursive: true });

      await start();
      expect(existsSync(env.view)).toBe(false);
      await finishPass();
      expect(beside("start")).toHaveLength(1);
      const pages = pagesOf(env.view);
      expect(Object.keys(pages)).toContain("about-me.md");

      const taken = hourTaken();
      expect(taken).not.toBeNull();
      await start();
      expect(hourTaken()).toBe(taken);
      expect(beside("start")).toHaveLength(1);

      // The same store, rendered in place by the pass itself.
      process.env["OPEN_SECOND_BRAIN_STORE_ROOT"] = join(copy, "store");
      process.env["OPEN_SECOND_BRAIN_VIEW_TARGET"] = join(copy, "view");
      process.env["XDG_STATE_HOME"] = join(copy, "state");
      process.env["LOCALAPPDATA"] = join(copy, "state");
      const view = await openView().auto();
      expect(view.runAutoViewPass({ ...VIEW_PORTS, trigger: "session-start" })?.status).toBe(
        "rendered",
      );
      expect(pages).toEqual(pagesOf(join(copy, "view")));
    } finally {
      rmSync(copy, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  test("the start of a declared child session starts the pass as any other start does", async () => {
    await start("on", { OPEN_SECOND_BRAIN_SESSION_ROLE: "child" });
    await finishPass();
    expect(Object.keys(pagesOf(env.view))).toContain("about-me.md");
  });

  test("two sessions that start together start one pass", async () => {
    await Promise.all([start(), start()]);
    // A second pass would have begun by now: it writes its line before it waits.
    await Bun.sleep(500);
    await finishPass();
    expect(
      processes().filter((line) => line.event === "start" && line.args.length === 0),
    ).toHaveLength(2);
    expect(beside("start")).toHaveLength(1);
  });

  test("OPEN_SECOND_BRAIN_VIEW_WORKER=off starts nothing and leaves the hour's pass to the next start", async () => {
    await start("off");
    expect(hourTaken()).toBeNull();
    expect(beside("start")).toHaveLength(0);
    expect(existsSync(env.view)).toBe(false);
    await start();
    await finishPass();
    expect(beside("start")).toHaveLength(1);
  });

  test("a pass still reading the store at its ceiling ends there, and the hook audit says so", async () => {
    process.env["O2B_TEST_VIEW_CLOCK_STEP_MS"] = "20000";
    try {
      await start();
      await finishPass();
    } finally {
      delete process.env["O2B_TEST_VIEW_CLOCK_STEP_MS"];
    }
    expect(existsSync(env.view)).toBe(false);
    const audited = Object.entries(pagesOf(join(env.parent, "state")))
      .flatMap(([path, text]) => (path.endsWith(".jsonl") ? text.split("\n") : []))
      .filter((line) => line.includes('"view_render"'))
      .map((line) => JSON.parse(line) as { ok: boolean; details: Record<string, unknown> });
    expect(audited).toHaveLength(1);
    expect(audited[0]).toMatchObject({
      ok: false,
      details: {
        status: "error",
        error: "the pass ran out of its time while it read the store",
      },
    });
  });

  test("the pass ends inside the window after which its lock counts as abandoned", async () => {
    const limits = await openView().auto();
    expect(limits.VIEW_WORKER_BUDGET_MS).toBeLessThan(limits.VIEW_WORKER_CEILING_MS);
    expect(limits.VIEW_WORKER_CEILING_MS).toBeLessThan(STORE_LOCK_STALE_MS);
  });
});
