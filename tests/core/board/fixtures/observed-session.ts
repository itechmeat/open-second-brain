/**
 * Test helper for the cards from observed work (change board-observed-work):
 * a session whose transcript is a real file in Claude's format, a real
 * repository it works in, and a worker's run on the configured store. Time
 * is the session's own: each line and each commit moves it on, so a test
 * says how long a silence was without waiting.
 */
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, sep } from "node:path";

import {
  openBoard,
  type ObservedAnswer,
  type ObservedContext,
  type ObservedGit,
} from "../../../../src/core/board/index.ts";
import { getAdapter, shownLines, shownText } from "../../../../src/core/brain/sessions/index.ts";
import { openPolicy } from "../../../../src/core/brain/policy/index.ts";
import { openInstall } from "../../../../src/core/install/index.ts";
import { openProjectHistory } from "../../../../src/core/project-history/index.ts";
import { OWN_STORE } from "../../../helpers/own-store.ts";
import type { StoreEnv } from "../../store/fixtures/store-env.ts";

const { observeWork } = await openBoard().observed();
const { commitsSince, readWorkCheckout, uncommittedPaths } =
  await openProjectHistory().groups("repository");
const { BOARD_HOST } = await openInstall().boardHost();
const claude = getAdapter("claude");

export const SECOND = 1000;
export const HOUR = 3600 * SECOND;
export const DAY = 24 * HOUR;

/** The reads of git as a caller hands them in. */
export const REAL_GIT: ObservedGit = { readWorkCheckout, commitsSince, uncommittedPaths };

/** The time of a test, one for all of its sessions. */
export class Clock {
  constructor(public now = Math.floor(Date.now() / 1000) * 1000) {}
  /** One second on, or `ms`; the new time. */
  tick(ms = SECOND): number {
    this.now += ms;
    return this.now;
  }
}

/** A repository with one commit made a day before the test. */
export class Repository {
  readonly top: string;
  readonly #clock: Clock;
  constructor(env: Pick<StoreEnv, "parent">, clock: Clock, name = "project", isNew = true) {
    this.top = join(env.parent, name);
    this.#clock = clock;
    if (!isNew) return;
    mkdirSync(this.top, { recursive: true });
    this.git(["init", "-q", "-b", "main"]);
    this.write("a.ts", "old");
    this.commit("start", ["a.ts"], { at: clock.now - DAY });
  }
  git(args: ReadonlyArray<string>, at = this.#clock.now, authorAt = at): string {
    return execFileSync("git", ["-C", this.top, ...args], {
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_AUTHOR_NAME: "a",
        GIT_AUTHOR_EMAIL: "a@example.test",
        GIT_COMMITTER_NAME: "a",
        GIT_COMMITTER_EMAIL: "a@example.test",
        GIT_AUTHOR_DATE: `${authorAt / 1000} +0000`,
        GIT_COMMITTER_DATE: `${at / 1000} +0000`,
      },
    });
  }
  /** A linked working tree of this repository beside it, on a branch of its own. */
  linked(name: string): Repository {
    this.git(["worktree", "add", "-q", "-b", name, join(dirname(this.top), name)]);
    return new Repository({ parent: dirname(this.top) }, this.#clock, name, false);
  }
  path(name: string): string {
    return join(this.top, ...name.split("/"));
  }
  write(name: string, content: string): void {
    mkdirSync(dirname(this.path(name)), { recursive: true });
    writeFileSync(this.path(name), content);
  }
  /** Commit exactly `names`, a second later or at `at`. */
  commit(
    subject: string,
    names: ReadonlyArray<string>,
    times: { readonly at?: number; readonly authorAt?: number } = {},
  ): void {
    const at = times.at ?? this.#clock.tick();
    this.git(["add", "--", ...names], at);
    this.git(["commit", "-q", "-m", subject, "--", ...names], at, times.authorAt ?? at);
  }
}

/** A commit of {@link MemoryGit}. */
type MemoryCommit = NonNullable<Awaited<ReturnType<ObservedGit["commitsSince"]>>>[number];

/** A checkout whose git is a list in memory, for the tests that draw many histories. */
export class MemoryGit implements ObservedGit {
  readonly top: string;
  readonly commits: MemoryCommit[] = [];
  readonly dirty = new Set<string>();
  constructor(env: Pick<StoreEnv, "parent">, name = "memory") {
    mkdirSync(join(env.parent, name, ".git"), { recursive: true });
    this.top = realpathSync.native(join(env.parent, name));
  }
  path(name: string): string {
    return join(this.top, name);
  }
  readWorkCheckout(dir: string) {
    const inside = dir === this.top || dir.startsWith(this.top + sep);
    const commonDir = join(this.top, ".git");
    return inside ? { topLevel: this.top, commonDir, ignoreCase: false } : null;
  }
  commitsSince(_dir: string, since: number) {
    return this.commits.filter((commit) => commit.committerMs >= since);
  }
  uncommittedPaths(_dir: string, paths: ReadonlyArray<string> | null) {
    return [...this.dirty].filter((path) => paths === null || paths.includes(path));
  }
}

