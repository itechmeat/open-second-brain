/**
 * The names a topic's folder and pages take on disk (spec `human-view`
 * "Topic pages carry stable names"): a name any file system of the
 * owner's machines accepts and keeps apart from every other page, and
 * link lines a Markdown reader parses whole.
 */
import { expect, test } from "bun:test";

import { buildRecord } from "../../../src/core/store/envelope.ts";
import { newUlid } from "../../../src/core/store/ulid.ts";
import * as topicNames from "../../../src/core/topics/constants.ts";
import { TOPIC_CREATE_KIND } from "../../../src/core/topics/constants.ts";
import * as paths from "../../../src/core/paths/index.ts";
import { foldTopics } from "../../../src/core/topics/fold.ts";
import {
  isTopicArchivePage,
  isTopicMainPage,
  RESERVED_DEVICE_NAME_RE,
} from "../../../src/core/paths/index.ts";
import { viewAcceptCommand } from "../../../src/core/view/corrections.ts";
import { linkLabel } from "../../../src/core/view/pages.ts";
import {
  capitalised,
  codePointsWhere,
  OUTSIDE_LATIN_LETTER,
  wordsOutsideLatin,
} from "../../helpers/unicode-samples.ts";
import {
  projectHubNames,
  topicArchivePath,
  topicFolders,
  topicPagePath,
} from "../../helpers/view-topics.ts";

const T0 = Date.UTC(2026, 11, 1, 9);

/** The folders of topics made in this order with these first titles. */
function foldersOf(titles: ReadonlyArray<string>): Array<{ id: string; folder: string }> {
  const ids = titles.map((_, i) => newUlid(T0 + i * 1000));
  const records = titles.map((title, i) =>
    buildRecord({
      hlc: { physical: T0 + i * 1000, counter: 0 },
      device: "dev-a",
      agent: "seed",
      kind: TOPIC_CREATE_KIND,
      topic: ids[i]!,
      body: { authority: "human", title, scope: "personal" },
    }),
  );
  const folders = topicFolders(foldTopics(records));
  return ids.map((id) => ({ id, folder: folders.get(id)! }));
}

const tail = (id: string): string => id.slice(-6).toLowerCase();
const nameOf = (folder: string): string => folder.split("/").at(-1)!;

test("a title that is a device name a file system reserves takes the id tail", () => {
  for (const { id, folder } of foldersOf(["AUX", "Con", "COM1", "nul", "LPT9", "prn"])) {
    expect(nameOf(folder)).toBe(`${nameOf(folder).split("-")[0]}-${tail(id)}`);
    expect(RESERVED_DEVICE_NAME_RE.test(nameOf(folder))).toBe(false);
  }
});

test("an empty title takes the id tail, so `untitled` is never two topics' name", () => {
  const [a, b] = foldersOf(["!!!", "Untitled"]);
  expect(nameOf(a!.folder)).toBe(`untitled-${tail(a!.id)}`);
  expect(nameOf(b!.folder)).toBe(`untitled-${tail(b!.id)}`);
});

/**
 * Two different lowercase letters outside the Latin script that share one
 * uppercase form: a file system that ignores case holds two words that
 * differ only in them as one name.
 */
function lowercaseLettersOfOneUpper(): readonly [string, string] {
  const [letter] = codePointsWhere((ch) => {
    if (!/\p{Ll}/u.test(ch) || !OUTSIDE_LATIN_LETTER.test(ch)) return false;
    const upper = ch.toUpperCase();
    const other = upper.toLowerCase();
    return (
      [...upper].length === 1 &&
      [...other].length === 1 &&
      other !== ch &&
      /\p{Ll}/u.test(other) &&
      OUTSIDE_LATIN_LETTER.test(other)
    );
  }, 1);
  return [letter!, letter!.toUpperCase().toLowerCase()];
}

test("two names that one case-blind file system holds as one take apart", () => {
  // Both letters are lowercase, and they are upper-case alike.
  const [one, other] = lowercaseLettersOfOneUpper();
  const stem = wordsOutsideLatin(1, 3, "lower")[0]!;
  expect(one).not.toBe(other);
  expect(one.toUpperCase()).toBe(other.toUpperCase());
  const [a, b] = foldersOf([capitalised(`${stem}${one}`), capitalised(`${stem}${other}`)]);
  expect(nameOf(a!.folder)).toBe(`${stem}${one}`);
  expect(nameOf(b!.folder)).toBe(`${stem}${other}-${tail(b!.id)}`);
});

