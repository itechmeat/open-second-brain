/**
 * The vault board follows the view's rule for private content (task-board
 * WP15, task 15.4; design L5, D21, D19.6; spec board-vault-view "The vault
 * board shows the shared projected items in their own columns", "The
 * vault board follows the view's rule for private content").
 *
 * The pages never hold a card: a marker in every card's title, note and
 * project reaches no file under the vault, with the family on and off.
 */
import { OWN_STORE } from "../../helpers/own-store.ts";
import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { buildBoard } from "../../../src/core/board/projection.ts";
import { pledgesDir } from "../../../src/core/brain/paths.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { lanePagesInStore } from "../../../src/core/store/lane-entry-store.ts";
import { withOperationPrivacy } from "../../../src/core/store/operation-scope.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { renderBoardFamily } from "../../../src/core/view/board-family.ts";
import { catchUpWhere } from "../../../src/core/store/catch-up.ts";
import { VIEW_DEFAULT_DIR } from "../../../src/core/paths/index.ts";
import { runViewPass, type ViewPassReport } from "../../../src/core/view/render.ts";
import { claimViewWriter } from "../../helpers/view-writer.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { ok } from "../board/fixtures/actions.ts";
import {
  NOW,
  card,
  milestone,
  obligation,
  placement,
  pledge,
  topic,
  writeBoard,
  writeSource,
} from "../board/fixtures/projection.ts";
import { switchDevice } from "../brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { isFamilyFile, makeBoardBed, type BoardBed } from "./fixtures/board-family.ts";
import { seedSetting } from "./fixtures/seed.ts";
import { VIEW_RULES, VIEW_TOPICS } from "../../helpers/view-ports.ts";
import * as viewPages from "../../../src/core/view/pages.ts";
import { VIEW_BOARD, VIEW_PULSE } from "../../helpers/pulse-operations.ts";

// The functions of the view with the operations of the topics as production fills them.
function isViewInput(record: Parameters<typeof viewPages.isViewInput>[0]): boolean {
  return viewPages.isViewInput(record, VIEW_TOPICS);
}

/** A word no record of these tests holds but the cards': built from parts. */
const MARKER = ["zq", "x", "card", "mark"].join("");

let env: StoreEnv | undefined;
let bed: BoardBed | undefined;
afterEach(() => {
  bed?.cleanup();
  bed = undefined;
  env?.cleanup();
  env = undefined;
});

/** A page with its store id normalised. */
const norm = (text: string) => text.replace(/^o2b_store: .*$/mu, "o2b_store: X");

/** The clock of the bed in use. */
const bedNow = () => bed!.now();

/** Run the family alone on `store` into `target`; the text of its board.md. */
function renderFamilyOf(store: StoreHandle, target: string): string {
  renderBoardFamily(
    {
      store,
      options: { agent: "t", now: bedNow, vault: null, topics: VIEW_TOPICS, board: VIEW_BOARD },
      read: catchUpWhere(store, isViewInput, bedNow),
      admit: () => {},
      notices: [],
    },
    target,
  );
  return readFileSync(join(target, "board.md"), "utf8");
}

/** Every file under `dir` whose bytes hold `text`, relative. */
function filesHolding(dir: string, text: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((name) => {
    const path = join(dir, name);
    return statSync(path).isFile() && readFileSync(path).includes(text);
  });
}

interface Machine {
  readonly e: StoreEnv;
  readonly store: StoreHandle;
  readonly view: string;
  clock: number;
  pass(): ViewPassReport;
  family(): Map<string, string>;
}

/** A switched store-only machine, the view writer, its view in the vault's default folder. */
function machine(prefix: string): Machine {
  const e = (env = makeStoreEnv(prefix, { legacyTree: false }));
  switchDevice(e.storeRoot);
  writeSource(e.vault);
  const store = openStore({ root: e.storeRoot, device: "dev-a" });
  const view = join(e.vault, VIEW_DEFAULT_DIR);
  const m: Machine = {
    e,
    store,
    view,
    clock: NOW.getTime() - 60_000,
    pass: () => {
      m.clock += 1000;
      return runViewPass(store, {
        pulse: VIEW_PULSE,
        board: VIEW_BOARD,
        rules: VIEW_RULES,
        topics: VIEW_TOPICS,
        target: view,
        vault: e.vault,
        agent: "t",
        now: () => m.clock,
      });
    },
    family: () => {
      const out = new Map<string, string>();
      if (!existsSync(view)) return out;
      for (const rel of readdirSync(view, { recursive: true, encoding: "utf8" })) {
        const path = join(view, rel);
        if (isFamilyFile(rel.split("\\").join("/")) && statSync(path).isFile()) {
          out.set(rel, readFileSync(path, "utf8"));
        }
      }
      return out;
    },
  };
  claimViewWriter(store, { agent: "t", now: () => m.clock });
  m.pass();
  m.pass();
  m.clock = NOW.getTime();
  return m;
}

