/**
 * A long-lived MCP server refuses writes once the version installed for
 * its working folder is not the one it runs, or the machine's layout
 * changed under it (`src/mcp/stale-server.ts`): it would otherwise write
 * what its old code knows, the legacy tree on a switched machine
 * included. The look runs on a write at most once a minute.
 *
 * The guard takes the `installed-version` verdict for its code root and
 * working folder: in a plugin cache from the host's install record, for
 * a checkout from the `package.json` at its root. Every cache here is a
 * temporary Claude Code home (`tests/helpers/installed-cache.ts`), and
 * the launcher test builds the launcher folder the product writes; no
 * test reads the real home or the real one.
 */

import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as nodeFs from "node:fs";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { MCPServer } from "../../src/mcp/index.ts";
import { MCPError } from "../../src/mcp/protocol.ts";
import * as o2bCommand from "../../src/core/maintenance/o2b-command.ts";
import { installedVerdict } from "../../src/core/install/installed-version.ts";
import { outdatedServersDir } from "../../src/core/pulse/outdated-marks.ts";
import { processStartIdentity } from "../../src/core/runtime/process-identity.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { installCli } from "../../src/cli/install-cli.ts";
import {
  STALE_SERVER_CHECK_MS,
  STALE_SERVER_REFUSAL,
  StaleServerGuard,
  bridgeCommandOf,
  rememberPackagePaths,
  wayToTheBoard,
  type ServerFingerprint,
} from "../../src/mcp/stale-server.ts";
import { makeTriggerFixture } from "../core/brain/dream-trigger/fixture.ts";
import {
  makeInstalledCache,
  makeLauncherMachine,
  projectEntry,
  userEntry,
  writePackage,
  type PluginCache,
} from "../helpers/installed-cache.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { makeTestStore, type TestStore } from "../helpers/test-store.ts";

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-stale-server-"));
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));
const mkLauncherTemp = tempDirs();

const CURRENT: ServerFingerprint["verdict"] = {
  state: "current",
  installed: "2.0.2",
  folder: null,
};

/** The verdict of an install whose version is `installed`, not the running one. */
function outdated(installed: string): ServerFingerprint["verdict"] {
  return { state: "outdated", installed, folder: null };
}

/** A guard over a machine the test changes, on a clock the test moves. */
function guarded(start: ServerFingerprint) {
  let machine = start;
  let clock = 1_000_000;
  let looks = 0;
  const guard = new StaleServerGuard({
    running: "2.0.2",
    read: () => {
      looks += 1;
      return machine;
    },
    now: () => clock,
  });
  return {
    guard,
    set: (next: ServerFingerprint) => {
      machine = next;
    },
    tick: (ms: number) => {
      clock += ms;
    },
    looks: () => looks,
  };
}

/** A guard over a real code root and working folder, on a clock the test moves. */
function rooted(root: string, running: string, workspaceDir: string | null = null) {
  let clock = 1_000_000;
  const guard = new StaleServerGuard({ root, running, workspaceDir, now: () => clock });
  return {
    guard,
    tick: (ms: number) => {
      clock += ms;
    },
  };
}

test("a server of this checkout is the version on disk, and writes", () => {
  const guard = new StaleServerGuard();
  expect(guard.reason()).toBeNull();
});

test("a newer install refuses writes from then on, looked at once a minute at most", () => {
  const g = guarded({ verdict: CURRENT, switched: true, legacy: false });
  expect(g.guard.reason()).toBeNull();
  const after = g.looks();
  g.set({ verdict: outdated("2.0.3"), switched: true, legacy: false });
  // Within the minute the install is not looked at again.
  g.tick(STALE_SERVER_CHECK_MS - 1);
  expect(g.guard.reason()).toBeNull();
  expect(g.looks()).toBe(after);
  g.tick(1);
  expect(g.guard.reason()).toContain("Open Second Brain 2.0.3 is installed");
  // Refused for good, with no further look.
  g.set({ verdict: CURRENT, switched: true, legacy: false });
  g.tick(STALE_SERVER_CHECK_MS);
  expect(g.guard.reason()).toContain("2.0.3");
  expect(g.looks()).toBe(after + 1);
});

test("a machine that switched to the store after the server started refuses its writes", () => {
  const g = guarded({ verdict: CURRENT, switched: false, legacy: true });
  expect(g.guard.reason()).toBeNull();
  g.set({ verdict: CURRENT, switched: true, legacy: false });
  g.tick(STALE_SERVER_CHECK_MS);
  expect(g.guard.reason()).toContain("moved into the brain store after this server started");
});

test("a switch does not strand a server whose vault held no legacy tree", () => {
  const g = guarded({ verdict: CURRENT, switched: false, legacy: false });
  g.set({ verdict: CURRENT, switched: true, legacy: false });
  g.tick(STALE_SERVER_CHECK_MS);
  expect(g.guard.reason()).toBeNull();
});

test("an install whose verdict is unknown is not a refusal", () => {
  const unknown = { state: "unknown", installed: null, folder: null } as const;
  const g = guarded({ verdict: unknown, switched: false, legacy: true });
  expect(g.guard.reason()).toBeNull();
  g.tick(STALE_SERVER_CHECK_MS);
  expect(g.guard.reason()).toBeNull();
});