test("a topic's archive name has no space and never is another topic's page name", () => {
  const [plain, named] = foldersOf(["Brain store", "Brain store archive"]);
  const archive = topicArchivePath(plain!.folder);
  expect(archive).toBe("topics/brain-store/brain-store-archive.md");
  expect(archive).not.toContain(" ");
  expect(isTopicArchivePage(archive)).toBe(true);
  // The topic whose own name ends in `archive` takes the id tail.
  expect(nameOf(named!.folder)).toBe(`brain-store-archive-${tail(named!.id)}`);
  const otherPage = topicPagePath(named!.folder);
  expect(otherPage.split("/").at(-1)).not.toBe(archive.split("/").at(-1));
  expect(isTopicMainPage(otherPage)).toBe(true);
});

test("the archive name this branch first gave is still known, only to retire it", () => {
  expect(isTopicArchivePage("topics/brain-store/brain-store archive.md")).toBe(true);
});

test("a link label keeps brackets and backslashes from closing the link", () => {
  expect(linkLabel("[v2] Search index")).toBe("\\[v2\\] Search index");
  expect(linkLabel("a \\ b")).toBe("a \\\\ b");
  const line = `- [${linkLabel("[v2] Search]")}](x.md)`;
  // A CommonMark link text runs to the first unescaped `]`.
  expect(/^- \[((?:\\.|[^\]\\])*)\]\(x\.md\)$/u.exec(line)?.[1]).toBe("\\[v2\\] Search\\]");
});

test("the command that applies a refused edit names its page as one shell word", () => {
  expect(viewAcceptCommand("topics/x/x-archive.md")).toBe(
    "o2b view accept topics/x/x-archive.md --as-owner",
  );
  expect(viewAcceptCommand("topics/x/x archive.md")).toBe(
    "o2b view accept 'topics/x/x archive.md' --as-owner",
  );
});

/** A topic made `i` seconds after T0 with this title and scope, and its create record. */
function scoped(title: string, scope: string, i: number) {
  const id = newUlid(T0 + i * 1000);
  return {
    id,
    record: buildRecord({
      hlc: { physical: T0 + i * 1000, counter: 0 },
      device: "dev-a",
      agent: "seed",
      kind: TOPIC_CREATE_KIND,
      topic: id,
      body: { authority: "human", title, scope },
    }),
  };
}

test("a topic's archive never takes a project hub's file name", () => {
  // Project `atlas-archive` has the hub `hubs/atlas-archive.md`; a topic `Atlas` of another
  // project would have the archive `atlas-archive.md`.
  const hubbed = scoped("Release plan", "project:atlas-archive", 0);
  const atlas = scoped("Atlas", "project:beta", 1);
  const fold = foldTopics([hubbed.record, atlas.record]);
  const hubs = new Set(projectHubNames(fold).values());
  expect(hubs.has("atlas-archive")).toBe(true);
  const folder = topicFolders(fold).get(atlas.id)!;
  const archive = topicArchivePath(folder).split("/").at(-1)!.replace(/\.md$/u, "");
  expect(hubs.has(archive)).toBe(false);
  expect(nameOf(folder)).toBe(`atlas-${tail(atlas.id)}`);
  // A topic whose name and archive name are both free keeps its slug.
  const beta = scoped("Beta notes", "project:beta", 2);
  const folders = topicFolders(foldTopics([hubbed.record, beta.record]));
  expect(nameOf(folders.get(beta.id)!)).toBe("beta-notes");
});

test("the topics' own copies of the view's file names are the names of the paths door", () => {
  const door: Readonly<Record<string, unknown>> = paths;
  const own: Readonly<Record<string, unknown>> = topicNames;
  const shared = Object.entries(own).filter(([name]) => name.startsWith("VIEW_") && name in door);
  expect(shared.map(([name]) => name).toSorted()).toEqual([
    "VIEW_PAGE_EXT",
    "VIEW_STATE_DIR",
    "VIEW_TOPICS_DIR",
    "VIEW_TOPIC_ARCHIVE_SUFFIX",
  ]);
  for (const [name, value] of shared) expect([name, value]).toEqual([name, door[name]]);
});
