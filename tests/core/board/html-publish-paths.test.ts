/**
 * The page's own paths when something else stands at them (task-board
 * WP17, lead ruling 8 on the review of WP17; design D20.1): a link at the
 * page, the stamp, the lock or the staging folder, one at a time, and a
 * state folder named through `..`. Nothing the link names is read as the
 * publisher's, written or removed. POSIX only for the links.
 */
import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { publishBoardHtml } from "../../../src/core/pages/html-state.ts";
import { REFUSAL_HTML_REFUSED } from "../../../src/core/board/index.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { handle, pagePaths, stampAt, writeAlways } from "./fixtures/html-publish.ts";
import { card, writeSource } from "./fixtures/projection.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

const S1 = stampAt("2026-06-19T10:00:00.000Z");

function setup(prefix: string) {
  env = makeStoreEnv(prefix);
  writeSource(env.vault);
  card(env.vault, "Renew the lease");
  const store = handle(env.storeRoot);
  const paths = pagePaths(store);
  mkdirSync(paths.dir, { recursive: true, mode: 0o700 });
  // What the links point at: a folder of the vault holding a note.
  const target = join(env.vault, "linked");
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, "note.md"), "a note of the vault\n");
  return { e: env, store, paths, target };
}

describe("a link at one of the page's paths (POSIX only)", () => {
  test.skipIf(IS_WINDOWS).each(["page", "stamp"] as const)(
    "a link at the %s to a note of the vault: the publish replaces the link itself, and the note is unchanged",
    (at) => {
      const { e, store, paths, target } = setup(`o2b-html-link-${at}-`);
      const note = join(target, "note.md");
      symlinkSync(note, paths[at]);
      expect(publishBoardHtml(store, e.vault, writeAlways(S1), {})).toMatchObject({ wrote: true });
      expect(lstatSync(paths[at]).isSymbolicLink()).toBe(false);
      expect(readFileSync(note, "utf8")).toBe("a note of the vault\n");
      expect(readFileSync(paths.page, "utf8")).toContain("Renew the lease");
    },
  );

  test.skipIf(IS_WINDOWS)(
    "a link at the lock to a folder of the vault: nothing is published, and the folder is left as it was",
    () => {
      const { e, store, paths, target } = setup("o2b-html-link-lock-");
      symlinkSync(target, paths.lock, "dir");
      expect(publishBoardHtml(store, e.vault, writeAlways(S1), { waitMs: 100 })).toEqual({
        busy: true,
      });
      expect(existsSync(paths.page)).toBe(false);
      expect(readdirSync(target)).toEqual(["note.md"]);
    },
  );

  test.skipIf(IS_WINDOWS)(
    "a link at the staging folder to a folder of the vault: nothing is staged or removed there, and the page is published through a staging folder of its own",
    () => {
      const { e, store, paths, target } = setup("o2b-html-link-stage-");
      symlinkSync(target, paths.stage, "dir");
      expect(publishBoardHtml(store, e.vault, writeAlways(S1), {})).toMatchObject({ wrote: true });
      expect(readdirSync(target)).toEqual(["note.md"]);
      expect(readFileSync(join(target, "note.md"), "utf8")).toBe("a note of the vault\n");
      expect(lstatSync(paths.stage).isSymbolicLink()).toBe(false);
      expect(readFileSync(paths.page, "utf8")).toContain("Renew the lease");
    },
  );
});

describe("a state folder named through ..", () => {
  test("a state folder whose path climbs out of a folder of the vault and back into it refuses with html-refused", () => {
    env = makeStoreEnv("o2b-html-dotdot-");
    card(env.vault, "Renew the lease");
    const state = join(env.vault, "sub", "..", "state-here");
    process.env["XDG_STATE_HOME"] = state;
    process.env["LOCALAPPDATA"] = state;
    const store = handle(env.storeRoot);
    expect(publishBoardHtml(store, env.vault, writeAlways(S1), {})).toEqual({
      refused: REFUSAL_HTML_REFUSED,
    });
    expect(existsSync(pagePaths(store).page)).toBe(false);
  });
});
