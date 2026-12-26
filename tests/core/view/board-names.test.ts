import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The board family's names and the owned-path predicate (task-board WP4,
 * task 4.1; design Context 8, D13 "Owned names", "A name already taken",
 * "Files and levels", D22.3, D26 `board-names.ts`; spec board-vault-view
 * "The board files are owned names of the view", "A page per project").
 *
 * `isBoardFamilyPath(viewRel, relPath)` decides membership from the path
 * alone: the family's names are owned only inside the view folder (at the
 * vault root only when the vault root is the view folder), case-folded by
 * the predicate itself on every platform and compared in NFC. The note
 * tools refuse those names through the vault guard, called here through
 * their real entry points. The default view folder's name comes from
 * `VIEW_DEFAULT_DIR`, never a literal.
 */
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { noteRefreshOperations } from "../../../src/core/search/post-write-refresh.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript-api";

import { createNote } from "../../../src/core/brain/notes/create-note.ts";
import { CreateNoteError } from "../../../src/core/paths/index.ts";
import { folderLifecycle } from "../../../src/core/brain/notes/folder-lifecycle.ts";
import { NOTE_LIFECYCLE_ACTION } from "../../../src/core/paths/index.ts";
import { applyWriteBatch } from "../../../src/core/brain/notes/write-batch.ts";
import { openBoard } from "../../../src/core/board/index.ts";
import {
  VIEW_BOARD_BASE,
  VIEW_BOARD_CARDS_DIR,
  VIEW_BOARD_PAGE,
  VIEW_BOARD_PREFIX,
  VIEW_BOARD_PROJECTS_DIR,
  VIEW_DEFAULT_DIR,
  VIEW_TARGET_ENV,
} from "../../../src/core/paths/index.ts";
import { VIEW_TEMP_PREFIX } from "../../../src/core/view/constants.ts";
import { wordsOutsideLatin } from "../../helpers/unicode-samples.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { searchOperations } from "../../helpers/search-ports.ts";

const { boardFamilyNames, isBoardFamilyPath, projectPageName } = await openBoard().names();

const REPO = join(import.meta.dir, "..", "..", "..");
const KEY = "a".repeat(12);

/** Every name the family owns, relative to its view folder. */
const OWNED: ReadonlyArray<string> = [
  "board.md",
  "Board.MD",
  "board.base",
  `board-cards/o2b-${KEY}.md`,
  `board-projects/${projectPageName("app")}.md`,
  "board-cards",
  "board-projects",
  "o2b-board.md",
  "o2b-board.base",
  `o2b-board-cards/o2b-${KEY}.md`,
  `o2b-board-projects/${projectPageName("app")}.md`,
  "board.sync-conflict-20261127-120000-ABCDEFG.md",
  "board (conflicted copy 2026-11-27).md",
  "board.base.sync-conflict-20261127-120000-ABCDEFG",
  `${VIEW_TEMP_PREFIX}0a1b2c3d4e5f-board.md`,
  `board-cards/${VIEW_TEMP_PREFIX}0a1b2c3d4e5f-o2b-${KEY}.md`,
];

/** Free names at the vault root, whatever the view folder. */
const FREE_AT_ROOT: ReadonlyArray<string> = [
  "boards.md",
  "projects/board.md",
  "notes/board.md",
  "notes/today.md",
];

describe("the board family's names", () => {
  test("plain and prefixed names come from the constants", () => {
    expect(boardFamilyNames(false)).toEqual({
      page: VIEW_BOARD_PAGE,
      base: VIEW_BOARD_BASE,
      cardsDir: VIEW_BOARD_CARDS_DIR,
      projectsDir: VIEW_BOARD_PROJECTS_DIR,
    });
    expect(boardFamilyNames(true)).toEqual({
      page: `${VIEW_BOARD_PREFIX}${VIEW_BOARD_PAGE}`,
      base: `${VIEW_BOARD_PREFIX}${VIEW_BOARD_BASE}`,
      cardsDir: `${VIEW_BOARD_PREFIX}${VIEW_BOARD_CARDS_DIR}`,
      projectsDir: `${VIEW_BOARD_PREFIX}${VIEW_BOARD_PROJECTS_DIR}`,
    });
    expect(Object.values(boardFamilyNames(false))).toEqual([
      "board.md",
      "board.base",
      "board-cards",
      "board-projects",
    ]);
    expect(VIEW_BOARD_PREFIX).toBe("o2b-");
  });
});

