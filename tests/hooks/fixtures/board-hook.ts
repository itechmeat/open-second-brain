/**
 * Test helper for the board's ready titles at session start (task-board
 * WP11 11.1): the session start hook run in a child process over one
 * store environment, and ready cards of a project written as the board
 * writes them. Shared by the board's hook tests. Nothing here keeps state
 * between tests.
 */
import { writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { STORE_DUAL_WRITE_ENV, STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { lingerGuardEnv } from "../../helpers/hook-linger.ts";
import { homeEnv } from "../../helpers/platform.ts";
import { card, cardCreate } from "../../core/board/fixtures/projection.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { newUlid } from "../../../src/core/store/ulid.ts";
import type { StoreEnv } from "../../core/store/fixtures/store-env.ts";
import { linkProject } from "../../helpers/link-project.ts";

const HOOK = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "hooks",
  "active-inject.ts",
);
const SPAWNS_PRELOAD = resolve(dirname(fileURLToPath(import.meta.url)), "record-spawns-preload.ts");

export interface HookRun {
  readonly stdout: string;
  readonly stderr: string;
  readonly exit: number;
  /** The context the hook injected; "" when it printed nothing. */
  readonly context: string;
}

/**
 * The session start hook run in `cwd` over the store environment `e`;
 * every background worker it would start is recorded in `spawns` and never
 * run (`record-spawns-preload.ts`, the reparent launcher included).
 */
export async function runBoardHook(
  e: StoreEnv,
  cwd: string,
  options: {
    readonly source?: string;
    readonly env?: Record<string, string>;
    readonly spawns: string;
    /** More fields of the hook payload (a transcript path, another session id). */
    readonly payload?: Record<string, unknown>;
    /** More preloads of the child, after the spawn recorder (a read counter). */
    readonly preloads?: ReadonlyArray<string>;
  },
): Promise<HookRun> {
  const env: Record<string, string> = {
    PATH: process.env["PATH"] ?? "",
    ...homeEnv(process.env["HOME"] ?? e.parent),
    XDG_STATE_HOME: process.env["XDG_STATE_HOME"] ?? join(e.parent, "state"),
    OPEN_SECOND_BRAIN_RUNTIME_NOTICES: "false",
    OPEN_SECOND_BRAIN_CONFIG: e.configPath,
    VAULT_DIR: e.vault,
    [STORE_ROOT_ENV]: e.storeRoot,
    [STORE_DUAL_WRITE_ENV]: process.env[STORE_DUAL_WRITE_ENV] ?? "1",
    O2B_DEVICE_ID: process.env["O2B_DEVICE_ID"] ?? "dev-a",
    RECORD_SPAWNS_TO: options.spawns,
    ...lingerGuardEnv(),
    ...options.env,
  };
  const preloads = (options.preloads ?? []).flatMap((path) => ["--preload", path]);
  const proc = Bun.spawn(["bun", "--preload", SPAWNS_PRELOAD, ...preloads, HOOK], {
    cwd,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env,
  });
  proc.stdin.write(
    JSON.stringify({
      hook_event_name: "SessionStart",
      session_id: "s-board",
      source: options.source ?? "startup",
      cwd,
      ...options.payload,
    }),
  );
  await proc.stdin.end();
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  const exit = await proc.exited;
  let context = "";
  if (stdout.trim() !== "") {
    context = (JSON.parse(stdout) as { hookSpecificOutput: { additionalContext: string } })
      .hookSpecificOutput.additionalContext;
  }
  return { stdout, stderr, exit, context };
}

/** `count` ready To do cards of `project`, titled `<prefix> <n>`; their identities. */
export function readyCards(
  e: StoreEnv,
  project: string,
  count: number,
  prefix = "Ready card",
): string[] {
  return Array.from({ length: count }, (_, i) =>
    card(e.vault, `${prefix} ${i + 1}`, { project, project_via: "repository" }),
  );
}

/** The block the hook injected: its heading line and the fenced titles, or "" when absent. */
export function boardBlockOf(context: string): string {
  const start = context.indexOf("## Ready on the board");
  if (start < 0) return "";
  const end = context.indexOf("</untrusted_source>", start);
  return end < 0 ? context.slice(start) : context.slice(start, end + "</untrusted_source>".length);
}

/**
 * A ready card of `project` titled `title`, appended to this device's
 * board shard directly: the board's writer refuses a title with a line
 * break or a control character, and a store written by an old or a foreign
 * writer may still hold one.
 */
export function rawReadyCard(e: StoreEnv, project: string, title: string): void {
  const store = openStore({ root: e.storeRoot, device: process.env["O2B_DEVICE_ID"] ?? "dev-a" });
  const write = cardCreate(title, { project, project_via: "repository" });
  appendRecord(store, {
    partition: "private",
    stream: "board",
    kind: write.kind,
    agent: "seed",
    body: { ...write.body, authority: "human" },
  });
}

/** Link `dir` to the env's vault (`.o2b-vault.json`), so the topic heads see its project. */
export function linkToVault(e: StoreEnv, dir: string): void {
  linkProject(dir, e.vault, e.configPath);
}

/** `Brain/_brain.yaml` of the env's vault holding `active` settings. */
export function activeSettings(e: StoreEnv, lines: ReadonlyArray<string>): void {
  const body = ["schema_version: 1", "active:", ...lines.map((line) => `  ${line}`), ""];
  writeFileSync(join(e.vault, "Brain", "_brain.yaml"), body.join("\n"), "utf8");
}

/** The vault's `Brain/active.md` (the dual-write machine's active digest) holding `body`. */
export function writeActive(e: StoreEnv, body: string): void {
  writeFileSync(join(e.vault, "Brain", "active.md"), body, "utf8");
}

/** The vault's `Brain/pinned.md` holding `body`. */
export function writePinned(e: StoreEnv, body: string): void {
  writeFileSync(join(e.vault, "Brain", "pinned.md"), body, "utf8");
}

/** `count` topics of `scope` in the env's shared partition, as `active-inject-topic-heads.test.ts` seeds them. */
export function seedTopics(e: StoreEnv, count: number, scope: string): void {
  const store = openStore({ root: e.storeRoot, device: process.env["O2B_DEVICE_ID"] ?? "dev-a" });
  for (let i = 0; i < count; i++) {
    const at = Date.UTC(2026, 10, 1) + i * 1000;
    appendRecord(
      store,
      {
        partition: "shared",
        stream: "topics",
        kind: "topic-create",
        agent: "seed",
        topic: newUlid(at),
        body: {
          authority: "agent",
          title: `Topic number ${i} of ${scope}`,
          scope,
          description: `Description of topic ${i}.`,
          goal: `Goal of topic ${i}.`,
        },
      },
      { now: () => at },
    );
  }
}
