/**
 * What the installed-version reader trusts beyond a version folder: the
 * code's own folder (design D1.3, the second case), the manifest a
 * version folder or the own folder reads, and the project path of a
 * project entry (spec `installed-version`: only a checked record and
 * checked entries count; the entry that applies to a working folder).
 *
 * Every fixture is a temporary Claude Code home (`tests/helpers/installed-cache.ts`);
 * no test reads the real home or the real record.
 */

import { describe, expect, test } from "bun:test";
import {
  chownSync,
  mkdirSync,
  readFileSync,
  realpathSync as realpath,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import {
  applyingEntry,
  checkVersionFolder,
  installedVerdict,
  readInstallRecord,
  versionFolderReasonText,
} from "../../../src/core/install/installed-version.ts";
import {
  makeInstalledCache,
  projectEntry,
  userEntry,
  writePackage,
  type PluginCache,
} from "../../helpers/installed-cache.ts";
import { RUNNING_AS_ROOT } from "../../helpers/platform.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

const mk = tempDirs();
let cache: PluginCache;
let work: string;

/** A cache with the own folder `2.3.1` and a newer `2.3.2`, and a working folder. */
function machine(): { own: string; next: string } {
  cache = makeInstalledCache(mk("installed-version-trust-"));
  work = join(cache.root, "work");
  mkdirSync(work, { recursive: true });
  return { own: cache.install("2.3.1"), next: cache.install("2.3.2") };
}

describe("the code's own folder counts only as a trusted folder with a version", () => {
  test("replaced in place with another version: the entry counts (design D1.3)", () => {
    const { own } = machine();
    writePackage(own, "2.3.2");
    cache.record([userEntry(own)]);
    const record = readInstallRecord(own);
    expect(record.usable).toBe(true);
    expect(record.entries.map((e) => e.version)).toEqual(["2.3.2"]);
    expect(installedVerdict({ root: own, running: "2.3.1", cwd: work }).state).toBe("outdated");
  });

  test("a manifest that names no version (`dev`): the entry does not count, and the verdict is unknown", () => {
    const { own } = machine();
    writePackage(own, "dev");
    cache.record([userEntry(own)]);
    const record = readInstallRecord(own);
    expect(record.usable).toBe(false);
    expect(record.reason).toBe("no-entry");
    expect(record.skipped.map((s) => s.text)).toContain(versionFolderReasonText("manifest", own));
    const verdict = installedVerdict({ root: own, running: "2.3.1", cwd: work });
    expect(verdict.state).toBe("unknown");
    // A guard given the same verdict lets the call run: nothing is refused for good.
    expect(verdict.record.usable).toBe(false);
  });

  test("a manifest that names another package: the entry does not count", () => {
    const { own } = machine();
    writePackage(own, "2.3.1", "another-package");
    cache.record([userEntry(own)]);
    expect(readInstallRecord(own).usable).toBe(false);
    expect(installedVerdict({ root: own, running: "2.3.1", cwd: work }).state).toBe("unknown");
  });

  test("a manifest that cannot be read: the entry does not count", () => {
    const { own } = machine();
    writeFileSync(join(own, "package.json"), "{ cut off");
    cache.record([userEntry(own)]);
    expect(readInstallRecord(own).usable).toBe(false);
  });

  test("a manifest of the own folder that is a symbolic link: the entry does not count", () => {
    const { own } = machine();
    const copy = join(cache.root, "copy.json");
    writeFileSync(copy, JSON.stringify({ name: "open-second-brain", version: "2.3.2" }));
    rmSync(join(own, "package.json"));
    symlinkSync(copy, join(own, "package.json"));
    cache.record([userEntry(own)]);
    const record = readInstallRecord(own);
    expect(record.usable).toBe(false);
    expect(record.skipped.map((s) => s.reason)).toEqual(["manifest-link"]);
    expect(installedVerdict({ root: own, running: "2.3.1", cwd: work }).state).toBe("unknown");
  });

  test.skipIf(!RUNNING_AS_ROOT)(
    "a folder of another user does not count through the own-folder case",
    () => {
      const { own } = machine();
      chownSync(own, 1, 1);
      chownSync(join(own, "package.json"), 1, 1);
      cache.record([userEntry(own)]);
      expect(readInstallRecord(own).usable).toBe(false);
      expect(installedVerdict({ root: own, running: "2.3.1", cwd: work }).state).toBe("unknown");
    },
  );

  test.skipIf(!RUNNING_AS_ROOT)(
    "a manifest of another user does not count through the own-folder case",
    () => {
      const { own } = machine();
      chownSync(join(own, "package.json"), 1, 1);
      cache.record([userEntry(own)]);
      expect(readInstallRecord(own).usable).toBe(false);
    },
  );
});

describe("a manifest that is a symbolic link is not trusted", () => {
  test("a version folder whose package.json is a link, even to a copy of the user: not a version folder", () => {
    const { next } = machine();
    const copy = join(cache.root, "copy.json");
    writeFileSync(copy, readFileSync(join(next, "package.json")));
    const target = join(next, "package.json");
    rmSync(target);
    symlinkSync(copy, target);
    // The link stands where the manifest was, and leads to the same bytes.
    expect(readFileSync(target, "utf8")).toContain("2.3.2");
    const check = checkVersionFolder(next, cache.pluginFolder);
    expect(check.trusted).toBe(false);
    expect(check.reason).toBe("manifest-link");
    expect(versionFolderReasonText("manifest-link", next)).toContain("symbolic link");
    cache.record([userEntry(next)]);
    expect(readInstallRecord(next).usable).toBe(false);
  });

  test.skipIf(!RUNNING_AS_ROOT)(
    "a link of the user to another user's manifest holding the matching package and version: not trusted",
    () => {
      const { next } = machine();
      const foreign = join(cache.root, "foreign.json");
      writeFileSync(foreign, JSON.stringify({ name: "open-second-brain", version: "2.3.2" }));
      chownSync(foreign, 1, 1);
      // The link is the user's own; only what it leads to is another user's.
      rmSync(join(next, "package.json"));
      symlinkSync(foreign, join(next, "package.json"));
      expect(checkVersionFolder(next, cache.pluginFolder).trusted).toBe(false);
      cache.record([userEntry(next)]);
      expect(readInstallRecord(next).usable).toBe(false);
      expect(installedVerdict({ root: next, running: "2.3.1", cwd: work }).state).toBe("unknown");
    },
  );
});

describe("a project path that is empty or relative applies to nothing", () => {
  test.each([
    ["empty", ""],
    ["relative", "work"],
    ["a dot", "."],
  ])("a project entry with a %s project path does not count", (_, projectPath) => {
    const { own, next } = machine();
    cache.record([userEntry(next), { scope: "project", installPath: own, projectPath }]);
    const record = readInstallRecord(own);
    expect(record.usable).toBe(true);
    expect(record.entries.map((e) => e.scope)).toEqual(["user"]);
    // The reader's current folder is not the project: the user entry applies.
    expect(applyingEntry(record, work)?.installPath).toBe(realpath(next));
    expect(applyingEntry(record, process.cwd())?.installPath).toBe(realpath(next));
    expect(installedVerdict({ root: own, running: "2.3.1", cwd: work }).state).toBe("outdated");
  });

  test("an absolute project path counts as before", () => {
    const { own, next } = machine();
    cache.record([userEntry(next), projectEntry(own, work)]);
    const record = readInstallRecord(own);
    expect(record.entries.map((e) => e.scope)).toEqual(["user", "project"]);
    expect(applyingEntry(record, work)?.installPath).toBe(realpath(own));
  });
});
