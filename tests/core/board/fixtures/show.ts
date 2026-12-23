/**
 * Test helper for "show the board" (task-board WP18, task 18.3): a store
 * environment with the session's variables under the test's control, a
 * fake opener script in the temp dir (never a real browser or Obsidian),
 * Obsidian made present in temp folders, and the vault board's page
 * written by the test itself with a render record of this store naming it,
 * as the board family's renderer leaves one (review of WP18, finding 4).
 * Every variable a helper sets is restored by {@link restoreShowEnv}.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";

import { boardStoreWith } from "../../../../src/core/maintenance/board-store.ts";
import { runBoardAction, type BoardActionRequest } from "../../../../src/core/board/actions.ts";
import { setBrainSetting } from "../../../../src/core/brain/policy/settings-write.ts";
import { VIEW_BOARD } from "../../../helpers/pulse-operations.ts";
import { VIEW_DEFAULT_DIR } from "../../../../src/core/view/constants.ts";
import { bytesSum, writeRender } from "../../../../src/core/view/view-records.ts";
import { makeStoreEnv, type StoreEnv } from "../../store/fixtures/store-env.ts";
import { humanContext } from "./actions.ts";
import { handle, pagePaths } from "./html-publish.ts";
import { BOARD_FOLD } from "../../../helpers/board-topics.ts";

const { boardFamilyNames, projectPageName } = VIEW_BOARD;

/** Every variable the show helpers touch. */
const KEYS = [
  "DISPLAY",
  "WAYLAND_DISPLAY",
  "SSH_CONNECTION",
  "SSH_CLIENT",
  "SSH_TTY",
  "PATH",
  "XDG_CONFIG_HOME",
  "OPEN_SECOND_BRAIN_BOARD_OPEN_COMMAND",
  "OPEN_SECOND_BRAIN_BOARD_SURFACE",
  "OPEN_SECOND_BRAIN_BOARD_HTML_REUSE_MINUTES",
  "OPEN_SECOND_BRAIN_BOARD_OBSIDIAN_PAGE",
  "OPEN_SECOND_BRAIN_LOCK_WAIT_MS",
] as const;

const saved = new Map<string, string | undefined>(KEYS.map((key) => [key, process.env[key]]));

