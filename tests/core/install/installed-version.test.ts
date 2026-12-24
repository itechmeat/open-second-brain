/**
 * The installed version, from the host's checked record (`installed-version`).
 *
 * Every fixture is a temporary Claude Code home with a plugin cache, a
 * record, and version folders whose `package.json` names their own
 * version. No test reads the real home or the real record: the record is
 * found from the code root the test passes, and the environment plays no
 * part in it.
 */

import {
  chmodSync,
  chownSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { describe, expect, test } from "bun:test";

import {
  applyingEntry,
  checkVersionFolder,
  installedVerdict,
  listVersionFolders,
  VERSION_FOLDERS_LOOKED_AT,
  machineEntry,
  readInstallRecord,
  recordReasonText,
  versionFolderReasonText,
  type InstallRecord,
} from "../../../src/core/install/installed-version.ts";
import { compareVersions, parseVersion } from "../../../src/core/text/index.ts";
import {
  CACHE_KEY as KEY,
  PACKAGE_NAME as PACKAGE,
  installVersionFolder as install,
  makeInstalledCache,
  projectEntry,
  userEntry,
  type RecordEntry as Entry,
  type PluginCache,
} from "../../helpers/installed-cache.ts";
import { RUNNING_AS_ROOT } from "../../helpers/platform.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

const posix = process.platform !== "win32";
const mk = tempDirs();

/** A temporary Claude Code home with an empty plugin cache folder, under the test's temp helper. */
function makeCache(prefix = "installed-version-", homeName = ".claude") {
  return makeInstalledCache(mk(prefix), homeName);
}

/** The path the reader reports: every path it counts is resolved. */
function real(path: string): string {
  return realpathSync(path);
}

describe("compareVersions", () => {
  test("orders numerically and by pre-release", () => {
    expect(compareVersions("2.3.10", "2.3.9")).toBe(1);
    expect(compareVersions("2.3.9", "2.3.10")).toBe(-1);
    expect(compareVersions("2.4.0-rc.1", "2.3.10")).toBe(1);
    expect(compareVersions("2.4.0-rc.1", "2.4.0")).toBe(-1);
    expect(compareVersions("2.3.1", "2.3.1")).toBe(0);
    expect(compareVersions("1.0.0-alpha", "1.0.0-alpha.1")).toBe(-1);
    expect(compareVersions("1.0.0-alpha.beta", "1.0.0-beta")).toBe(-1);
  });

  test("ignores build metadata", () => {
    expect(compareVersions("2.3.1+build.5", "2.3.1")).toBe(0);
    expect(parseVersion("2.3.1+build.5")?.version).toBe("2.3.1");
  });

  test("gives no order for a string that is not a version", () => {
    for (const value of [
      "2.3.0.tmp~16f3fc1c",
      "latest",
      "16f3fc1c",
      "v2.3.1",
      "2.3",
      "2.3.1-",
      "",
    ]) {
      expect(parseVersion(value)).toBeNull();
      expect(compareVersions(value, "2.3.0")).toBeNull();
      expect(compareVersions("2.3.0", value)).toBeNull();
    }
  });
});

describe("checkVersionFolder", () => {
  test("accepts a direct child named as a version whose manifest names that version", () => {
    const cache = makeCache();
    const folder = install(cache.pluginFolder, "2.3.2");
    expect(checkVersionFolder(folder, cache.pluginFolder)).toEqual({
      folder,
      version: "2.3.2",
      trusted: true,
      reason: null,
    });
  });

  test("refuses a folder that is a link out of the plugin folder", () => {
    const cache = makeCache();
    const elsewhere = join(cache.home, "elsewhere");
    mkdirSync(elsewhere, { recursive: true });
    const target = install(elsewhere, "2.3.2");
    symlinkSync(target, join(cache.pluginFolder, "2.3.2"), "dir");
    const check = checkVersionFolder(join(cache.pluginFolder, "2.3.2"), cache.pluginFolder);
    expect(check.trusted).toBe(false);
    expect(check.reason).toBe("link");
    expect(check.version).toBeNull();
  });

  test("refuses a path with `..` that leads out of the plugin folder", () => {
    const cache = makeCache();
    const target = install(join(cache.home, "elsewhere"), "2.3.2");
    mkdirSync(join(cache.pluginFolder, "2.3.2"), { recursive: true });
    const check = checkVersionFolder(
      join(cache.pluginFolder, "2.3.2", "..", "..", "..", "..", "..", "elsewhere", "2.3.2"),
      cache.pluginFolder,
    );
    expect(check.trusted).toBe(false);
    expect(check.reason).toBe("link");
    expect(existsSync(target)).toBe(true);
  });

  test("refuses an absolute path elsewhere holding a valid package.json", () => {
    const cache = makeCache();
    const elsewhere = install(join(cache.home, "elsewhere", "2.3.2"), "2.3.2");
    expect(checkVersionFolder(elsewhere, cache.pluginFolder).trusted).toBe(false);
    expect(checkVersionFolder(elsewhere, cache.pluginFolder).reason).toBe("link");
  });

  test("refuses a folder whose manifest names another version or another package", () => {
    const cache = makeCache();
    const otherVersion = install(cache.pluginFolder, "2.3.2", "2.3.1");
    const otherName = install(cache.pluginFolder, "2.3.3", "2.3.3", "another-package");
    const noManifest = join(cache.pluginFolder, "2.3.4");
    mkdirSync(noManifest);
    for (const folder of [otherVersion, otherName, noManifest]) {
      const check = checkVersionFolder(folder, cache.pluginFolder);
      expect(check.trusted).toBe(false);
      expect(check.reason).toBe("manifest");
    }
  });

  test("refuses a folder whose name is not a version", () => {
    const cache = makeCache();
    for (const name of ["2.3.0.tmp~16f3fc1c", "latest", "16f3fc1c"]) {
      const folder = install(cache.pluginFolder, name, "2.3.0");
      const check = checkVersionFolder(folder, cache.pluginFolder);
      expect(check.trusted).toBe(false);
      expect(check.reason).toBe("not-a-version");
    }
  });

  test("refuses a folder that does not exist", () => {
    const cache = makeCache();
    const folder = join(cache.pluginFolder, "2.3.2");
    expect(checkVersionFolder(folder, cache.pluginFolder)).toEqual({
      folder,
      version: null,
      trusted: false,
      reason: "missing",
    });
  });

  describe.skipIf(!posix)("on Linux and macOS", () => {
    test("refuses a folder owned by another user", () => {
      // The file stays the test user's; the identity compared with is not.
      const cache = makeCache();
      const folder = install(cache.pluginFolder, "2.3.2");
      const other = { uid: (process.getuid?.() ?? 0) + 1, gid: process.getgid?.() ?? 0 };
      const folderCheck = checkVersionFolder(folder, cache.pluginFolder, { identity: other });
      expect(folderCheck.trusted).toBe(false);
      expect(folderCheck.reason).toBe("owner");
      expect(versionFolderReasonText("owner", folder)).toBe(`${folder} is owned by another user`);
      expect(checkVersionFolder(folder, cache.pluginFolder).trusted).toBe(true);
    });

    test.skipIf(!RUNNING_AS_ROOT)("refuses a manifest owned by another user", () => {
      // Only root can hand the manifest to another user while the folder
      // stays the user's.
      const cache = makeCache();
      const folder = install(cache.pluginFolder, "2.3.2");
      chownSync(join(folder, "package.json"), 1, process.getgid?.() ?? 0);
      const manifestCheck = checkVersionFolder(folder, cache.pluginFolder);
      chownSync(join(folder, "package.json"), process.getuid?.() ?? 0, process.getgid?.() ?? 0);
      expect(manifestCheck.trusted).toBe(false);
      expect(manifestCheck.reason).toBe("owner");
    });

    test("accepts the user's folder and manifest when their group can write them", () => {
      const cache = makeCache();
      const folder = install(cache.pluginFolder, "2.3.2");
      chmodSync(folder, 0o775);
      chmodSync(join(folder, "package.json"), 0o664);
      expect(checkVersionFolder(folder, cache.pluginFolder).trusted).toBe(true);
    });
  });
});

describe("a version folder's manifest over 1 MiB", () => {
  test("is not trusted", () => {
    const cache = makeCache();
    const folder = install(cache.pluginFolder, "2.3.2");
    writeFileSync(
      join(folder, "package.json"),
      JSON.stringify({ name: PACKAGE, version: "2.3.2" }) + " ".repeat(1024 * 1024),
    );
    expect(checkVersionFolder(folder, cache.pluginFolder)).toMatchObject({
      trusted: false,
      reason: "manifest",
    });
  });
});

describe("listVersionFolders", () => {
  test("lists the version folders of a plugin folder, lowest version first", () => {
    const cache = makeCache();
    install(cache.pluginFolder, "2.3.10");
    install(cache.pluginFolder, "2.3.9");
    install(cache.pluginFolder, "2.3.0.tmp~16f3fc1c", "2.3.0");
    install(cache.pluginFolder, "2.4.0-rc.1");
    install(cache.pluginFolder, "2.3.11", "2.3.10");
    expect(listVersionFolders(cache.pluginFolder)).toEqual([
      { folder: join(cache.pluginFolder, "2.3.9"), version: "2.3.9" },
      { folder: join(cache.pluginFolder, "2.3.10"), version: "2.3.10" },
      { folder: join(cache.pluginFolder, "2.4.0-rc.1"), version: "2.4.0-rc.1" },
    ]);
  });

  test("gives nothing for a plugin folder that does not exist", () => {
    const cache = makeCache();
    expect(listVersionFolders(join(cache.pluginFolder, "missing"))).toEqual([]);
  });

  // Review of group 5, the sweep of findings 1 and 9: a hook asks for the
  // list, so a flood of entries costs a bounded look.
  test("looks at no more than a fixed number of entries of a flooded plugin folder", () => {
    const cache = makeCache();
    for (let i = 0; i < VERSION_FOLDERS_LOOKED_AT + 20; i += 1)
      install(cache.pluginFolder, `1.0.${i}`);
    expect(listVersionFolders(cache.pluginFolder)).toHaveLength(VERSION_FOLDERS_LOOKED_AT);
  });
});

describe("readInstallRecord", () => {
  test("finds the record of the default home from the code root", () => {
    const cache = makeCache();
    const root = install(cache.pluginFolder, "2.3.1");
    const record = readInstallRecord(root);
    expect(record.layout).toBe("plugin-cache");
    expect(record.path).toBe(cache.recordPath);
    expect(record.path).toBe(join(cache.home, "plugins", "installed_plugins.json"));
    expect(record.key).toBe(KEY);
    expect(record.reason).toBe("missing");
    expect(record.usable).toBe(false);
    expect(recordReasonText("missing", cache.recordPath)).toBe(
      `the install record ${cache.recordPath} does not exist`,
    );
  });

  test("finds the record of a relocated home, whatever the environment says", () => {
    const cache = makeCache("installed-version-", "claude-home-elsewhere");
    const root = install(cache.pluginFolder, "2.3.1");
    const saved = {
      HOME: process.env["HOME"],
      CLAUDE_CONFIG_DIR: process.env["CLAUDE_CONFIG_DIR"],
    };
    const other = join(mk("installed-version-other-home-"), "home");
    mkdirSync(other, { recursive: true });
    process.env["HOME"] = other;
    process.env["CLAUDE_CONFIG_DIR"] = join(other, ".claude");
    try {
      expect(readInstallRecord(root).path).toBe(cache.recordPath);
    } finally {
      // An unset value assigned back is stored as the text "undefined", a
      // relative path that every later file in this process inherits.
      if (saved.HOME === undefined) delete process.env["HOME"];
      else process.env["HOME"] = saved.HOME;
      if (saved.CLAUDE_CONFIG_DIR === undefined) delete process.env["CLAUDE_CONFIG_DIR"];
      else process.env["CLAUDE_CONFIG_DIR"] = saved.CLAUDE_CONFIG_DIR;
    }
  });

  test("reads no record for a root outside a plugin cache", () => {
    const cache = makeCache();
    const checkout = join(cache.home, "checkout");
    mkdirSync(checkout, { recursive: true });
    const record = readInstallRecord(checkout);
    expect(record.layout).toBe("other");
    expect(record.path).toBeNull();
    expect(record.usable).toBe(false);
    expect(record.reason).toBeNull();
    expect(record.entries).toEqual([]);
  });

  test("counts an entry naming a version folder and one naming the own folder", () => {
    const cache = makeCache();
    const own = install(cache.pluginFolder, "2.3.1");
    const newer = install(cache.pluginFolder, "2.3.2");
    const project = join(cache.home, "project");
    mkdirSync(project, { recursive: true });
    cache.record([userEntry(newer, "2.3.2"), projectEntry(own, project, "2.3.1")]);
    const record = readInstallRecord(own);
    expect(record.usable).toBe(true);
    expect(record.reason).toBeNull();
    expect(record.text).toBeNull();
    expect(record.skipped).toEqual([]);
    expect(record.entries).toEqual([
      { scope: "user", projectPath: null, installPath: real(newer), version: "2.3.2" },
      {
        scope: "project",
        projectPath: real(project),
        installPath: real(own),
        version: "2.3.1",
      },
    ]);
  });

  test("counts an entry naming the own folder whose package.json was replaced in place", () => {
    const cache = makeCache();
    const own = install(cache.pluginFolder, "2.3.1");
    writeFileSync(join(own, "package.json"), JSON.stringify({ name: PACKAGE, version: "2.3.2" }));
    cache.record([userEntry(own, "2.3.1")]);
    const record = readInstallRecord(own);
    expect(record.usable).toBe(true);
    expect(record.entries).toEqual([
      { scope: "user", projectPath: null, installPath: real(own), version: "2.3.2" },
    ]);
    expect(checkVersionFolder(own, cache.pluginFolder).trusted).toBe(false);
  });

  test("does not count the own folder when its package.json names another package", () => {
    const cache = makeCache();
    const own = install(cache.pluginFolder, "2.3.1", "2.3.1", "another-package");
    cache.record([userEntry(own, "2.3.1")]);
    const record = readInstallRecord(own);
    expect(record.usable).toBe(false);
    expect(record.reason).toBe("no-entry");
  });

  test("does not count entries outside the cache and is not usable", () => {
    const cache = makeCache();
    const own = install(cache.pluginFolder, "2.3.1");
    const elsewhere = install(join(cache.home, "elsewhere"), "2.3.1");
    const leading = join(
      cache.pluginFolder,
      "2.3.1",
      "..",
      "..",
      "..",
      "..",
      "..",
      "elsewhere",
      "2.3.1",
    );
    cache.record([userEntry(elsewhere, "2.3.1"), userEntry(leading, "2.3.1")]);
    const record = readInstallRecord(own);
    expect(record.usable).toBe(false);
    expect(record.reason).toBe("no-entry");
    expect(record.entries).toEqual([]);
    expect(record.skipped).toEqual([
      { path: elsewhere, reason: "link", text: versionFolderReasonText("link", elsewhere) },
      { path: leading, reason: "link", text: versionFolderReasonText("link", leading) },
    ]);
    expect(recordReasonText("no-entry", cache.recordPath)).toBe(
      `the install record ${cache.recordPath} names no installed version of Open Second Brain in the plugin cache`,
    );
  });

  test("is not usable when it has no key for the plugin, or does not parse", () => {
    const cache = makeCache();
    const own = install(cache.pluginFolder, "2.3.1");
    cache.record({ "another@marketplace": [userEntry(own, "2.3.1")] });
    const noKey = readInstallRecord(own);
    expect(noKey.usable).toBe(false);
    expect(noKey.reason).toBe("no-entry");

    writeFileSync(cache.recordPath, '{"plugins": {"' + KEY + '": [{"scope": "user", "installPa');
    const cut = readInstallRecord(own);
    expect(cut.usable).toBe(false);
    expect(cut.reason).toBe("unparsable");
    expect(recordReasonText("unparsable", cache.recordPath)).toBe(
      `the install record ${cache.recordPath} does not parse`,
    );
  });

  test("is not usable when it is larger than 1 MiB", () => {
    const cache = makeCache();
    const own = install(cache.pluginFolder, "2.3.1");
    cache.record([userEntry(own, "2.3.1")]);
    const body = readFileSync(cache.recordPath, "utf8");
    writeFileSync(cache.recordPath, body + " ".repeat(1024 * 1024 + 1 - body.length));
    const record = readInstallRecord(own);
    expect(record.usable).toBe(false);
    expect(record.reason).toBe("too-large");
    expect(recordReasonText("too-large", cache.recordPath)).toBe(
      `the install record ${cache.recordPath} is larger than 1 MiB`,
    );
    writeFileSync(cache.recordPath, body + " ".repeat(1024 * 1024 - body.length));
    expect(readInstallRecord(own).usable).toBe(true);
  });

  test("ignores entries of an unknown shape", () => {
    const cache = makeCache();
    const own = install(cache.pluginFolder, "2.3.1");
    cache.record([
      { scope: "user", installPath: 7, version: "2.3.1" } as unknown as Entry,
      { scope: "project", installPath: real(own), version: "2.3.1" } as unknown as Entry,
      { scope: "team", installPath: real(own), version: "2.3.1" } as unknown as Entry,
      userEntry(own, "2.3.1"),
    ]);
    expect(readInstallRecord(own).entries).toEqual([
      { scope: "user", projectPath: null, installPath: real(own), version: "2.3.1" },
    ]);
  });

  describe.skipIf(!posix)("on Linux and macOS", () => {
    test("is not usable when it is a symbolic link", () => {
      const cache = makeCache();
      const own = install(cache.pluginFolder, "2.3.1");
      cache.record([userEntry(own, "2.3.1")]);
      const moved = `${cache.recordPath}.real`;
      linkSync(cache.recordPath, moved);
      rmSync(cache.recordPath);
      symlinkSync(moved, cache.recordPath);
      const record = readInstallRecord(own);
      expect(record.usable).toBe(false);
      expect(record.reason).toBe("link");
      expect(recordReasonText("link", cache.recordPath)).toBe(
        `the install record ${cache.recordPath} is a symbolic link`,
      );
    });

    test("is not usable when it is not a regular file", () => {
      const cache = makeCache();
      const own = install(cache.pluginFolder, "2.3.1");
      mkdirSync(cache.recordPath);
      const record = readInstallRecord(own);
      expect(record.usable).toBe(false);
      expect(record.reason).toBe("not-a-file");
      expect(recordReasonText("not-a-file", cache.recordPath)).toBe(
        `the install record ${cache.recordPath} is not a regular file`,
      );
    });

    test("is not usable when others can write it", () => {
      const cache = makeCache();
      const own = install(cache.pluginFolder, "2.3.1");
      cache.record([userEntry(own, "2.3.1")]);
      chmodSync(cache.recordPath, 0o666);
      const record = readInstallRecord(own);
      expect(record.usable).toBe(false);
      expect(record.reason).toBe("others-writable");
      expect(record.text).toBe(`the install record ${cache.recordPath} can be written by others`);
    });

    test("is not usable when a group that is not the user's primary group can write it", () => {
      // The record's group stays the test user's; the identity compared with
      // has another primary group.
      const cache = makeCache();
      const own = install(cache.pluginFolder, "2.3.1");
      cache.record([userEntry(own, "2.3.1")]);
      chmodSync(cache.recordPath, 0o664);
      const identity = { uid: process.getuid?.() ?? 0, gid: (process.getgid?.() ?? 0) + 1 };
      const record = readInstallRecord(own, { identity });
      expect(record.usable).toBe(false);
      expect(record.reason).toBe("group");
      expect(record.text).toBe(
        `the install record ${cache.recordPath} can be written by a group that is not the user's primary group`,
      );
      // The verdict and the version folders are read with the same identity.
      expect(installedVerdict({ root: own, running: "2.3.1", identity }).record.reason).toBe(
        "group",
      );
      expect(listVersionFolders(cache.pluginFolder, { identity })).toEqual([
        { folder: join(cache.pluginFolder, "2.3.1"), version: "2.3.1" },
      ]);
    });

    test("is not usable when another user owns it", () => {
      const cache = makeCache();
      const own = install(cache.pluginFolder, "2.3.1");
      cache.record([userEntry(own, "2.3.1")]);
      const identity = { uid: (process.getuid?.() ?? 0) + 1, gid: process.getgid?.() ?? 0 };
      const record = readInstallRecord(own, { identity });
      expect(record.usable).toBe(false);
      expect(record.reason).toBe("owner");
      expect(record.text).toBe(`the install record ${cache.recordPath} is owned by another user`);
      expect(installedVerdict({ root: own, running: "2.3.1", identity }).state).toBe("unknown");
      expect(listVersionFolders(cache.pluginFolder, { identity })).toEqual([]);
    });

    test("is usable with mode 0664 when its group is the user's primary group", () => {
      const cache = makeCache();
      const own = install(cache.pluginFolder, "2.3.1");
      cache.record([userEntry(own, "2.3.1")]);
      const gid = process.getgid?.() ?? 0;
      chownSync(cache.recordPath, process.getuid?.() ?? 0, gid);
      chmodSync(cache.recordPath, 0o664);
      const record = readInstallRecord(own);
      expect(record.usable).toBe(true);
      expect(record.reason).toBeNull();
    });
  });

  test("gives each reason its fixed text for a version folder", () => {
    const folder = join(mk("installed-version-text-"), "2.3.2");
    expect(versionFolderReasonText("link", folder)).toBe(
      `${folder} is not a direct child of its plugin folder once every link is resolved`,
    );
    expect(versionFolderReasonText("not-a-version", folder)).toBe(
      `${folder} is not named as a version`,
    );
    expect(versionFolderReasonText("manifest", folder)).toBe(
      `${folder} holds no package.json naming Open Second Brain at the folder's own version`,
    );
    expect(versionFolderReasonText("owner", folder)).toBe(`${folder} is owned by another user`);
    expect(versionFolderReasonText("missing", folder)).toBe(`${folder} does not exist`);
  });
});

describe("applyingEntry", () => {
  function twoProjects(): { record: InstallRecord; home: string; old: string; new: string } {
    const cache = makeCache();
    const old = install(cache.pluginFolder, "2.3.1");
    const fresh = install(cache.pluginFolder, "2.3.2");
    const projectB = join(cache.home, "projects", "b");
    mkdirSync(projectB, { recursive: true });
    cache.record([userEntry(fresh, "2.3.2"), projectEntry(old, projectB, "2.3.1")]);
    return { record: readInstallRecord(old), home: cache.home, old, new: fresh };
  }

  test("the user entry applies to a folder with no project entry", () => {
    const { record, home, new: fresh } = twoProjects();
    expect(applyingEntry(record, join(home, "projects", "a"))).toEqual({
      scope: "user",
      projectPath: null,
      installPath: real(fresh),
      version: "2.3.2",
    });
    expect(applyingEntry(record, null)).toEqual({
      scope: "user",
      projectPath: null,
      installPath: real(fresh),
      version: "2.3.2",
    });
  });

  test("a project entry applies to its folder and its subfolders", () => {
    const { record, home, old } = twoProjects();
    for (const cwd of [join(home, "projects", "b"), join(home, "projects", "b", "src", "deep")]) {
      expect(applyingEntry(record, cwd)?.installPath).toBe(real(old));
    }
    expect(applyingEntry(record, join(home, "projects", "beside"))?.version).toBe("2.3.2");
  });

  test("the nearest project ancestor applies", () => {
    const cache = makeCache();
    const outer = install(cache.pluginFolder, "2.3.1");
    const inner = install(cache.pluginFolder, "2.3.2");
    cache.record([
      projectEntry(outer, join(cache.home, "projects"), "2.3.1"),
      projectEntry(inner, join(cache.home, "projects", "a"), "2.3.2"),
    ]);
    const record = readInstallRecord(outer);
    expect(applyingEntry(record, join(cache.home, "projects", "other"))?.installPath).toBe(
      real(outer),
    );
    expect(applyingEntry(record, join(cache.home, "projects", "a", "lib"))?.installPath).toBe(
      real(inner),
    );
  });

  test("a local entry counts like a project entry", () => {
    const cache = makeCache();
    const own = install(cache.pluginFolder, "2.3.1");
    const project = join(cache.home, "project");
    mkdirSync(project, { recursive: true });
    cache.record([
      { scope: "local", installPath: real(own), projectPath: project, version: "2.3.1" },
    ]);
    const record = readInstallRecord(own);
    expect(applyingEntry(record, project)?.scope).toBe("local");
    expect(applyingEntry(record, join(cache.home, "elsewhere"))).toBeNull();
  });

  test("of two entries of one scope and path the higher version applies", () => {
    const cache = makeCache();
    const low = install(cache.pluginFolder, "2.3.1");
    const high = install(cache.pluginFolder, "2.3.2");
    const project = join(cache.home, "project");
    mkdirSync(project, { recursive: true });
    cache.record([
      userEntry(low, "2.3.1"),
      userEntry(high, "2.3.2"),
      projectEntry(high, project, "2.3.2"),
      projectEntry(low, project, "2.3.1"),
    ]);
    const record = readInstallRecord(low);
    expect(applyingEntry(record, project)).toEqual({
      scope: "project",
      projectPath: project,
      installPath: real(high),
      version: "2.3.2",
    });
    expect(applyingEntry(record, null)?.installPath).toBe(real(high));
    expect(machineEntry(record)).toEqual({
      scope: "user",
      projectPath: null,
      installPath: real(high),
      version: "2.3.2",
    });
  });

  test("with no user entry there is no machine-wide version and nothing applies outside the project", () => {
    const cache = makeCache();
    const own = install(cache.pluginFolder, "2.3.1");
    const project = join(cache.home, "project");
    mkdirSync(project, { recursive: true });
    cache.record([projectEntry(own, project, "2.3.1")]);
    const record = readInstallRecord(own);
    expect(record.usable).toBe(true);
    expect(machineEntry(record)).toBeNull();
    expect(applyingEntry(record, null)).toBeNull();
    expect(applyingEntry(record, join(cache.home, "other"))).toBeNull();
    expect(applyingEntry(record, project)?.installPath).toBe(real(own));
  });

  test("nothing applies from a record that is not usable", () => {
    const cache = makeCache();
    const own = install(cache.pluginFolder, "2.3.1");
    writeFileSync(cache.recordPath, "{");
    const record = readInstallRecord(own);
    expect(applyingEntry(record, join(cache.home, "any"))).toBeNull();
    expect(machineEntry(record)).toBeNull();
  });
});

describe("installedVerdict for code of a plugin cache", () => {
  test("current: the applying entry names the own folder at the running version", () => {
    const cache = makeCache();
    const own = install(cache.pluginFolder, "2.3.1");
    cache.record([userEntry(own, "2.3.1")]);
    expect(installedVerdict({ root: own, running: "2.3.1", cwd: null })).toEqual({
      state: "current",
      installed: "2.3.1",
      folder: real(own),
      layout: "plugin-cache",
      record: expect.objectContaining({ usable: true }) as InstallRecord,
    });
  });

  test("outdated after an update: the applying entry names another version folder", () => {
    const cache = makeCache();
    const own = install(cache.pluginFolder, "2.3.1");
    const newer = install(cache.pluginFolder, "2.3.2");
    cache.record([userEntry(newer, "2.3.2")]);
    const verdict = installedVerdict({ root: own, running: "2.3.1", cwd: null });
    expect(verdict.state).toBe("outdated");
    expect(verdict.installed).toBe("2.3.2");
    expect(verdict.folder).toBe(real(newer));
  });

  test("current after a rollback: the entry names the own folder while a newer folder stays", () => {
    const cache = makeCache();
    const own = install(cache.pluginFolder, "2.3.1");
    install(cache.pluginFolder, "2.3.2");
    cache.record([userEntry(own, "2.3.1")]);
    expect(installedVerdict({ root: own, running: "2.3.1", cwd: null }).state).toBe("current");
  });

  test("outdated when the own folder was replaced in place, never unknown", () => {
    const cache = makeCache();
    const own = install(cache.pluginFolder, "2.3.1");
    writeFileSync(join(own, "package.json"), JSON.stringify({ name: PACKAGE, version: "2.3.2" }));
    cache.record([userEntry(own, "2.3.1")]);
    const verdict = installedVerdict({ root: own, running: "2.3.1", cwd: null });
    expect(verdict.state).toBe("outdated");
    expect(verdict.installed).toBe("2.3.2");
    expect(verdict.folder).toBe(real(own));
  });

  test("outdated when the entry names the own folder at the running version but its manifest holds any other version", () => {
    const cache = makeCache();
    const own = install(cache.pluginFolder, "2.3.1");
    writeFileSync(join(own, "package.json"), JSON.stringify({ name: PACKAGE, version: "2.3.0" }));
    cache.record([userEntry(own, "2.3.1")]);
    expect(installedVerdict({ root: own, running: "2.3.1", cwd: null }).state).toBe("outdated");
  });

  test("the other project moved on: outdated in project A, current in project B", () => {
    const cache = makeCache();
    const own = install(cache.pluginFolder, "2.3.1");
    const newer = install(cache.pluginFolder, "2.3.2");
    const projectB = join(cache.home, "projects", "b");
    mkdirSync(projectB, { recursive: true });
    cache.record([userEntry(newer, "2.3.2"), projectEntry(own, projectB, "2.3.1")]);
    const inA = installedVerdict({
      root: own,
      running: "2.3.1",
      cwd: join(cache.home, "projects", "a"),
    });
    const inB = installedVerdict({ root: own, running: "2.3.1", cwd: join(projectB, "src") });
    const noFolder = installedVerdict({ root: own, running: "2.3.1", cwd: null });
    expect(inA.state).toBe("outdated");
    expect(inA.installed).toBe("2.3.2");
    expect(inB.state).toBe("current");
    expect(noFolder.state).toBe("outdated");
  });

  test("unknown with no usable record while the own folder is in place, though a newer folder exists", () => {
    const cache = makeCache();
    const own = install(cache.pluginFolder, "2.3.1");
    install(cache.pluginFolder, "2.3.2");
    writeFileSync(cache.recordPath, '{"plugins":');
    const verdict = installedVerdict({ root: own, running: "2.3.1", cwd: null });
    expect(verdict.state).toBe("unknown");
    expect(verdict.installed).toBeNull();
    expect(verdict.folder).toBeNull();
    expect(verdict.record.reason).toBe("unparsable");
    rmRecord(cache);
    expect(installedVerdict({ root: own, running: "2.3.1", cwd: null }).state).toBe("unknown");
  });

  test("unknown with a usable record that holds no entry for the code", () => {
    const cache = makeCache();
    const own = install(cache.pluginFolder, "2.3.1");
    cache.record({ "another@marketplace": [] });
    expect(installedVerdict({ root: own, running: "2.3.1", cwd: null }).state).toBe("unknown");
  });

  test("outdated with no usable record when the own folder is gone and a version folder exists", () => {
    const cache = makeCache();
    const own = install(cache.pluginFolder, "2.3.1");
    const newer = install(cache.pluginFolder, "2.3.2");
    install(cache.pluginFolder, "2.3.10");
    writeFileSync(cache.recordPath, '{"plugins":');
    rmSync(own, { recursive: true, force: true });
    const verdict = installedVerdict({ root: own, running: "2.3.1", cwd: null });
    expect(verdict.state).toBe("outdated");
    expect(verdict.installed).toBe("2.3.10");
    expect(verdict.folder).toBe(real(join(cache.pluginFolder, "2.3.10")));
    expect(existsSync(newer)).toBe(true);
  });

  test("unknown when the own folder is gone and no version folder exists", () => {
    const cache = makeCache();
    const own = install(cache.pluginFolder, "2.3.1");
    install(cache.pluginFolder, "2.3.0.tmp~16f3fc1c", "2.3.0");
    rmSync(own, { recursive: true, force: true });
    expect(installedVerdict({ root: own, running: "2.3.1", cwd: null }).state).toBe("unknown");
  });

  test("outdated for a usable record without an applying entry when the own folder is gone", () => {
    const cache = makeCache();
    const own = install(cache.pluginFolder, "2.3.1");
    const newer = install(cache.pluginFolder, "2.3.2");
    const project = join(cache.home, "project");
    mkdirSync(project, { recursive: true });
    cache.record([projectEntry(newer, project, "2.3.2")]);
    rmSync(own, { recursive: true, force: true });
    const outside = installedVerdict({
      root: own,
      running: "2.3.1",
      cwd: join(cache.home, "other"),
    });
    expect(outside.state).toBe("outdated");
    expect(outside.installed).toBe("2.3.2");
    expect(installedVerdict({ root: own, running: "2.3.1", cwd: project }).state).toBe("outdated");
  });

  test("unknown for a root of another shape under a plugin cache", () => {
    const cache = makeCache();
    const own = install(cache.pluginFolder, "2.3.1");
    cache.record([userEntry(own, "2.3.1")]);
    for (const root of [
      join(own, "scripts"),
      cache.pluginFolder,
      join(cache.pluginFolder, "2.3.1", "..", "2.3.1", "scripts"),
    ]) {
      const verdict = installedVerdict({ root, running: "2.3.1", cwd: null });
      expect(verdict.state).toBe("unknown");
      expect(verdict.layout).toBe("cache-other-shape");
    }
  });

  test("an entry outside the cache is no verdict of outdated", () => {
    const cache = makeCache();
    const own = install(cache.pluginFolder, "2.3.1");
    const elsewhere = install(join(cache.home, "elsewhere"), "2.3.2");
    cache.record([userEntry(elsewhere, "2.3.2")]);
    expect(installedVerdict({ root: own, running: "2.3.1", cwd: null }).state).toBe("unknown");
  });

  // A project entry left for the home folder by an old install sits above
  // every working folder. The host started this server from the user
  // entry, which still names its folder, so a restart starts the same
  // code: an `outdated` verdict here refused every write for good.
  test("current when the user entry names the own folder beside an older project entry of an ancestor", () => {
    const cache = makeCache();
    const own = install(cache.pluginFolder, "2.3.1");
    const old = install(cache.pluginFolder, "2.0.3");
    const work = join(cache.home, "projects", "a");
    mkdirSync(work, { recursive: true });
    cache.record([userEntry(own, "2.3.1"), projectEntry(old, cache.home, "2.0.3")]);
    for (const cwd of [work, cache.home]) {
      const verdict = installedVerdict({ root: own, running: "2.3.1", cwd });
      expect(verdict.state).toBe("current");
      expect(verdict.installed).toBe("2.3.1");
    }
  });

  test("a project entry of a higher version still outdates the server the user entry names", () => {
    const cache = makeCache();
    const own = install(cache.pluginFolder, "2.3.1");
    const newer = install(cache.pluginFolder, "2.3.2");
    const project = join(cache.home, "projects", "b");
    mkdirSync(project, { recursive: true });
    cache.record([userEntry(own, "2.3.1"), projectEntry(newer, project, "2.3.2")]);
    const verdict = installedVerdict({ root: own, running: "2.3.1", cwd: project });
    expect(verdict.state).toBe("outdated");
    expect(verdict.installed).toBe("2.3.2");
    expect(installedVerdict({ root: newer, running: "2.3.2", cwd: project }).state).toBe("current");
  });

  test("outdated when neither the user entry nor the applying entry names the own folder, naming the nearest project entry as before", () => {
    const cache = makeCache();
    const own = install(cache.pluginFolder, "2.3.1");
    const old = install(cache.pluginFolder, "2.0.3");
    const newer = install(cache.pluginFolder, "2.4.0");
    const work = join(cache.home, "projects", "a");
    mkdirSync(work, { recursive: true });
    cache.record([userEntry(newer, "2.4.0"), projectEntry(old, cache.home, "2.0.3")]);
    const verdict = installedVerdict({ root: own, running: "2.3.1", cwd: work });
    expect(verdict.state).toBe("outdated");
    expect(verdict.installed).toBe("2.0.3");
    expect(verdict.folder).toBe(real(old));
  });

  test("a project entry of another folder never makes the code it names current elsewhere", () => {
    const cache = makeCache();
    const own = install(cache.pluginFolder, "2.3.1");
    const newer = install(cache.pluginFolder, "2.3.2");
    const elsewhere = join(cache.home, "projects", "b");
    const work = join(cache.home, "projects", "a");
    mkdirSync(elsewhere, { recursive: true });
    mkdirSync(work, { recursive: true });
    cache.record([userEntry(newer, "2.3.2"), projectEntry(own, elsewhere, "2.3.1")]);
    expect(installedVerdict({ root: own, running: "2.3.1", cwd: work }).state).toBe("outdated");
  });

  test("the lower of two user entries a reinstall left stays outdated", () => {
    const cache = makeCache();
    const own = install(cache.pluginFolder, "2.3.1");
    const newer = install(cache.pluginFolder, "2.3.2");
    const work = join(cache.home, "projects", "a");
    mkdirSync(work, { recursive: true });
    cache.record([userEntry(newer, "2.3.2"), userEntry(own, "2.3.1")]);
    const verdict = installedVerdict({ root: own, running: "2.3.1", cwd: work });
    expect(verdict.state).toBe("outdated");
    expect(verdict.installed).toBe("2.3.2");
  });
});

function rmRecord(cache: PluginCache): void {
  rmSync(cache.recordPath, { force: true });
}

describe("installedVerdict for a checkout or a registry package", () => {
  function checkout(version: string | null): string {
    const dir = join(mk("installed-version-checkout-"), "checkout");
    mkdirSync(dir, { recursive: true });
    if (version !== null)
      writeFileSync(join(dir, "package.json"), JSON.stringify({ name: PACKAGE, version }));
    return dir;
  }

  test("current when the manifest equals the running version", () => {
    const root = checkout("2.3.1");
    const verdict = installedVerdict({ root, running: "2.3.1", cwd: null });
    expect(verdict.state).toBe("current");
    expect(verdict.layout).toBe("other");
  });

  test("outdated, carrying the version on disk and the root, after an update in place", () => {
    const root = checkout("2.3.2");
    const verdict = installedVerdict({ root, running: "2.3.1", cwd: null });
    expect(verdict.state).toBe("outdated");
    expect(verdict.installed).toBe("2.3.2");
    expect(verdict.folder).toBe(root);
  });

  test("unknown while the manifest cannot be read", () => {
    expect(installedVerdict({ root: checkout(null), running: "2.3.1", cwd: null }).state).toBe(
      "unknown",
    );
    const root = checkout("dev");
    expect(installedVerdict({ root, running: "2.3.1", cwd: null }).state).toBe("unknown");
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({ name: "another-package", version: "2.3.1" }),
    );
    expect(installedVerdict({ root, running: "2.3.1", cwd: null }).state).toBe("unknown");
  });

  // Review of group 5, the sweep of findings 1 and 9: a hook asks this
  // verdict, so the manifest is read only as a regular file under a cap. A
  // FIFO blocks any read of it until a writer comes, and none comes, so the
  // verdict answering at all, in a process of its own killed after a bound,
  // proves it never read it.
  test.skipIf(process.platform === "win32" || Bun.which("mkfifo") === null)(
    "a manifest that is a FIFO is not read: unknown, in time",
    async () => {
      const root = checkout(null);
      expect(spawnSync("mkfifo", [join(root, "package.json")]).status).toBe(0);
      const module = join(import.meta.dir, "..", "..", "..", "src", "core", "install");
      const proc = Bun.spawn(
        [
          process.execPath,
          "-e",
          `const { installedVerdict } = await import(${JSON.stringify(join(module, "installed-version.ts"))});` +
            `process.stdout.write(installedVerdict({ root: ${JSON.stringify(root)}, running: "2.3.1", cwd: null }).state);`,
        ],
        { stdout: "pipe", stderr: "ignore", env: { ...process.env } },
      );
      let killed = false;
      const timer = setTimeout(() => {
        killed = true;
        proc.kill("SIGKILL");
      }, 10_000);
      const stdout = await new Response(proc.stdout).text();
      await proc.exited;
      clearTimeout(timer);
      expect(killed).toBe(false);
      expect(stdout).toBe("unknown");
    },
    15_000,
  );

  test("a manifest over 1 MiB is not read: unknown", () => {
    const root = checkout(null);
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({ name: PACKAGE, version: "2.3.2" }) + " ".repeat(1024 * 1024),
    );
    expect(installedVerdict({ root, running: "2.3.1", cwd: null }).state).toBe("unknown");
  });
});
