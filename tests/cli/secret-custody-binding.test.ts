/**
 * The host invocation of a custody run, bound in process: the production
 * operation of `src/core/runtime/secret-invocation.ts` hands the child
 * the matched vector, only the baseline variable names and the one
 * injection, in the caller's folder; a binding that inherits the parent
 * environment or runs another vector fails the same assertions. The
 * warning channel of the owner-protection input carries the texts the
 * custody files wrote to standard error before, and the custody files
 * themselves write to no stream and name no process id.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  keyPath,
  listSecrets,
  runWithSecret,
  setSecret,
  unlockSecretKeyfile,
  wrapKeyfile,
} from "../../src/core/brain/secrets/index.ts";
import type { SecretContext } from "../../src/core/brain/secrets/index.ts";
import {
  SAFE_BASE_ENV,
  bindSecretInvocation,
  invokeSecretCommand,
  secretChildEnvironment,
} from "../../src/core/runtime/secret-invocation.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { fakeCredential } from "../helpers/fake-credentials.ts";
import {
  CHMOD_CANNOT_DENY,
  IS_WINDOWS,
  allowedChildEnvironmentNames,
} from "../helpers/platform.ts";

const VALUE = fakeCredential("Custody", "Canary", "7042");
const NOW = new Date("2026-06-05T10:00:00Z");
const BASELINE_NAMES = [
  "PATH",
  "HOME",
  "SHELL",
  "USER",
  "LANG",
  "LC_ALL",
  "TZ",
  "TMPDIR",
  "TEMP",
  "TMP",
];
const ALLOWED_CHILD_ENV = allowedChildEnvironmentNames(BASELINE_NAMES, "CUSTODY_CANARY");

const mkTemp = (): string => mkdtempSync(join(tmpdir(), "o2b-custody-binding-"));

/** A child that reports its vector, its environment names, its injected value and its folder. */
const REPORT_CHILD = [
  "bun",
  "-e",
  "console.log(JSON.stringify({ argv: process.argv.slice(1), keys: Object.keys(process.env).toSorted(), value: process.env.CUSTODY_CANARY, cwd: process.cwd() }))",
];

interface Report {
  argv: string[];
  keys: string[];
  value: string;
  cwd: string;
}

/** The assertions a production invocation must satisfy; throws on the first one that fails. */
function requireMinimalEnvironment(
  result: { stdout: string },
  expected: { argv: string[]; cwd?: string },
): Report {
  const report = JSON.parse(result.stdout) as Report;
  expect(report.argv).toEqual(expected.argv);
  expect(report.keys).toSatisfy((keys: string[]) =>
    keys.every((k) => ALLOWED_CHILD_ENV.includes(k)),
  );
  expect(report.keys).toContain("CUSTODY_CANARY");
  expect(report.value).toBe(VALUE);
  if (expected.cwd !== undefined) expect(report.cwd).toBe(expected.cwd);
  return report;
}

