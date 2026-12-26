/**
 * How the host restricts a path and places the token map. The Windows tools
 * are stand-ins here, so the order of the calls is held on every platform:
 * a path is restricted before anything widens it, and the token map is
 * restricted before it has its name.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, join } from "node:path";

import type { OwnerProtection } from "../../../src/core/paths/index.ts";
import { createOwnerOnly } from "../../../src/core/runtime/device-config.ts";
import {
  listsOneEntry,
  restrictToOwner,
  system32Tool,
} from "../../../src/core/runtime/owner-acl.ts";
import { LockBusyError } from "../../../src/core/store-engine/index.ts";
import { withLocalLock } from "../../../src/core/store/local-lock.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "o2b-owner-restriction-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe.skipIf(IS_WINDOWS)("the calls that restrict a path on Windows", () => {
  const SID = "S-1-5-21-1-2-3-1001";
  const saved = { path: process.env["PATH"], root: process.env["SystemRoot"] };
  let log: string;

  /** The System32 tools as scripts, found by their whole Windows name on the search path. */
  function tools(entries: ReadonlyArray<string>): void {
    log = join(dir, "calls");
    process.env["SystemRoot"] = "R";
    process.env["PATH"] = `${dir}${delimiter}${saved.path}`;
    const script = (name: string, lines: ReadonlyArray<string>): void => {
      const file = join(dir, system32Tool(name));
      writeFileSync(file, `${["#!/bin/sh", ...lines].join("\n")}\n`);
      chmodSync(file, 0o755);
    };
    writeFileSync(join(dir, "who"), `"host\\me","${SID}"\n`);
    writeFileSync(join(dir, "listing"), [...entries, "", "done", ""].join("\n"));
    script("whoami.exe", [`cat '${join(dir, "who")}'`]);
    script("icacls.exe", [
      "shift",
      `echo "\${1:-list}" >> '${log}'`,
      `[ $# -gt 0 ] || cat '${join(dir, "listing")}'`,
    ]);
  }
  const calls = (): string[] => readFileSync(log, "utf8").trim().split("\n");

  afterEach(() => {
    process.env["PATH"] = saved.path;
    if (saved.root === undefined) delete process.env["SystemRoot"];
    else process.env["SystemRoot"] = saved.root;
  });

  test("a path with no other entry is never reset to what it inherits", () => {
    tools(["x host\\me:(F)"]);
    expect(restrictToOwner(join(dir, "one"), "file", "win32")).toBe(true);
    expect(calls()).toEqual(["/inheritance:r", "list"]);
  });

  test("another account's own entry is removed, after the inherited ones", () => {
    tools(["x host\\me:(F)", "  Everyone:(R)"]);
    expect(restrictToOwner(join(dir, "two"), "file", "win32")).toBe(true);
    expect(calls()).toEqual(["/inheritance:r", "list", "/reset", "/inheritance:r"]);
  });

  test("a reset that fails is reported with what the second restriction achieved", () => {
    tools(["x host\\me:(F)", "  Everyone:(R)"]);
    const file = join(dir, system32Tool("icacls.exe"));
    writeFileSync(file, `${readFileSync(file, "utf8")}[ "$1" != /reset ]\n`);
    const spy = spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      expect(restrictToOwner(join(dir, "four"), "file", "win32")).toBe(false);
      const warning = spy.mock.calls.map(([text]) => String(text)).join("");
      expect(warning).toContain("may still have them");
      expect(warning).not.toContain("inherited ACL");
    } finally {
      spy.mockRestore();
    }
    expect(calls()).toEqual(["/inheritance:r", "list", "/reset", "/inheritance:r"]);
  });

  test("a path whose entries cannot be listed is reported and never reset", () => {
    tools([]);
    rmSync(join(dir, "listing"));
    const spy = spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      expect(restrictToOwner(join(dir, "three"), "file", "win32")).toBe(false);
      const warning = spy.mock.calls.map(([text]) => String(text)).join("");
      expect(warning).toContain("could not be checked");
      expect(warning).not.toContain("inherited ACL");
    } finally {
      spy.mockRestore();
    }
    expect(calls()).toEqual(["/inheritance:r", "list"]);
  });
});

test("one listed entry, whatever the line ends are", () => {
  expect(listsOneEntry("C:\\k host\\me:(F)\r\n\r\nSuccessfully processed 1 files\r\n")).toBe(true);
  expect(listsOneEntry("C:\\k host\\me:(F)\r\n     Everyone:(R)\r\n\r\nDone\r\n")).toBe(false);
  expect(listsOneEntry("")).toBe(false);
});

describe("the token map of this device", () => {
  let source: string;
  let target: string;
  beforeEach(() => {
    source = join(dir, "vault-map.json");
    writeFileSync(source, '{"tokens":{}}');
    mkdirSync(join(dir, "config"));
    target = join(dir, "config", "tokens.json");
  });
  const protection = (restrict: (path: string, kind: string) => boolean): OwnerProtection =>
    Object.assign(restrict, { warn: () => {} }) as unknown as OwnerProtection;

  test("is restricted before it has its name, in a folder restricted while empty", () => {
    const seen: string[] = [];
    const made = createOwnerOnly(
      source,
      target,
      protection((path, kind) => {
        const held = kind === "directory" ? readdirSync(path).length : statSync(path).size;
        seen.push(`${kind} ${held > 0} ${existsSync(target)}`);
        return true;
      }),
    );
    expect(made).toBe(true);
    expect(seen).toEqual(["directory false false", "file true false"]);
    expect(readFileSync(target, "utf8")).toBe('{"tokens":{}}');
    if (!IS_WINDOWS) expect(statSync(target).mode & 0o777).toBe(0o600);
    expect(readdirSync(join(dir, "config"))).toEqual([basename(target)]);
  });

  for (const refused of ["directory", "file"]) {
    test(`is not placed when its ${refused} cannot be restricted`, () => {
      const protect = protection((_path, kind) => kind !== refused);
      expect(() => createOwnerOnly(source, target, protect)).toThrow(/could not be restricted/);
      expect(readdirSync(join(dir, "config"))).toEqual([]);
    });
  }

  test("on a drive without hard links it is placed while no writer can make another", () => {
    const real = fs.renameSync;
    let writer: unknown = null;
    const link = spyOn(fs, "linkSync").mockImplementation(() => {
      throw Object.assign(new Error("not supported"), { code: "EPERM" });
    });
    const rename = spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (String(to) === target) {
        try {
          withLocalLock(target, () => null, 0);
        } catch (error) {
          writer = error;
        }
      }
      real(from, to);
    });
    try {
      const allowed = protection(() => true);
      expect(createOwnerOnly(source, target, allowed)).toBe(true);
    } finally {
      link.mockRestore();
      rename.mockRestore();
    }
    expect(writer).toBeInstanceOf(LockBusyError);
    expect(readFileSync(target, "utf8")).toBe('{"tokens":{}}');
  });

  test("a map already there stays", () => {
    writeFileSync(target, "mine");
    expect(
      createOwnerOnly(
        source,
        target,
        protection(() => true),
      ),
    ).toBe(false);
    expect(readFileSync(target, "utf8")).toBe("mine");
  });
});
