import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The note-write tools leave the human view folder alone when it sits in
 * the vault, as they leave `Brain/` alone: a view page an agent rewrote
 * would be read back as a human edit, with human authority. A folder
 * outside the view, and a vault with no view folder, are written as
 * before.
 */

import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { noteRefreshOperations } from "../../../src/core/search/post-write-refresh.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createNote } from "../../../src/core/brain/notes/create-note.ts";
import { CreateNoteError } from "../../../src/core/paths/index.ts";
import { folderLifecycle } from "../../../src/core/brain/notes/folder-lifecycle.ts";
import { NOTE_LIFECYCLE_ACTION } from "../../../src/core/paths/index.ts";
import { VIEW_TARGET_ENV } from "../../../src/core/view/constants.ts";
import { openRules } from "../../../src/core/rules/index.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { searchOperations } from "../../helpers/search-ports.ts";

const { isInViewFolder } = await openRules().gates();

let parent: string;
let vault: string;
const saved = process.env[VIEW_TARGET_ENV];

beforeEach(() => {
  parent = mkdtempSync(join(tmpdir(), "o2b-view-guard-"));
  vault = join(parent, "vault");
  mkdirSync(join(vault, "Views", "brain"), { recursive: true });
  writeFileSync(join(vault, "Views", "brain", "about-me.md"), "# About me\n");
  process.env[VIEW_TARGET_ENV] = join(vault, "Views", "brain");
});

afterEach(() => {
  if (saved === undefined) delete process.env[VIEW_TARGET_ENV];
  else process.env[VIEW_TARGET_ENV] = saved;
  rmSync(parent, { recursive: true, force: true });
});

function refusal(fn: () => unknown): CreateNoteError {
  try {
    fn();
  } catch (err) {
    if (err instanceof CreateNoteError) return err;
    throw err;
  }
  throw new Error("expected a refusal");
}

describe("a view folder inside the vault", () => {
  test("create_note refuses a page in it, and writes beside it", () => {
    const err = refusal(() =>
      createNote(vault, {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        path: "Views/brain/about-me.md",
        content: "- forged rule\n",
        configPath: defaultConfigPath(),
      }),
    );
    expect(err.code).toBe("excluded");
    expect(err.message).toContain("human view folder");
    expect(
      refusal(() =>
        createNote(vault, {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          path: "Views/brain/history/2026-W01.md",
          configPath: defaultConfigPath(),
        }),
      ).code,
    ).toBe("excluded");
    expect(
      createNote(vault, {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        path: "Views/other.md",
        content: "x",
        configPath: defaultConfigPath(),
      }).created,
    ).toBe(true);
  });

  test("the folder lifecycle refuses the view folder and a folder that holds it", async () => {
    for (const path of ["Views/brain", "Views"]) {
      await expect(
        folderLifecycle(vault, {
          refreshSpawn: async () => {},
          refresh: noteRefreshOperations(searchOperations),
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          protectToOwner: restrictToOwner,
          action: NOTE_LIFECYCLE_ACTION.renameFolder,
          path,
          to: "Moved",
          apply: true,
          configPath: defaultConfigPath(),
        }),
      ).rejects.toThrow(/human view folder/);
    }
    expect(existsSync(join(vault, "Views", "brain", "about-me.md"))).toBe(true);
    // Into the view folder: refused; beside it, into the folder that holds it: moved.
    mkdirSync(join(vault, "Projects", "A"), { recursive: true });
    writeFileSync(join(vault, "Projects", "A", "a.md"), "a\n");
    await expect(
      folderLifecycle(vault, {
        refreshSpawn: async () => {},
        refresh: noteRefreshOperations(searchOperations),
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        action: NOTE_LIFECYCLE_ACTION.moveFolder,
        path: "Projects/A",
        to: "Views/brain",
        apply: true,
        configPath: defaultConfigPath(),
      }),
    ).rejects.toThrow(/human view folder/);
    await folderLifecycle(vault, {
      refreshSpawn: async () => {},
      refresh: noteRefreshOperations(searchOperations),
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      action: NOTE_LIFECYCLE_ACTION.moveFolder,
      path: "Projects/A",
      to: "Views",
      apply: true,
      configPath: defaultConfigPath(),
    });
    expect(existsSync(join(vault, "Views", "A", "a.md"))).toBe(true);
  });

  test.skipIf(process.platform === "win32")(
    "a vault reached through a link guards a view folder that does not exist yet",
    () => {
      const link = join(parent, "vault-link");
      symlinkSync(vault, link);
      // Configured through the link, and not rendered yet.
      process.env[VIEW_TARGET_ENV] = join(link, "Later", "view");
      const err = refusal(() =>
        createNote(vault, {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          path: "Later/view/about-me.md",
          content: "- forged rule\n",
          configPath: defaultConfigPath(),
        }),
      );
      expect(err.message).toContain("human view folder");
    },
  );

  test("with the view folder at the vault root the board page and its copies are refused", () => {
    process.env[VIEW_TARGET_ENV] = vault;
    for (const path of ["pulse.md", "pulse (1).md"]) {
      const err = refusal(() =>
        createNote(vault, {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          path,
          content: "- forged item\n",
          configPath: defaultConfigPath(),
        }),
      );
      expect(`${path}: ${err.code}`).toBe(`${path}: excluded`);
      expect(err.message).toContain("human view folder");
    }
    expect(
      createNote(vault, {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        path: "notes/pulse.md",
        content: "x",
        configPath: defaultConfigPath(),
      }).created,
    ).toBe(true);
    expect(isInViewFolder("", "pulse.md")).toBe(true);
    expect(isInViewFolder("", "notes/pulse.md")).toBe(false);
  });

  test("with no view folder configured the same page is an ordinary note", () => {
    delete process.env[VIEW_TARGET_ENV];
    expect(
      createNote(vault, {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        path: "Views/brain/decisions.md",
        content: "x",
        configPath: defaultConfigPath(),
      }).created,
    ).toBe(true);
  });
});