describe("isBoardFamilyPath", () => {
  const placements: ReadonlyArray<[string, string]> = [
    ["the default view folder", VIEW_DEFAULT_DIR],
    ["the vault root", ""],
    ["a folder outside the vault", "../outside/view"],
  ];

  for (const [label, viewRel] of placements) {
    test(`owns every family name inside ${label}`, () => {
      const at = (name: string): string => (viewRel === "" ? name : `${viewRel}/${name}`);
      for (const name of OWNED) {
        expect({ name, owned: isBoardFamilyPath(viewRel, at(name)) }).toEqual({
          name,
          owned: true,
        });
        // A name read from disk may be decomposed, and Windows paths use backslashes.
        expect(isBoardFamilyPath(viewRel, at(name).normalize("NFD"))).toBe(true);
        expect(isBoardFamilyPath(viewRel, at(name).split("/").join("\\"))).toBe(true);
      }
      for (const name of FREE_AT_ROOT) {
        expect({ name, owned: isBoardFamilyPath(viewRel, at(name)) }).toEqual({
          name,
          owned: false,
        });
      }
      // The view folder itself is not one of the family's names.
      expect(isBoardFamilyPath(viewRel, viewRel === "" ? "." : viewRel)).toBe(false);
    });
  }

  test("a decomposed name inside a project page folder and a view folder with an accent", () => {
    const viewRel = "Vues/Café";
    const name = `${viewRel}/board-projects/${projectPageName("café")}.md`;
    expect(isBoardFamilyPath(viewRel, name.normalize("NFD"))).toBe(true);
    expect(isBoardFamilyPath(viewRel.normalize("NFD"), `${viewRel}/board.md`)).toBe(true);
  });

  test("the names are owned only inside the view folder", () => {
    // With the view folder at its default, board.md at the vault root is a free user file.
    expect(isBoardFamilyPath(VIEW_DEFAULT_DIR, "board.md")).toBe(false);
    expect(isBoardFamilyPath(VIEW_DEFAULT_DIR, "board-cards/x.md")).toBe(false);
    expect(isBoardFamilyPath(VIEW_DEFAULT_DIR, `notes/${VIEW_DEFAULT_DIR}/board.md`)).toBe(false);
    expect(isBoardFamilyPath(VIEW_DEFAULT_DIR, `${VIEW_DEFAULT_DIR}/notes/board.md`)).toBe(false);
    expect(isBoardFamilyPath("", "../board.md")).toBe(false);
  });

  test("the Windows spellings of a name are the name, on every platform (review of WP8, finding 7)", () => {
    // Windows opens `board.md.`, `board.md ` and `board.md::$DATA` as `board.md`.
    for (const viewRel of [VIEW_DEFAULT_DIR, ""]) {
      const at = (name: string): string => (viewRel === "" ? name : `${viewRel}/${name}`);
      for (const spelled of [
        "board.md.",
        "board.md ",
        "board.md . .",
        "board.md::$DATA",
        "board.md:hidden",
        "Board.base.",
        "board-cards.",
        "board-cards/c-01abcdef.md.",
      ]) {
        expect({ spelled, owned: isBoardFamilyPath(viewRel, at(spelled)) }).toEqual({
          spelled,
          owned: true,
        });
      }
      // A name that is not the family's stays free.
      expect(isBoardFamilyPath(viewRel, at("boards.md."))).toBe(false);
      expect(isBoardFamilyPath(viewRel, at("notes:board.md"))).toBe(false);
    }
  });

  test("every component is cut as Windows opens it, the view folder's too (review of the WP8 fixes, finding 8)", () => {
    for (const viewRel of [VIEW_DEFAULT_DIR, ""]) {
      const at = (name: string): string => (viewRel === "" ? name : `${viewRel}/${name}`);
      for (const spelled of [
        "board-cards /c-abcdef12.md",
        "board-cards./c-abcdef12.md",
        "board-cards::$DATA/c-abcdef12.md",
        "board-projects . /p.md",
        // A colon is legal in a POSIX name: such a folder at the view top is owned too.
        "board-cards: mine/x.md",
      ]) {
        expect({ spelled, owned: isBoardFamilyPath(viewRel, at(spelled)) }).toEqual({
          spelled,
          owned: true,
        });
      }
    }
    expect(isBoardFamilyPath(VIEW_DEFAULT_DIR, `${VIEW_DEFAULT_DIR} /board.md`)).toBe(true);
    expect(isBoardFamilyPath(VIEW_DEFAULT_DIR, `${VIEW_DEFAULT_DIR}./board-cards/x.md`)).toBe(true);
    // A parent step stays a parent step, and a user's folder that only starts like one is free.
    expect(isBoardFamilyPath("", "../board.md")).toBe(false);
    expect(isBoardFamilyPath(VIEW_DEFAULT_DIR, `${VIEW_DEFAULT_DIR}/notes /board.md`)).toBe(false);
    expect(isBoardFamilyPath("", "board-cards-old/x.md")).toBe(false);
  });

  test("the predicate folds case itself, on every platform", () => {
    // The vault guard's own fold leaves case alone on Linux; this predicate does not.
    expect(isBoardFamilyPath("", "Board.MD")).toBe(true);
    expect(isBoardFamilyPath("", "BOARD-CARDS/O2B-AAAA.MD")).toBe(true);
    expect(
      isBoardFamilyPath(VIEW_DEFAULT_DIR.toUpperCase(), `${VIEW_DEFAULT_DIR}/BOARD.base`),
    ).toBe(true);
  });

  test("census: the module imports no file or store reader", () => {
    const path = join(REPO, "src", "core", "board", "board-names.ts");
    const file = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest);
    const imports = file.statements
      .filter(ts.isImportDeclaration)
      .map((s) => (s.moduleSpecifier as ts.StringLiteral).text)
      .toSorted();
    // `ledger-shards.ts` gives the sync tools' conflict-copy names, a pure function.
    expect(imports).toEqual([
      "../brain/ledger-shards.ts",
      "./constants.ts",
      "node:crypto",
      "node:path",
    ]);
    const source = readFileSync(path, "utf8");
    expect(source).not.toMatch(/\b(readFileSync|readdirSync|statSync|existsSync|openStore)\b/);
  });
});