describe("15.4 the pages never hold a card", () => {
  test("shared projected items only, in their own columns; no card, placement, claim, note or private item on any file, on and off", () => {
    const m = machine("o2b-board-privacy-");
    const vault = m.e.vault;
    const p = pledge(vault, "Send the draft", "2026-06-25");
    obligation(vault, "Water plants", "weekly", "2026-06-20");
    const shared = topic("Shared work", "project:app", false);
    milestone(shared, "m1", "Shared step");
    withOperationPrivacy(true, () => pledge(vault, `${MARKER} private pledge`, "2026-06-25"));
    const hidden = topic(`${MARKER} private topic`, "project:app", true);
    milestone(hidden, "m1", `${MARKER} private step`, true);
    appendRecord(m.store, {
      partition: "private",
      stream: "events",
      kind: "lane-entry",
      agent: "seed",
      body: {
        authority: "agent",
        lane: "obligations",
        entry: "private-chore",
        fields: { title: `${MARKER} private chore`, cadence: "weekly", next_due: "2026-06-20" },
        text: "# chore\n",
      },
    });
    const ids = [
      card(vault, `${MARKER} app todo`, { project: "app" }),
      card(vault, `${MARKER} app inbox`, { project: "app", column: "inbox", origin: "manual" }),
      card(vault, `${MARKER} own waiting`, {
        project: `${MARKER}proj`,
        column: "waiting",
        waiting_for: `${MARKER} reply`,
      }),
      card(vault, `${MARKER} loose todo`),
    ];
    ok(vault, { action: "move", id: ids[0]!, column: "doing" });
    ok(vault, { action: "close", id: ids[3]!, reason: "done" });
    ok(vault, { action: "claim", id: ids[0]! });
    ok(vault, { action: "note", id: ids[0]!, progress: `${MARKER} progress note` });
    writeBoard(vault, [placement(`pledge:${p}`, "doing")]);

    m.pass();
    expect(filesHolding(vault, MARKER)).toEqual([]);
    seedSetting(m.store, m.clock, "board.vault_board", "on");
    m.pass();
    expect(filesHolding(vault, MARKER)).toEqual([]);
    const board = readFileSync(join(m.view, "board.md"), "utf8");
    const todo = board.slice(board.indexOf("## To do"), board.indexOf("## Doing"));
    expect(todo).toContain("Send the draft");
    expect(todo).toContain("Water plants");
    expect(todo).toContain("Shared step");
    expect(board.slice(board.indexOf("## Doing"), board.indexOf("## Waiting"))).not.toContain(
      "- [",
    );
    for (const banned of ["claim", "captur"]) expect(board).not.toContain(banned);
    const pages = [...m.family().keys()].filter((rel) => rel.includes("board-projects"));
    expect(pages.length).toBe(1);
    expect(m.family().get(pages[0]!)).toContain("Shared step");

    // A card, a placement, a claim or a note changes no family file.
    const before = m.family();
    card(vault, `${MARKER} later card`, { project: "app" });
    ok(vault, { action: "note", id: ids[1]!, progress: `${MARKER} later note` });
    ok(vault, { action: "claim", id: ids[2]! });
    writeBoard(vault, [placement(`pledge:${p}`, "waiting", { waiting_for: MARKER })]);
    m.pass();
    expect(m.family()).toEqual(before);
    expect(filesHolding(vault, MARKER)).toEqual([]);
  });

  test("a vault that has not switched: pledges and obligations from their page files, a page with a private region or private frontmatter on no family file", () => {
    const e = (env = makeStoreEnv("o2b-board-privacy-pages-"));
    writeSource(e.vault);
    const store = openStore({ root: e.storeRoot, device: "dev-a" });
    const view = join(e.vault, VIEW_DEFAULT_DIR);
    let clock = NOW.getTime() - 60_000;
    const now = () => (clock += 1000);
    const pass = () =>
      runViewPass(store, {
        pulse: VIEW_PULSE,
        board: VIEW_BOARD,
        rules: VIEW_RULES,
        topics: VIEW_TOPICS,
        target: view,
        vault: e.vault,
        agent: "t",
        now,
      });
    claimViewWriter(store, { agent: "t", now });
    pass();
    pass();
    clock = NOW.getTime();
    expect(lanePagesInStore(e.vault)).toBe(false);
    pledge(e.vault, "Send the draft", "2026-06-25");
    obligation(e.vault, "Water plants", "weekly", "2026-06-20");
    const regional = pledge(e.vault, "Call the bank", "2026-06-26");
    const page = join(pledgesDir(e.vault), `${regional}.md`);
    writeFileSync(
      page,
      `${readFileSync(page, "utf8")}\n${"<"}private>${MARKER} region${"<"}/private>\n`,
    );
    // On a vault that has not switched a page's privacy is its own: its
    // frontmatter or a private region (no private operation writes a pledge).
    const reserved = pledge(e.vault, `${MARKER} private pledge`, "2026-06-25");
    const reservedPage = join(pledgesDir(e.vault), `${reserved}.md`);
    writeFileSync(
      reservedPage,
      readFileSync(reservedPage, "utf8").replace(/^---\n/u, "---\nvisibility: private\n"),
    );
    const shared = topic("Shared work", "project:app", false);
    milestone(shared, "m1", "Shared step");
    const hidden = topic(`${MARKER} private topic`, "project:app", true);
    milestone(hidden, "m1", `${MARKER} private step`, true);
    seedSetting(store, now(), "board.vault_board", "on");
    const report = pass();
    expect(report.status).toBe("rendered");
    const board = readFileSync(join(view, "board.md"), "utf8");
    const titles = board
      .split("\n")
      .filter((line) => line.startsWith("- [ ] ") || line.startsWith("- [x] "))
      .map((line) => line.slice(6).split(" · ")[0])
      .toSorted();
    expect(titles).toEqual(["Send the draft", "Shared step", "Water plants"]);
    expect(filesHolding(view, MARKER)).toEqual([]);
    expect(filesHolding(view, "Call the bank")).toEqual([]);
    expect(readdirSync(join(view, "board-cards")).length).toBe(3);
  });

  test("cards and no shared item: five empty lanes, the fixed line, no project page, the bytes of a store with no card", () => {
    const m = machine("o2b-board-privacy-empty-");
    card(m.e.vault, `${MARKER} app todo`, { project: "app" });
    seedSetting(m.store, m.clock, "board.vault_board", "on");
    m.pass();
    const withCards = m.family();
    expect([...withCards.keys()].toSorted()).toEqual(["board.base", "board.md"]);
    bed = makeBoardBed("o2b-board-privacy-none-");
    bed.setting("board.vault_board", "on");
    bed.pass();
    expect(norm(withCards.get("board.md")!)).toBe(norm(bed.read("board.md")));
    expect(
      withCards
        .get("board.md")!
        .split("\n")
        .filter((l) => l.startsWith("## ")).length,
    ).toBe(5);
  });

  test("the same bytes on a writer holding the private partition and on one holding shared only", () => {
    bed = makeBoardBed("o2b-board-privacy-held-", ["dev-a", "dev-b"]);
    bed.setting("board.vault_board", "on");
    bed.pledge("send", { title: "Send the draft", due: "2026-06-25" });
    const t = bed.topic("Shared work", "project:app");
    bed.milestone(t, "m1", "Shared step");
    // What only the private partition holds: a family reading it would differ.
    bed.milestone(t, "m2", `${MARKER} private step`, "private");
    const hidden = bed.topic(`${MARKER} private topic`, "project:app", "private");
    bed.milestone(hidden, "m1", `${MARKER} hidden step`, "private");
    appendRecord(bed.a, {
      partition: "private",
      stream: "events",
      kind: "lane-entry",
      agent: "seed",
      body: {
        authority: "agent",
        lane: "pledges",
        entry: "private-call",
        fields: { title: `${MARKER} private call`, due: "2026-06-25" },
        text: "# call\n",
      },
    });
    bed.m.sync();
    rmSync(join(bed.m.root("dev-b"), "private"), { recursive: true, force: true });
    const b = bed.m.open("dev-b");
    expect(b.partitions.has("private")).toBe(false);
    expect(bed.a.partitions.has("private")).toBe(true);
    const held = renderFamilyOf(bed.a, bed.view("dev-a"));
    expect(renderFamilyOf(b, bed.view("dev-b"))).toBe(held);
    expect(held).toContain("Shared step");
    expect(filesHolding(bed.view("dev-a"), MARKER)).toEqual([]);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "an events shard that cannot be read: the projection is partial and the family writes and retires nothing",
    () => {
      bed = makeBoardBed("o2b-board-privacy-partial-");
      bed.setting("board.vault_board", "on");
      bed.pledge("send", { title: "Send the draft", due: "2026-06-25" });
      bed.pass();
      const before = bed
        .files()
        .filter(isFamilyFile)
        .map((rel) => [rel, bed!.read(rel)]);
      const dir = join(bed.m.root("dev-a"), "shared", "events", "dev-a");
      const shard = join(dir, readdirSync(dir)[0]!);
      chmodSync(shard, 0o000);
      try {
        bed.pledge("other", { title: "Another pledge", due: "2026-06-26" });
      } catch {
        // the append may be refused as well; the shard stays unreadable
      }
      try {
        const answer = buildBoard(null, {
          source: OWN_STORE,
          store: bed.a,
          audience: "vault",
          readable: () => true,
          now: new Date(bed.now()),
          level: { kind: "common" },
          project: null,
          captureProject: null,
        });
        expect("refused" in answer ? null : answer.partial).not.toBeNull();
        const report = bed.pass();
        expect(
          report.status === "rendered"
            ? report.pages.filter((p) => isFamilyFile(p.page) && p.status !== "deferred")
            : [],
        ).toEqual([]);
        expect(
          bed
            .files()
            .filter(isFamilyFile)
            .map((rel) => [rel, bed!.read(rel)]),
        ).toEqual(before);
      } finally {
        chmodSync(shard, 0o644);
      }
    },
  );
});