describe("the production secret invocation", () => {
  const roots: string[] = [];
  let savedForeign: string | undefined;

  beforeEach(() => {
    savedForeign = process.env["CUSTODY_BINDING_FOREIGN_CANARY"];
    process.env["CUSTODY_BINDING_FOREIGN_CANARY"] = "foreign-value-7001";
  });

  afterEach(() => {
    if (savedForeign === undefined) delete process.env["CUSTODY_BINDING_FOREIGN_CANARY"];
    else process.env["CUSTODY_BINDING_FOREIGN_CANARY"] = savedForeign;
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  test("the baseline is the ten names, and the child environment adds exactly the injection", () => {
    expect<string[]>([...SAFE_BASE_ENV]).toEqual(BASELINE_NAMES);
    const env = secretChildEnvironment(
      {
        PATH: "/bin",
        HOME: "/synthetic-home",
        CUSTODY_BINDING_FOREIGN_CANARY: "leak",
        LANG: undefined,
      },
      { name: "CUSTODY_CANARY", value: VALUE },
    );
    expect(env).toEqual({ PATH: "/bin", HOME: "/synthetic-home", CUSTODY_CANARY: VALUE });
  });

  test("the bound operation runs the matched vector in the caller's folder with the minimal environment", async () => {
    const invoke = bindSecretInvocation();
    const result = await invoke({
      argv: [...REPORT_CHILD, "element with spaces", "--flag=1"],
      injection: { name: "CUSTODY_CANARY", value: VALUE },
    });
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe("");
    requireMinimalEnvironment(result, {
      argv: ["element with spaces", "--flag=1"],
      cwd: process.cwd(),
    });
  });

  test("the operation in a named folder runs there; an absent folder inherits", async () => {
    const folder = mkTemp();
    roots.push(folder);
    const named = await invokeSecretCommand(
      { argv: REPORT_CHILD, injection: { name: "CUSTODY_CANARY", value: VALUE } },
      { cwd: folder },
    );
    requireMinimalEnvironment(named, { argv: [], cwd: folder });
    const inherited = await invokeSecretCommand(
      { argv: REPORT_CHILD, injection: { name: "CUSTODY_CANARY", value: VALUE } },
      {},
    );
    requireMinimalEnvironment(inherited, { argv: [], cwd: process.cwd() });
  });

  test("a binding that inherits the full parent environment, or runs another vector, fails the same assertions", async () => {
    // Run the child with the parent's whole environment, as a careless binding would.
    const proc = Bun.spawn([...REPORT_CHILD], {
      env: { ...process.env, CUSTODY_CANARY: VALUE },
      stdout: "pipe",
    });
    const careless = { stdout: await new Response(proc.stdout).text(), stderr: "", exitCode: 0 };
    expect(() => requireMinimalEnvironment(careless, { argv: [] })).toThrow(
      /every|CUSTODY_BINDING_FOREIGN_CANARY/,
    );
    expect(JSON.parse(careless.stdout).keys).toContain("CUSTODY_BINDING_FOREIGN_CANARY");
    // A binding that runs the matched vector through a shell hop that adds
    // one element: the child reports the vector it really received.
    const shell = await invokeSecretCommand(
      {
        argv: ["sh", "-c", 'exec "$@" extra-element', "sh", ...REPORT_CHILD],
        injection: { name: "CUSTODY_CANARY", value: VALUE },
      },
      {},
    );
    expect((JSON.parse(shell.stdout) as Report).argv).toEqual(["extra-element"]);
    expect(() => requireMinimalEnvironment(shell, { argv: [] })).toThrow(/extra-element/);
  });

  test("through the door: the run hands the bound operation the vector it matched", async () => {
    const vault = mkTemp();
    roots.push(vault);
    mkdirSync(join(vault, "Brain"), { recursive: true });
    setSecret(
      vault,
      {
        name: "api-key",
        value: VALUE,
        envVar: "CUSTODY_CANARY",
        allow: ["bun -e *"],
        agent: "tester",
        now: NOW,
      },
      restrictToOwner,
    );
    const ctx: SecretContext = {
      agent: "tester",
      now: NOW,
      protectToOwner: restrictToOwner,
      invoke: bindSecretInvocation(),
    };
    const result = await runWithSecret(vault, "api-key", [...REPORT_CHILD, "x y"], ctx);
    const report = JSON.parse(result.stdout.split("\n")[0]!) as Report;
    expect(report.argv).toEqual(["x y"]);
    expect(result.stdout).toContain("***REDACTED***");
    expect(result.stdout).not.toContain("CustodyCanary7042");
    expect(report.keys).not.toContain("CUSTODY_BINDING_FOREIGN_CANARY");
  });
});

describe("the warning channel of the owner-protection input", () => {
  const roots: string[] = [];

  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  /** A stand-in protection whose warning member records, branded the way tests may brand one. */
  function recording(): { protect: typeof restrictToOwner; warnings: string[] } {
    const warnings: string[] = [];
    const protect = Object.assign(() => true, {
      warn: (text: string) => warnings.push(text),
    }) as unknown as typeof restrictToOwner;
    return { protect, warnings };
  }

  test("the host warning member writes its text to standard error", () => {
    const written: string[] = [];
    const original = process.stderr.write.bind(process.stderr);
    (process.stderr as { write: unknown }).write = (chunk: string) => {
      written.push(chunk);
      return true;
    };
    try {
      restrictToOwner.warn("warning: a test line\n");
    } finally {
      (process.stderr as { write: unknown }).write = original;
    }
    expect(written).toEqual(["warning: a test line\n"]);
  });

  // POSIX-only: Windows applies the ACL through the owner-protection input instead of chmod.
  test.skipIf(IS_WINDOWS)(
    "a store mode that cannot be re-applied warns through the input, with the base text, and the read continues",
    () => {
      const vault = mkTemp();
      roots.push(vault);
      mkdirSync(join(vault, "Brain"), { recursive: true });
      setSecret(
        vault,
        { name: "api-key", value: VALUE, agent: "tester", now: NOW },
        restrictToOwner,
      );
      const file = join(vault, ".open-second-brain", "secrets", "secrets.json");
      chmodSync(file, 0o644);
      const { protect, warnings } = recording();
      const real = fs.chmodSync;
      const spy = spyOn(fs, "chmodSync").mockImplementation(((path: fs.PathLike, mode: fs.Mode) => {
        if (String(path) === file) throw new Error("synthetic mode refusal");
        return real(path, mode);
      }) as typeof fs.chmodSync);
      try {
        expect(listSecrets(vault, protect).map((meta) => meta.name)).toEqual(["api-key"]);
      } finally {
        spy.mockRestore();
      }
      expect(warnings).toEqual([
        `warning: could not re-apply owner-only mode to the secrets store: ${file}: synthetic mode refusal\n`,
      ]);
    },
  );

  test.skipIf(IS_WINDOWS)(
    "a keyfile mode that cannot be re-applied warns through the input, with the base text, and the load continues",
    () => {
      const vault = mkTemp();
      roots.push(vault);
      mkdirSync(join(vault, "Brain"), { recursive: true });
      setSecret(
        vault,
        { name: "api-key", value: VALUE, agent: "tester", now: NOW },
        restrictToOwner,
      );
      const keyfile = keyPath(vault, restrictToOwner);
      chmodSync(keyfile, 0o644);
      const { protect, warnings } = recording();
      const real = fs.chmodSync;
      const spy = spyOn(fs, "chmodSync").mockImplementation(((path: fs.PathLike, mode: fs.Mode) => {
        if (String(path) === keyfile) throw new Error("synthetic mode refusal");
        return real(path, mode);
      }) as typeof fs.chmodSync);
      try {
        setSecret(vault, { name: "second", value: VALUE, agent: "tester", now: NOW }, protect);
      } finally {
        spy.mockRestore();
      }
      const expected = `warning: could not re-apply owner-only modes to the secrets keyfile: ${keyfile}: synthetic mode refusal\n`;
      expect(warnings.length).toBeGreaterThan(0);
      expect(warnings.every((warning) => warning === expected)).toBe(true);
    },
  );

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a sync-exclusion marker that cannot be written warns through the input, with the base text, before the refusal",
    () => {
      const vault = mkTemp();
      roots.push(vault);
      mkdirSync(join(vault, "Brain"), { recursive: true });
      // A custody folder nobody can write: the first key operation cannot
      // drop its marker and says so before the keyfile create refuses.
      const dir = join(vault, ".open-second-brain", "secrets");
      mkdirSync(dir, { recursive: true });
      chmodSync(dir, 0o500);
      const { protect, warnings } = recording();
      try {
        expect(() =>
          setSecret(vault, { name: "api-key", value: VALUE, agent: "tester", now: NOW }, protect),
        ).toThrow(/EACCES|permission denied/);
      } finally {
        chmodSync(dir, 0o700);
      }
      expect(warnings).toHaveLength(1);
      expect(
        warnings[0]!.startsWith(
          `warning: could not write the sync-exclusion marker for the secrets directory: ${join(dir, ".gitignore")}: `,
        ),
      ).toBe(true);
      expect(warnings[0]!.endsWith("\n")).toBe(true);
      expect(existsSync(join(dir, ".gitignore"))).toBe(false);
      // The warning did not block: once the folder is writable the same call succeeds and drops the marker.
      setSecret(vault, { name: "api-key", value: VALUE, agent: "tester", now: NOW }, protect);
      expect(warnings).toHaveLength(1);
      expect(existsSync(join(dir, ".gitignore"))).toBe(true);
      expect(listSecrets(vault, protect).map((m) => m.name)).toEqual(["api-key"]);
    },
  );

  test("a keyfile restore that fails after a refused read-back warns through the input, with the base text", () => {
    const vault = mkTemp();
    roots.push(vault);
    mkdirSync(join(vault, "Brain"), { recursive: true });
    setSecret(vault, { name: "api-key", value: VALUE, agent: "tester", now: NOW }, restrictToOwner);
    unlockSecretKeyfile(vault, "phrase-one-7005", { agent: "tester", now: NOW }, restrictToOwner);
    const kp = keyPath(vault, restrictToOwner);
    const foreignEnvelope = readFileSync(kp, "utf8");
    // A fresh raw keyfile whose wrap lands an envelope wrapping another key.
    rmSync(kp);
    const { protect, warnings } = recording();
    writeFileSync(`${kp}.raw-tmp`, "occupied", { mode: 0o600 });
    expect(() =>
      wrapKeyfile(kp, "phrase-two-7006", Buffer.alloc(32, 3), protect, {
        write: (target) => writeFileSync(target, foreignEnvelope, { mode: 0o600 }),
      }),
    ).toThrow(/does not unwrap/);
    expect(warnings).toEqual([
      `warning: could not restore the raw keyfile after a failed read-back check: ${kp}: EEXIST: file already exists, open '${kp}.raw-tmp'\n`,
    ]);
    expect(existsSync(`${kp}.raw-tmp`)).toBe(false);
  });

  test.skipIf(IS_WINDOWS)(
    "a wrapped keyfile mode that cannot be re-applied warns through the input, with the base text",
    () => {
      const vault = mkTemp();
      roots.push(vault);
      mkdirSync(join(vault, "Brain"), { recursive: true });
      setSecret(
        vault,
        { name: "api-key", value: VALUE, agent: "tester", now: NOW },
        restrictToOwner,
      );
      const kp = keyPath(vault, restrictToOwner);
      const { protect, warnings } = recording();
      const real = fs.chmodSync;
      const spy = spyOn(fs, "chmodSync").mockImplementation(((path: fs.PathLike, mode: fs.Mode) => {
        if (String(path) === kp) throw new Error("synthetic mode refusal");
        return real(path, mode);
      }) as typeof fs.chmodSync);
      try {
        wrapKeyfile(kp, "phrase-three-7007", Buffer.alloc(32, 5), protect);
      } finally {
        spy.mockRestore();
      }
      expect(warnings).toEqual([
        `warning: could not re-apply owner-only mode to the wrapped keyfile: ${kp}: synthetic mode refusal\n`,
      ]);
    },
  );

  test("no custody file writes to a stream or names a process id, and the run starts no child itself", () => {
    const unit = join(import.meta.dir, "..", "..", "src", "core", "brain", "secrets");
    const files = readdirSync(unit)
      .filter((f) => f.endsWith(".ts"))
      .toSorted();
    expect(files).toEqual([
      "attestation-paths.ts",
      "bundle.ts",
      "context.ts",
      "crypto.ts",
      "device-token-path.ts",
      "envelope.ts",
      "exec.ts",
      "index.ts",
      "owner-copy.ts",
      "owner-only-copy.ts",
      "owner-protection.ts",
      "secret-ref.ts",
      "secret-resolver.ts",
      "store.ts",
      "sync-exposure.ts",
      "token-store.ts",
      "value-cipher.ts",
    ]);
    const sources = files.map((f) => [f, readFileSync(join(unit, f), "utf8")] as const);
    expect(
      sources.flatMap(([f, s]) =>
        /\bprocess\.(stderr|pid|stdout|cwd|exit|argv)\b/.test(s) ? [f] : [],
      ),
    ).toEqual([]);
    expect(sources.flatMap(([f, s]) => (/\bprocess\.env\b/.test(s) ? [f] : []))).toEqual([
      "envelope.ts",
      "secret-ref.ts",
      "secret-resolver.ts",
    ]);
    expect(
      sources.flatMap(([f, s]) =>
        /Bun\.spawn|node:child_process|child_process|\brequire\(/.test(s) ? [f] : [],
      ),
    ).toEqual(["secret-resolver.ts"]);
    expect(readFileSync(join(unit, "store.ts"), "utf8")).toContain(
      'randomBytes(8).toString("hex")',
    );
    expect(readFileSync(join(unit, "envelope.ts"), "utf8").split("\n").length).toBeLessThanOrEqual(
      729,
    );
  });
});