let edits = 0;

/** One session of a person at the terminal. */
export class Session {
  readonly transcript: string;
  /** Counted for each session: two sessions with the same story have lines of the same length. */
  #calls = 0;
  /** Where the lines go: to the transcript, unless a test writes it itself. */
  sink = (row: string): void => appendFileSync(this.transcript, row);
  constructor(
    readonly env: Pick<StoreEnv, "parent" | "vault">,
    readonly clock: Clock,
    readonly id: string,
    public cwd: string,
  ) {
    this.transcript = join(env.parent, "transcripts", `${id}.jsonl`);
    mkdirSync(dirname(this.transcript), { recursive: true });
    writeFileSync(this.transcript, "");
  }
  line(type: "user" | "assistant", content: unknown, over: Record<string, unknown> = {}): void {
    const at = this.clock.tick();
    const row = {
      type,
      uuid: `${this.id}-${at}`,
      sessionId: this.id,
      timestamp: new Date(at).toISOString(),
      message: { role: type, content },
      ...over,
    };
    this.sink(`${JSON.stringify(row)}\n`);
  }
  /** The person types `text`. */
  ask(text: string): void {
    this.line("user", text, { origin: { kind: "human" } });
  }
  /** A tool call and, unless `outcome` is `"none"`, its answer. */
  call(
    name: string,
    input: Record<string, unknown>,
    outcome: "ok" | "failed" | "none" = "ok",
    meanwhile: () => void = () => {},
  ): void {
    const id = `call-${++this.#calls}`;
    this.line("assistant", [{ type: "tool_use", id, name, input }]);
    meanwhile();
    if (outcome === "none") return;
    this.line("user", [
      { type: "tool_result", tool_use_id: id, content: "", is_error: outcome === "failed" },
    ]);
  }
  /** Change `name` in `repository` with the edit tool. */
  edit(repository: Repository, name = "a.ts"): void {
    this.call("Edit", { file_path: repository.path(name) }, "ok", () =>
      repository.write(name, `edit ${++edits}`),
    );
  }
  /** Commit `names` with the shell tool. */
  commit(repository: Repository, subject: string, names: ReadonlyArray<string> = ["a.ts"]): void {
    this.call("Bash", { command: `git commit -m '${subject}' ${names.join(" ")}` }, "ok", () =>
      repository.commit(subject, names),
    );
  }
  /** A captured event of this session and the run of the worker after it. */
  event(
    kind: "prompt" | "turn-over" | "end" = "prompt",
    over: Partial<ObservedContext> = {},
  ): Promise<ObservedAnswer> {
    const at = this.clock.tick();
    return observeWork(
      this.env.vault,
      {
        session: this.id,
        transcript: this.transcript,
        cwd: this.cwd,
        at,
        turnOver: kind === "turn-over",
        sessionEnded: kind === "end",
      },
      observedContext(this.clock, {
        settings: { vault: this.env.vault, config: "config" },
        ...over,
      }),
    );
  }
}

/** What the worker hands in beside the event. */
export function observedContext(
  clock: Clock,
  over: Partial<ObservedContext> = {},
): ObservedContext {
  return {
    agent: "agent-a",
    now: new Date(clock.now),
    homeDir: process.env["HOME"] ?? "",
    source: OWN_STORE,
    boardHost: BOARD_HOST,
    settings: { vault: "vault", config: "config" },
    host: {
      readTranscript: (path, place) => claude.readOn!(path, place),
      readTurnAt: (path, offset) => claude.readTurnAt!(path, offset),
      shownLines: () => (turn) => shownLines(turn, () => false),
      hideSecrets: shownText,
      git: REAL_GIT,
    },
    ...over,
  };
}

/** The run of the worker after an event of a session that makes no card. */
export function otherEvent(
  env: { readonly vault: string | null },
  clock: Clock,
  over: Partial<ObservedContext> = {},
): Promise<ObservedAnswer> {
  return observeWork(env.vault, null, observedContext(clock, over));
}

/** Turn the setting `board.capture` on or off, as the person does. */
export async function setBoardCapture(
  env: Pick<StoreEnv, "vault" | "configPath">,
  value: "on" | "off",
): Promise<void> {
  const policy = openPolicy({
    vault: env.vault,
    configPath: env.configPath,
    deviceProvider: () => "dev-a",
    warn: () => {},
  });
  try {
    const { setBrainSetting } = await policy.settings();
    setBrainSetting(
      { forgetDreamOwnerCheck: () => {}, authority: "human", agent: "cli" },
      "board.capture",
      value,
    );
  } finally {
    policy.close();
  }
}

/** The device records as they lie on the disk: name and text. */
export function deviceRecords(env: Pick<StoreEnv, "parent">): string[] {
  const state = join(env.parent, "state");
  let names: string[];
  try {
    names = readdirSync(state, { recursive: true, encoding: "utf8" });
  } catch {
    return [];
  }
  return names
    .filter((name) => /observed-work[\\/][^\\/]+\.json$/.test(name))
    .map((name) => readFileSync(join(state, name), "utf8"));
}
