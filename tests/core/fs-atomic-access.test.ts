/**
 * The access of a file an atomic write replaces: its mode and its group
 * stay, the temporary file is private until the content is whole, and a
 * write that follows links ends in the file they name.
 */

import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  chmodSync,
  chownSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  FileDriftError,
  HOST_FILE_WRITE,
  atomicWriteFileSync,
  atomicWriteText,
} from "../../src/core/fs-atomic.ts";
import { CHMOD_CANNOT_DENY, IS_WINDOWS } from "../helpers/platform.ts";

let tmp: string;

beforeEach(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), "o2b-fs-access-")));
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

/** A group other than this process's own that a file can really be given; membership alone does not say so. */
function assignableGroup(): number | undefined {
  const own = process.getgid?.();
  const dir = mkdtempSync(join(tmpdir(), "o2b-fs-group-"));
  try {
    return process.getgroups?.().find((gid) => {
      if (gid === own) return false;
      const probe = join(dir, "probe");
      writeFileSync(probe, "");
      try {
        chownSync(probe, process.getuid!(), gid);
        return statSync(probe).gid === gid;
      } catch {
        return false;
      }
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const modeOf = (path: string) => statSync(path).mode & 0o777;

describe.skipIf(IS_WINDOWS)("the mode of a file that is replaced", () => {
  for (const mode of [0o600, 0o640, 0o644, 0o664, 0o755]) {
    test(`stays 0${mode.toString(8)}`, () => {
      const target = join(tmp, "f");
      writeFileSync(target, "before");
      chmodSync(target, mode);
      atomicWriteFileSync(target, "after");
      expect(readFileSync(target, "utf8")).toBe("after");
      expect(modeOf(target)).toBe(mode);
    });
  }

  test.skipIf(CHMOD_CANNOT_DENY)(
    "opens to the owner alone when the file was closed to them",
    () => {
      const target = join(tmp, "f");
      writeFileSync(target, "before");
      chmodSync(target, 0o000);
      atomicWriteFileSync(target, "after");
      expect(modeOf(target)).toBe(0o600);
      expect(readFileSync(target, "utf8")).toBe("after");
    },
  );

  test("a caller that names a mode still decides", () => {
    const target = join(tmp, "f");
    writeFileSync(target, "before");
    chmodSync(target, 0o644);
    atomicWriteFileSync(target, "after", { mode: 0o600 });
    expect(modeOf(target)).toBe(0o600);
  });

  const other = assignableGroup();
  test.skipIf(other === undefined)("its group stays with the group's rights", () => {
    const target = join(tmp, "f");
    writeFileSync(target, "before");
    chownSync(target, process.getuid!(), other!);
    chmodSync(target, 0o640);
    atomicWriteFileSync(target, "after");
    expect(statSync(target).gid).toBe(other!);
    expect(modeOf(target)).toBe(0o640);
  });

  // A file whose group this process cannot give: the old group's members
  // are "others" of the new file, so others get no right that group lacked.
  for (const [mode, kept] of [
    [0o604, 0o600],
    [0o644, 0o604],
    [0o660, 0o600],
    [0o755, 0o705],
  ] as const) {
    test(`0${mode.toString(8)} becomes 0${kept.toString(8)} when the group is lost`, () => {
      const target = join(tmp, "f");
      writeFileSync(target, "before");
      chmodSync(target, mode);
      const stat = fs.statSync;
      const stats = spyOn(fs, "statSync").mockImplementation(((path: string, options) => {
        const found = stat(path, options as never) as fs.Stats;
        if (path === target) found.gid += 1;
        return found;
      }) as typeof fs.statSync);
      const refused = spyOn(fs, "fchownSync").mockImplementation(() => {
        throw Object.assign(new Error("not permitted"), { code: "EPERM" });
      });
      try {
        atomicWriteFileSync(target, "after");
      } finally {
        stats.mockRestore();
        refused.mockRestore();
      }
      expect(modeOf(target)).toBe(kept);
    });
  }
});

// Creating a symbolic link needs a privilege on Windows that a test run may lack.
describe.skipIf(IS_WINDOWS)("a write that follows links", () => {
  test("goes through a chain of relative links, wherever it ends", () => {
    mkdirSync(join(tmp, "home"));
    mkdirSync(join(tmp, "away"));
    writeFileSync(join(tmp, "away", "real"), "before");
    symlinkSync("../away/real", join(tmp, "home", "second"));
    symlinkSync("second", join(tmp, "home", "first"));
    atomicWriteFileSync(join(tmp, "home", "first"), "after", {
      ...HOST_FILE_WRITE,
      expectBefore: "before",
    });
    expect(readFileSync(join(tmp, "away", "real"), "utf8")).toBe("after");
    expect(lstatSync(join(tmp, "home", "first")).isSymbolicLink()).toBe(true);
    expect(lstatSync(join(tmp, "home", "second")).isSymbolicLink()).toBe(true);
    expect(readdirSync(join(tmp, "away"))).toEqual(["real"]);
  });

  test("counts a relative link from the real folder it lies in", () => {
    mkdirSync(join(tmp, "a", "b"), { recursive: true });
    writeFileSync(join(tmp, "a", "real"), "before");
    symlinkSync("../real", join(tmp, "a", "b", "link"));
    symlinkSync(join(tmp, "a", "b"), join(tmp, "short"));
    atomicWriteFileSync(join(tmp, "short", "link"), "after", HOST_FILE_WRITE);
    expect(readFileSync(join(tmp, "a", "real"), "utf8")).toBe("after");
  });

  test("leaves a linked folder by `..` where the system does", () => {
    // conf -> sub/../real, and sub is a link to away/inner: the file is away/real.
    mkdirSync(join(tmp, "away", "inner"), { recursive: true });
    writeFileSync(join(tmp, "away", "real"), "before");
    symlinkSync(join(tmp, "away", "inner"), join(tmp, "sub"));
    symlinkSync("sub/../real", join(tmp, "conf"));
    atomicWriteFileSync(join(tmp, "conf"), "after", HOST_FILE_WRITE);
    expect(readFileSync(join(tmp, "away", "real"), "utf8")).toBe("after");
    expect(existsSync(join(tmp, "real"))).toBe(false);
  });

  test("refuses a link to something that is no regular file", () => {
    symlinkSync("/dev/null", join(tmp, "link"));
    expect(() => atomicWriteFileSync(join(tmp, "link"), "new", HOST_FILE_WRITE)).toThrow(
      /not a regular file; nothing was written/,
    );
    expect(lstatSync("/dev/null").isCharacterDevice()).toBe(true);
    expect(lstatSync(join(tmp, "link")).isSymbolicLink()).toBe(true);
  });

  test("refuses a link whose target keeps a trailing directory requirement", () => {
    writeFileSync(join(tmp, "real"), "before");
    for (const to of ["real/", "real/."]) {
      const link = join(tmp, "link");
      symlinkSync(to, link);
      expect(() => atomicWriteFileSync(link, "new", HOST_FILE_WRITE)).toThrow(
        /not a regular file; nothing was written/,
      );
      expect(readFileSync(join(tmp, "real"), "utf8")).toBe("before");
      expect(lstatSync(link).isSymbolicLink()).toBe(true);
      rmSync(link);
    }
  });

  test.skipIf(process.platform === "win32")(
    "keeps a backslash inside a POSIX link target as a filename character",
    () => {
      writeFileSync(join(tmp, "name\\"), "before");
      symlinkSync("name\\", join(tmp, "link"));
      atomicWriteFileSync(join(tmp, "link"), "after", HOST_FILE_WRITE);
      expect(readFileSync(join(tmp, "name\\"), "utf8")).toBe("after");
    },
  );

  test("creates the absent file a link names, private", () => {
    symlinkSync(join(tmp, "real"), join(tmp, "link"));
    atomicWriteFileSync(join(tmp, "link"), "new", HOST_FILE_WRITE);
    expect(lstatSync(join(tmp, "link")).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(tmp, "real"), "utf8")).toBe("new");
    expect(modeOf(join(tmp, "real"))).toBe(0o600);
  });

  test("refuses a link into a folder that is not there and invents nothing", () => {
    symlinkSync(join(tmp, "gone", "real"), join(tmp, "link"));
    expect(() => atomicWriteFileSync(join(tmp, "link"), "new", HOST_FILE_WRITE)).toThrow(
      /folder does not exist; nothing was written/,
    );
    expect(existsSync(join(tmp, "gone"))).toBe(false);
    expect(lstatSync(join(tmp, "link")).isSymbolicLink()).toBe(true);
  });

  test("refuses a loop", () => {
    symlinkSync("b", join(tmp, "a"));
    symlinkSync("a", join(tmp, "b"));
    expect(() => atomicWriteFileSync(join(tmp, "a"), "new", HOST_FILE_WRITE)).toThrow(
      /too many symbolic links/,
    );
  });

  test("still refuses a file that changed behind the link", () => {
    writeFileSync(join(tmp, "real"), "someone else's edit");
    symlinkSync("real", join(tmp, "link"));
    expect(() =>
      atomicWriteFileSync(join(tmp, "link"), "new", { ...HOST_FILE_WRITE, expectBefore: "old" }),
    ).toThrow(FileDriftError);
    expect(readFileSync(join(tmp, "real"), "utf8")).toBe("someone else's edit");
  });

  test("is there for validated text too", () => {
    writeFileSync(join(tmp, "real"), "before");
    symlinkSync("real", join(tmp, "link"));
    atomicWriteText(join(tmp, "link"), "after", { followLink: true });
    expect(lstatSync(join(tmp, "link")).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(tmp, "real"), "utf8")).toBe("after");
  });
});