describe("projectPageName", () => {
  test("two keys equal in their first forty characters give different names", () => {
    const head = "a".repeat(40);
    const one = projectPageName(`${head}-one`);
    const two = projectPageName(`${head}-two`);
    expect(one).not.toBe(two);
    expect(one.startsWith(`${head}-`)).toBe(true);
    expect(one).toMatch(new RegExp(`^${head}-[a-z2-7]{6}$`));
  });

  test("a Windows reserved key gets the hash: con gives con-<hash>", () => {
    expect(projectPageName("con")).toMatch(/^con-[a-z2-7]{6}$/);
    expect(projectPageName("nul")).toMatch(/^nul-[a-z2-7]{6}$/);
  });

  test("a key of letters outside the Latin script gives a valid name, cut at forty code units", () => {
    // Two lowercase words of cased letters outside the Latin script.
    const [first, second] = wordsOutsideLatin(2, 4, "lower");
    const key = `${first}-${second}`;
    const name = projectPageName(key);
    expect(name).toMatch(new RegExp(`^${key}-[a-z2-7]{6}$`, "u"));
    expect(name).not.toMatch(/[<>:"/\\|?*]/);
    expect([...name].every((c) => c.codePointAt(0)! >= 0x20)).toBe(true);
    // A pair of surrogates is never split by the cut.
    const astral = `${"a".repeat(39)}\u{1D400}b`;
    const cut = projectPageName(astral);
    expect(cut.slice(0, -7)).toBe("a".repeat(39));
  });

  test("no name differs from another only by case", () => {
    // A lowercase word of cased letters outside the Latin script.
    const outsideLatin = wordsOutsideLatin(1, 7, "lower")[0]!;
    const keys = [
      "app",
      "app-2",
      "café",
      "con",
      outsideLatin,
      "a".repeat(40),
      `${"a".repeat(40)}-x`,
    ];
    const names = keys.map(projectPageName);
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(keys.length);
    for (const name of names) expect(name).toBe(name.toLowerCase());
    expect(projectPageName("app")).toBe(projectPageName("app"));
  });
});

// ----- the note tools, through their real entry points ------------------------

let parent: string;
let vault: string;
const saved = process.env[VIEW_TARGET_ENV];

beforeEach(() => {
  parent = mkdtempSync(join(tmpdir(), "o2b-board-names-"));
  vault = join(parent, "vault");
  mkdirSync(vault, { recursive: true });
});

afterEach(() => {
  if (saved === undefined) delete process.env[VIEW_TARGET_ENV];
  else process.env[VIEW_TARGET_ENV] = saved;
  rmSync(parent, { recursive: true, force: true });
});

function refused(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    if (err instanceof Error) return err.message;
    throw err;
  }
  throw new Error("expected a refusal");
}

function created(path: string): boolean {
  return createNote(vault, {
    policy: testRulePolicy,
    platformDirsEnv: processDirsEnv(),
    path,
    content: "x\n",
    configPath: defaultConfigPath(),
  }).created;
}

describe("the note tools refuse the family's names inside the view folder", () => {
  test("view folder at the vault root: board names refused, other root names written", async () => {
    process.env[VIEW_TARGET_ENV] = vault;
    for (const path of [
      "board.md",
      "Board.MD",
      `board-cards/o2b-${KEY}.md`,
      `board-projects/${projectPageName("app")}.md`,
      "o2b-board.md",
      "board.sync-conflict-20261127-120000-ABCDEFG.md",
    ]) {
      expect(() =>
        createNote(vault, {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          path,
          content: "x\n",
          configPath: defaultConfigPath(),
        }),
      ).toThrow(CreateNoteError);
      expect(
        refused(() =>
          createNote(vault, {
            policy: testRulePolicy,
            platformDirsEnv: processDirsEnv(),
            path,
            content: "x\n",
            configPath: defaultConfigPath(),
          }),
        ),
      ).toContain("human view folder");
      expect(
        refused(() =>
          applyWriteBatch(vault, [{ kind: "create_note", path, content: "x\n" }], {
            policy: testRulePolicy,
            platformDirsEnv: processDirsEnv(),
            configPath: defaultConfigPath(),
          }),
        ),
      ).toContain("human view folder");
    }
    // update_note over a file a sync tool brought in: refused too.
    writeFileSync(join(vault, "board.md"), "- [ ] x\n");
    expect(
      refused(() =>
        applyWriteBatch(vault, [{ kind: "update_note", path: "board.md", body: "y\n" }], {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath: defaultConfigPath(),
        }),
      ),
    ).toContain("human view folder");
    expect(readFileSync(join(vault, "board.md"), "utf8")).toBe("- [ ] x\n");
    // The folder lifecycle refuses the family's folders.
    mkdirSync(join(vault, "board-cards"), { recursive: true });
    await expect(
      folderLifecycle(vault, {
        refreshSpawn: async () => {},
        refresh: noteRefreshOperations(searchOperations),
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        action: NOTE_LIFECYCLE_ACTION.renameFolder,
        path: "board-cards",
        to: "moved",
        apply: true,
        configPath: defaultConfigPath(),
      }),
    ).rejects.toThrow(/human view folder/);
    expect(existsSync(join(vault, "board-cards"))).toBe(true);
    // Every other name at the root stays the user's.
    for (const path of ["boards.md", "projects/board.md", "notes/board.md"]) {
      expect({ path, created: created(path) }).toEqual({ path, created: true });
    }
  });

  test("a user's `board (draft).md` is no conflict copy: free at the view top (review of WP2, finding 10)", () => {
    // The sync tools of the design name a copy `<name>.sync-conflict-<stamp>`
    // or `<stem> (conflicted copy <date>)<ext>` (`syncConflictOriginalName`);
    // any other `<stem> (<text>)<ext>` is a name of the user's own.
    const free = ["board (draft).md", "o2b-board (draft).md", "board (2).md"];
    for (const name of free) {
      for (const viewRel of ["", VIEW_DEFAULT_DIR]) {
        const path = viewRel === "" ? name : `${viewRel}/${name}`;
        expect({ path, owned: isBoardFamilyPath(viewRel, path) }).toEqual({ path, owned: false });
      }
    }
    process.env[VIEW_TARGET_ENV] = vault;
    for (const path of free) {
      expect({ path, created: created(path) }).toEqual({ path, created: true });
    }
    expect(
      refused(() =>
        createNote(vault, {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          path: "board (conflicted copy 2026-11-27).md",
          configPath: defaultConfigPath(),
        }),
      ),
    ).toContain("human view folder");
  });

  test("view folder at its default inside the vault: refused there, board.md at the root is free", () => {
    process.env[VIEW_TARGET_ENV] = join(vault, VIEW_DEFAULT_DIR);
    // board.base is refused before the guard: the note tools write `.md` notes only.
    expect(() =>
      createNote(vault, {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        path: `${VIEW_DEFAULT_DIR}/board.base`,
        configPath: defaultConfigPath(),
      }),
    ).toThrow(CreateNoteError);
    for (const name of ["board.md", `board-cards/o2b-${KEY}.md`, "o2b-board.md"]) {
      const path = `${VIEW_DEFAULT_DIR}/${name}`;
      expect(
        refused(() =>
          createNote(vault, {
            policy: testRulePolicy,
            platformDirsEnv: processDirsEnv(),
            path,
            content: "x\n",
            configPath: defaultConfigPath(),
          }),
        ),
      ).toContain("human view folder");
      expect(
        refused(() =>
          applyWriteBatch(vault, [{ kind: "create_note", path, content: "x\n" }], {
            policy: testRulePolicy,
            platformDirsEnv: processDirsEnv(),
            configPath: defaultConfigPath(),
          }),
        ),
      ).toContain("human view folder");
    }
    expect(created("board.md")).toBe(true);
    expect(created("notes/board.md")).toBe(true);
  });

  test("view folder outside the vault: board.md at the vault root is written", () => {
    process.env[VIEW_TARGET_ENV] = join(parent, "elsewhere");
    expect(created("board.md")).toBe(true);
    expect(created(`board-cards/o2b-${KEY}.md`)).toBe(true);
  });
});
