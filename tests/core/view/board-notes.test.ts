import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * Item notes (task-board WP16, tasks 16.1a and 16.1b; design D18, D19, L5;
 * spec board-vault-view "One note per item with fixed properties", "Card
 * note names are safe on every system", and the note parts of "Every board
 * file says that it is a view", "An edited board file is restored and kept
 * recoverable", "The family retires only its own files", "A page per
 * project", "The vault board can be switched off", "Done and history on
 * the vault board"). Every test sets `board.vault_board: on`.
 */
import { PULSE_VIEW_OPERATIONS } from "../../../src/core/maintenance/pulse-operations.ts";
import { noteRefreshOperations } from "../../../src/core/search/post-write-refresh.ts";
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { BOARD_RECORD_KINDS } from "../../../src/core/board/constants.ts";
import { openLinkGraph } from "../../../src/core/brain/link-graph/index.ts";
import { noteLifecycle } from "../../../src/core/brain/notes/lifecycle.ts";
import { findDuplicateCandidates } from "../../../src/core/upkeep/page-dedup.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { parseFrontmatterText } from "../../../src/core/vault.ts";
import { boardItemKey } from "../../../src/core/board/board-names.ts";
import { allRecords, catchUp } from "../../../src/core/view/catch-up.ts";
import { VIEW_DEFAULT_DIR } from "../../../src/core/view/constants.ts";
import { VIEW_STRINGS } from "../../../src/core/view/i18n.ts";
import { listReplacedVersions } from "../../../src/core/view/recover.ts";
import { runViewPass } from "../../../src/core/view/render.ts";
import { claimViewWriter } from "../../helpers/view-writer.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { DAY_MS, makeBoardBed, type BoardBed } from "./fixtures/board-family.ts";
import { seedLaneEntry, seedSetting } from "./fixtures/seed.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { NOTE_LIFECYCLE_EFFECTS } from "../../helpers/destructive-effects.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { searchOperations } from "../../helpers/search-ports.ts";
import { VIEW_RULES, VIEW_TOPICS } from "../../helpers/view-ports.ts";

const { buildBacklinkIndex } = await openLinkGraph().backlinks();

let bed: BoardBed | undefined;
let env: StoreEnv | undefined;
afterEach(() => {
  bed?.cleanup();
  bed = undefined;
  env?.cleanup();
  env = undefined;
});

const notePath = (identity: string, dir = "board-cards") =>
  `${dir}/o2b-${boardItemKey(identity)}.md`;

function on(prefix: string): BoardBed {
  const b = (bed = makeBoardBed(prefix));
  b.setting("board.vault_board", "on");
  return b;
}

/** The frontmatter lines of a note, without the fences. */
function front(text: string): string[] {
  const lines = text.split("\n");
  return lines.slice(1, lines.indexOf("---", 1));
}

describe("16.1a the note's shape and names", () => {
  test("a note per item in the default view folder with the D18 properties, values JSON-quoted and dates bare", () => {
    const b = on("o2b-board-notes-shape-");
    expect(b.view().endsWith(VIEW_DEFAULT_DIR)).toBe(true);
    const quote = ["first line", "# heading", "third [x](y) line"].join("\n");
    const pledge = b.pledge("send", {
      title: "Send the draft",
      due: "2026-06-25",
      evidence: [quote],
    });
    const topic = b.topic("App work", "project:app");
    const step = b.milestone(topic, "m1", "App step");
    b.pass();
    const text = b.read(notePath(pledge));
    expect(front(text)).toEqual([
      `o2b_about: ${JSON.stringify(VIEW_STRINGS.boardAbout)}`,
      'o2b_view: "board-card"',
      `o2b_store: ${JSON.stringify(b.a.storeId)}`,
      `board_id: ${JSON.stringify(pledge)}`,
      'title: "Send the draft"',
      'status: "To do"',
      'kind: "pledge"',
      "due: 2026-06-25",
    ]);
    const body = text.slice(text.indexOf("---", 4) + 4);
    expect(body).toContain("# Send the draft\n");
    expect(body).toContain("> first line\n> \\# heading\n> third \\[x\\]\\(y\\) line\n");
    for (const absent of ["waiting_on", "claim", "placement", "history"]) {
      expect(text).not.toContain(absent);
    }
    const milestone = front(b.read(notePath(step)));
    expect(milestone).toContain('project: "app"');
    expect(milestone).toContain('topic: "App work"');
    expect(milestone.some((line) => line.startsWith("scope"))).toBe(false);
    expect(front(text).some((line) => line.startsWith("project"))).toBe(false);
  });

  test("a done item's note holds its own completion", () => {
    const b = on("o2b-board-notes-done-");
    const done = b.pledge("old", { title: "Old call", due: "2026-06-10", fulfilled: "2026-06-18" });
    b.pass();
    const text = b.read(notePath(done));
    expect(front(text)).toContain('status: "Done"');
    expect(text).toContain("\n- 2026-06-18\n");
  });

  test("a hostile title in another script gives a note named by its key alone, and a retitle keeps the name", () => {
    const b = on("o2b-board-notes-names-");
    // `con: a/b <draft>?` spelled in letters of another script, built from code points.
    const otherScript = String.fromCodePoint(0x3ba, 0x3bf, 0x3bd);
    const title = `${otherScript}: a/b <draft>?`;
    const identity = b.pledge("hostile", { title, due: "2026-06-25" });
    b.pass();
    const name = notePath(identity);
    expect(name).toMatch(/^board-cards\/o2b-[a-z2-7]{12}\.md$/u);
    expect(front(b.read(name))).toContain(`title: ${JSON.stringify(title)}`);
    b.pledge("hostile", { title: "Renamed", due: "2026-06-25" });
    b.pass();
    expect(front(b.read(name))).toContain('title: "Renamed"');
    expect(b.files().filter((rel) => rel.startsWith("board-cards/")).length).toBe(1);
  });

  test("two identities never give names equal under case folding", () => {
    const names = new Set<string>();
    for (let i = 0; i < 2000; i++)
      names.add(`o2b-${boardItemKey(`pledge:p-${i}`)}.md`.toLowerCase());
    expect(names.size).toBe(2000);
  });

  // Its own budget: 500 records and a pass writing 300 notes take about 6 s on a CI runner.
  test("500 shared items under the default cap: 300 notes, board.md, the project page and board.base", () => {
    const b = on("o2b-board-notes-cap-");
    const topic = b.topic("Busy", "project:app");
    for (let i = 0; i < 500; i++) b.milestone(topic, `m${i}`, `Step ${i}`);
    b.pass();
    const files = b.files();
    expect(files.filter((rel) => rel.startsWith("board-cards/")).length).toBe(300);
    expect(files).toContain("board.md");
    expect(files).toContain("board.base");
    expect(files.filter((rel) => rel.startsWith("board-projects/")).length).toBe(1);
  }, 30_000);

  test("private items get no note", () => {
    const b = on("o2b-board-notes-private-");
    const hidden = b.topic("Hidden", "project:app", "private");
    const step = b.milestone(hidden, "m1", "Hidden step", "private");
    const shared = b.topic("Shared", "project:app");
    const hiddenStep = b.milestone(shared, "m2", "Own step", "private");
    b.pass();
    expect(existsSync(join(b.view(), notePath(step)))).toBe(false);
    expect(existsSync(join(b.view(), notePath(hiddenStep)))).toBe(false);
    expect(b.files().filter((rel) => rel.startsWith("board-cards/"))).toEqual([]);
  });
});

/** The note link at the end of `title`'s line on a page. */
function lineOf(text: string, title: string): string {
  return text
    .split("\n")
    .find((line) => line.startsWith(`- [ ] ${title} `) || line.startsWith(`- [x] ${title} `))!;
}

describe("16.1b links, retirement, notes made by Bases", () => {
  test("board.md and a project page link each item's note relative to themselves", () => {
    const b = on("o2b-board-notes-links-");
    const topic = b.topic("App work", "project:app");
    const step = b.milestone(topic, "m1", "App step");
    b.pass();
    const note = notePath(step);
    expect(lineOf(b.read("board.md"), "App step").endsWith(` · [note](${note})`)).toBe(true);
    const page = b.files().find((rel) => rel.startsWith("board-projects/"))!;
    expect(lineOf(b.read(page), "App step").endsWith(` · [note](../${note})`)).toBe(true);
    expect(existsSync(join(b.view(), "board-projects", "..", note))).toBe(true);
  });

  test("under the prefixed names the links lead to the prefixed folder", () => {
    const b = on("o2b-board-notes-prefixed-");
    const root = b.vault();
    writeFileSync(join(root, "board.md"), "mine\n", { flag: "w" });
    const topic = b.topic("App work", "project:app");
    const step = b.milestone(topic, "m1", "App step");
    b.pass({ target: root, targetOrigin: "config" });
    const note = notePath(step, "o2b-board-cards");
    expect(existsSync(join(root, note))).toBe(true);
    expect(readFileSync(join(root, "o2b-board.md"), "utf8")).toContain(`[note](${note})`);
    const page = readFileSync(
      join(root, "o2b-board-projects", readdirNames(join(root, "o2b-board-projects"))[0]!),
      "utf8",
    );
    expect(page).toContain(`[note](../${note})`);
  });

  test("a note leaving the done window is retired; an edited one keeps its edited bytes recoverable", () => {
    const b = on("o2b-board-notes-retire-");
    const quiet = b.pledge("quiet", {
      title: "Quiet call",
      due: "2026-06-10",
      fulfilled: "2026-06-18",
    });
    const edited = b.pledge("edited", {
      title: "Edited call",
      due: "2026-06-10",
      fulfilled: "2026-06-18",
    });
    b.pass();
    const editedNote = join(b.view(), notePath(edited));
    const changed = `${readFileSync(editedNote, "utf8")}\nmy own words\n`;
    writeFileSync(editedNote, changed);
    b.tick(30 * DAY_MS);
    b.pass();
    expect(existsSync(join(b.view(), notePath(quiet)))).toBe(false);
    expect(existsSync(editedNote)).toBe(false);
    expect(listReplacedVersions(b.a, notePath(edited), b.now).map((v) => v.text)).toContain(
      changed,
    );
  });

  test("a note dragged in Bases is written again, no record derived; a note made by the plus button stays", () => {
    const b = on("o2b-board-notes-drag-");
    const pledge = b.pledge("send", { title: "Send the draft", due: "2026-06-25" });
    b.pass();
    const path = join(b.view(), notePath(pledge));
    const original = readFileSync(path, "utf8");
    writeFileSync(path, original.replace('status: "To do"', 'status: "Done"'));
    const made = join(b.view(), "board-cards", "Untitled.md");
    writeFileSync(made, "---\nstatus: To do\n---\n");
    b.pass();
    expect(readFileSync(path, "utf8")).toBe(original);
    expect(readFileSync(made, "utf8")).toBe("---\nstatus: To do\n---\n");
    expect(b.records("view-correction")).toEqual([]);
    expect(b.records("view-addition")).toEqual([]);
    expect(b.read("board.md")).toContain("- [ ] Send the draft");
  });

  test("the generic retirement leaves every live note in place", () => {
    const b = on("o2b-board-notes-generic-");
    const pledge = b.pledge("send", { title: "Send the draft", due: "2026-06-25" });
    b.pass();
    const before = b.read(notePath(pledge));
    const report = b.pass();
    expect(b.read(notePath(pledge))).toBe(before);
    expect(
      report.status === "rendered" && report.pages.filter((p) => p.status === "removed"),
    ).toEqual([]);
  });

  test("board.vault_notes off writes no note or base; switched off later it retires the notes and board.base, edited bytes kept, and no family file names a note", () => {
    const b = (bed = makeBoardBed("o2b-board-notes-off-"));
    b.setting("board.vault_board", "on");
    b.setting("board.vault_notes", "off");
    const pledge = b.pledge("send", { title: "Send the draft", due: "2026-06-25" });
    b.pass();
    expect(
      b.files().filter((rel) => rel.startsWith("board-cards/") || rel === "board.base"),
    ).toEqual([]);
    b.setting("board.vault_notes", "on");
    const topic = b.topic("App work", "project:app");
    b.milestone(topic, "m1", "App step");
    b.pass();
    expect(existsSync(join(b.view(), notePath(pledge)))).toBe(true);
    const base = join(b.view(), "board.base");
    const edited = `${readFileSync(base, "utf8")}# my own line\n`;
    writeFileSync(base, edited);
    b.setting("board.vault_notes", "off");
    const report = b.pass();
    expect(b.files().filter((rel) => rel.startsWith("board-cards/"))).toEqual([]);
    // board.base goes with the notes, its edited bytes kept recoverable.
    expect(existsSync(base)).toBe(false);
    expect(
      report.status === "rendered" && report.pages.find((p) => p.page === "board.base")?.status,
    ).toBe("removed");
    expect(listReplacedVersions(b.a, "board.base", b.now).map((v) => v.text)).toContain(edited);
    // No file of the family refers to a note.
    const family = b.files().filter((rel) => rel === "board.md" || rel.startsWith("board-"));
    expect(family.length).toBe(2);
    for (const rel of family) {
      expect(b.read(rel)).not.toContain("[note]");
      expect(b.read(rel)).not.toContain("board-cards");
    }
  });
});

function readdirNames(dir: string): string[] {
  return readdirSync(dir).toSorted();
}

describe("16.1b vault readers and the link retargeting over card notes", () => {
  test("a note rewritten by a note rename's link retargeting is written again; readers derive nothing", () => {
    const e = (env = makeStoreEnv("o2b-board-notes-vault-"));
    const store = openStore({ root: e.storeRoot, device: "dev-a" });
    let clock = Date.UTC(2026, 5, 18, 12);
    const now = () => (clock += 1000);
    claimViewWriter(store, { agent: "t", now });
    const view = join(e.vault, VIEW_DEFAULT_DIR);
    const pass = () =>
      runViewPass(store, {
        pulse: PULSE_VIEW_OPERATIONS,
        rules: VIEW_RULES,
        topics: VIEW_TOPICS,
        target: view,
        vault: null,
        agent: "t",
        now,
      });
    pass();
    pass();
    seedSetting(store, now(), "board.vault_board", "on");
    seedLaneEntry(
      store,
      now(),
      "pledges",
      "review",
      { title: "Review [[OldDoc]]", due: "2026-06-25" },
      "# r\n",
    );
    mkdirSync(join(e.vault, "notes"), { recursive: true });
    writeFileSync(join(e.vault, "notes", "OldDoc.md"), "# Old doc\n");
    pass();
    const note = join(view, notePath("pledge:review"));
    const original = readFileSync(note, "utf8");
    const family = () =>
      readdirSync(view, { recursive: true, encoding: "utf8" })
        .filter(
          (rel) =>
            rel.startsWith("board") &&
            !rel.endsWith("board-cards") &&
            !rel.endsWith("board-projects"),
        )
        .map((rel) => [rel, readFileSync(join(view, rel), "utf8")]);
    noteLifecycle(
      e.vault,
      {
        refreshSpawn: async () => {},
        refresh: noteRefreshOperations(searchOperations),
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        action: "rename",
        path: "notes/OldDoc.md",
        to: "notes/NewDoc.md",
        apply: true,
        configPath: defaultConfigPath(),
      },
      NOTE_LIFECYCLE_EFFECTS,
    );
    // The rename rewrote the link inside the note: a writer the family never reads.
    expect(readFileSync(note, "utf8")).not.toBe(original);
    pass();
    expect(readFileSync(note, "utf8")).toBe(original);
    // The note is a note to every vault reader: its frontmatter parses, its title is there.
    const [meta] = parseFrontmatterText(original);
    expect(meta["title"]).toBe("Review [[OldDoc]]");
    const before = family();
    buildBacklinkIndex(e.vault, undefined, { policy: testRulePolicy });
    findDuplicateCandidates(e.vault);
    expect(family()).toEqual(before);
    const kinds = allRecords(catchUp(store, now)).map((r) => r.kind);
    expect(kinds.filter((k) => (BOARD_RECORD_KINDS as ReadonlyArray<string>).includes(k))).toEqual(
      [],
    );
    expect(kinds.filter((k) => k === "view-correction" || k === "view-addition")).toEqual([]);
    expect(readFileSync(join(view, "board.md"), "utf8")).toContain("Review \\[\\[OldDoc\\]\\]");
  });

  test("a title holding two colons in a row reads back unchanged from the written note", () => {
    const b = on("o2b-board-notes-colons-");
    const title = "Fix std::move (due:: 2099-12-31)";
    const identity = b.pledge("colons", { title, due: "2026-06-25" });
    b.pass();
    const [meta] = parseFrontmatterText(b.read(notePath(identity)));
    expect(meta["title"]).toBe(title);
  });
});
