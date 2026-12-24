/**
 * `o2b view render` and `o2b view accept --apply` on a frozen machine, one
 * that is switched and one that keeps its pages: a human edit the verb would store is refused by the freeze, and
 * the verb answers refused (exit 1, an error line, `ok: false` with
 * `--json`) instead of failing with an unhandled error. The page keeps the
 * edit and no version is recorded as read.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { handleViewSubcommand } from "../../src/cli/view.ts";
import { freezeVault, unfreezeVault } from "../../src/core/brain/policy/freeze.ts";
import { resetFreezeMarkerCache } from "../../src/core/store/freeze-gate.ts";
import { resetVaultIdentityPins } from "../../src/core/brain/vault-identity.ts";
import { forgetMachineStateCache } from "../../src/core/state/machine-state.ts";
import {
  holdMigrationGate,
  MigrationInProgressError,
  releaseMigrationGate,
} from "../../src/core/migration-gate.ts";
import { STORE_ROOT_CONFIG_KEY, STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { initStore } from "../../src/core/store/store-init.ts";
import { withConfigFile } from "../../src/core/paths/index.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../src/core/store/store-handle.ts";
import { isLargeEdit } from "../../src/core/view/accept.ts";
import { VIEW_REPLACED_KIND } from "../../src/core/view/constants.ts";
import { VIEW_TARGET_ENV } from "../../src/core/paths/index.ts";
import { openView } from "../../src/core/view/index.ts";
import { runViewPass, type ViewPassOptions } from "../../src/core/view/render.ts";
import { heldEditsDir } from "../core/view/fixtures/held-edits.ts";
import { claimViewWriter } from "../helpers/view-writer.ts";
import { partitionRecords, switchDevice } from "../core/brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import {
  seedLaneEntry,
  seedLogEvent,
  seedPreference,
  seedSetting,
} from "../core/view/fixtures/seed.ts";
import { VIEW_RULES, VIEW_TOPICS } from "../helpers/view-ports.ts";
import { keptLargeEdit } from "../helpers/view-topics.ts";
import { VIEW_BOARD, VIEW_PULSE } from "../helpers/pulse-operations.ts";

const { listReplacedVersions } = await openView().recover();

const SEEDED = Date.UTC(2026, 10, 6, 10, 0, 0);

let env: StoreEnv | undefined;
let savedTarget: string | undefined;

afterEach(() => {
  env?.cleanup();
  env = undefined;
  if (savedTarget === undefined) delete process.env[VIEW_TARGET_ENV];
  else process.env[VIEW_TARGET_ENV] = savedTarget;
  forgetMachineStateCache();
  resetFreezeMarkerCache();
  resetVaultIdentityPins();
});

interface Bed {
  readonly env: StoreEnv;
  readonly view: string;
  readonly store: () => StoreHandle;
  readonly pass: (hooks?: ViewPassOptions["hooks"]) => void;
}

/** A machine that writes the view, switched or keeping its pages, with `rules` confirmed rules rendered twice. */
function bed(
  rules: number,
  keepsPages = false,
  partitions: ReadonlyArray<"shared" | "private"> = ["shared", "private"],
): Bed {
  savedTarget = process.env[VIEW_TARGET_ENV];
  env = makeStoreEnv("o2b-view-frozen-", { dualWrite: false, legacyTree: keepsPages, partitions });
  const e = env;
  const view = join(e.parent, "view");
  process.env[VIEW_TARGET_ENV] = view;
  if (!keepsPages) switchDevice(e.storeRoot);
  forgetMachineStateCache();
  resetFreezeMarkerCache();
  const store = () => openStore({ root: e.storeRoot, device: "dev-a" });
  for (let i = 0; i < rules; i++) {
    seedPreference(store(), SEEDED + i, `pref-r${i}`, {
      principle: `Invented rule ${i} about how the owner works.`,
      status: "confirmed",
    });
  }
  claimViewWriter(store(), { agent: "t" });
  const pass = (hooks?: ViewPassOptions["hooks"]) =>
    void runViewPass(store(), {
      pulse: VIEW_PULSE,
      board: VIEW_BOARD,
      rules: VIEW_RULES,
      topics: VIEW_TOPICS,
      target: view,
      vault: e.vault,
      agent: "t",
      ...(hooks !== undefined ? { hooks } : {}),
    });
  pass();
  pass();
  return { env: e, view, store, pass };
}

