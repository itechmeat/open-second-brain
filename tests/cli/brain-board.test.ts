/**
 * `o2b brain board` (task-board WP7, task 7.2; design D9.2, D9.7, L2, L3,
 * D27.5; spec board-views "The CLI verb offers every chat action", "A
 * snapshot export" with its --out destination and its redaction (lead
 * ruling on the stop of 7.2: the file export is an egress path like every
 * other), board-cards "A machine without the private partition has no
 * board").
 *
 * Every run goes through the CLI's `main` (`runCli`, in process), from a
 * working directory the test names: the verb resolves the current project
 * from it on every run. Real repositories are made with `git` in a temp
 * sandbox (`gitSandbox`).
 */
import { afterEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { BOARD_NEEDS_PRIVATE } from "../../src/core/board/constants.ts";
import { EXPORT_NOTE } from "../../src/core/board/export.ts";
import * as resolver from "../../src/core/board/project-resolver.ts";
import * as show from "../../src/core/board/show.ts";
import * as gitReader from "../../src/core/project-history/git/reader.ts";
import { addObligation } from "../../src/core/commitments/obligations.ts";
import { linkProject } from "../helpers/link-project.ts";
import { setConfigJsonValue } from "../../src/core/config.ts";
import { EGRESS_REDACTION_NOTICE } from "../../src/core/egress/guard.ts";
import { holdMigrationGate, releaseMigrationGate } from "../../src/core/migration-gate.ts";
import { DECLARED_PATTERNS_SETTING } from "../../src/core/paths/index.ts";
import { REDACTION_PLACEHOLDER } from "../../src/core/redactor.ts";
import { processStartIdentity } from "../../src/core/runtime/process-identity.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { FAKE_VENDOR_KEY } from "../helpers/fake-credentials.ts";
import { runCli, type RunResult } from "../helpers/run-cli.ts";
import { gitSandbox, type GitSandbox } from "../core/brain/git/fixtures/layouts.ts";
import { dayFromToday } from "../core/board/fixtures/actions.ts";
import { card, pledge, treeState, writeSource } from "../core/board/fixtures/projection.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let env: StoreEnv | undefined;
let sandbox: GitSandbox | undefined;
afterEach(() => {
  sandbox?.cleanup();
  sandbox = undefined;
  env?.cleanup();
  env = undefined;
});

function setup(prefix: string, options: Parameters<typeof makeStoreEnv>[1] = {}): StoreEnv {
  env = makeStoreEnv(prefix, options);
  writeSource(env.vault);
  return env;
}

/** `o2b brain board <args>` run from `cwd` (the store env's own folder by default). */
function board(e: StoreEnv, args: string[], cwd: string = e.parent): Promise<RunResult> {
  return runCli(["brain", "board", ...args], {
    cwd,
    env: { OPEN_SECOND_BRAIN_CONFIG: e.configPath },
  });
}

async function json(e: StoreEnv, args: string[], cwd?: string): Promise<Record<string, unknown>> {
  const res = await board(e, [...args, "--json"], cwd);
  expect({ code: res.returncode, stderr: res.stderr }).toEqual({ code: 0, stderr: "" });
  return JSON.parse(res.stdout) as Record<string, unknown>;
}

type Item = { identity: string; column: string; kind: string };
const itemsOf = (answer: Record<string, unknown>): Item[] => answer["items"] as Item[];

/** The identities a text board lists under each column heading. */
function textColumns(text: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  let column = "";
  for (const line of text.split("\n")) {
    const heading = /^## (.+) \(\d+\)$/u.exec(line);
    if (heading !== null) {
      column = heading[1]!;
      out[column] = [];
      continue;
    }
    const item = /^- (\S+) /u.exec(line);
    if (item !== null && column !== "") out[column]!.push(item[1]!);
  }
  return out;
}

const LABEL: Record<string, string> = {
  inbox: "Inbox",
  todo: "To do",
  doing: "Doing",
  waiting: "Waiting",
  done: "Done",
};

describe("the text and the JSON of one store", () => {
  test("show and show --json list the same identities in the same columns, pledges and obligations included", async () => {
    const e = setup("o2b-cli-board-same-");
    card(e.vault, "Pay the bill");
    card(e.vault, "Pack the books", { column: "inbox", origin: "candidate" });
    const p = pledge(e.vault, "Send the draft", dayFromToday(2));
    const o = addObligation(e.vault, {
      title: "Water plants",
      cadence: "weekly",
      agent: "a",
      anchor: dayFromToday(1),
    }).slug;
    const text = await board(e, []);
    expect(text.returncode).toBe(0);
    const answer = await json(e, []);
    const fromJson: Record<string, string[]> = {};
    for (const item of itemsOf(answer)) {
      (fromJson[LABEL[item.column]!] ??= []).push(item.identity);
    }
    const fromText = textColumns(text.stdout);
    for (const [column, ids] of Object.entries(fromJson)) {
      // The text caps each column at twenty; these hold fewer.
      expect({ column, ids: fromText[column]?.toSorted() }).toEqual({
        column,
        ids: ids.toSorted(),
      });
    }
    const all = itemsOf(answer).map((i) => i.identity);
    expect(all).toContain(`pledge:${p}`);
    expect(all).toContain(`obligation:${o}@${dayFromToday(1)}`);
    expect((await board(e, ["--layout", "table"])).stdout).toContain("| To do |");
  });

  test("open --surface html --new reaches showBoard with the surface and new; opening off here, the page is written by no one (WP18 18.4)", async () => {
    const e = setup("o2b-cli-board-open-html-");
    card(e.vault, "Pay the bill");
    const reached = spyOn(show, "showBoard");
    let request: unknown;
    try {
      const answer = await json(e, ["open", "--surface", "html", "--new"]);
      request = reached.mock.calls[0]?.[1];
      // The suite's preload turns opening off (board_open_command: none).
      expect(answer).toMatchObject({ surface: "text", actionTaken: "opening-off" });
    } finally {
      reached.mockRestore();
    }
    expect(request).toMatchObject({ surface: "html", new: true });
  });

  test("every subcommand runs with --json and prints the answer object its text renders", async () => {
    const e = setup("o2b-cli-board-every-");
    const inbox = card(e.vault, "Renew the policy", { column: "inbox", origin: "candidate" });
    const todo = card(e.vault, "Pay the bill");
    const other = card(e.vault, "Pay the bill twice");
    const shown = await json(e, ["show"]);
    expect(
      itemsOf(shown)
        .map((i) => i.identity)
        .toSorted(),
    ).toEqual([inbox, todo, other].toSorted());
    const opened = await json(e, ["open", "--surface", "text"]);
    expect(opened).toMatchObject({ surface: "text", actionTaken: "text-only" });
    expect(
      itemsOf(opened)
        .map((i) => i.identity)
        .toSorted(),
    ).toEqual(
      itemsOf(shown)
        .map((i) => i.identity)
        .toSorted(),
    );
    expect(await json(e, ["why", todo])).toMatchObject({ identity: todo, kind: "card" });
    const exported = await json(e, ["export", "--format", "csv"]);
    for (const id of [inbox, todo, other]) expect(String(exported["content"])).toContain(id);
    expect(await json(e, ["check", "--session", "s-elsewhere"])).toMatchObject({ ok: true });
    // A capture and an add through the CLI (WP9: they answered not-built before).
    for (const args of [argsOf("capture"), argsOf("add")]) {
      const answer = await json(e, args);
      expect(answer["results"]).toEqual([expect.objectContaining({ result: "created" })]);
    }
    const writes: Array<[string[], string]> = [
      [["accept", inbox], inbox],
      [["move", todo, "--column", "doing"], todo],
      [["claim", inbox], inbox],
      [["release", inbox], inbox],
      [["note", inbox, "--progress", "called the bank"], inbox],
      [["defer", todo, "--until", dayFromToday(3)], todo],
      [["reopen", todo], todo],
      [["edit", todo, "--title", "Pay the bills"], todo],
      [["ack", inbox], inbox],
      [["merge", other, "--into", todo], other],
      [["close", todo, "--reason", "done"], todo],
      [["undo", todo], todo],
      [["dismiss", inbox], inbox],
    ];
    for (const [args, identity] of writes) {
      const answer = await json(e, args);
      const named = [
        ...((answer["changed"] as Array<{ identity: string }> | undefined) ?? []).map(
          (c) => c.identity,
        ),
        ...((answer["identities"] as string[] | undefined) ?? []),
      ];
      expect({ args, named: named.includes(identity) }).toEqual({ args, named: true });
    }
  });

  test("accept <id> shows human authority in the history", async () => {
    const e = setup("o2b-cli-board-human-");
    const inbox = card(e.vault, "Renew the policy", { column: "inbox", origin: "candidate" });
    await json(e, ["accept", inbox]);
    const why = await json(e, ["why", inbox]);
    const history = why["history"] as Array<{ kind: string; authority: string }>;
    expect(history.at(-1)).toMatchObject({ kind: "card-move", authority: "human" });
  });
});

describe("the current project comes from the working directory, per run", () => {
  test("a worktree of a temp repository shows its project board; the linked folder Café shows café", async () => {
    const e = setup("o2b-cli-board-project-");
    const sb = (sandbox = gitSandbox("o2b-cli-board-project-git-"));
    const app = sb.repo("app");
    sb.git("app", "worktree", "add", "-q", join(sb.root, "app-feature"));
    const linked = sb.path("Café", true);
    linkProject(linked, e.vault);
    card(e.vault, "App card", { project: "app" });
    card(e.vault, "Café card", { project: "Café" });
    const inWorktree = await json(e, [], join(sb.root, "app-feature"));
    expect(inWorktree["level"]).toEqual({ kind: "project", key: "app" });
    const inLinked = await json(e, [], linked);
    expect(inLinked["level"]).toEqual({ kind: "project", key: "café" });
    expect(app).toBeTruthy();
  });
});

/** Every subcommand of the verb. */
const SUBCOMMANDS = [
  "show",
  "open",
  "why",
  "export",
  "check",
  "capture",
  "add",
  "accept",
  "dismiss",
  "move",
  "close",
  "reopen",
  "defer",
  "edit",
  "merge",
  "claim",
  "release",
  "note",
  "ack",
  "undo",
] as const;

/** The arguments a subcommand takes: an item for the item actions, the session for check, an item for a capture. */
function argsOf(sub: string): string[] {
  if (sub === "check") return [sub, "--session", "s-1"];
  if (sub === "capture") {
    return [
      sub,
      "--kind",
      "next-step",
      "--title",
      "Buy stamps",
      "--quote",
      "buy the stamps",
      "--session",
      "s-1",
    ];
  }
  if (sub === "add") return [sub, "Buy envelopes", "--session", "s-1"];
  if (["show", "open", "export"].includes(sub)) return [sub];
  return [sub, "c-00000000"];
}

describe("no board without the private partition (design L2)", () => {
  for (const [label, partitions] of [
    ["a store opened with shared only", ["shared"] as Array<"shared" | "private">],
    ["no store", [] as Array<"shared" | "private">],
  ] as const) {
    test(`${label}: every subcommand prints BOARD_NEEDS_PRIVATE and exits 1, writing nothing`, async () => {
      const e = setup("o2b-cli-board-no-private-", { partitions });
      const before = [...treeState(e.storeRoot), ...treeState(e.vault)];
      for (const sub of SUBCOMMANDS) {
        const res = await board(e, argsOf(sub));
        expect({
          sub,
          code: res.returncode,
          says: res.stderr.includes(BOARD_NEEDS_PRIVATE),
        }).toEqual({ sub, code: 1, says: true });
      }
      expect([...treeState(e.storeRoot), ...treeState(e.vault)]).toEqual(before);
    });

    test(`${label}: the refusal comes before the working directory is resolved (no git run, no resolver call)`, async () => {
      // Review of WP6 and WP7, finding 1: run from a repository's working tree.
      const e = setup("o2b-cli-board-no-private-cwd-", { partitions });
      const sb = (sandbox = gitSandbox("o2b-cli-board-no-private-cwd-"));
      const app = sb.repo("app");
      const spies = [
        spyOn(gitReader, "readGitRepositoryLayout"),
        spyOn(resolver, "resolveBoardProject"),
      ];
      try {
        for (const sub of SUBCOMMANDS) {
          const res = await board(e, argsOf(sub), app);
          expect({
            sub,
            code: res.returncode,
            says: res.stderr.includes(BOARD_NEEDS_PRIVATE),
          }).toEqual({ sub, code: 1, says: true });
        }
        expect(spies.map((spy) => spy.mock.calls.length)).toEqual([0, 0]);
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
    });
  }
});

/** Exit 2 naming the flag, and nothing written. */
async function expectUsage(e: StoreEnv, cases: ReadonlyArray<readonly [string, string[]]>) {
  const before = [...treeState(e.storeRoot), ...treeState(e.vault)];
  for (const [flag, args] of cases) {
    const res = await board(e, args);
    expect({ args, code: res.returncode, names: res.stderr.includes(`--${flag} `) }).toEqual({
      args,
      code: 2,
      names: true,
    });
  }
  expect([...treeState(e.storeRoot), ...treeState(e.vault)]).toEqual(before);
}

describe("a flag the subcommand does not read is a usage error (review of WP6 and WP7, finding 2)", () => {
  test("--format and --force outside export, --force without --out, --new outside open", async () => {
    const e = setup("o2b-cli-board-flags-");
    card(e.vault, "Pay the bill");
    await expectUsage(e, [
      ["format", ["show", "--format", "json"]],
      ["format", ["why", "c-00000000", "--format", "csv"]],
      ["force", ["show", "--force"]],
      ["force", ["export", "--force"]],
      ["new", ["show", "--new"]],
      ["new", ["export", "--new"]],
      ["new", ["accept", "c-00000000", "--new"]],
    ]);
  });

  test("every other flag outside the subcommands that read it", async () => {
    const e = setup("o2b-cli-board-flags-other-");
    card(e.vault, "Pay the bill");
    await expectUsage(e, [
      ["board", ["why", "c-00000000", "--board", "common"]],
      ["slice", ["check", "--session", "s-1", "--slice", "next"]],
      ["view", ["export", "--view", "project"]],
      ["layout", ["export", "--layout", "table"]],
      ["surface", ["show", "--surface", "html"]],
      ["out", ["show", "--out", join(e.parent, "out.txt")]],
      ["project", ["show", "--project", "app"]],
      ["session", ["show", "--session", "s-1"]],
      ["column", ["show", "--column", "todo"]],
      ["reason", ["move", "c-00000000", "--reason", "done"]],
      ["relay", ["show", "--relay", "yes, track it"]],
      ["evidence", ["accept", "c-00000000", "--evidence", "tests pass"]],
      ["until", ["show", "--until", dayFromToday(3)]],
      ["condition", ["close", "c-00000000", "--condition", "after the release"]],
      ["waiting-for", ["accept", "c-00000000", "--waiting-for", "the reply"]],
      ["waiting-on", ["accept", "c-00000000", "--waiting-on", "user"]],
      ["title", ["accept", "c-00000000", "--title", "Pay"]],
      ["due", ["show", "--due", dayFromToday(3)]],
      ["topic", ["show", "--topic", "money"]],
      ["parent", ["show", "--parent", "c-00000000"]],
      ["progress", ["show", "--progress", "half"]],
      ["remainder", ["edit", "c-00000000", "--remainder", "the rest"]],
      ["into", ["accept", "c-00000000", "--into", "c-00000001"]],
      ["id", ["show", "--id", "c-00000000"]],
      // A capture never takes a flag of a read or an export.
      ["out", ["add", "--out", join(e.parent, "out.txt")]],
      ["format", ["capture", "--format", "json"]],
      ["board", ["add", "--board", "common"]],
    ]);
  });

  test("a positional argument to show, open, export or check is a usage error (lead ruling on the report of WP8)", async () => {
    const e = setup("o2b-cli-board-positional-");
    const id = card(e.vault, "Pay the bill");
    const before = [...treeState(e.storeRoot), ...treeState(e.vault)];
    for (const args of [
      ["show", id],
      ["open", id, "--new"],
      ["export", "board.csv", "--format", "csv"],
      ["check", "--session", "s-1", id],
      ["--json", id],
    ]) {
      const res = await board(e, args);
      expect({
        args,
        code: res.returncode,
        names: res.stderr.includes("takes no argument"),
      }).toEqual({ args, code: 2, names: true });
    }
    expect([...treeState(e.storeRoot), ...treeState(e.vault)]).toEqual(before);
  });

  test("--waiting-for or --waiting-on on a move to a column other than Waiting is a usage error; to Waiting it runs", async () => {
    const e = setup("o2b-cli-board-waiting-flags-");
    const id = card(e.vault, "Pay the bill");
    await expectUsage(e, [
      ["waiting-for", ["move", id, "--column", "doing", "--waiting-for", "the reply"]],
      ["waiting-on", ["move", id, "--column", "todo", "--waiting-on", "user"]],
      ["waiting-for", ["move", id, "--waiting-for", "the reply"]],
    ]);
    const res = await board(e, ["move", id, "--column", "waiting", "--waiting-for", "the reply"]);
    expect({ code: res.returncode, stderr: res.stderr }).toEqual({ code: 0, stderr: "" });
  });

  test("a second positional to an item action, or a positional beside --id, is a usage error and nothing is written (lead ruling 10 on the review of the WP8 fixes)", async () => {
    const e = setup("o2b-cli-board-second-positional-");
    const id = card(e.vault, "Pay the bill");
    const other = card(e.vault, "Book the flight");
    const before = [...treeState(e.storeRoot), ...treeState(e.vault)];
    for (const args of [
      ["accept", id, other],
      ["move", id, other, "--column", "doing"],
      ["why", id, other],
      ["accept", "--id", id, other],
      ["claim", other, "--id", id],
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one CLI run at a time over one store
      const res = await board(e, args);
      expect({ args, code: res.returncode, names: res.stderr.includes(other) }).toEqual({
        args,
        code: 2,
        names: true,
      });
    }
    expect([...treeState(e.storeRoot), ...treeState(e.vault)]).toEqual(before);
  });

  test("the flags and the one positional a subcommand reads still run: read flags, an item action's one id by position or by --id, a move to Waiting with its flags", async () => {
    const e = setup("o2b-cli-board-flags-read-");
    const id = card(e.vault, "Pay the bill");
    const other = card(e.vault, "Book the flight");
    for (const args of [
      ["open", "--new", "--surface", "text", "--layout", "table"],
      ["show", "--board", "common", "--slice", "next", "--view", "project", "--layout", "lists"],
      ["export", "--board", "common", "--slice", "board", "--format", "json"],
      ["check", "--session", "s-1"],
      ["why", id],
      ["why", "--id", other],
      ["move", id, "--column", "waiting", "--waiting-for", "the reply"],
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one CLI run at a time over one store
      const res = await board(e, args);
      expect({ args, code: res.returncode, stderr: res.stderr }).toEqual({
        args,
        code: 0,
        stderr: "",
      });
    }
  });
});

test("an export hides a declared word in a card and keeps the columns", async () => {
  const e = setup("o2b-cli-board-declared-");
  card(e.vault, "Pay the todo bill");
  card(e.vault, "Pack the books", { column: "inbox", origin: "candidate" });
  setConfigJsonValue(
    DECLARED_PATTERNS_SETTING,
    ["todo", "inbox", "card", "board", `${new Date().getUTCFullYear()}*`].map((pattern) => ({
      pattern,
    })),
    e.configPath,
  );
  const plain = await json(e, []);
  for (const format of ["csv", "json", "text"]) {
    // oxlint-disable-next-line no-await-in-loop -- one format after the other
    const done = await board(e, ["export", "--format", format, "--json"]);
    expect({ format, code: done.returncode }).toEqual({ format, code: 0 });
    const { content } = JSON.parse(done.stdout) as { content: string };
    expect(content).toMatch(/Pay the \(redacted-\d+\) bill/);
    if (format === "json") {
      const shown = JSON.parse(content) as Record<string, unknown>;
      const places = (answer: Record<string, unknown>) =>
        itemsOf(answer).map(({ column, kind }) => ({ column, kind }));
      expect(places(shown)).toEqual(places(plain));
      expect(shown["computedAt"]).toMatch(/^20\d\d-/);
    }
    if (format === "csv") {
      expect(content).toContain('"card","todo"');
      expect(content).toContain('"card","inbox"');
    }
    if (format === "text") expect(Object.values(textColumns(content)).flat()).toHaveLength(2);
  }
});

test("an export in which a declared word is only the board's own says nothing of hiding", async () => {
  const e = setup("o2b-cli-board-own-words-");
  card(e.vault, "Pay the bill");
  setConfigJsonValue(DECLARED_PATTERNS_SETTING, [{ pattern: "todo" }], e.configPath);
  const done = await board(e, ["export", "--format", "json"]);
  expect(done).toMatchObject({ returncode: 0, stderr: "" });
  expect(done.stdout).toContain('"todo"');
});

describe("export --out (design D9.7: the destination rules of o2b brain export --out)", () => {
  test("writes the export to the file, refuses an existing file without --force, overwrites it with --force", async () => {
    const e = setup("o2b-cli-board-out-");
    const first = card(e.vault, "Pay the bill");
    const out = join(e.parent, "exports", "board.csv");
    const wrote = await board(e, ["export", "--format", "csv", "--out", out]);
    expect({ code: wrote.returncode, stderr: wrote.stderr }).toEqual({ code: 0, stderr: "" });
    expect(wrote.stdout).toContain(out);
    expect(wrote.stdout).toContain(EXPORT_NOTE);
    const printed = await json(e, ["export", "--format", "csv"]);
    expect(readFileSync(out, "utf8")).toBe(String(printed["content"]));
    expect(readFileSync(out, "utf8")).toContain(first);

    const second = card(e.vault, "Pack the books");
    const before = readFileSync(out, "utf8");
    const refused = await board(e, ["export", "--format", "csv", "--out", out]);
    expect(refused.returncode).toBe(1);
    expect(refused.stderr).toContain("--force");
    expect(readFileSync(out, "utf8")).toBe(before);

    const forced = await board(e, ["export", "--format", "csv", "--out", out, "--force"]);
    expect(forced.returncode).toBe(0);
    expect(readFileSync(out, "utf8")).toContain(second);
  });

  test("--json with --out prints the answer without the content and names the file", async () => {
    const e = setup("o2b-cli-board-out-json-");
    card(e.vault, "Pay the bill");
    const out = join(e.parent, "board.json");
    const answer = await json(e, ["export", "--format", "json", "--out", out]);
    expect(answer).toMatchObject({ format: "json", count: 1, note: EXPORT_NOTE, out });
    expect(answer["content"]).toBeUndefined();
    expect(JSON.parse(readFileSync(out, "utf8"))).toMatchObject({ note: EXPORT_NOTE });
  });

  test("a path inside the vault is refused while the migration gate is held; one outside it is written", async () => {
    const e = setup("o2b-cli-board-out-gate-");
    card(e.vault, "Pay the bill");
    const inside = join(e.vault, "exports", "board.json");
    const outside = join(e.parent, "exports", "board.json");
    const run = "migrate-board-export-census";
    holdMigrationGate(e.vault, run, processStartIdentity(process.pid));
    try {
      const vaultBefore = treeState(e.vault);
      const storeBefore = treeState(e.storeRoot);
      const res = await board(e, ["export", "--format", "json", "--out", inside]);
      expect(res.returncode).toBe(1);
      expect(`${res.stdout}\n${res.stderr}`).toMatch(
        /the write was refused and nothing was written/,
      );
      expect(existsSync(inside)).toBe(false);
      expect(treeState(e.vault)).toEqual(vaultBefore);
      expect(treeState(e.storeRoot)).toEqual(storeBefore);
      const away = await board(e, ["export", "--format", "json", "--out", outside]);
      expect(away.returncode).toBe(0);
      expect(existsSync(outside)).toBe(true);
    } finally {
      releaseMigrationGate(e.vault, run);
    }
  });

  test("a credential-shaped string in a card title is redacted in the exported file, in every format; the store keeps it", async () => {
    const e = setup("o2b-cli-board-out-redact-");
    const title = `Rotate ${FAKE_VENDOR_KEY} today`;
    const id = card(e.vault, title);
    for (const format of ["csv", "json", "text"]) {
      const out = join(e.parent, `board.${format}`);
      // oxlint-disable-next-line no-await-in-loop -- one run at a time: the runs share the store
      const res = await board(e, ["export", "--format", format, "--out", out]);
      const file = readFileSync(out, "utf8");
      expect({
        format,
        code: res.returncode,
        notice: res.stderr.includes(EGRESS_REDACTION_NOTICE.trim()),
        leaked: file.includes(FAKE_VENDOR_KEY),
        placeholder: file.includes(REDACTION_PLACEHOLDER),
        identity: file.includes(id),
      }).toEqual({
        format,
        code: 0,
        notice: true,
        leaked: false,
        placeholder: true,
        identity: true,
      });
    }
    const parsed = JSON.parse(readFileSync(join(e.parent, "board.json"), "utf8")) as {
      items: Array<{ identity: string; title: string }>;
    };
    expect(parsed.items.find((item) => item.identity === id)?.title).toBe(
      `Rotate ${REDACTION_PLACEHOLDER} today`,
    );
    // Standard output is an export too, redacted the same way.
    const printed = await board(e, ["export", "--format", "csv", "--json"]);
    expect(printed.returncode).toBe(0);
    expect(printed.stdout.includes(FAKE_VENDOR_KEY)).toBe(false);
    // The board itself is not changed: the store keeps the title as written.
    const shown = await json(e, ["why", id]);
    expect(JSON.stringify(shown)).toContain(FAKE_VENDOR_KEY);
  });

  test("a refused redaction verdict leaves no file and no temp file (review of WP6 and WP7)", async () => {
    const e = setup("o2b-cli-board-out-refused-");
    // A path-shaped title carrying a vendor key: an identifier is never rewritten, so the guard refuses.
    card(e.vault, `notes/${FAKE_VENDOR_KEY}/plan`);
    const dir = join(e.parent, "exports");
    mkdirSync(dir, { recursive: true });
    const out = join(dir, "board.csv");
    for (const format of ["csv", "json", "text"]) {
      const res = await board(e, ["export", "--format", format, "--out", out]);
      expect({
        format,
        code: res.returncode,
        says: res.stderr.includes("refused to write"),
      }).toEqual({ format, code: 1, says: true });
      expect(res.stdout.includes(FAKE_VENDOR_KEY) || res.stderr.includes(FAKE_VENDOR_KEY)).toBe(
        false,
      );
    }
    expect(readdirSync(dir)).toEqual([]);
    // Standard output is refused the same way.
    const printed = await board(e, ["export"]);
    expect({ code: printed.returncode, leaked: printed.stdout.includes(FAKE_VENDOR_KEY) }).toEqual({
      code: 1,
      leaked: false,
    });
  });

  test("a destination that is a directory is kept, with and without --force, and no temp file is left", async () => {
    const e = setup("o2b-cli-board-out-dir-");
    card(e.vault, "Pay the bill");
    const parent = join(e.parent, "exports");
    const dir = join(parent, "board.csv");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "keep.txt"), "kept\n", "utf8");
    const kept = await board(e, ["export", "--format", "csv", "--out", dir]);
    expect({ code: kept.returncode, says: kept.stderr.includes("exists") }).toEqual({
      code: 1,
      says: true,
    });
    const forced = await board(e, ["export", "--format", "csv", "--out", dir, "--force"]);
    expect(forced.returncode).toBe(1);
    expect(statSync(dir).isDirectory()).toBe(true);
    expect(readdirSync(dir)).toEqual(["keep.txt"]);
    expect(readdirSync(parent)).toEqual(["board.csv"]);
  });
});

describe("the text and the JSON of a write (review of WP6 and WP7)", () => {
  test("accept and move: the text form and the --json form name the same change", async () => {
    const e = setup("o2b-cli-board-write-forms-");
    const pairs: Array<[string, string]> = [
      [
        card(e.vault, "Renew the policy", { column: "inbox", origin: "candidate" }),
        card(e.vault, "Renew the lease", { column: "inbox", origin: "candidate" }),
      ],
      [card(e.vault, "Pay the bill"), card(e.vault, "Pay the rent")],
    ];
    const actions: ReadonlyArray<readonly [string, string[]]> = [
      ["accept", []],
      ["move", ["--column", "doing"]],
    ];
    for (const [i, [action, extra]] of actions.entries()) {
      const [first, second] = pairs[i]!;
      const text = await board(e, [action, first, ...extra]);
      expect({ action, code: text.returncode, stderr: text.stderr }).toEqual({
        action,
        code: 0,
        stderr: "",
      });
      const asJson = await json(e, [action, second, ...extra]);
      // The text is the answer object the --json form prints, for another card of the same state.
      const fromText = JSON.parse(text.stdout) as Record<string, unknown>;
      expect(JSON.stringify(fromText).replaceAll(first, second)).toBe(JSON.stringify(asJson));
      expect(asJson).toMatchObject({ unchanged: false, result: "changed" });
      const changed = asJson["changed"] as Array<{
        identity: string;
        before: string;
        after: string;
      }>;
      expect(changed.map((c) => c.identity)).toEqual([second]);
      expect(changed[0]!.before).not.toBe(changed[0]!.after);
    }
  });
});
