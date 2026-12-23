/**
 * The page names and page path checks of the human view at the paths door.
 * The names are the names of files in people's folders, so each is held to
 * its literal value here, and the names the view passes on are held to the
 * same values; `tests/core/board/vocabulary.test.ts` holds the copies the
 * board keeps for its own files and `tests/core/view/topic-names.test.ts`
 * the copies of the topics.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { VIEW_RENDER_KIND } from "../../src/core/board/index.ts";
import * as paths from "../../src/core/paths/index.ts";
import * as view from "../../src/core/view/constants.ts";

const RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

const NAMES: Readonly<Record<string, unknown>> = {
  LEGACY_VIEW_DEFAULT_DIR: "brain-view",
  RESERVED_DEVICE_NAME_RE: RESERVED,
  VIEW_ABOUT_ME_PAGE: "about-me.md",
  VIEW_BOARD_BASE: "board.base",
  VIEW_BOARD_CARDS_DIR: "board-cards",
  VIEW_BOARD_PAGE: "board.md",
  VIEW_BOARD_PREFIX: "o2b-",
  VIEW_BOARD_PROJECTS_DIR: "board-projects",
  VIEW_DECISIONS_DIR: "decisions",
  VIEW_DECISIONS_PAGE: "decisions.md",
  VIEW_DEFAULT_DIR: "o2b-memory",
  VIEW_HISTORY_DIR: "history",
  VIEW_PAGE_EXT: ".md",
  VIEW_PROJECTS_DIR: "hubs",
  VIEW_PULSE_PAGE: "pulse.md",
  VIEW_REPORTS_DIR: "reports",
  VIEW_RULES_PAGE: "rules.md",
  VIEW_SOURCES_DIR: "sources",
  VIEW_STATE_DIR: "view",
  VIEW_TARGET_CONFIG_KEY: "view_target",
  VIEW_TARGET_ENV: "OPEN_SECOND_BRAIN_VIEW_TARGET",
  VIEW_TARGET_OFF_VALUES: ["none", "off"],
  VIEW_TEMP_PREFIX: ".o2b-view-",
  VIEW_TOPIC_ARCHIVE_PAGE: "archive.md",
  VIEW_TOPIC_ARCHIVE_SUFFIX: "-archive",
  VIEW_TOPIC_ARCHIVE_SUFFIX_SPACED: " archive",
  VIEW_TOPIC_PAGE: "topic.md",
  VIEW_TOPICS_DIR: "topics",
};

const named = (module: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(module).filter(([name]) => name in NAMES));

test("the board reads the render records of the view by the kind the view writes", () => {
  expect([VIEW_RENDER_KIND, view.VIEW_RENDER_KIND]).toEqual(["view-render", "view-render"]);
});

describe("the page names of the view", () => {
  test("the paths door exports each with its value", () => {
    expect(named(paths)).toEqual(NAMES);
  });

  test("the names the view passes on are the same", () => {
    for (const [owner, module, least] of [["view", view, 26]] as const) {
      const found = named(module);
      expect([owner, Object.keys(found).length]).toEqual([owner, least]);
      for (const [name, value] of Object.entries(found)) {
        expect([owner, name, value]).toEqual([owner, name, NAMES[name]]);
      }
    }
  });
});

/** Page paths, by whether they are a retiring page, a topic page or a topic archive. */
const SHAPES: ReadonlyArray<readonly [string, boolean, "page" | "archive" | null]> = [
  ["topics/garden/garden.md", true, "page"],
  ["topics/garden/garden-archive.md", true, "archive"],
  ["topics/garden/garden archive.md", true, "archive"],
  ["topics/2026-05-01-garden/topic.md", true, "page"],
  ["topics/2026-05-01-garden/archive.md", true, "archive"],
  ["topics/jardin-été/jardin-été.md", true, "page"],
  ["topics/garden/topic.md", false, null],
  ["topics/garden/other.md", false, null],
  ["topics/garden.md", false, null],
  ["topics/../garden/garden.md", false, null],
  ["topics\\garden\\garden.md", false, null],
  ["decisions/2025.md", true, null],
  ["decisions/25.md", false, null],
  ["decisions.md", false, null],
  ["hubs/alpha.md", true, null],
  ["hubs/con.md", false, null],
  ["hubs/a/b.md", false, null],
  ["reports/plan.v2.md", true, null],
  ["reports/.hidden.md", false, null],
  ["sources/nul.md", false, null],
  ["sources/paper.md", true, null],
  [`sources/${"a".repeat(138)}.md`, false, null],
  ["about-me.md", false, null],
  ["/reports/plan.md", false, null],
  ["reports/plan\u0000.md", false, null],
];

describe("the checks of a page path", () => {
  test.each(SHAPES)("%s", (page, retiring, topic) => {
    expect(paths.isRetiringPageShape(page)).toBe(retiring);
    expect(paths.isTopicMainPage(page)).toBe(topic === "page");
    expect(paths.isTopicArchivePage(page)).toBe(topic === "archive");
    expect(paths.retiringPageFile(join(tmpdir(), "no-such-view"), page) !== null).toBe(retiring);
  });

  test("a topic folder's own names are this release's and the earlier ones", () => {
    expect([...paths.topicPageNames("garden")].toSorted()).toEqual([
      "archive.md",
      "garden archive.md",
      "garden-archive.md",
      "garden.md",
      "topic.md",
    ]);
  });

  let root: string | undefined;
  afterEach(() => {
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
    root = undefined;
  });

  test("a page resolves inside the view folder, and not through a link that leaves it", () => {
    root = mkdtempSync(join(tmpdir(), "o2b-page-paths-"));
    const target = join(root, "view");
    mkdirSync(join(target, "reports"), { recursive: true });
    mkdirSync(join(root, "elsewhere"));
    symlinkSync(join(root, "elsewhere"), join(target, "sources"), "junction");
    expect(paths.pageFileInside(target, "reports/plan.md")).toBe(join(target, "reports/plan.md"));
    expect(paths.pageFileInside(target, "../elsewhere/plan.md")).toBeNull();
    expect(paths.pageFileInside(target, "sources/paper.md")).toBeNull();
    expect(paths.retiringPageFile(target, "sources/paper.md")).toBeNull();
  });
});
