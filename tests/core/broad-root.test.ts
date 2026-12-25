/**
 * The folders that are never meant as a vault, a source or a project: the
 * closed list by platform, the spellings and links that lead to one, and
 * what tells that a folder is in use already, and what the doctor says of a
 * brain that stands in one.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, posix, win32 } from "node:path";
import * as fc from "fast-check";

import { KEY_FOLDERS } from "../../src/core/fs/index.ts";
import {
  BroadRootError,
  broadRootOf,
  broadRootReason,
  refuseBroadRoot,
  type BroadRootReason,
  type PlatformDirsEnv,
  type RootMachine,
  type RootUse,
} from "../../src/core/paths/index.ts";
import { vaultBindingPath } from "../../src/core/vault-adapter/vault-binding.ts";
import { openInstall } from "../../src/core/install/index.ts";
import { pass } from "../helpers/doctor-runs.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const temp = tempDirs();

const HOMES = { linux: "/home/ana", darwin: "/Users/ana", win32: "C:\\Users\\ana" } as const;
type Platform = keyof typeof HOMES;

type Row = readonly [path: string, reason: BroadRootReason | null];

const TABLE: Readonly<Record<Platform, ReadonlyArray<Row>>> = {
  linux: [
    ["/", "filesystem-root"],
    ["//", "filesystem-root"],
    ["/home/..", "filesystem-root"],
    ...["bin", "boot", "dev", "etc", "home", "lib", "lib64", "proc", "root", "run", "sbin"].map(
      (name): Row => [`/${name}`, "system-folder"],
    ),
    ["/sys", "system-folder"],
    ["/usr/", "system-folder"],
    ["/var", "system-folder"],
    ["/home/ana", "home-folder"],
    ["/home/ana/", "home-folder"],
    ["/home//ana/x/..", "home-folder"],
    ...KEY_FOLDERS.map((name): Row => [`/home/ana/${name}`, "key-folder"]),
    ["/home/ana/.ssh/notes/deep", "key-folder"],
    ["/srv/team/.gnupg", "key-folder"],
    ["/home/ana/notes", null],
    ["/home/ana/notes/.sshd", null],
    ["/home/bob", null],
    ["/home/Ana", null],
    ["/vault", null],
    ["/data", null],
    ["/srv", null],
    ["/srv/notes", null],
    ["/opt", null],
    ["/mnt", null],
    ["/mnt/notes", null],
    ["/tmp", null],
    ["/var/lib/brain", null],
    ["/Users", null],
  ],
  darwin: [
    ["/", "filesystem-root"],
    ["/System", "system-folder"],
    ["/Library", "system-folder"],
    ["/Users", "system-folder"],
    ["/users/", "system-folder"],
    ["/Volumes", "system-folder"],
    ["/Applications", "system-folder"],
    ["/private", "system-folder"],
    ["/private/var", "system-folder"],
    ["/private/etc", "system-folder"],
    ["/var", "system-folder"],
    ["/etc", "system-folder"],
    ["/Users/ana", "home-folder"],
    ["/users/ANA", "home-folder"],
    ["/Users/ana/.SSH", "key-folder"],
    ["/Users/ana/notes", null],
    ["/Users/ana/Library/Mobile Documents/notes", null],
    ["/Volumes/Disk", null],
    ["/private/tmp", null],
    ["/private/tmp/brain", null],
    ["/private/var/folders/ab/cd/T/brain", null],
    ["/vault", null],
  ],
  win32: [
    ["C:\\", "filesystem-root"],
    ["d:/", "filesystem-root"],
    ["\\\\server\\share", "filesystem-root"],
    ["\\\\server\\share\\", "filesystem-root"],
    ["\\\\?\\C:\\", "filesystem-root"],
    ["\\\\?\\UNC\\server\\share", "filesystem-root"],
    ["C:\\Windows", "system-folder"],
    ["c:\\WINDOWS\\", "system-folder"],
    ["C:\\Program Files", "system-folder"],
    ["C:\\Program Files (x86)", "system-folder"],
    ["C:\\Users", "system-folder"],
    ["C:\\Users\\ana", "home-folder"],
    ["c:/users/ANA/", "home-folder"],
    ["\\\\?\\C:\\Users\\ana", "home-folder"],
    ["C:\\Users\\ana\\.aws", "key-folder"],
    ["C:\\Users\\ana\\.AWS\\notes", "key-folder"],
    ["C:\\Users\\ana\\notes", null],
    ["D:\\notes", null],
    ["\\\\server\\share\\notes", null],
  ],
};

for (const platform of ["linux", "darwin", "win32"] as const) {
  describe(`broadRootReason on ${platform}`, () => {
    test.each(TABLE[platform].map((row) => [...row] as [string, BroadRootReason | null]))(
      "%s: %p",
      (path, reason) => {
        expect(broadRootReason(path, { platform, home: HOMES[platform] })).toBe(reason);
      },
    );

    test("a harmless name that leads to a folder of the list is refused by where it leads", () => {
      const notes = platform === "win32" ? "D:\\notes" : "/data/notes";
      for (const [real, reason] of TABLE[platform]) {
        const place = { platform, home: HOMES[platform], real };
        expect([real, broadRootReason(notes, place)]).toEqual([real, reason]);
      }
    });

    test("a home folder that is a link is refused at the place it leads to", () => {
      const realHome = platform === "win32" ? "E:\\people\\ana" : "/data/people/ana";
      const place = { platform, home: HOMES[platform], realHome };
      expect(broadRootReason(realHome, place)).toBe("home-folder");
      expect(broadRootReason(HOMES[platform], place)).toBe("home-folder");
    });

    test("with no home folder known the other reasons stay", () => {
      const place = { platform, home: null };
      expect(broadRootReason(HOMES[platform], place)).toBeNull();
      for (const [path, reason] of TABLE[platform]) {
        if (reason === "home-folder" || reason === null) continue;
        expect([path, broadRootReason(path, place)]).toEqual([path, reason]);
      }
    });
  });
}

test("no spelling of a folder changes the verdict, and only what the rule names is refused", async () => {
  const name = fc.stringMatching(/^[a-z][a-z0-9 -]{0,6}[a-z0-9]$/);
  await fc.assert(
    fc.property(
      fc.constantFrom<Platform>("linux", "darwin", "win32"),
      fc.array(fc.oneof({ weight: 4, arbitrary: name }, fc.constantFrom(...KEY_FOLDERS)), {
        maxLength: 4,
      }),
      fc.array(fc.constantFrom("same", "dot", "back", "double", "upper"), { maxLength: 6 }),
      (platform, below, spellings) => {
        const { sep } = platform === "win32" ? win32 : posix;
        const place = { platform, home: HOMES[platform] };
        const path = [HOMES[platform], ...below].join(sep);
        const expected =
          below.length === 0
            ? "home-folder"
            : below.some((part) => KEY_FOLDERS.includes(part))
              ? "key-folder"
              : null;
        expect(broadRootReason(path, place)).toBe(expected);
        const spelled = spellings.reduce((text, spelling) => {
          if (spelling === "dot") return `${text}${sep}.`;
          if (spelling === "back") return `${text}${sep}x${sep}..`;
          if (spelling === "double") return `${text}${sep}${sep}`;
          return spelling === "upper" && platform !== "linux" ? text.toUpperCase() : text;
        }, path);
        expect(broadRootReason(spelled, place)).toBe(expected);
      },
    ),
  );
});

// ----- On the file system of this machine --------------------------------------

/** A machine of its own below a temporary folder, with nothing of ours in it. */
function machine(): { readonly home: string; readonly at: RootMachine } {
  const root = temp("o2b-broad-");
  const home = join(root, "ana");
  mkdirSync(home);
  const dirs: PlatformDirsEnv = {
    platform: process.platform,
    home,
    env: {
      XDG_CONFIG_HOME: join(root, "config"),
      XDG_STATE_HOME: join(root, "state"),
      XDG_DATA_HOME: join(root, "data"),
    },
  };
  return { home, at: { dirs, configPath: join(root, "config", "own.yaml") } };
}

