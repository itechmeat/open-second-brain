/**
 * The Windows stand-in for the secrets keyfile's 0600 / 0700 modes.
 *
 * The argv and principal are pure and pinned on every host; the ACL a
 * real `icacls` leaves behind is asserted on Windows only, by reading it
 * back with `icacls` itself.
 */

import { afterEach, beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

import {
  accountHome,
  currentWindowsIdentity,
  ownerOnlyAclArgv,
  parseProfileFolder,
  parseWhoamiUser,
  restrictToOwner,
  system32Tool,
} from "../../../../src/core/runtime/owner-acl.ts";
import { loadOrCreateKey } from "../../../../src/core/brain/secrets/crypto.ts";
import { wrapKeyfile } from "../../../../src/core/brain/secrets/envelope.ts";
import {
  custodyTargets,
  listSecrets,
  secretsDir,
  setSecret,
} from "../../../../src/core/brain/secrets/store.ts";
import { fakeCredential } from "../../../helpers/fake-credentials.ts";
import { IS_WINDOWS } from "../../../helpers/platform.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../../helpers/cli-timeout.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const SID = "S-1-5-21-1111111111-2222222222-3333333333-1001";

describe("ownerOnlyAclArgv", () => {
  test("a file: inheritance removed, one full-control grant, by SID", () => {
    expect(ownerOnlyAclArgv("C:\\v\\keyfile", SID, "file")).toEqual([
      "C:\\v\\keyfile",
      "/inheritance:r",
      "/grant:r",
      `*${SID}:F`,
    ]);
  });

  test("a directory: the grant is inheritable by what is created in it", () => {
    expect(ownerOnlyAclArgv("C:\\v\\secrets", SID, "directory")).toEqual([
      "C:\\v\\secrets",
      "/inheritance:r",
      "/grant:r",
      `*${SID}:(OI)(CI)F`,
    ]);
  });
});

describe("accountHome", () => {
  test("no variable of a process changes it", () => {
    const file = join(import.meta.dir, "../../../../src/core/runtime/owner-acl.ts");
    const code = `console.log((await import(${JSON.stringify(file)})).accountHome())`;
    const home = mkdtempSync(join(tmpdir(), "o2b-account-home-"));
    try {
      const child = Bun.spawnSync([process.execPath, "-e", code], {
        env: { ...process.env, HOME: home, USERPROFILE: home },
      });
      expect(child.stdout.toString().trim()).toBe(accountHome());
    } finally {
      rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  test("on Windows it is the recorded profile folder, else the home the environment names", () => {
    expect(accountHome("win32", () => "C:\\Users\\ada")).toBe("C:\\Users\\ada");
    expect(accountHome("win32", () => null)).toBe(homedir());
  });

  test("the folder is read from what the registry tool prints", () => {
    const printed = (value: string): string =>
      `\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\x\\ProfileList\\${SID}\r\n` +
      `    ProfileImagePath    REG_EXPAND_SZ    ${value}\r\n\r\n`;
    expect(parseProfileFolder(printed("C:\\Users\\ada"))).toBe("C:\\Users\\ada");
    expect(parseProfileFolder(printed("D:\\People\\Ada Smith"))).toBe("D:\\People\\Ada Smith");
    // Not certain in the code page of a console, or not a folder as it stands.
    for (const value of ["C:\\Users\\ren\uFFFD", "C:\\Users\\ren?", "%systemroot%\\x", "ada"]) {
      expect(parseProfileFolder(printed(value)), value).toBeNull();
    }
    expect(parseProfileFolder("ERROR: The system was unable to find the key.")).toBeNull();
  });
});

describe("parseWhoamiUser", () => {
  test("reads the account name and SID from whoami's CSV line", () => {
    expect(parseWhoamiUser(`"host\\me","${SID}"\r\n`)).toEqual({ name: "host\\me", sid: SID });
    expect(parseWhoamiUser(`"azuread\\first last","S-1-12-1-1-2-3-4"\r\n`)).toEqual({
      name: "azuread\\first last",
      sid: "S-1-12-1-1-2-3-4",
    });
  });

  test("anything else is no identity, not a guess", () => {
    expect(parseWhoamiUser("")).toBeNull();
    expect(parseWhoamiUser("ERROR: Access is denied.\r\n")).toBeNull();
    expect(parseWhoamiUser(`"host\\me","not-a-sid"`)).toBeNull();
  });
});

describe("system32Tool", () => {
  test("an absolute System32 path, never a bare name cmd would look up in the cwd", () => {
    expect(system32Tool("icacls.exe", { SystemRoot: "D:\\Win" })).toBe(
      "D:\\Win\\System32\\icacls.exe",
    );
    expect(system32Tool("icacls.exe", { windir: "E:\\W" })).toBe("E:\\W\\System32\\icacls.exe");
    expect(system32Tool("icacls.exe", { SystemRoot: "" })).toBe(
      "C:\\Windows\\System32\\icacls.exe",
    );
  });
});

describe("restrictToOwner off Windows", () => {
  test("is a no-op that reports success: the POSIX mode already did it", () => {
    expect(restrictToOwner("/nonexistent/keyfile", "file", "linux")).toBe(true);
  });
});

/**
 * The ACEs `icacls <path>` lists. The first line carries the path before
 * its first entry; the list ends at the first blank line, ahead of the
 * localised "Successfully processed" summary.
 */
function aclEntries(path: string): ReadonlyArray<string> {
  const proc = spawnSync(system32Tool("icacls.exe"), [path], {
    encoding: "utf8",
    windowsHide: true,
  });
  expect(proc.status).toBe(0);
  const entries: string[] = [];
  for (const [i, line] of proc.stdout.split(/\r?\n/).entries()) {
    if (line.trim() === "") break;
    entries.push((i === 0 ? line.slice(path.length) : line).trim());
  }
  return entries;
}

/** Account names compare case-insensitively on Windows. */
function lower(xs: ReadonlyArray<string>): ReadonlyArray<string> {
  return xs.map((x) => x.toLowerCase());
}

/**
 * The machine's own administrative principals. `restrictToOwner` resets
 * the ACL before restricting it, but on GitHub's Windows runners, where
 * the suite runs as an elevated administrator, SYSTEM and Administrators
 * entries have been seen on the key directory. Both can read the key
 * whatever its ACL says (the threat model in `crypto.ts` already counts
 * them), so the assertions below allow them and nobody else.
 */
const MACHINE_ADMINS: ReadonlySet<string> = new Set([
  "nt authority\\system",
  "builtin\\administrators",
]);

/** The entries left once the machine's administrative principals are set aside. */
function withoutMachineAdmins(entries: ReadonlyArray<string>): ReadonlyArray<string> {
  return lower(entries).filter((e) => !MACHINE_ADMINS.has(e.slice(0, e.indexOf(":"))));
}

/**
 * What `set` asks `icacls` to restrict before it stores material. Pinned
 * on every host because the Windows-only suite below is the only other
 * place the first-`set` path runs: a store that does not exist yet is not
 * a target (an `icacls /reset` on a missing file exits non-zero, which
 * made the first `secret set` in every fresh vault refuse), and one that
 * does exist is.
 */
describe("the custody targets set restricts", () => {
  let vault: string;

  beforeEach(() => {
    vault = mkdtempSync(join(tmpdir(), "o2b-secrets-targets-"));
    mkdirSync(join(vault, "Brain"), { recursive: true });
  });

  afterEach(() => {
    rmSync(vault, { recursive: true, force: true });
  });

  test("a fresh vault: the directory and the keyfile, never the store not yet written", () => {
    const dir = secretsDir(vault, restrictToOwner);
    loadOrCreateKey(join(dir, "keyfile"), restrictToOwner);
    expect(custodyTargets(vault, restrictToOwner)).toEqual([
      [dir, "directory"],
      [join(dir, "keyfile"), "file"],
    ]);
  });

  test("an existing store is a target too", () => {
    setSecret(vault, { name: "k", value: "v", agent: "tester", now: new Date(0) }, restrictToOwner);
    expect(custodyTargets(vault, restrictToOwner).map(([p]) => p)).toContain(
      join(secretsDir(vault, restrictToOwner), "secrets.json"),
    );
  });
});

describe.skipIf(!IS_WINDOWS)("the secrets keyfile ACL on Windows", () => {
  let vault: string;

  beforeEach(() => {
    vault = mkdtempSync(join(tmpdir(), "o2b-secrets-acl-"));
    mkdirSync(join(vault, "Brain"), { recursive: true });
  });

  afterEach(() => {
    rmSync(vault, { recursive: true, force: true });
  });

  test("the keyfile, its directory and the store grant the current user alone", () => {
    setSecret(
      vault,
      {
        name: "embed-key",
        value: "sk-super-secret-value",
        agent: "tester",
        now: new Date("2026-06-05T10:00:00Z"),
      },
      restrictToOwner,
    );
    const identity = currentWindowsIdentity();
    expect(identity).not.toBeNull();
    const principal = identity!.name.toLowerCase();
    const dir = secretsDir(vault, restrictToOwner);

    // Explicit, not inherited: no `(I)` and, beyond the machine's own
    // administrators, nothing but the one grant.
    const keyfile = aclEntries(join(dir, "keyfile"));
    const directory = aclEntries(dir);
    expect(lower([...keyfile, ...directory]).filter((e) => e.includes("(i)"))).toEqual([]);
    expect(withoutMachineAdmins(keyfile)).toEqual([`${principal}:(f)`]);
    expect(withoutMachineAdmins(directory)).toEqual([`${principal}:(oi)(ci)(f)`]);
    // The store is not touched directly; it inherits the directory's entries.
    const store = aclEntries(join(dir, "secrets.json"));
    expect(lower(store).filter((e) => !e.includes("(i)"))).toEqual([]);
    expect(withoutMachineAdmins(store)).toEqual([`${principal}:(i)(f)`]);
  });

  test("a secrets directory that arrived with a copied vault is restricted on load", () => {
    // Made by hand, the way a restore or a copy leaves it: an ACL of its
    // own that also lets Everyone (S-1-1-0) read the key and the store.
    // (Granted explicitly: on an elevated runner a new file inherits
    // nothing, so "inherited entries" is not a portable fixture.)
    const dir = secretsDir(vault, restrictToOwner);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "keyfile"), Buffer.alloc(32, 7));
    writeFileSync(join(dir, "secrets.json"), JSON.stringify({ version: 1, secrets: {} }));
    const icacls = system32Tool("icacls.exe");
    for (const [p, rights] of [
      [dir, "(OI)(CI)R"],
      [join(dir, "keyfile"), "R"],
      [join(dir, "secrets.json"), "R"],
    ] as const) {
      expect(spawnSync(icacls, [p, "/grant", `*S-1-1-0:${rights}`]).status).toBe(0);
    }
    const principal = currentWindowsIdentity()!.name.toLowerCase();
    const others = (p: string) =>
      withoutMachineAdmins(aclEntries(p)).filter((e) => !e.startsWith(`${principal}:`));
    expect(others(join(dir, "keyfile")).length).toBeGreaterThan(0);

    loadOrCreateKey(join(dir, "keyfile"), restrictToOwner);
    setSecret(
      vault,
      {
        name: "later",
        value: "v",
        agent: "tester",
        now: new Date("2026-06-05T10:00:00Z"),
      },
      restrictToOwner,
    );

    expect(withoutMachineAdmins(aclEntries(join(dir, "keyfile")))).toEqual([`${principal}:(f)`]);
    expect(withoutMachineAdmins(aclEntries(dir))).toEqual([`${principal}:(oi)(ci)(f)`]);
    expect(others(join(dir, "secrets.json"))).toEqual([]);
  });

  test("the wrapped keyfile grants the current user alone after the envelope replaces it", () => {
    const dir = secretsDir(vault, restrictToOwner);
    const keyPath = join(dir, "keyfile");
    const dek = loadOrCreateKey(keyPath, restrictToOwner);
    wrapKeyfile(keyPath, fakeCredential("acl-wrap", "-phrase-", "42"), dek, restrictToOwner);
    const identity = currentWindowsIdentity();
    expect(identity).not.toBeNull();
    const principal = identity!.name.toLowerCase();
    const entries = aclEntries(keyPath);
    expect(lower(entries).filter((e) => e.includes("(i)"))).toEqual([]);
    expect(withoutMachineAdmins(entries)).toEqual([`${principal}:(f)`]);
  });

  test("a failed icacls warns and leaves the caller running", () => {
    const writes: string[] = [];
    const spy = spyOn(process.stderr, "write").mockImplementation((chunk) => {
      writes.push(String(chunk));
      return true;
    });
    try {
      expect(restrictToOwner(join(vault, "missing", "keyfile"), "file")).toBe(false);
    } finally {
      spy.mockRestore();
    }
    expect(writes.join("")).toContain("warning: could not restrict secrets file");
  });
});

/**
 * The POSIX mirror of the Windows ACL re-application, plus the
 * sync-exclusion marker (t_sec_secrets_atrest): the keyfile that came in
 * with a copied or restored vault gets its owner-only modes re-applied
 * on load, and the secrets directory carries the `.gitignore` that keeps
 * it out of a vault commit and off a sync peer.
 */
describe.skipIf(IS_WINDOWS)("keyfile modes and the sync-exclusion marker on POSIX", () => {
  let vault: string;

  beforeEach(() => {
    vault = mkdtempSync(join(tmpdir(), "o2b-secrets-posix-"));
    mkdirSync(join(vault, "Brain"), { recursive: true });
  });

  afterEach(() => {
    rmSync(vault, { recursive: true, force: true });
  });

  test("a keyfile restored with loose modes is tightened on the next load", () => {
    const keyPath = join(secretsDir(vault, restrictToOwner), "keyfile");
    loadOrCreateKey(keyPath, restrictToOwner);
    // The copy/restore drift: whatever wrote the vault here wrote looser
    // bits than creation did, and nothing else ever re-applies them.
    chmodSync(keyPath, 0o644);
    chmodSync(secretsDir(vault, restrictToOwner), 0o755);

    loadOrCreateKey(keyPath, restrictToOwner);

    expect(statSync(keyPath).mode & 0o777).toBe(0o600);
    expect(statSync(secretsDir(vault, restrictToOwner)).mode & 0o777).toBe(0o700);
  });

  test("a ciphertext store restored with a loose mode is tightened on the next load", () => {
    setSecret(vault, { name: "k", value: "v", agent: "tester", now: new Date(0) }, restrictToOwner);
    const store = join(secretsDir(vault, restrictToOwner), "secrets.json");
    chmodSync(store, 0o644);

    listSecrets(vault, restrictToOwner);

    expect(statSync(store).mode & 0o777).toBe(0o600);
  });

  test("the secrets directory carries the sync-exclusion marker", () => {
    loadOrCreateKey(join(secretsDir(vault, restrictToOwner), "keyfile"), restrictToOwner);
    const marker = join(secretsDir(vault, restrictToOwner), ".gitignore");
    expect(existsSync(marker)).toBe(true);
    expect(readFileSync(marker, "utf8")).toBe("*\n!.gitignore\n");
    // Idempotent: a second use does not churn the marker (same bytes, so
    // this asserts the content is stable rather than the write count).
    loadOrCreateKey(join(secretsDir(vault, restrictToOwner), "keyfile"), restrictToOwner);
    expect(readFileSync(marker, "utf8")).toBe("*\n!.gitignore\n");
  });

  test("the wrapped keyfile keeps owner-only modes after the envelope replaces it", () => {
    const keyPath = join(secretsDir(vault, restrictToOwner), "keyfile");
    const dek = loadOrCreateKey(keyPath, restrictToOwner);
    wrapKeyfile(keyPath, fakeCredential("acl-wrap", "-phrase-", "42"), dek, restrictToOwner);
    expect(statSync(keyPath).mode & 0o777).toBe(0o600);
    expect(statSync(secretsDir(vault, restrictToOwner)).mode & 0o777).toBe(0o700);
  });
});