/** Put every variable the helpers touch back as the suite's preload left it. */
export function restoreShowEnv(): void {
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

/** A fake opener: a POSIX script that logs each run's arguments, one line a run. */
export interface FakeOpener {
  readonly path: string;
  /** Each run's arguments, joined by a space, in order. */
  runs(): string[];
}

/**
 * A fake opener `name` in `dir`. `failOn` is a prefix of the target it
 * fails on (exit 4); it records, after the arguments, whether the page's
 * lock was held while it ran (` locked`).
 */
export function fakeOpener(
  dir: string,
  name: string,
  options: { readonly failOn?: string; readonly lock?: string; readonly fail?: boolean } = {},
): FakeOpener {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  const log = `${path}.log`;
  const lock = options.lock === undefined ? "" : `[ -d '${options.lock}' ] && held=' locked'\n`;
  const fail =
    options.failOn === undefined ? "" : `case "$1" in ${options.failOn}*) exit 4;; esac\n`;
  writeFileSync(
    path,
    `#!/bin/sh\nheld=''\n${lock}printf '%s%s\\n' "$*" "$held" >> '${log}'\n${fail}${options.fail === true ? "exit 5\n" : "exit 0\n"}`,
  );
  chmodSync(path, 0o755);
  return {
    path,
    runs: () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").slice(0, -1) : []),
  };
}

export interface ShowMachine {
  readonly e: StoreEnv;
  readonly store: ReturnType<typeof handle>;
  readonly paths: ReturnType<typeof pagePaths>;
  /** The view folder: the default one, in the vault. */
  readonly view: string;
  /** The fake opener: `board_open_command`, or `xdg-open` on PATH for `command: "platform"`. */
  readonly opener: FakeOpener;
}

/**
 * A store environment and a session: a desktop or not, a remote shell or
 * not, and how to open (`fake`: `board_open_command` names the fake;
 * `platform`: the fake is `xdg-open` on PATH, Linux only; `none`).
 */
export function showMachine(
  prefix: string,
  options: {
    readonly desktop?: boolean;
    readonly remote?: boolean;
    readonly command?: "fake" | "platform" | "none";
    readonly partitions?: ReadonlyArray<"shared" | "private">;
    readonly failOn?: string;
    readonly fail?: boolean;
  } = {},
): ShowMachine {
  const e = makeStoreEnv(
    prefix,
    options.partitions === undefined ? {} : { partitions: options.partitions },
  );
  let store: ReturnType<typeof handle>;
  let paths: ReturnType<typeof pagePaths>;
  try {
    // A machine with no store has no handle and no page paths: a stand-in folder names them.
    const none = options.partitions !== undefined && options.partitions.length === 0;
    store = none ? ({ deviceStateDir: join(e.parent, "no-store") } as never) : handle(e.storeRoot);
    paths = pagePaths(store);
  } catch (err) {
    e.cleanup();
    throw err;
  }
  for (const key of ["DISPLAY", "WAYLAND_DISPLAY", "SSH_CONNECTION", "SSH_CLIENT", "SSH_TTY"]) {
    delete process.env[key];
  }
  if (options.desktop !== false) process.env["DISPLAY"] = ":0";
  if (options.remote === true) process.env["SSH_CONNECTION"] = "10.0.0.2 51234 10.0.0.1 22";
  process.env["XDG_CONFIG_HOME"] = join(e.parent, "config-home");
  const bin = join(e.parent, "bin");
  const command = options.command ?? "fake";
  const opener = fakeOpener(bin, command === "platform" ? "xdg-open" : "fake-open", {
    lock: paths.lock,
    ...(options.failOn !== undefined ? { failOn: options.failOn } : {}),
    ...(options.fail === true ? { fail: true } : {}),
  });
  // `;` on Windows: a `:` there would join the fake's folder to the first real entry.
  process.env["PATH"] = `${bin}${delimiter}${saved.get("PATH") ?? ""}`;
  if (command === "none") process.env["OPEN_SECOND_BRAIN_BOARD_OPEN_COMMAND"] = "none";
  else if (command === "platform") delete process.env["OPEN_SECOND_BRAIN_BOARD_OPEN_COMMAND"];
  else
    process.env["OPEN_SECOND_BRAIN_BOARD_OPEN_COMMAND"] = JSON.stringify([opener.path, "{target}"]);
  return { e, store, paths, view: join(e.vault, VIEW_DEFAULT_DIR), opener };
}

/** Obsidian present: `.obsidian/` in the vault root and `obsidian.json` in this platform's place. */
export function obsidianHere(m: ShowMachine): void {
  mkdirSync(join(m.e.vault, ".obsidian"), { recursive: true });
  const config = join(process.env["XDG_CONFIG_HOME"]!, "obsidian");
  mkdirSync(config, { recursive: true });
  writeFileSync(join(config, "obsidian.json"), "{}\n");
}

/** `board.vault_board` set (as a person sets it). */
export function vaultBoard(m: ShowMachine, value: "on" | "off"): void {
  setBrainSetting(
    {
      forgetDreamOwnerCheck: () => {},
      vault: m.e.vault,
      configPath: m.e.configPath,
      authority: "human",
      agent: "cli",
    },
    "board.vault_board",
    value,
  );
}

/** A render record of this store naming `page` (view-relative), as the family's renderer writes one. */
export function recordRender(m: ShowMachine, page: string, text: string): void {
  writeRender(
    m.store,
    { page, sum: bytesSum(text), base: bytesSum(""), bytes: Buffer.byteLength(text) },
    { agent: "test-view-writer", vault: m.e.vault },
  );
}

/**
 * The vault board's page of the common board or a project, as the family
 * would write it, with its render record unless `rendered` is `false` (a
 * user's own file of that name).
 */
export function writeVaultPage(
  m: ShowMachine,
  options: {
    readonly project?: string;
    readonly store?: string;
    readonly items?: number;
    readonly rendered?: boolean;
  } = {},
): string {
  const names = boardFamilyNames(false);
  const rel =
    options.project === undefined
      ? names.page
      : `${names.projectsDir}/${projectPageName(options.project)}.md`;
  const path = join(m.view, rel);
  mkdirSync(join(path, ".."), { recursive: true });
  const lines = Array.from({ length: options.items ?? 1 }, (_, i) => `- [ ] Pledge ${i} · due`);
  const text = `---\nkanban-plugin: board\no2b_view: board\no2b_store: ${options.store ?? m.store.storeId}\n---\n\n## To do\n\n${lines.join("\n")}\n`;
  writeFileSync(path, text);
  if (options.rendered !== false) recordRender(m, rel, text);
  return path;
}

/**
 * `board.base` beside the common page, with Bases enabled and the Kanban
 * plugin not; with its render record unless `rendered` is `false`.
 */
export function writeBase(m: ShowMachine, options: { readonly rendered?: boolean } = {}): string {
  const rel = boardFamilyNames(false).base;
  const path = join(m.view, rel);
  writeFileSync(path, "views: []\n");
  if (options.rendered !== false) recordRender(m, rel, "views: []\n");
  const dot = join(m.e.vault, ".obsidian");
  mkdirSync(dot, { recursive: true });
  writeFileSync(join(dot, "core-plugins.json"), '["bases"]\n');
  writeFileSync(join(dot, "community-plugins.json"), "[]\n");
  return path;
}

/** `open` with `request` at local reach, as a person through the CLI. */
export function open(m: ShowMachine, request: Partial<BoardActionRequest> = {}) {
  return runBoardAction(
    m.e.vault,
    { action: "open", ...request },
    humanContext({ source: boardStoreWith(m.e.configPath, BOARD_FOLD) }),
  );
}

/** The answer object's fields "show the board" sets. */
export function said(answer: ReturnType<typeof open>): Record<string, unknown> {
  return (answer.answer ?? {}) as Record<string, unknown>;
}