function freeze(e: StoreEnv): void {
  freezeVault(e.vault, {
    agent: "@operator",
    deviceProvider: () => "dev-a",
    reason: "hold the fleet",
  });
}

/** Run one `o2b view` command in this process and capture what it prints. */
async function runView(argv: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = "";
  let stderr = "";
  const out = spyOn(process.stdout, "write").mockImplementation((chunk) => {
    stdout += String(chunk);
    return true;
  });
  const err = spyOn(process.stderr, "write").mockImplementation((chunk) => {
    stderr += String(chunk);
    return true;
  });
  try {
    const code = await handleViewSubcommand(argv);
    return { code, stdout, stderr };
  } finally {
    out.mockRestore();
    err.mockRestore();
  }
}

function replacedCount(e: StoreEnv): number {
  return partitionRecords(e.storeRoot, "shared").filter((r) => r.kind === VIEW_REPLACED_KIND)
    .length;
}

describe.each([
  ["switched machine", false],
  ["machine that keeps its pages", true],
] as const)("o2b view on a frozen %s", (_name, keepsPages) => {
  test("render refuses a page with a human edit, in text and with --json, and keeps the page", async () => {
    const b = bed(1, keepsPages);
    const page = join(b.view, "about-me.md");
    const edited = readFileSync(page, "utf8").replace(
      "- Invented rule 0 about how the owner works.",
      "- Invented rule 0, in my words.",
    );
    expect(edited).toContain("in my words");
    writeFileSync(page, edited);
    freeze(b.env);

    const text = await runView(["render"]);
    expect(text.code).toBe(1);
    expect(text.stdout).toBe("");
    expect(text.stderr).toStartWith("error: ");
    expect(text.stderr).toContain("frozen");

    const json = await runView(["render", "--json"]);
    expect(json.code).toBe(1);
    const answer = JSON.parse(json.stdout) as Record<string, unknown>;
    expect(answer["ok"]).toBe(false);
    expect(String(answer["error"])).toContain("frozen");

    expect(readFileSync(page, "utf8")).toBe(edited);
    expect(replacedCount(b.env)).toBe(0);

    unfreezeVault(b.env.vault, { agent: "@operator" });
    resetFreezeMarkerCache();
    expect((await runView(["render"])).code).toBe(0);
    expect(readFileSync(page, "utf8")).toContain("in my words");
    expect(replacedCount(b.env)).toBe(1);
  });

  test("an edited page fails the pass and holds back no page beside it", () => {
    const b = bed(1, keepsPages);
    const page = join(b.view, "about-me.md");
    const edited = readFileSync(page, "utf8").replace("Invented rule 0 about", "My own rule about");
    writeFileSync(page, edited);
    seedLogEvent(b.store(), SEEDED + 30, "note", { text: "Watered the fig" });
    freeze(b.env);
    const history = () =>
      readdirSync(b.view, { recursive: true, encoding: "utf8" })
        .filter((rel) => rel.endsWith(".md"))
        .some((rel) => readFileSync(join(b.view, rel), "utf8").includes("Watered the fig"));
    expect(history()).toBe(false);
    expect(() => b.pass()).toThrow(/frozen/);
    expect(history()).toBe(true);
    expect(readFileSync(page, "utf8")).toBe(edited);
    expect(replacedCount(b.env)).toBe(0);
  });

  test("an edit saved while a frozen pass replaces the page stays on the page", () => {
    const b = bed(1, keepsPages);
    const page = join(b.view, "about-me.md");
    seedPreference(b.store(), SEEDED + 9, "pref-r9", {
      principle: "Invented rule 9 about how the owner works.",
      status: "confirmed",
    });
    const edited = readFileSync(page, "utf8").replace("Invented rule 0 about", "My own rule about");
    freeze(b.env);
    expect(() =>
      b.pass({
        beforeCapture: (path) => {
          if (path === page) writeFileSync(page, edited);
        },
      }),
    ).toThrow(/frozen/);
    expect(readFileSync(page, "utf8")).toBe(edited);

    unfreezeVault(b.env.vault, { agent: "@operator" });
    resetFreezeMarkerCache();
    b.pass();
    // The owner's line stands first; the rule beside it joins with the next render.
    expect(readFileSync(page, "utf8")).toContain("My own rule about");
    b.pass();
    const after = readFileSync(page, "utf8");
    expect(after).toContain("My own rule about");
    expect(after).toContain("Invented rule 9 about");
    expect(replacedCount(b.env)).toBe(1);
  });

  test("an edited board file is kept for recovery and written again with the files beside it", () => {
    const b = bed(1, keepsPages);
    seedSetting(b.store(), SEEDED + 20, "board.vault_board", "on");
    const pledge = (slug: string, title: string) =>
      seedLaneEntry(b.store(), SEEDED + 21, "pledges", slug, { title }, `# ${title}\n`);
    pledge("draft", "Send the draft");
    b.pass();
    const board = join(b.view, "board.md");
    const edited = readFileSync(board, "utf8").replace("## Inbox\n", "## Inbox\n\n- [ ] Mine\n");
    expect(edited).toContain("Mine");
    writeFileSync(board, edited);
    pledge("call", "Call the bank");
    // A machine that keeps its pages draws the cards from them, not from these records.
    const cards = () => (keepsPages ? 0 : readdirSync(join(b.view, "board-cards")).length);
    const before = cards();
    freeze(b.env);
    b.pass();
    expect(readFileSync(board, "utf8")).not.toContain("Mine");
    expect(listReplacedVersions(b.store(), "board.md").map((v) => v.text)).toEqual([edited]);
    expect(cards()).toBe(keepsPages ? 0 : before + 1);
  });

  /** The page with an edit of the owner's on it, and a pass that has a rule to add. */
  function racing(partitions?: ReadonlyArray<"shared" | "private">): {
    b: Bed;
    page: string;
    edit: (words: string) => string;
  } {
    const b = bed(1, keepsPages, partitions);
    const page = join(b.view, "about-me.md");
    seedPreference(b.store(), SEEDED + 9, "pref-r9", {
      principle: "Invented rule 9 about how the owner works.",
      status: "confirmed",
    });
    const text = readFileSync(page, "utf8");
    freeze(b.env);
    return { b, page, edit: (words) => text.replace("Invented rule 0 about", words) };
  }

  const recoverable = (b: Bed): Array<string | null> =>
    listReplacedVersions(b.store(), "about-me.md").map((version) => version.text);

  /** The wordings the owner's edits gave a rule. */
  const humanWordings = (b: Bed): unknown[] =>
    partitionRecords(b.env.storeRoot, "shared")
      .filter((r) => r.kind === "preference-set" && r.body["authority"] === "human")
      .map((r) => (r.body["fields"] as Record<string, unknown>)["principle"]);

  test("of two edits saved during one pass the newer stands on the page, the older is kept", () => {
    const { b, page, edit } = racing();
    const [first, second] = [edit("My own rule about"), edit("My newer rule about")];
    // The first edit lands before the pass replaces the page, the second before it goes back.
    const edits = [first, second];
    expect(() =>
      b.pass({
        beforeCapture: (path) => {
          const next = path === page ? edits.shift() : undefined;
          if (next !== undefined) writeFileSync(page, next);
        },
      }),
    ).toThrow(/frozen/);
    expect(readFileSync(page, "utf8")).toBe(second);
    expect(recoverable(b)).toEqual([first]);
    expect(readdirSync(b.view).filter((name) => name.startsWith("."))).toEqual([]);

    // The next pass applies the edit on the page, and not the kept one by itself.
    unfreezeVault(b.env.vault, { agent: "@operator" });
    resetFreezeMarkerCache();
    b.pass();
    b.pass();
    const after = readFileSync(page, "utf8");
    expect(after).toContain("My newer rule about");
    expect(after).not.toContain("My own rule about");
    expect(after).toContain("Invented rule 9 about");

    // The owner puts the kept one back: it is read as the edit it is.
    writeFileSync(page, first);
    b.pass();
    b.pass();
    expect(readFileSync(page, "utf8")).toContain("My own rule about");
    expect(humanWordings(b)).toContain("My own rule about how the owner works.");
  });

  test("an edit whose way back fails is kept for recovery, and the refusal still says why", () => {
    const { b, page, edit } = racing();
    const raced = edit("My own rule about");
    let calls = 0;
    expect(() =>
      b.pass({
        beforeCapture: (path) => {
          if (path !== page) return;
          calls += 1;
          if (calls === 1) writeFileSync(page, raced);
          else throw Object.assign(new Error("another program holds the page"), { code: "EBUSY" });
        },
      }),
    ).toThrow(/frozen/);
    expect(calls).toBe(2);
    expect(recoverable(b)).toEqual([raced]);
    expect(readdirSync(b.view).filter((name) => name.startsWith("."))).toEqual([]);

    // The page holds the pass's render, which the next pass takes for its own.
    unfreezeVault(b.env.vault, { agent: "@operator" });
    resetFreezeMarkerCache();
    b.pass();
    expect(recoverable(b)).toEqual([raced]);
    expect(readFileSync(page, "utf8")).toContain("Invented rule 9 about");
  });

  test("an edit that can neither go back nor be stored is named with the file that holds it", () => {
    const { b, page, edit } = racing(["shared"]);
    const raced = edit("My own <private>hidden</private> rule about");
    let calls = 0;
    let said = "";
    try {
      b.pass({
        beforeCapture: (path) => {
          if (path !== page) return;
          calls += 1;
          if (calls === 1) writeFileSync(page, raced);
          else throw Object.assign(new Error("another program holds the page"), { code: "EBUSY" });
        },
      });
    } catch (err) {
      said = (err as Error).message;
    }
    expect(said).toMatch(/frozen/);
    expect(readdirSync(b.view).filter((name) => name.startsWith("."))).toEqual([]);
    expect(readdirSync(b.view).filter((name) => name.includes("sync-conflict"))).toEqual([]);
    const dir = heldEditsDir(b.store());
    const [left] = readdirSync(dir);
    expect(said).toContain(join(dir, left!));
    expect(said).toContain("about-me.md");
    expect(readFileSync(join(dir, left!), "utf8")).toBe(raced);

    // Out of the view, it holds back no later pass.
    unfreezeVault(b.env.vault, { agent: "@operator" });
    resetFreezeMarkerCache();
    b.pass();
    expect(readFileSync(page, "utf8")).toContain("Invented rule 9 about");
  });

  test.each([
    ["another edit", "Another machine's rule about"],
    ["the same edit", "My own rule about"],
  ])("an edit replaced by a file that arrives meanwhile is never lost: %s", (_kind, words) => {
    const { b, page, edit } = racing();
    const [raced, arrived] = [edit("My own rule about"), edit(words)];
    const linkSync = fs.linkSync;
    const link = spyOn(fs, "linkSync").mockImplementation((from, to) => {
      if (to === page) writeFileSync(page, arrived);
      linkSync(from, to);
    });
    try {
      expect(() =>
        b.pass({
          beforeCapture: (path) => {
            if (path === page) writeFileSync(page, raced);
          },
        }),
      ).toThrow(/frozen/);
    } finally {
      link.mockRestore();
    }
    expect(readFileSync(page, "utf8")).toBe(arrived);
    expect(recoverable(b)).toEqual(arrived === raced ? [] : [raced]);
    expect(readdirSync(b.view).filter((name) => name.startsWith("."))).toEqual([]);

    unfreezeVault(b.env.vault, { agent: "@operator" });
    resetFreezeMarkerCache();
    b.pass();
    expect(humanWordings(b)).toEqual([`${words} how the owner works.`]);
  });

  test("a large edit is kept for recovery and applied by nobody", () => {
    const b = bed(10, keepsPages);
    const page = join(b.view, "about-me.md");
    const before = readFileSync(page, "utf8");
    const edited = before
      .split("\n")
      .filter((line) => !/^- Invented rule [1-8] /u.test(line))
      .join("\n");
    writeFileSync(page, edited);
    freeze(b.env);
    b.pass();
    expect(recoverable(b)).toEqual([edited]);
    expect(readFileSync(page, "utf8")).toBe(before);
  });

  test("accept --apply of a kept large edit is refused with --json, and nothing is applied", async () => {
    const b = bed(10, keepsPages);
    const page = join(b.view, "about-me.md");
    const kept = readFileSync(page, "utf8")
      .split("\n")
      .filter((l) => !/^- Invented rule [1-8] /u.test(l));
    writeFileSync(page, kept.join("\n"));
    b.pass();
    const found = keptLargeEdit(b.store(), "about-me.md");
    expect(isLargeEdit(found)).toBe(true);
    if (!isLargeEdit(found)) return;
    const before = replacedCount(b.env);
    freeze(b.env);

    const json = await runView(["accept", "about-me.md", "--apply", found.id, "--json"]);
    expect(json.code).toBe(1);
    const answer = JSON.parse(json.stdout) as Record<string, unknown>;
    expect(answer["ok"]).toBe(false);
    expect(String(answer["error"])).toContain("frozen");
    expect(replacedCount(b.env)).toBe(before);
  });
});

