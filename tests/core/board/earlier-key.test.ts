/**
 * Upgrading keeps every group of cards where it was (change
 * topics-by-project, review of pull request 418): a board written by the
 * release before the project rule (a linked folder, an unlinked repository
 * whose folder name differs from its remote's repository name, and a
 * linked worktree of it) holds the same groups after the upgrade. A folder
 * whose cards the board holds under the key that release gave it keeps
 * that key; the project rule names only a project the board holds no card
 * of yet. Nothing is moved. This file starts `git`.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";

import { OWN_STORE } from "../../helpers/own-store.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import { resolveBoardProject } from "../../../src/core/board/project-resolver.ts";
import { writeVaultPointer } from "../../../src/core/brain/portability/pointer.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { gitSandbox, type GitSandbox } from "../brain/git/fixtures/layouts.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { agentCapture, capture, captured, cards, one } from "./fixtures/capture.ts";
import { cardCreate, writeBoard } from "./fixtures/projection.ts";

const { BOARD_HOST } = await openInstall().boardHost();

// Every case starts git processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let env: StoreEnv | undefined;
let sandbox: GitSandbox | undefined;
afterEach(() => {
  sandbox?.cleanup();
  sandbox = undefined;
  env?.cleanup();
  env = undefined;
});

function setup(prefix: string) {
  const e = (env = makeStoreEnv(prefix));
  const sb = (sandbox = gitSandbox(prefix));
  const home = sb.path("home-of-test", true);
  const notes = sb.path("notes", true);
  writeVaultPointer(notes, e.vault);
  const checkout = sb.repo("checkout-a");
  sb.git("checkout-a", "remote", "add", "origin", "https://example.invalid/org/atlas.git");
  sb.git("checkout-a", "worktree", "add", "-q", join(sb.root, "checkout-a-feature"));
  const feature = sb.path("checkout-a-feature");
  const fresh = sb.repo("checkout-b");
  sb.git("checkout-b", "remote", "add", "origin", "git@example.invalid:org/zephyr.git");
  return { e, home, notes, checkout, feature, fresh };
}

/** The projects of the board's cards, each once, sorted. */
const groups = (): string[] => [...new Set(cards().map((c) => c.project ?? "(none)"))].toSorted();

describe("a board of the release before keeps its groups", () => {
  test("a linked folder, a clone named apart from its remote and its worktree keep their groups; a new repository takes its remote's name", () => {
    const { e, home, notes, checkout, feature, fresh } = setup("o2b-board-earlier-key-");
    // The board as the release before wrote it: the linked folder by its
    // name, the repository (and its worktree) by its main folder's name.
    writeBoard(e.vault, [
      cardCreate("Write the notes", { project: "notes", project_via: "linked" }),
      cardCreate("Ship the clone", { project: "checkout-a", project_via: "repository" }),
    ]);
    expect(groups()).toEqual(["checkout-a", "notes"]);

    const options = {
      reach: "local" as const,
      homeDir: home,
      boardHost: BOARD_HOST,
      source: OWN_STORE,
    };
    for (const [dir, key] of [
      [notes, "notes"],
      [checkout, "checkout-a"],
      [feature, "checkout-a"],
      [fresh, "zephyr"],
    ] as const) {
      expect([dir, resolveBoardProject(dir, e.vault, options)?.key]).toEqual([dir, key]);
      const made = one(
        capture(
          e.vault,
          [captured("next-step", `Next step in ${dir}`)],
          agentCapture({ directory: dir, homeDir: home }),
        ),
      );
      expect([dir, made.result, made.project]).toEqual([dir, "created", key]);
    }
    // The same groups, and one for the repository the board held no card of.
    expect(groups()).toEqual(["checkout-a", "notes", "zephyr"]);
  });

  test("on an empty board the clone and its worktree take the remote's name", () => {
    const { e, home, checkout, feature } = setup("o2b-board-earlier-empty-");
    const options = {
      reach: "local" as const,
      homeDir: home,
      boardHost: BOARD_HOST,
      source: OWN_STORE,
    };
    for (const dir of [checkout, feature]) {
      expect(resolveBoardProject(dir, e.vault, options)).toEqual({
        key: "atlas",
        via: "repository",
      });
    }
  });
});
