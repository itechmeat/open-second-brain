/**
 * Census of the board family's one writer (task-board WP15, task 15.6;
 * design D29 I6; spec board-vault-view "Only the view writer writes the
 * vault board"; board-inbox "Generated text is never a source").
 *
 *  - Of the modules that import `board-names.ts`, `board-page.ts`,
 *    `board-notes.ts` or `board-base.ts`, only `board-family.ts` may call a
 *    `node:fs` write, rename or remove (it writes through `page-io.ts`).
 *  - `board-names.ts` is imported only by the importers the design has;
 *    `src/core/board/obsidian.ts` (task-board WP18) reads the family's names
 *    to find the vault board's page for `open` and writes nothing.
 *  - The page, note and base modules import nothing of `board-names.ts`.
 *  - `board-family.ts` imports no `readBoardFold` and calls `buildBoard`
 *    only with `audience: "vault"`.
 *  - End to end: every path a render writes, into the default view folder
 *    and into the vault root, is a family path, and an intake citing it is
 *    refused as `generated-source`.
 */
import { OWN_STORE } from "../../helpers/own-store.ts";
import { PULSE_VIEW_OPERATIONS } from "../../../src/core/maintenance/pulse-operations.ts";
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

import { intakeCandidates, INTAKE_GENERATED_SOURCE } from "../../../src/core/board/intake.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { newUlid } from "../../../src/core/store/ulid.ts";
import { isBoardFamilyPath } from "../../../src/core/view/board-names.ts";
import { VIEW_DEFAULT_DIR } from "../../../src/core/view/constants.ts";
import { runViewPass } from "../../../src/core/view/render.ts";
import { claimViewWriter } from "../../../src/core/view/writer.ts";
import { item, quote } from "../board/fixtures/intake.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { seedSetting, seedTopicRecord } from "./fixtures/seed.ts";
import { BOARD_HOST } from "../../../src/core/install/board-host.ts";

const ROOT = resolve(import.meta.dir, "..", "..", "..");
const SRC = join(ROOT, "src");

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

/** Every `.ts` file under `src/`, repository-relative in POSIX form. */
function sources(dir = SRC): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sources(path));
    else if (entry.name.endsWith(".ts")) out.push(relative(ROOT, path).split(sep).join("/"));
  }
  return out.toSorted();
}

/** The repository-relative modules `file` imports by a relative specifier. */
function importsOf(file: string): string[] {
  const text = readFileSync(join(ROOT, file), "utf8");
  const specs = [...text.matchAll(/\bfrom\s+"(\.{1,2}\/[^"]+)"/gu)].map((m) => m[1]!);
  return specs.map((spec) =>
    relative(ROOT, resolve(ROOT, dirname(file), spec))
      .split(sep)
      .join("/"),
  );
}

const FAMILY_MODULES = [
  "src/core/board/board-names.ts",
  ...["board-names.ts", "board-page.ts", "board-notes.ts", "board-base.ts"].map(
    (name) => `src/core/view/${name}`,
  ),
];

/** `node:fs` calls that write, rename or remove. */
const FS_WRITES =
  /\b(writeFileSync|appendFileSync|renameSync|unlinkSync|rmSync|rmdirSync|copyFileSync|writeSync|mkdirSync|symlinkSync|truncateSync|cpSync|writeFile|appendFile|rename|unlink|rm|rmdir)\s*\(/u;

describe("the static census", () => {
  const all = sources();

  test("of the modules that import a family module, only board-family.ts writes, renames or removes", () => {
    const importers = all.filter((file) => importsOf(file).some((m) => FAMILY_MODULES.includes(m)));
    expect(importers).toContain("src/core/view/board-family.ts");
    // The Obsidian opener reads the names only; this check holds it to that.
    expect(importers).toContain("src/core/board/obsidian.ts");
    const writers = importers.filter((file) => {
      const text = readFileSync(join(ROOT, file), "utf8");
      return /from\s+"node:fs(\/promises)?"/u.test(text) && FS_WRITES.test(text);
    });
    expect(writers.filter((file) => file !== "src/core/view/board-family.ts")).toEqual([]);
  });

  test("board-names.ts is imported only by the family and the doctor's board check", () => {
    const importers = all.filter((file) =>
      importsOf(file).includes("src/core/view/board-names.ts"),
    );
    expect(importers).toEqual(
      ["src/core/brain/doctor/board-check.ts", "src/core/view/board-family.ts"].toSorted(),
    );
  });

  test("the board module's board-names.ts is imported only by the board files and the view path", () => {
    const importers = all.filter((file) =>
      importsOf(file).includes("src/core/board/board-names.ts"),
    );
    expect(importers).toEqual(
      [
        // The door names its two family types.
        "src/core/board/index.ts",
        // Reads the vault board page's names for `open`; never writes (see above).
        "src/core/board/obsidian.ts",
        "src/core/board/provenance.ts",
        "src/core/view/board-names.ts",
      ].toSorted(),
    );
  });

  test("the page, note and base modules import nothing of board-names.ts", () => {
    for (const file of FAMILY_MODULES.slice(2).filter((f) => existsSync(join(ROOT, f)))) {
      expect(importsOf(file)).not.toContain("src/core/view/board-names.ts");
      expect(importsOf(file)).not.toContain("src/core/board/board-names.ts");
    }
  });

  test("board-family.ts imports no readBoardFold and calls buildBoard only with audience vault", () => {
    const text = readFileSync(join(ROOT, "src/core/view/board-family.ts"), "utf8");
    expect(text).not.toContain("readBoardFold");
    const calls = [...text.matchAll(/buildBoard\(([^)]*\{[\s\S]*?\})\)/gu)].map((m) => m[1]!);
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) expect(call).toContain('audience: "vault"');
  });
});