/** A link to a folder: a junction on Windows, which needs no right of its own. */
function link(to: string, at: string): string {
  symlinkSync(to, at, "junction");
  return at;
}

function refusal(path: string, at: RootMachine, use?: RootUse): string | null {
  try {
    refuseBroadRoot(path, at, use);
    return null;
  } catch (error) {
    if (!(error instanceof BroadRootError)) throw error;
    return error.message;
  }
}

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

describe("a folder of this machine", () => {
  test("the home folder is refused, a folder inside it is accepted", () => {
    const { home, at } = machine();
    expect(refusal(home, at)).toBe(
      `${home} is your home folder and cannot be a vault; name a folder inside it, ` +
        `for example ${join(home, "Brain-vault")}`,
    );
    expect(refusal(join(home, "notes"), at)).toBeNull();
  });

  test("a link to the home folder is refused, and a chain of links is followed", () => {
    const { home, at } = machine();
    const first = link(home, join(dirname(home), "first"));
    const second = link(first, join(dirname(home), "second"));
    for (const path of [first, second]) {
      expect(broadRootOf(path, at.dirs)?.reason ?? null).toBe("home-folder");
      expect(refusal(path, at)).toContain(`${path} leads to your home folder`);
    }
    expect(refusal(join(first, "notes"), at)).toBeNull();
  });

  test("a folder that does not exist yet is judged by the nearest one that does", () => {
    const { home, at } = machine();
    mkdirSync(join(home, ".ssh"));
    const keys = link(join(home, ".ssh"), join(home, "keys"));
    expect(broadRootOf(join(keys, "new", "brain"), at.dirs)?.reason ?? null).toBe("key-folder");
    expect(broadRootOf(join(home, "new", "brain"), at.dirs)).toBeNull();
  });

  test("for a key folder the way out is another folder, not one inside it", () => {
    const { home, at } = machine();
    const text = refusal(join(home, ".aws", "notes"), at);
    expect(text).toContain("a folder that holds keys");
    expect(text).toContain("name another folder, not one inside it");
    expect(text).toContain(join(home, "Brain-vault"));
  });

  test("a home folder that is not known takes away only its own reason", () => {
    const { home, at } = machine();
    const unknown = { ...at, dirs: { ...at.dirs, home: "" } };
    expect(refusal(home, unknown)).toBeNull();
    expect(refusal(join(home, ".ssh"), unknown)).toContain("a folder that holds keys");
  });
});

