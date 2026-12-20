/**
 * Protocol checks of secret custody with actual temporary files, beside the
 * model's replay: a crash loses held authority and a retry works; two
 * competing writer processes keep both writes under the writer lock; an aged
 * writer lock that no operation holds is taken over by the next writer and
 * released while the other caller's process lives (a holder inside its
 * critical section is not driven: the lock is held only inside one synchronous
 * operation, `mapping.md`); a crash between a temporary file and its rename, or between a
 * store write and its audit record, leaves the durable state whole; a value
 * split across the redaction scan window leaves no fragment; and key
 * protection failures keep the stored bytes and the metadata without
 * starting an invocation. Every call goes through the door.
 */
import { describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  SecretStoreLockedError,
  keyPath,
  listSecrets,
  lockSecretKeyfile,
  runWithSecret,
  setSecret,
  storeLockedForThisProcess,
  unlockSecretKeyfile,
} from "../../../src/core/brain/secrets/index.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { fakeCredential } from "../../helpers/fake-credentials.ts";
import { ConformanceSession } from "./conformance.ts";

const NOW = new Date("2026-06-05T10:00:00Z");
const REMOVE_TREE = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 } as const;
const step = (act: string, who = "-", vault = "-", key = "-", n = 0) => ({
  act,
  who,
  vault,
  key,
  n,
});