/** A configured store env with the family on, this machine the writer, shared items seeded. */
function rendered(prefix: string, atRoot: boolean): { e: StoreEnv; written: string[] } {
  const e = (env = makeStoreEnv(prefix, { legacyTree: false }));
  const view = atRoot ? e.vault : join(e.vault, VIEW_DEFAULT_DIR);
  if (atRoot) {
    writeFileSync(e.configPath, `vault: ${e.vault}\nview_target: ${e.vault}\n`);
    // A user's own board.md: the family takes the prefixed names.
    writeFileSync(join(e.vault, "board.md"), "my own board\n");
  }
  const store = openStore({ root: e.storeRoot, device: "dev-a" });
  let clock = Date.UTC(2026, 5, 18, 12);
  const now = () => (clock += 1000);
  claimViewWriter(store, { agent: "t", now });
  const pass = () =>
    runViewPass(store, {
      pulse: PULSE_VIEW_OPERATIONS,
      target: view,
      vault: null,
      agent: "t",
      now,
    });
  pass();
  pass();
  seedSetting(store, now(), "board.vault_board", "on");
  const topic = newUlid(now());
  seedTopicRecord(store, now(), "topic-create", topic, { title: "App work", scope: "project:app" });
  seedTopicRecord(store, now(), "milestone", topic, { item: "m1", text: "App step" });
  const report = pass();
  const written =
    report.status === "rendered"
      ? report.pages
          // The view's own pages (the profile, the decisions, the topic page, its project's hub) aside.
          .filter(
            (p) =>
              p.status === "written" &&
              !/^(about-me|decisions)\.md$|^(topics|hubs)\//u.test(p.page),
          )
          .map((p) => p.page)
      : [];
  return { e, written };
}

function expectGenerated(e: StoreEnv, note: string): void {
  const answer = intakeCandidates(
    e.vault,
    { kind: "note", note },
    [item("App step", [quote("App step", null, "user")])],
    {
      source: OWN_STORE,
      channel: "queue",
      agent: "dream-agent",
      readable: () => true,
      boardHost: BOARD_HOST,
    },
  );
  expect(answer.refused?.reason).toBe(INTAKE_GENERATED_SOURCE);
}

describe("end to end over what the renderer wrote", () => {
  test("into the default view folder: every written path is a family path, and an intake citing it is refused", () => {
    const { e, written } = rendered("o2b-board-census-default-", false);
    // board.md, the project page, the milestone's note and board.base (WP16).
    expect(written.length).toBe(4);
    for (const page of written) {
      const note = `${VIEW_DEFAULT_DIR}/${page}`;
      expect(isBoardFamilyPath(VIEW_DEFAULT_DIR, note)).toBe(true);
      expectGenerated(e, note);
    }
  });

  test("into the vault root, under the prefixed names: every written path is a family path, and refused", () => {
    const { e, written } = rendered("o2b-board-census-root-", true);
    // board.md, the project page, the milestone's note and board.base (WP16).
    expect(written.length).toBe(4);
    for (const page of written) {
      expect(page.startsWith("o2b-board")).toBe(true);
      expect(isBoardFamilyPath("", page)).toBe(true);
      expectGenerated(e, page);
    }
  });
});