/** A project folder of the machine. */
function project(name: string): string {
  const dir = join(tmp, "work", name);
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** A checkout code root with its manifest and its shipped-path list at `name`. */
function checkoutRoot(name: string, list?: string, version = "2.3.1"): string {
  const dir = join(tmp, name);
  mkdirSync(dir, { recursive: true });
  writePackage(dir, version);
  if (list !== undefined) writeFileSync(join(dir, "package-files.txt"), list);
  return dir;
}

/** A complete shipped-path list: both size-ceiling lines and the given entries. */
function manifestList(...entries: string[]): string {
  return [
    "# Open Second Brain packed file manifest",
    "# Maximum packed size: 100 bytes",
    "# Maximum unpacked size: 200 bytes",
    ...entries,
    "",
  ].join("\n");
}

const PACKED_LIST = manifestList(
  "? src/core/optional.ts",
  "? native/optional.bin",
  "README.md",
  "src/core/a.ts",
  "hooks/h.ts",
  "src/core/b.ts",
);

/**
 * The shipped paths of a checkout: the set under `src/` and `hooks/` is
 * remembered at the start from `package-files.txt`, ignoring lines that
 * start with `#` or `?`; a remembered path missing from a later list
 * refuses the next write for good, while added paths, size lines, order
 * and paths outside `src/` and `hooks/` change nothing. A list that cannot
 * be read counts as unchanged.
 */
describe("the shipped-path list of a checkout", () => {
  test("remembers the paths of src/ and hooks/ at the start; added paths, size lines, order and paths elsewhere change nothing", () => {
    const root = checkoutRoot("checkout-same", PACKED_LIST);
    let clock = 1_000_000;
    const guard = new StaleServerGuard({ root, running: "2.3.1", now: () => clock });
    expect(guard.reason()).toBeNull();
    writeFileSync(
      join(root, "package-files.txt"),
      manifestList(
        "src/core/new.ts",
        "src/core/b.ts",
        "src/core/a.ts",
        "hooks/h.ts",
        "hooks/new.ts",
      ).replace("# Maximum packed size: 100 bytes", "# Maximum packed size: 9000 bytes"),
    );
    clock += STALE_SERVER_CHECK_MS;
    expect(guard.reason()).toBeNull();
  });

  test("servers of one process share the list of its start: one that comes after a path went refuses its first write", () => {
    const root = checkoutRoot("checkout-shared", PACKED_LIST);
    const held = {};
    const first = new StaleServerGuard({ root, held, running: "2.3.1" });
    expect(first.reason()).toBeNull();
    writeFileSync(join(root, "package-files.txt"), manifestList("src/core/a.ts"));
    const later = new StaleServerGuard({ root, held, running: "2.3.1" });
    expect(later.reason()).toContain("source files of the checkout were removed or moved");
    // Another process starts with the list as it is now.
    expect(new StaleServerGuard({ root, running: "2.3.1" }).reason()).toBeNull();
  });

  test("the list is the one of the code the process loaded, also when the first server comes later", () => {
    const root = checkoutRoot("checkout-loaded", PACKED_LIST);
    const held = {};
    rememberPackagePaths(root, held);
    writeFileSync(join(root, "package-files.txt"), manifestList("src/core/a.ts"));
    const first = new StaleServerGuard({ root, held, running: "2.3.1" });
    expect(first.reason()).toContain("source files of the checkout were removed or moved");
  });

  test("a list that could not be read is read again by the next server of the process", () => {
    // As while a checkout writes the list anew.
    const root = checkoutRoot("checkout-unread", "src/core/a.ts\n");
    const held = {};
    const options = { root, held, running: "2.3.1" };
    expect(new StaleServerGuard(options).reason()).toBeNull();
    writeFileSync(join(root, "package-files.txt"), PACKED_LIST);
    expect(new StaleServerGuard(options).reason()).toBeNull();
    writeFileSync(join(root, "package-files.txt"), manifestList("src/core/a.ts"));
    expect(new StaleServerGuard(options).reason()).toContain(
      "source files of the checkout were removed or moved",
    );
  });

  test("a remembered path gone refuses at the next look, at most once a minute, with the restart message", () => {
    const root = checkoutRoot("checkout-gone", PACKED_LIST);
    let clock = 1_000_000;
    const guard = new StaleServerGuard({ root, running: "2.3.1", now: () => clock });
    expect(guard.reason()).toBeNull();
    writeFileSync(join(root, "package-files.txt"), manifestList("src/core/a.ts"));
    clock += STALE_SERVER_CHECK_MS - 1;
    expect(guard.reason()).toBeNull();
    clock += 1;
    const reason = guard.reason();
    expect(reason).toContain("source files of the checkout were removed or moved");
    expect(reason).toContain("2.3.1 is installed");
    expect(reason).toContain("still runs 2.3.1");
    let message = "";
    try {
      guard.assertMayWrite("brain_note");
    } catch (err) {
      expect(err).toBeInstanceOf(MCPError);
      message = (err as Error).message;
    }
    expect(message).toContain(`refused (${STALE_SERVER_REFUSAL})`);
    expect(message).toContain("restart the agent session");
    // The refusal is latched: restoring the list does not let the server write again.
    writeFileSync(join(root, "package-files.txt"), PACKED_LIST);
    clock += STALE_SERVER_CHECK_MS;
    expect(guard.reason()).toContain("source files of the checkout were removed or moved");
  });

  test("a list that is missing or above 1 MiB counts as unchanged", () => {
    for (const kind of ["missing", "large"] as const) {
      const root = checkoutRoot(`checkout-${kind}`, manifestList("src/core/a.ts"));
      let clock = 1_000_000;
      const guard = new StaleServerGuard({ root, running: "2.3.1", now: () => clock });
      const file = join(root, "package-files.txt");
      if (kind === "missing") rmSync(file);
      else writeFileSync(file, manifestList("src/core/b.ts") + `#${"x".repeat(1024 * 1024)}\n`);
      clock += STALE_SERVER_CHECK_MS;
      expect(guard.reason()).toBeNull();
    }
  });

  test("a list missing either size-ceiling line counts as unchanged and leaves later looks working", () => {
    for (const kind of ["no-packed", "no-unpacked"] as const) {
      const root = checkoutRoot(`checkout-${kind}`, manifestList("src/core/a.ts"));
      let clock = 1_000_000;
      const guard = new StaleServerGuard({ root, running: "2.3.1", now: () => clock });
      const file = join(root, "package-files.txt");
      const incomplete =
        kind === "no-packed"
          ? "# Maximum unpacked size: 200 bytes\nsrc/core/b.ts\n"
          : "# Maximum packed size: 100 bytes\nsrc/core/b.ts\n";
      writeFileSync(file, incomplete);
      clock += STALE_SERVER_CHECK_MS;
      expect(guard.reason()).toBeNull();
      writeFileSync(file, manifestList("src/core/b.ts"));
      clock += STALE_SERVER_CHECK_MS;
      expect(guard.reason()).toContain("source files of the checkout were removed or moved");
    }
  });

  test("a list missing a size-ceiling line at the start remembers no set", () => {
    const root = checkoutRoot("checkout-start-incomplete", "src/core/a.ts\n");
    let clock = 1_000_000;
    const guard = new StaleServerGuard({ root, running: "2.3.1", now: () => clock });
    writeFileSync(join(root, "package-files.txt"), manifestList("src/core/b.ts"));
    clock += STALE_SERVER_CHECK_MS;
    expect(guard.reason()).toBeNull();
  });

  test.skipIf(process.platform === "win32")("a linked list counts as unchanged", () => {
    const root = checkoutRoot("checkout-link", manifestList("src/core/a.ts"));
    const other = join(tmp, "other-list.txt");
    writeFileSync(other, manifestList("src/core/b.ts"));
    let clock = 1_000_000;
    const guard = new StaleServerGuard({ root, running: "2.3.1", now: () => clock });
    rmSync(join(root, "package-files.txt"));
    symlinkSync(other, join(root, "package-files.txt"));
    clock += STALE_SERVER_CHECK_MS;
    expect(guard.reason()).toBeNull();
  });

  test("no set remembered at the start is unchanged later", () => {
    const root = checkoutRoot("checkout-no-list");
    let clock = 1_000_000;
    const guard = new StaleServerGuard({ root, running: "2.3.1", now: () => clock });
    writeFileSync(join(root, "package-files.txt"), manifestList("src/core/a.ts"));
    clock += STALE_SERVER_CHECK_MS;
    expect(guard.reason()).toBeNull();
  });

  test("a plugin cache is still judged by its install record", () => {
    const cache = makeInstalledCache(join(tmp, "machine"));
    const own = cache.install("2.3.1");
    const list = join(own, "package-files.txt");
    writeFileSync(list, "src/core/a.ts\n");
    cache.record([userEntry(own)]);
    const g = rooted(own, "2.3.1");
    expect(g.guard.reason()).toBeNull();
    writeFileSync(list, "src/core/b.ts\n");
    g.tick(STALE_SERVER_CHECK_MS);
    expect(g.guard.reason()).toBeNull();
    cache.record([userEntry(cache.install("2.3.2"))]);
    g.tick(STALE_SERVER_CHECK_MS);
    expect(g.guard.reason()).toContain("2.3.2 is installed");
  });

  test("an installed package of a registry and a runner cache read no list: their verdict is the one of the base", () => {
    for (const kind of ["registry", "runner-cache"] as const) {
      const root = checkoutRoot(
        kind === "registry"
          ? join("node_modules", "open-second-brain")
          : join("_npx", "open-second-brain"),
        "src/core/a.ts\n",
      );
      let clock = 1_000_000;
      const guard = new StaleServerGuard({ root, running: "2.3.1", now: () => clock });
      const looks = spyOn(nodeFs, "lstatSync");
      try {
        expect(guard.reason()).toBeNull();
        writeFileSync(join(root, "package-files.txt"), "src/core/b.ts\n");
        clock += STALE_SERVER_CHECK_MS;
        expect(guard.reason()).toBeNull();
        expect(looks.mock.calls.map((call) => String(call[0]))).not.toContain(
          join(root, "package-files.txt"),
        );
      } finally {
        looks.mockRestore();
      }
    }
  });

  test("a read tool never reads the shipped-path list", async () => {
    const root = checkoutRoot("checkout-read", manifestList("src/core/a.ts"));
    const list = join(root, "package-files.txt");
    let clock = 1_000_000;
    const guard = new StaleServerGuard({ root, running: "2.3.1", now: () => clock });
    const vault = join(tmp, "read-vault");
    mkdirSync(vault, { recursive: true });
    const server = new MCPServer({ vault }, { staleGuard: guard });
    writeFileSync(list, manifestList("src/core/b.ts"));
    const looks = spyOn(nodeFs, "lstatSync");
    try {
      await server.callTool("brain_status", {});
      expect(looks.mock.calls.map((call) => String(call[0]))).not.toContain(list);
      // The control: the look before a write reads the list through the same spy.
      expect(guard.reason()).toContain("source files of the checkout were removed or moved");
      expect(looks.mock.calls.map((call) => String(call[0]))).toContain(list);
    } finally {
      looks.mockRestore();
    }
  });

  test("a read look does not delay the source look of the next write", () => {
    const root = checkoutRoot("checkout-read-then-write", manifestList("src/core/a.ts"));
    let clock = 1_000_000;
    const guard = new StaleServerGuard({ root, running: "2.3.1", now: () => clock });
    clock += STALE_SERVER_CHECK_MS;
    expect(guard.reasonForRead()).toBeNull();
    writeFileSync(join(root, "package-files.txt"), manifestList("src/core/b.ts"));
    clock += 1_000;
    expect(guard.reason()).toContain("source files of the checkout were removed or moved");
  });

  test("a write call whose remembered source path is gone starts no dream pass before its refusal", async () => {
    // A machine whose dream pass is due today: the day check of the first
    // call starts a detached worker that writes the brain.
    const f = makeTriggerFixture();
    const spawns: Array<ReadonlyArray<string>> = [];
    const spy = spyOn(o2bCommand, "spawnSelfDetached").mockImplementation(((
      argv: ReadonlyArray<string>,
    ) => {
      spawns.push([...argv]);
      return { pid: 0 };
    }) as typeof o2bCommand.spawnSelfDetached);
    try {
      const root = checkoutRoot("checkout-dream", manifestList("src/core/a.ts"));
      const guard = new StaleServerGuard({ root, running: "2.3.1" });
      const vault = join(tmp, "dream-vault");
      mkdirSync(vault, { recursive: true });
      const server = new MCPServer({ vault, configPath: f.configPath }, { staleGuard: guard });
      writeFileSync(join(root, "package-files.txt"), manifestList("src/core/b.ts"));
      let refused: unknown = null;
      try {
        await server.callTool("brain_note", { text: "A note" });
      } catch (err) {
        refused = err;
      }
      expect(refused).toBeInstanceOf(MCPError);
      expect((refused as MCPError).message).toContain(
        "source files of the checkout were removed or moved",
      );
      expect(spawns).toEqual([]);
    } finally {
      spy.mockRestore();
      f.cleanup();
    }
  });
});

describe("the verdict for the server's code root and working folder", () => {
  let cache: PluginCache;
  beforeEach(() => {
    cache = makeInstalledCache(join(tmp, "machine"));
  });

  test("an update that keeps the old folder refuses after a minute, naming both versions", () => {
    const old = cache.install("2.3.1");
    const next = cache.install("2.3.2");
    cache.record([userEntry(old)]);
    const g = rooted(old, "2.3.1", project("alpha"));
    expect(g.guard.reason()).toBeNull();
    cache.record([userEntry(next)]);
    g.tick(STALE_SERVER_CHECK_MS - 1);
    expect(g.guard.reason()).toBeNull();
    g.tick(1);
    expect(g.guard.reason()).toBe(
      "Open Second Brain 2.3.2 is installed, but this server still runs 2.3.1, the version it started with",
    );
  });

  test("a rollback writes, with a newer version folder left in the cache", () => {
    const own = cache.install("2.3.1");
    cache.install("2.3.2");
    cache.record([userEntry(own)]);
    expect(rooted(own, "2.3.1").guard.reason()).toBeNull();
  });

  test("a server newer than the record is refused", () => {
    const old = cache.install("2.3.1");
    const own = cache.install("2.3.2");
    cache.record([userEntry(old)]);
    expect(rooted(own, "2.3.2").guard.reason()).toContain(
      "Open Second Brain 2.3.1 is installed, but this server still runs 2.3.2",
    );
  });

  test("two projects at two versions: A's server is refused, B's writes", () => {
    const old = cache.install("2.3.1");
    const next = cache.install("2.3.2");
    const alpha = project("alpha");
    const beta = project("beta");
    mkdirSync(join(beta, "sub"), { recursive: true });
    cache.record([userEntry(next), projectEntry(old, beta)]);
    expect(rooted(old, "2.3.1", alpha).guard.reason()).toContain("2.3.2 is installed");
    expect(rooted(old, "2.3.1", beta).guard.reason()).toBeNull();
    expect(rooted(old, "2.3.1", join(beta, "sub")).guard.reason()).toBeNull();
  });

  test("a cache folder replaced in place is refused, never unknown", () => {
    const own = cache.install("2.3.1");
    cache.record([userEntry(own)]);
    const g = rooted(own, "2.3.1");
    expect(g.guard.reason()).toBeNull();
    writePackage(own, "2.3.2");
    g.tick(STALE_SERVER_CHECK_MS);
    expect(g.guard.reason()).toContain(
      "Open Second Brain 2.3.2 is installed, but this server still runs 2.3.1",
    );
  });

  test("a removed own folder beside a version folder is refused with no usable record", () => {
    const own = cache.install("2.3.1");
    cache.install("2.3.2");
    const g = rooted(own, "2.3.1");
    expect(g.guard.reason()).toBeNull();
    rmSync(own, { recursive: true, force: true });
    g.tick(STALE_SERVER_CHECK_MS);
    expect(g.guard.reason()).toContain("2.3.2 is installed");
  });

  test("an entry that names a folder outside the cache does not count: unknown, and the server writes", () => {
    const own = cache.install("2.3.1");
    const elsewhere = join(tmp, "elsewhere", "2.9.9");
    mkdirSync(elsewhere, { recursive: true });
    writePackage(elsewhere, "2.9.9");
    cache.record([userEntry(elsewhere)]);
    expect(installedVerdict({ root: own, running: "2.3.1" }).state).toBe("unknown");
    expect(rooted(own, "2.3.1").guard.reason()).toBeNull();
  });

  test("nothing can be read: the server writes and looks again a minute later", () => {
    const own = cache.install("2.3.1");
    const next = cache.install("2.3.2");
    const g = rooted(own, "2.3.1");
    expect(g.guard.reason()).toBeNull();
    // A record cut off while the host rewrites it is not usable either.
    writeFileSync(cache.recordPath, '{"plugins": {"open-second-brain@open-sec');
    g.tick(STALE_SERVER_CHECK_MS);
    expect(g.guard.reason()).toBeNull();
    cache.record([userEntry(next)]);
    g.tick(STALE_SERVER_CHECK_MS - 1);
    expect(g.guard.reason()).toBeNull();
    g.tick(1);
    expect(g.guard.reason()).toContain("2.3.2 is installed");
  });

  test("a refusal holds after the record names the server's folder again", () => {
    const own = cache.install("2.3.1");
    const next = cache.install("2.3.2");
    cache.record([userEntry(next)]);
    const g = rooted(own, "2.3.1");
    expect(g.guard.reason()).toContain("2.3.2 is installed");
    cache.record([userEntry(own)]);
    g.tick(STALE_SERVER_CHECK_MS);
    expect(g.guard.reason()).toContain("2.3.2 is installed");
  });

  // The entry runs the POSIX launcher through bash; Windows runs the `.cmd` form instead.
  test.skipIf(process.platform === "win32")(
    "a server started through the real launcher folder is judged by the cache",
    async () => {
      // An adapter host starts its server from the PATH entry, which leads to
      // the launcher `o2b install-cli` wrote; `scripts/o2b` resolves its own
      // root through the pointer, so the server's code root is the pointed
      // cache folder.
      const machine = makeLauncherMachine(mkLauncherTemp);
      const own = machine.folder("2.3.1");
      const next = machine.folder("2.3.2");
      machine.record([{ scope: "user", installPath: own, version: "2.3.1" }]);
      // `o2b install-cli` of that folder writes the launcher and its entries;
      // a session start alone moves entries and never creates one.
      const installed = await installCli({
        root: own,
        running: "2.3.1",
        dirs: machine.dirs,
        bindir: machine.bin,
      });
      expect(installed.errors).toEqual([]);
      expect(installed.launcher?.pointer).toBe("set");
      const pointerFile = join(machine.launcherDir, "pointer");
      expect(realpathSync(readFileSync(pointerFile, "utf8").trim())).toBe(own);
      const started = Bun.spawnSync(["bash", join(machine.bin, "o2b"), "mcp"], {
        env: { PATH: "/usr/bin:/bin", FIXTURE_EXIT_CODE: "7" },
        stdout: "pipe",
        stderr: "pipe",
      });
      // The entry runs the pointed folder's script, which names its root.
      expect(started.stdout.toString().split("\n")[0]).toBe(own);
      expect(started.exitCode).toBe(7);

      const g = rooted(
        realpathSync(readFileSync(pointerFile, "utf8").trim()),
        "2.3.1",
        project("adapter-project"),
      );
      expect(g.guard.reason()).toBeNull();
      machine.record([{ scope: "user", installPath: next, version: "2.3.2" }]);
      g.tick(STALE_SERVER_CHECK_MS);
      expect(g.guard.reason()).toContain(
        "Open Second Brain 2.3.2 is installed, but this server still runs 2.3.1, the version it started with",
      );
    },
  );

  test("a checkout updated in place is refused, as before", () => {
    const checkout = join(tmp, "checkout");
    mkdirSync(checkout, { recursive: true });
    writePackage(checkout, "2.3.1");
    const g = rooted(checkout, "2.3.1", project("alpha"));
    expect(g.guard.reason()).toBeNull();
    writePackage(checkout, "2.3.2");
    g.tick(STALE_SERVER_CHECK_MS);
    expect(g.guard.reason()).toContain(
      "Open Second Brain 2.3.2 is installed, but this server still runs 2.3.1",
    );
  });

  test("a checkout whose manifest cannot be read is not a refusal", () => {
    const checkout = join(tmp, "checkout");
    mkdirSync(checkout, { recursive: true });
    expect(rooted(checkout, "2.3.1").guard.reason()).toBeNull();
  });
});

test("the server refuses a write tool with a plain message and still answers a read", async () => {
  const vault = join(tmp, "vault");
  mkdirSync(vault, { recursive: true });
  const g = guarded({ verdict: outdated("2.0.3"), switched: false, legacy: true });
  const server = new MCPServer({ vault }, { staleGuard: g.guard });
  let refused: unknown = null;
  try {
    await server.callTool("brain_note", { text: "a note the old server must not write" });
  } catch (err) {
    refused = err;
  }
  expect(refused).toBeInstanceOf(MCPError);
  const error = refused as MCPError;
  expect(error.message).toContain(`refused (${STALE_SERVER_REFUSAL})`);
  expect(error.message).toContain("Open Second Brain 2.0.3 is installed");
  expect(error.message).toContain("restart the agent session");
  expect((error.data as { code?: string }).code).toBe(STALE_SERVER_REFUSAL);
  const status = await server.callTool("brain_status", {});
  expect(status).toBeDefined();
});

test("a stale server starts no dream pass, on a read call as much as on a write", async () => {
  // A machine whose dream pass is due today: the day check starts a
  // detached worker that writes the brain.
  const f = makeTriggerFixture();
  const spawns: Array<ReadonlyArray<string>> = [];
  const spy = spyOn(o2bCommand, "spawnSelfDetached").mockImplementation(((
    argv: ReadonlyArray<string>,
  ) => {
    spawns.push([...argv]);
    return { pid: 0 };
  }) as typeof o2bCommand.spawnSelfDetached);
  try {
    const vault = join(tmp, "vault");
    mkdirSync(vault, { recursive: true });
    const g = guarded({ verdict: outdated("2.0.3"), switched: false, legacy: true });
    const server = new MCPServer({ vault, configPath: f.configPath }, { staleGuard: g.guard });
    // A read call: it must not start a write pass either.
    await server.callTool("brain_status", {});
    expect(spawns).toEqual([]);
  } finally {
    spy.mockRestore();
    f.cleanup();
  }
});

/*
 * The refusal's way out and the mark (change stale-session-after-update,
 * design D7.4, D7.5; spec `pulse-owner-asks` "A refusal of an outdated
 * server names a working way to the board", "The pages count the servers
 * that cannot write the board"): the refusal names the installed version's
 * own script for the shell bridge of the board, whatever PATH leads to,
 * and a server `o2b mcp` started keeps one mark in the device-local pulse
 * state of its store while it refuses.
 */
/** The message a refused write tool carries. */
function refusalOf(guard: StaleServerGuard): string {
  try {
    guard.assertMayWrite("brain_note");
  } catch (err) {
    if (err instanceof MCPError) return err.message;
    throw err;
  }
  throw new Error("expected a refusal");
}

/** The installed folder's own POSIX script, the one a refusal names off Windows. */
const scriptOf = (root: string): string => join(root, "scripts", "o2b");

/** A guard of a refused server on a clock the test moves, working in the project `name`. */
function refusedGuard(keepsMark: boolean, name = "alpha") {
  const cache = makeInstalledCache(join(tmp, "machine"));
  const old = cache.install("2.3.1");
  const next = cache.install("2.3.2");
  cache.record([userEntry(next)]);
  let clock = Date.parse("2026-12-01T10:00:00.000Z");
  const guard = new StaleServerGuard({
    root: old,
    running: "2.3.1",
    workspaceDir: project(name),
    now: () => clock,
    ...(keepsMark ? { keepsMark } : {}),
  });
  return { guard, tick: (ms: number) => (clock += ms) };
}

/** The sentence that ends a refusal naming the installed folder `root`, off Windows. */
const wayOut = (root: string): string =>
  "Until then, questions, approvals and actions for the owner can still go on the pulse " +
  `board: from the project folder run "${scriptOf(root)}" tool-call brain_pulse --tool-arg ` +
  "op=write --tool-arg 'changes=[...]' in this session's shell.";

/** The sentence that ends a refusal on Windows, which names no command line. */
const WINDOWS_WAY_OUT =
  " Until then, the restart is what lets this session write the pulse board again; " +
  "the board can also be written from Open Second Brain's command line, as the section " +
  '"The outdated-server refusal" of docs/mcp.md describes.';

describe("the way out of a refusal, and the mark", () => {
  test("the refusal ends with the installed folder's own script, whatever PATH leads to", () => {
    const machine = makeLauncherMachine(mkLauncherTemp);
    const old = machine.folder("2.3.1");
    const next = machine.folder("2.3.2");
    machine.record([userEntry(next)]);
    // An older checkout first on PATH, as a shell after the update may have it.
    const checkout = join(tmp, "older-checkout");
    mkdirSync(join(checkout, "scripts"), { recursive: true });
    writePackage(checkout, "2.3.0");
    writeFileSync(join(checkout, "scripts", "o2b"), "#!/usr/bin/env bash\necho old\n");
    const saved = process.env["PATH"];
    process.env["PATH"] =
      `${join(checkout, "scripts")}${process.platform === "win32" ? ";" : ":"}${saved ?? ""}`;
    try {
      const message = refusalOf(rooted(old, "2.3.1", project("alpha")).guard);
      expect(message).toContain("restart the agent session so it starts the installed");
      // Windows names no command line at all (the describe block below), so
      // no PATH can lead the sentence to another folder's script there either.
      const ending = process.platform === "win32" ? WINDOWS_WAY_OUT : wayOut(next);
      expect(message.endsWith(ending)).toBe(true);
      expect(message).not.toContain(checkout);
    } finally {
      process.env["PATH"] = saved;
    }
  });

  /*
   * The Windows fallback (review of the asks, finding 6; closure review,
   * finding 9): `o2b tool-call` takes the changes only as an inline JSON
   * argument, which no command line can pass through PowerShell or cmd.exe
   * without nested quoting that was never run on Windows. So the Windows
   * sentence names no command: the restart is the remedy, and the
   * documentation's section on this refusal says how to write the board
   * from the command line. The strings are pinned here; nothing was run on
   * Windows.
   */
  describe("on Windows", () => {
    const folder = join(mkLauncherTemp("o2b-stale-server-win-"), "2.3.2");
    const script = join(folder, "scripts", "o2b.cmd");
    mkdirSync(join(folder, "scripts"), { recursive: true });
    writeFileSync(script, "@echo off\r\n");

    test("the refusal names no command line: the restart, and the documentation's section", () => {
      const refusal = { installed: "2.3.2", folder };
      expect(wayToTheBoard(refusal, "win32")).toBe(WINDOWS_WAY_OUT);
      expect(wayToTheBoard(refusal, "win32")).not.toContain(script);
      expect(wayToTheBoard(refusal, "win32")).not.toContain("--tool-arg");
      // Without the script, or with no installed folder, there is no sentence.
      expect(wayToTheBoard({ installed: "2.3.2", folder: join(folder, "gone") }, "win32")).toBe("");
      expect(wayToTheBoard(null, "win32")).toBe("");
      // The other platforms keep the one command of a POSIX shell, here with no script of theirs.
      expect(wayToTheBoard(refusal, "linux")).toBe("");
    });

    test("the POSIX command is the one form the bridge command takes", () => {
      expect(bridgeCommandOf("/opt/o2b/2.3.2")).toBe(
        `"${join("/opt/o2b/2.3.2", "scripts", "o2b")}" tool-call brain_pulse --tool-arg op=write ` +
          "--tool-arg 'changes=[...]'",
      );
    });
  });

  test("with no script in the installed folder the sentence is left out", () => {
    const cache = makeInstalledCache(join(tmp, "machine"));
    const old = cache.install("2.3.1");
    const next = cache.install("2.3.2");
    cache.record([userEntry(next)]);
    const message = refusalOf(rooted(old, "2.3.1").guard);
    expect(message).not.toContain("pulse board");
    expect(
      message.endsWith("restart the agent session so it starts the installed Open Second Brain."),
    ).toBe(true);
  });

  describe("the mark of a refused server", () => {
    let store: TestStore;
    beforeEach(() => {
      store = makeTestStore("o2b-stale-mark-");
    });
    afterEach(() => store.cleanup());

    const handle = () => openStore({ root: store.root, device: process.env["O2B_DEVICE_ID"]! });
    const markFile = () => join(outdatedServersDir(handle()), `${process.pid}.json`);

    test("a server o2b mcp started writes one mark with its fields, again once it is gone", () => {
      const { guard, tick } = refusedGuard(true);
      expect(existsSync(markFile())).toBe(false);
      refusalOf(guard);
      const written = JSON.parse(readFileSync(markFile(), "utf8")) as Record<string, unknown>;
      expect(written).toEqual({
        format: 1,
        pid: process.pid,
        started: processStartIdentity(process.pid),
        running: "2.3.1",
        installed: "2.3.2",
        at: "2026-12-01T10:00:00.000Z",
        // What the pulse page names of the server: no handshake yet, a
        // folder outside every project named by its last part, its start.
        client: null,
        project: null,
        folder: "alpha",
        server_started: expect.any(String),
      });
      const started = Date.parse(String(written["server_started"]));
      expect(Math.abs(started - (Date.now() - process.uptime() * 1000))).toBeLessThan(2_000);
      expect(readdirSync(outdatedServersDir(handle()))).toEqual([`${process.pid}.json`]);
      rmSync(markFile());
      tick(5_000);
      refusalOf(guard);
      expect(JSON.parse(readFileSync(markFile(), "utf8"))["at"]).toBe("2026-12-01T10:00:05.000Z");
      // A mark in place is left as it is.
      tick(5_000);
      refusalOf(guard);
      expect(JSON.parse(readFileSync(markFile(), "utf8"))["at"]).toBe("2026-12-01T10:00:05.000Z");
    });

    test("sessions of one process keep one mark, which names the one refused last", () => {
      const sessions = [refusedGuard(true, "alpha"), refusedGuard(true, "beta")] as const;
      const refuse = (at: 0 | 1) => {
        refusalOf(sessions[at].guard);
        return JSON.parse(readFileSync(markFile(), "utf8")) as { folder: string; at: string };
      };
      expect(refuse(0).folder).toBe("alpha");
      expect(refuse(1).folder).toBe("beta");
      // The session the mark names writes it no second time.
      sessions[1].tick(5_000);
      expect(refuse(1).at).toBe("2026-12-01T10:00:00.000Z");
      // Its session was restarted; the other one, still refused, is named again.
      expect(refuse(0).folder).toBe("alpha");
      expect(readdirSync(outdatedServersDir(handle()))).toEqual([`${process.pid}.json`]);
    });

    test("the mark names the host its client gave in the handshake, and never a path", () => {
      const { guard } = refusedGuard(true);
      guard.noteClient("claude-code");
      refusalOf(guard);
      const text = readFileSync(markFile(), "utf8");
      expect(JSON.parse(text)).toMatchObject({ client: "claude-code", folder: "alpha" });
      expect(text).not.toContain(tmp);
    });

    test("the handshake of a served server reaches its mark", async () => {
      const { guard } = refusedGuard(true);
      const server = new MCPServer({ vault: null }, { staleGuard: guard });
      await server.handleRequest({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          clientInfo: { name: "codex-mcp-client", version: "1" },
        },
      });
      refusalOf(guard);
      expect(JSON.parse(readFileSync(markFile(), "utf8"))["client"]).toBe("codex-mcp-client");
    });

    test("a server working in a home folder that is a repository records no project name", () => {
      // The home folder's last part is the user's name: neither field may carry it.
      const home = join(tmp, "alice");
      mkdirSync(join(home, ".git"), { recursive: true });
      const cache = makeInstalledCache(join(tmp, "machine"));
      const old = cache.install("2.3.1");
      cache.record([userEntry(cache.install("2.3.2"))]);
      const guard = new StaleServerGuard({
        root: old,
        running: "2.3.1",
        workspaceDir: home,
        home,
        keepsMark: true,
        now: () => Date.parse("2026-12-01T10:00:00.000Z"),
      });
      refusalOf(guard);
      const text = readFileSync(markFile(), "utf8");
      expect(JSON.parse(text)).toMatchObject({ project: null, folder: "~" });
      expect(text).not.toContain("alice");
    });

    test("a first write that failed is made at the next refused call", () => {
      const { guard } = refusedGuard(true);
      const dir = outdatedServersDir(handle());
      mkdirSync(join(dir, ".."), { recursive: true });
      writeFileSync(dir, "a file where the folder of the marks belongs");
      refusalOf(guard);
      rmSync(dir);
      expect(existsSync(markFile())).toBe(false);
      refusalOf(guard);
      expect(existsSync(markFile())).toBe(true);
    });

    test("a checkout whose remembered source path is gone refuses and keeps its mark", () => {
      const root = join(tmp, "checkout-mark");
      mkdirSync(root, { recursive: true });
      writePackage(root, "2.3.1");
      const list = join(root, "package-files.txt");
      writeFileSync(list, manifestList("src/core/a.ts"));
      let clock = Date.parse("2026-12-01T10:00:00.000Z");
      const guard = new StaleServerGuard({
        root,
        running: "2.3.1",
        workspaceDir: project("alpha"),
        keepsMark: true,
        now: () => clock,
      });
      expect(guard.reason()).toBeNull();
      writeFileSync(list, manifestList("src/core/b.ts"));
      clock += STALE_SERVER_CHECK_MS;
      const message = refusalOf(guard);
      expect(message).toContain("source files of the checkout were removed or moved");
      expect(existsSync(markFile())).toBe(true);
      expect(JSON.parse(readFileSync(markFile(), "utf8"))).toMatchObject({
        pid: process.pid,
        running: "2.3.1",
        installed: "2.3.1",
      });
    });

    // Review of group 5, finding 16: the mark and the way to the board belong
    // to the refusal for a version; the refusal for the layout keeps its own text.
    test("a refusal for the layout keeps its own text: no way to the board and no mark", () => {
      let machine: ServerFingerprint = { verdict: CURRENT, switched: false, legacy: true };
      let clock = 1_000_000;
      const guard = new StaleServerGuard({
        running: "2.0.2",
        read: () => machine,
        now: () => clock,
        keepsMark: true,
      });
      expect(guard.reason()).toBeNull();
      machine = { verdict: CURRENT, switched: true, legacy: false };
      clock += STALE_SERVER_CHECK_MS;
      const message = refusalOf(guard);
      expect(message).toContain("moved into the brain store after this server started");
      expect(message).not.toContain("pulse board");
      expect(existsSync(outdatedServersDir(handle()))).toBe(false);
    });

    test("a server built for tool-call writes no mark", () => {
      const { guard } = refusedGuard(false);
      refusalOf(guard);
      refusalOf(guard);
      expect(existsSync(outdatedServersDir(handle()))).toBe(false);
    });
  });
});