describe("a folder that is in use already is accepted", () => {
  test("with a brain store or a Brain folder in it", () => {
    for (const name of [".open-second-brain-store", "Brain"]) {
      const { home, at } = machine();
      expect(refusal(home, at)).not.toBeNull();
      mkdirSync(join(home, name));
      expect(refusal(home, at)).toBeNull();
    }
  });

  test("as the vault of VAULT_DIR, of a config or of a profile, written with a tilde too", () => {
    const { home, at } = machine();
    const env = { ...at.dirs.env, VAULT_DIR: home };
    expect(refusal(home, { ...at, dirs: { ...at.dirs, env } })).toBeNull();

    const byConfig = machine();
    write(byConfig.at.configPath, 'vault: "~"\n');
    expect(refusal(byConfig.home, byConfig.at)).toBeNull();

    const byAccount = machine();
    const account = join(dirname(byAccount.home), "config", "open-second-brain", "config.yaml");
    write(account, `vault: "${byAccount.home}"\n`);
    expect(refusal(byAccount.home, byAccount.at)).toBeNull();

    const byProfile = machine();
    write(
      join(dirname(byProfile.at.configPath), "profiles.json"),
      JSON.stringify({ active: null, profiles: { all: { vault: byProfile.home } } }),
    );
    expect(refusal(byProfile.home, byProfile.at)).toBeNull();
  });

  test("as the vault of a linked project; the project itself counts for a new link of it only", () => {
    const { home, at } = machine();
    const registry = join(dirname(at.configPath), "projects.json");
    write(registry, JSON.stringify({ projects: { [join(home, "code")]: { vault: home } } }));
    expect(refusal(home, at)).toBeNull();
    write(registry, JSON.stringify({ projects: { [home]: { vault: join(home, "notes") } } }));
    expect(refusal(home, at)).not.toBeNull();
    expect(refusal(home, at, "project")).toBeNull();
  });

  test("as a vault bound to a store elsewhere, now or before", () => {
    const { home, at } = machine();
    const bindings = vaultBindingPath(at.dirs);
    const other = join(home, "notes");
    write(bindings, JSON.stringify({ bindings: [{ vault: other }] }));
    expect(refusal(home, at)).not.toBeNull();
    write(bindings, JSON.stringify({ bindings: [{ vault: home }] }));
    expect(refusal(home, at)).toBeNull();
    write(bindings, JSON.stringify({ bindings: [{ vault: other, earlier: [{ vault: home }] }] }));
    expect(refusal(home, at)).toBeNull();
  });

  test("a config of the account that cannot be read names none and stops nothing", () => {
    const { home, at } = machine();
    mkdirSync(join(dirname(home), "config", "open-second-brain", "config.yaml"), {
      recursive: true,
    });
    expect(refusal(home, at)).not.toBeNull();
    write(at.configPath, `vault: "${home}"\n`);
    expect(refusal(home, at)).toBeNull();
  });

  test("the config in force that cannot be read is the fault that is named", () => {
    const { home, at } = machine();
    mkdirSync(at.configPath, { recursive: true });
    expect(() => refusal(home, at)).toThrow(at.configPath);
    expect(refusal(join(home, "notes"), at)).toBeNull();
  });

  test("a file in the place of one of the signs, and a registry that cannot be read, name none", () => {
    const { home, at } = machine();
    writeFileSync(join(home, "Brain"), "a file");
    for (const path of [
      vaultBindingPath(at.dirs),
      join(dirname(at.configPath), "profiles.json"),
      join(dirname(at.configPath), "projects.json"),
    ]) {
      write(path, "{ broken");
    }
    expect(refusal(home, at)).not.toBeNull();
  });
});