function freshRoot(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function freshVault(root: string, name = "vault"): string {
  const dir = join(root, name);
  mkdirSync(join(dir, "Brain"), { recursive: true });
  return dir;
}

const secretsDir = (session: ConformanceSession, vault: string): string =>
  join(session.vaults[vault]!, ".open-second-brain", "secrets");

function lockLeftovers(session: ConformanceSession, vault: string): string[] {
  const parent = join(session.vaults[vault]!, ".open-second-brain");
  if (!existsSync(parent)) return [];
  return readdirSync(parent)
    .filter((name) => name.endsWith(".lock") || name.startsWith(".o2b-lock-take-"))
    .toSorted();
}

const auditDir = (session: ConformanceSession, vault: string): string =>
  join(session.vaults[vault]!, "Brain", "log", "secret-custody");

/** The audit files of a vault, so a crash before the audit append can be stood for. */
function snapshotAudit(session: ConformanceSession, vault: string): Map<string, string> {
  const dir = auditDir(session, vault);
  const files = new Map<string, string>();
  if (!existsSync(dir)) return files;
  for (const file of readdirSync(dir)) files.set(file, readFileSync(join(dir, file), "utf8"));
  return files;
}

function restoreAudit(
  session: ConformanceSession,
  vault: string,
  before: Map<string, string>,
): void {
  const dir = auditDir(session, vault);
  for (const file of readdirSync(dir))
    if (!before.has(file)) rmSync(join(dir, file), { force: true });
  for (const [file, text] of before) writeFileSync(join(dir, file), text);
}

async function withSession<T>(
  initial: string,
  use: (s: ConformanceSession) => Promise<T>,
): Promise<T> {
  const session = await ConformanceSession.create(initial);
  try {
    return await use(session);
  } finally {
    await session.cleanup();
  }
}

describe("secret custody protocol checks over temporary files", () => {
  test("a crash loses held authority and a retry unlocks and runs", async () => {
    await withSession("wrapped", async (session) => {
      await session.step(step("unlock", "c1", "v1"));
      expect([...session.heldOf("c1")]).toEqual(["v1"]);
      await session.crash();
      expect([...session.heldOf("c1")]).toEqual([]);
      await session.step(step("requestInvoke", "c1", "v1", "echo", 0));
      await session.step(step("unlock", "c1", "v1"));
      await session.step(step("requestInvoke", "c1", "v1", "echo", 0));
      expect(session.observations.map((o) => o.executed)).toEqual([false, true]);
    });
  }, 60_000);

  test("two competing writer processes keep both writes and release the lock", async () => {
    await withSession("fresh", async (session) => {
      await Promise.all([
        session.run("c1", {
          cmd: "save",
          vault: "v1",
          name: "writer-one",
          value: fakeCredential("CustodyCompete", "One", "9301"),
        }),
        session.run("c2", {
          cmd: "save",
          vault: "v1",
          name: "writer-two",
          value: fakeCredential("CustodyCompete", "Two", "9302"),
        }),
      ]);
      await session.run("c1", { cmd: "observe" });
      expect(session.latest["v1"]!.names).toEqual(["canary", "writer-one", "writer-two"]);
      expect(lockLeftovers(session, "v1")).toEqual([]);
    });
  }, 60_000);

  test("an aged lock no operation holds is taken over by the next writer and released while the other caller lives", async () => {
    await withSession("fresh", async (session) => {
      await session.run("c1", { cmd: "observe" });
      const lock = `${secretsDir(session, "v1")}.lock`;
      rmSync(lock, REMOVE_TREE);
      mkdirSync(lock, { recursive: true });
      const old = new Date(Date.now() - 60_000);
      utimesSync(lock, old, old);
      await session.run("c2", {
        cmd: "save",
        vault: "v1",
        name: "writer-taken",
        value: fakeCredential("CustodyTakeover", "Taken", "9401"),
      });
      await session.run("c1", {
        cmd: "save",
        vault: "v1",
        name: "writer-holder",
        value: fakeCredential("CustodyTakeover", "Holder", "9402"),
      });
      expect(session.latest["v1"]!.names).toEqual(["canary", "writer-holder", "writer-taken"]);
      expect(lockLeftovers(session, "v1")).toEqual([]);
    });
  }, 60_000);

  test("crashes between a temporary file and its rename leave the old store readable", async () => {
    await withSession("fresh", async (session) => {
      for (const vault of ["v1", "v2"]) {
        writeFileSync(
          join(secretsDir(session, vault), "secrets.json.tmp"),
          '{"version":1,"secrets":{',
          { mode: 0o600 },
        );
        writeFileSync(
          join(secretsDir(session, vault), "mcp-tokens.json.tmp"),
          '{"version":1,"tokens":{',
          { mode: 0o600 },
        );
      }
      await session.crash();
      expect([session.latest["v1"]!.names, session.latest["v2"]!.names]).toEqual([
        ["canary"],
        ["canary"],
      ]);
      expect(session.latest["v1"]!.lastUsed).toBeNull();
      await session.step(step("requestInvoke", "c1", "v1", "echo", 1));
      expect(session.observations[0]!.executed).toBe(true);
      expect(session.latest["v1"]!.lastUsed).not.toBeNull();
      expect(session.latest["v2"]!.lastUsed).toBeNull();
    });
  }, 60_000);

  test("crashes between a store write and its audit record keep the write and audit the retry", async () => {
    await withSession("fresh", async (session) => {
      const before = snapshotAudit(session, "v1");
      const audited = session.latest["v1"]!.audit;
      await session.step(step("wrap", "c1", "v1"));
      restoreAudit(session, "v1", before);
      await session.crash();
      expect(session.latest["v1"]!.keyForm).toBe("wrapped");
      expect(session.latest["v1"]!.audit).toEqual(audited);
      expect([...session.heldOf("c1")]).toEqual([]);
      await session.step(step("unlock", "c1", "v1"));
      expect([...session.heldOf("c1")]).toEqual(["v1"]);
      expect(session.latest["v1"]!.audit).toEqual([...audited, "secret_unlocked"]);
      const tokens = snapshotAudit(session, "v2");
      await session.step(step("revoke", "c1", "v2"));
      restoreAudit(session, "v2", tokens);
      await session.crash();
      expect(session.latest["v2"]!.token?.status).toBe("revoked");
      await session.step(step("requestAuth", "c1", "v2", "current"));
      expect(session.observations.at(-1)!.authorized).toBe(false);
    });
  }, 60_000);

  test("a stored value split across the redaction scan window leaves no fragment and the truncation marker", async () => {
    const WINDOW = 1024 * 1024;
    const root = freshRoot("o2b-custody-window-");
    try {
      const vault = freshVault(root);
      const value = fakeCredential("Custody", "Window", "Canary", "9901");
      setSecret(
        vault,
        {
          name: "canary",
          value,
          envVar: "CUSTODY_KEY",
          allow: ["tool *"],
          agent: "tester",
          now: NOW,
        },
        restrictToOwner,
      );
      const pad = "p".repeat(WINDOW - "safe ".length - 4);
      const invoke = (request: {
        readonly injection: { readonly value: string };
      }): Promise<{
        readonly stdout: string;
        readonly stderr: string;
        readonly exitCode: number;
      }> => {
        const injected = request.injection.value;
        return Promise.resolve({
          stdout: `safe ${pad}${injected}\n`,
          stderr: `warn ${pad}${injected}\n`,
          exitCode: 7,
        });
      };
      const result = await runWithSecret(vault, "canary", ["tool", "echo"], {
        agent: "tester",
        now: NOW,
        protectToOwner: restrictToOwner,
        invoke,
      });
      for (const stream of [result.stdout, result.stderr]) {
        expect(stream.includes(value)).toBe(false);
        expect(stream.includes(value.slice(0, 4))).toBe(false);
        expect(stream.includes(value.slice(-4))).toBe(false);
        expect(stream.length).toBeGreaterThan(WINDOW);
        expect(stream).toContain("***SCAN_TRUNCATED***");
      }
    } finally {
      rmSync(root, REMOVE_TREE);
    }
  });

  test("key protection failures keep stored bytes, metadata and refusal", async () => {
    const root = freshRoot("o2b-custody-protect-");
    try {
      const vault = freshVault(root);
      const value = fakeCredential("CustodyProtect", "Canary", "9201");
      setSecret(
        vault,
        {
          name: "canary",
          value,
          envVar: "CUSTODY_KEY",
          allow: ["tool *"],
          agent: "tester",
          now: NOW,
        },
        restrictToOwner,
      );
      const passphrase = fakeCredential("CustodyPass", "Phrase", "9202");
      const other = fakeCredential("CustodyOther", "Phrase", "9203");
      unlockSecretKeyfile(vault, passphrase, { agent: "tester", now: NOW }, restrictToOwner);
      lockSecretKeyfile(vault, { agent: "tester", now: NOW }, restrictToOwner);
      expect(storeLockedForThisProcess(vault, restrictToOwner)).toBe(true);
      const kp = keyPath(vault, restrictToOwner);
      const before = readFileSync(kp);
      expect(() =>
        unlockSecretKeyfile(vault, other, { agent: "tester", now: NOW }, restrictToOwner),
      ).toThrow(/passphrase/);
      expect(readFileSync(kp).equals(before)).toBe(true);
      const requests: unknown[] = [];
      await expect(
        runWithSecret(vault, "canary", ["tool", "echo"], {
          agent: "tester",
          now: NOW,
          protectToOwner: restrictToOwner,
          invoke: (request) => {
            requests.push(request);
            return Promise.resolve({ stdout: "", stderr: "", exitCode: 0 });
          },
        }),
      ).rejects.toBeInstanceOf(SecretStoreLockedError);
      expect(requests).toEqual([]);
      expect(listSecrets(vault, restrictToOwner).map((meta) => meta.name)).toEqual(["canary"]);
      // Bytes that are not an envelope are refused as a corrupt keyfile and stay.
      writeFileSync(kp, "not an envelope");
      expect(() =>
        unlockSecretKeyfile(vault, passphrase, { agent: "tester", now: NOW }, restrictToOwner),
      ).toThrow(/keyfile is corrupt/);
      expect(readFileSync(kp, "utf8")).toBe("not an envelope");
      expect(listSecrets(vault, restrictToOwner).map((meta) => meta.name)).toEqual(["canary"]);
    } finally {
      rmSync(root, REMOVE_TREE);
    }
  });
});