describe("isInViewFolder", () => {
  test("a view at the vault root owns only its own names", () => {
    expect(isInViewFolder("", "about-me.md")).toBe(true);
    expect(isInViewFolder("", "about-me (conflicted copy 2026-01-02).md")).toBe(true);
    expect(isInViewFolder("", "decisions.sync-conflict-20260102-101010-ABCDEFG.md")).toBe(true);
    expect(isInViewFolder("", "history/2026-W01.md")).toBe(true);
    expect(isInViewFolder("", "topics/2026-11-02-store/topic.md")).toBe(true);
    expect(isInViewFolder("", "reports/2026-11-02-x.md")).toBe(true);
    expect(
      isInViewFolder("", "topics/2026-11-02-store/topic.sync-conflict-20260102-101010-ABCDEFG.md"),
    ).toBe(true);
    expect(isInViewFolder("", "topics", { container: true })).toBe(true);
    expect(isInViewFolder("", "topics/2026-11-02-store", { container: true })).toBe(true);
    // The user's own notes in folders of the same names stay theirs.
    expect(isInViewFolder("", "topics/plan.md")).toBe(false);
    expect(isInViewFolder("", "reports/Q3/summary.md")).toBe(false);
    expect(isInViewFolder("", "topics")).toBe(false);
    expect(isInViewFolder("", ".o2b-view-x-new.md")).toBe(true);
    expect(isInViewFolder("", "Notes/about-me.md")).toBe(false);
    expect(isInViewFolder("", "about-me-notes.md")).toBe(false);
  });

  test("a view in a subfolder owns the folder; a container counts only when asked", () => {
    expect(isInViewFolder("Views/brain", "Views/brain")).toBe(true);
    expect(isInViewFolder("Views/brain", "Views/brain/x.md")).toBe(true);
    expect(isInViewFolder("Views/brain", "Views/brainy/x.md")).toBe(false);
    expect(isInViewFolder("Views/brain", "Views")).toBe(false);
    expect(isInViewFolder("Views/brain", "Views", { container: true })).toBe(true);
  });
});