test("accept --apply during a migration is answered as a render is", async () => {
  const b = bed(10, true);
  const page = join(b.view, "about-me.md");
  const text = readFileSync(page, "utf8");
  writeFileSync(page, text.replace(/^- Invented rule [1-8] .*\n/gmu, ""));
  b.pass();
  const found = keptLargeEdit(b.store(), "about-me.md");
  if (!isLargeEdit(found)) throw new Error(found.reason);
  const before = replacedCount(b.env);
  holdMigrationGate(b.env.vault, "run-1");
  try {
    await expect(runView(["accept", "about-me.md", "--apply", found.id])).rejects.toThrow(
      MigrationInProgressError,
    );
  } finally {
    releaseMigrationGate(b.env.vault, "run-1");
  }
  expect(replacedCount(b.env)).toBe(before);
});

test("a pass with a configuration of its own asks the freeze of the store that one names", () => {
  const b = bed(1);
  const page = join(b.view, "about-me.md");
  const config = (name: string, storeRoot: string): string => {
    const path = join(b.env.parent, name);
    writeFileSync(path, `vault: ${b.env.vault}\n${STORE_ROOT_CONFIG_KEY}: ${storeRoot}\n`);
    return path;
  };
  const own = config("own.yaml", b.env.storeRoot);
  const other = join(b.env.parent, "other-store");
  initStore({ root: other, partitions: ["shared"] });
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = config("default.yaml", other);
  delete process.env[STORE_ROOT_ENV];
  forgetMachineStateCache();
  resetFreezeMarkerCache();
  seedPreference(b.store(), SEEDED + 9, "pref-r9", {
    principle: "Invented rule 9 about how the owner works.",
    status: "confirmed",
  });
  withConfigFile(own, () => freeze(b.env));
  const edited = readFileSync(page, "utf8").replace("Invented rule 0 about", "My own rule about");
  expect(() =>
    runViewPass(b.store(), {
      pulse: VIEW_PULSE,
      board: VIEW_BOARD,
      target: b.view,
      vault: b.env.vault,
      agent: "t",
      configPath: own,
      rules: VIEW_RULES,
      topics: VIEW_TOPICS,
      hooks: {
        beforeCapture: (path) => {
          if (path === page && !readFileSync(page, "utf8").includes("My own")) {
            writeFileSync(page, edited);
          }
        },
      },
    }),
  ).toThrow(/frozen/);
  expect(readFileSync(page, "utf8")).toBe(edited);
});