describe("the doctor on a brain that stands in such a folder", () => {
  const broadOf = (vault: string, over: Parameters<typeof pass>[1] = {}) => {
    const configPath = join(temp("broad-root-doctor-"), "config.yaml");
    writeFileSync(configPath, `vault: ${JSON.stringify(vault)}\n`);
    const { warnings, errors, trust_verdict: verdict } = pass({ vault, configPath }, over);
    const all = [...warnings, ...errors].filter(({ code }) => code === "vault-root-broad");
    return { all, verdict, text: JSON.stringify([...warnings, ...errors]) };
  };
  const dirsAt = (home: string): PlatformDirsEnv => ({
    platform: process.platform,
    home,
    env: {},
  });

  /** A vault by the pass the doctor takes for it. */
  const PASSES: ReadonlyArray<readonly [name: string, folders: ReadonlyArray<string>]> = [
    ["with a Brain folder", ["Brain"]],
    ["with a store of its own", [".open-second-brain-store"]],
    ["with neither", []],
  ];

  test.each(PASSES)("a home folder %s is one warning that names the way out", (_name, folders) => {
    const home = temp("broad-root-home-");
    for (const folder of folders) mkdirSync(join(home, folder));
    const { all } = broadOf(home, { platformDirsEnv: dirsAt(home) });
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ severity: "warning", path: home });
    expect(all[0]!.message).toContain("is your home folder");
    expect(all[0]!.message).toContain(join(home, "Brain-vault"));
    expect(all[0]!.message).toContain("o2b init --vault");
  });

  test("a brain with no other finding is to be watched, not clean", async () => {
    const { bootstrapBrain } = await openInstall().brain();
    const home = temp("broad-root-home-");
    bootstrapBrain(home);
    const elsewhere = temp("broad-root-other-");
    expect(broadOf(home, { platformDirsEnv: dirsAt(elsewhere) }).verdict).toBe("clean");
    const { all, verdict } = broadOf(home, { platformDirsEnv: dirsAt(home) });
    expect(all).toHaveLength(1);
    expect(verdict).toBe("watch");
  });

  test.each(PASSES)("below local reach a home folder %s is not told of", (_name, folders) => {
    const home = temp("broad-root-home-");
    for (const folder of folders) mkdirSync(join(home, folder));
    for (const over of [{ withholdsPrivate: true } as const, { reach: "remote" } as const]) {
      const { all, text } = broadOf(home, { ...over, platformDirsEnv: dirsAt(home) });
      expect(all).toEqual([]);
      expect(text).not.toContain("home folder");
    }
  });

  test("a vault of its own is not warned about, one below a key folder is", () => {
    const home = temp("broad-root-home-");
    const inside = join(home, "notes", "Brain");
    const keys = join(home, ".ssh", "notes");
    for (const folder of [inside, join(keys, "Brain")]) mkdirSync(folder, { recursive: true });
    expect(broadOf(dirname(inside), { platformDirsEnv: dirsAt(home) }).all).toEqual([]);
    const found = broadOf(keys, { platformDirsEnv: dirsAt(home) }).all;
    expect(found).toHaveLength(1);
    expect(found[0]!.message).toContain("a folder that holds keys");
  });
});
