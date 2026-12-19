/**
 * Task board CLI route characterization (task-board-door, task 1.1 and
 * 4.1): every `brain board` subcommand against a fixture vault, with its
 * output and exit code asserted inline.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";

import { BOARD_SUBCOMMANDS } from "../../src/cli/brain/verbs/board.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";
import { card, writeSource } from "../core/board/fixtures/projection.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

function setup(prefix: string): StoreEnv {
  env = makeStoreEnv(prefix);
  writeSource(env.vault);
  return env;
}

function board(e: StoreEnv, args: string[]) {
  return runCli(["brain", "board", ...args], {
    cwd: e.parent,
    env: { OPEN_SECOND_BRAIN_CONFIG: e.configPath },
  });
}

async function json(e: StoreEnv, args: string[]): Promise<Record<string, unknown>> {
  const result = await board(e, [...args, "--json"]);
  expect({ args, code: result.returncode, stderr: result.stderr }).toEqual({
    args,
    code: 0,
    stderr: "",
  });
  return JSON.parse(result.stdout) as Record<string, unknown>;
}

const day = (days: number): string =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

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

describe("every brain board subcommand", () => {
  test("the list names exactly the twenty registered subcommands", () => {
    expect(SUBCOMMANDS).toHaveLength(20);
    expect<ReadonlyArray<string>>([...SUBCOMMANDS].toSorted()).toEqual(
      [...BOARD_SUBCOMMANDS].toSorted(),
    );
  });

  test("show and open print the board of the fixture vault", async () => {
    const e = setup("o2b-board-door-show-");
    const id = card(e.vault, "Pay the rent");
    const shown = await json(e, ["show", "--board", "common"]);
    expect(shown["level"]).toEqual({ kind: "common" });
    expect(JSON.stringify(shown["items"])).toContain(id);
    const opened = await json(e, ["open", "--board", "common", "--surface", "text"]);
    expect(opened["surface"]).toBe("text");
    expect(opened["actionTaken"]).toBe("text-only");
  });

  test("why, export, check and capture answer their shapes", async () => {
    const e = setup("o2b-board-door-read-");
    const id = card(e.vault, "Pay the rent");
    const why = await json(e, ["why", id]);
    expect(why["identity"]).toBe(id);
    expect(why["kind"]).toBe("card");
    const exported = await json(e, ["export", "--board", "common", "--format", "csv"]);
    expect(String(exported["content"])).toContain(id);
    const checked = await json(e, ["check", "--session", "s-1"]);
    expect(checked["session"]).toBe("s-1");
    expect((checked["cards"] as Array<{ identity: string }>)[0]?.identity).toBe(id);
    const captured = await json(e, [
      "capture",
      "--kind",
      "next-step",
      "--title",
      "Buy stamps",
      "--quote",
      "buy the stamps",
      "--session",
      "s-1",
    ]);
    expect((captured["results"] as Array<{ result: string }>)[0]?.result).toBe("created");
  });

  test("add and the item actions each change or name the seeded card", async () => {
    const outcomes: Array<{ sub: string; ok: boolean; named: boolean }> = [];
    const specs: ReadonlyArray<{
      readonly sub: string;
      readonly args: ReadonlyArray<string>;
      readonly kind: string;
    }> = [
      { sub: "add", args: ["add", "Buy envelopes", "--session", "s-1"], kind: "todo" },
      { sub: "accept", args: ["accept", "__ID__"], kind: "inbox-candidate" },
      { sub: "dismiss", args: ["dismiss", "__ID__"], kind: "todo" },
      { sub: "move", args: ["move", "__ID__", "--column", "doing"], kind: "todo" },
      { sub: "close", args: ["close", "__ID__", "--reason", "done"], kind: "todo" },
      { sub: "reopen", args: ["reopen", "__ID__"], kind: "done" },
      { sub: "defer", args: ["defer", "__ID__", "--until", day(3)], kind: "todo" },
      { sub: "edit", args: ["edit", "__ID__", "--title", "Pay the bills"], kind: "todo" },
      { sub: "merge", args: ["merge", "__ID__", "--into", "__KEEP__"], kind: "merge" },
      { sub: "claim", args: ["claim", "__ID__"], kind: "todo" },
      { sub: "release", args: ["release", "__ID__"], kind: "todo" },
      { sub: "note", args: ["note", "__ID__", "--progress", "called the bank"], kind: "todo" },
      { sub: "ack", args: ["ack", "__ID__"], kind: "todo" },
      { sub: "undo", args: ["undo", "__ID__"], kind: "todo-moved" },
    ];
    for (const spec of specs) {
      const e = setup(`o2b-board-door-${spec.sub}-`);
      let id: string;
      let keep = "";
      if (spec.kind === "inbox-candidate") {
        id = card(e.vault, "Renew the policy", { column: "inbox", origin: "candidate" });
      } else if (spec.kind === "done") {
        id = card(e.vault, "Pay the rent");
        // oxlint-disable-next-line no-await-in-loop -- in-process runs hold the process streams, so they run in turn
        const closed = await board(e, ["close", id, "--reason", "done", "--json"]);
        expect(closed.returncode).toBe(0);
      } else if (spec.kind === "merge") {
        id = card(e.vault, "Pay the rent");
        keep = card(e.vault, "Pay the rent once");
      } else if (spec.kind === "todo-moved") {
        id = card(e.vault, "Pay the rent");
        // oxlint-disable-next-line no-await-in-loop -- in-process runs hold the process streams, so they run in turn
        const moved = await board(e, ["move", id, "--column", "doing", "--json"]);
        expect(moved.returncode).toBe(0);
      } else {
        id = card(e.vault, "Pay the rent");
      }
      const args = spec.args.map((arg) =>
        arg === "__ID__" ? id : arg === "__KEEP__" ? keep : arg,
      );
      // oxlint-disable-next-line no-await-in-loop -- in-process runs hold the process streams, so they run in turn
      const answer = await json(e, [...args]);
      const changed = ((answer["changed"] as Array<{ identity: string }> | undefined) ?? []).map(
        (c) => c.identity,
      );
      const named = changed.includes(spec.sub === "merge" ? keep : id);
      if (spec.sub === "add") {
        const results = answer["results"] as Array<{ result: string; identity: string }>;
        expect(results[0]?.result).toBe("created");
        expect(results[0]?.identity).toMatch(/^c-[0-9a-z]{8}$/);
        outcomes.push({ sub: spec.sub, ok: true, named: true });
      } else if (
        [
          "accept",
          "dismiss",
          "move",
          "close",
          "reopen",
          "defer",
          "edit",
          "merge",
          "note",
          "undo",
        ].includes(spec.sub)
      ) {
        outcomes.push({ sub: spec.sub, ok: true, named });
      } else {
        outcomes.push({
          sub: spec.sub,
          ok: true,
          named: JSON.stringify(answer).includes(id),
        });
      }
      env?.cleanup();
      env = undefined;
    }
    expect(outcomes.map((o) => `${o.sub}:${o.ok}:${o.named}`)).toEqual([
      "add:true:true",
      "accept:true:true",
      "dismiss:true:true",
      "move:true:true",
      "close:true:true",
      "reopen:true:true",
      "defer:true:true",
      "edit:true:true",
      "merge:true:true",
      "claim:true:true",
      "release:true:true",
      "note:true:true",
      "ack:true:true",
      "undo:true:true",
    ]);
  });
});
