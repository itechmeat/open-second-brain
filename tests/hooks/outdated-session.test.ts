/**
 * The line to an agent whose session runs another Open Second Brain than
 * the one installed for its working folder (`hooks/lib/outdated-session.ts`,
 * spec `outdated-session-notice`).
 *
 * Every function takes the hook's code root, the running version and the
 * payload's working folder; the caches are temporary Claude Code homes
 * (`tests/helpers/installed-cache.ts`), so no test reads the real record.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  outdatedSessionLine,
  outdatedSessionText,
  promptOutdatedNotice,
  withOutdatedLine,
} from "../../hooks/lib/outdated-session.ts";
import {
  readOutdatedSessionNoticed,
  recordOutdatedSessionNoticed,
} from "../../hooks/lib/injection-ledger.ts";
import {
  HOST_CONTEXT_CEILING_CHARS,
  utf16Length,
  utf8Bytes,
} from "../../hooks/lib/host-context-ceiling.ts";
import {
  makeInstalledCache,
  projectEntry,
  userEntry,
  writePackage,
  type PluginCache,
} from "../helpers/installed-cache.ts";

const UPDATE_LINE =
  "Open Second Brain 2.3.2 is installed, this session runs 2.3.1: restart the session to run 2.3.2. " +
  "A reconnect of the servers or a resume in the same host process keeps 2.3.1.";
const ROLLBACK_LINE =
  "Open Second Brain 2.3.1 is installed, this session runs 2.3.2: restart the session to run 2.3.1. " +
  "A reconnect of the servers or a resume in the same host process keeps 2.3.2.";

let tmp: string;
let cache: PluginCache;
let work: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-outdated-session-"));
  cache = makeInstalledCache(join(tmp, "machine"));
  work = join(tmp, "work", "alpha");
  mkdirSync(work, { recursive: true });
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

describe("outdatedSessionLine", () => {
  test("after an update: the line of the design, byte for byte", () => {
    const own = cache.install("2.3.1");
    const next = cache.install("2.3.2");
    cache.record([userEntry(next)]);
    expect(outdatedSessionText("2.3.2", "2.3.1")).toBe(UPDATE_LINE);
    expect(outdatedSessionLine({ root: own, running: "2.3.1", cwd: work })).toBe(UPDATE_LINE);
  });

  test("after a rollback: the same line naming the older version as installed", () => {
    const old = cache.install("2.3.1");
    const own = cache.install("2.3.2");
    cache.record([userEntry(old)]);
    const line = outdatedSessionLine({ root: own, running: "2.3.2", cwd: work });
    expect(line).toBe(ROLLBACK_LINE);
    expect(line).not.toContain("update");
  });

  test("the working folder picks the entry: a project still on the session's version gets no line", () => {
    const own = cache.install("2.3.1");
    const next = cache.install("2.3.2");
    const beta = join(tmp, "work", "beta");
    mkdirSync(beta, { recursive: true });
    cache.record([userEntry(next), projectEntry(own, beta)]);
    expect(outdatedSessionLine({ root: own, running: "2.3.1", cwd: beta })).toBeNull();
    expect(outdatedSessionLine({ root: own, running: "2.3.1", cwd: work })).toBe(UPDATE_LINE);
  });

  test("no line for a current root", () => {
    const own = cache.install("2.3.1");
    cache.install("2.3.2");
    cache.record([userEntry(own)]);
    expect(outdatedSessionLine({ root: own, running: "2.3.1", cwd: work })).toBeNull();
  });

  test("no line for an unknown verdict: no record while the own folder is in place", () => {
    const own = cache.install("2.3.1");
    cache.install("2.3.2");
    expect(outdatedSessionLine({ root: own, running: "2.3.1", cwd: work })).toBeNull();
  });

  test("no line, and no throw, for a broken record or a root that is not there", () => {
    const own = cache.install("2.3.1");
    cache.install("2.3.2");
    writeFileSync(cache.recordPath, "{ this is not json");
    expect(outdatedSessionLine({ root: own, running: "2.3.1", cwd: work })).toBeNull();
    expect(outdatedSessionLine({ root: null, running: "2.3.1", cwd: work })).toBeNull();
    expect(
      outdatedSessionLine({ root: join(tmp, "nowhere"), running: "2.3.1", cwd: null }),
    ).toBeNull();
  });

  test("a checkout whose manifest names another version gets the line", () => {
    const checkout = join(tmp, "checkout");
    mkdirSync(checkout, { recursive: true });
    writePackage(checkout, "2.3.2");
    expect(outdatedSessionLine({ root: checkout, running: "2.3.1", cwd: work })).toBe(UPDATE_LINE);
  });
});

describe("withOutdatedLine", () => {
  test("puts the line first, alone when nothing else is said", () => {
    expect(withOutdatedLine(UPDATE_LINE, "", utf16Length)).toBe(UPDATE_LINE);
    expect(withOutdatedLine(UPDATE_LINE, "the digest", utf16Length)).toBe(
      `${UPDATE_LINE}\n\nthe digest`,
    );
    expect(withOutdatedLine(null, "the digest", utf16Length)).toBe("the digest");
  });

  test("a payload that fills the ceiling keeps the whole line first and stays under it", () => {
    for (const measure of [utf16Length, utf8Bytes]) {
      const full = Array.from({ length: 400 }, (_, i) => `line ${i} ${"x".repeat(30)}`).join("\n");
      const out = withOutdatedLine(UPDATE_LINE, full, measure);
      expect(out.startsWith(`${UPDATE_LINE}\n\n`)).toBe(true);
      expect(measure(out)).toBeLessThanOrEqual(HOST_CONTEXT_CEILING_CHARS);
    }
  });
});

describe("promptOutdatedNotice", () => {
  let vault: string;
  beforeEach(() => {
    vault = join(tmp, "vault");
    // A legacy vault keeps its machine state, the hook-state ledger included.
    mkdirSync(join(vault, "Brain"), { recursive: true });
  });

  /** One prompt: the notice, recorded in the ledger as the hook records it. */
  function prompt(
    root: string,
    sessionId: unknown = "session-one",
    nowMs = Date.now(),
  ): string | null {
    const notice = promptOutdatedNotice({
      root,
      running: "2.3.1",
      cwd: work,
      sessionId,
      ledgerVault: vault,
      nowMs,
    });
    if (notice.stamp !== null && typeof sessionId === "string") {
      recordOutdatedSessionNoticed(vault, sessionId, notice.stamp, nowMs);
    }
    return notice.line;
  }

  test("an outdated session gets the line once, and again for the next installed version", () => {
    const own = cache.install("2.3.1");
    cache.install("2.3.2");
    const third = cache.install("2.3.3");
    cache.record([userEntry(join(cache.pluginFolder, "2.3.2"))]);
    expect(prompt(own)).toBe(UPDATE_LINE);
    expect(prompt(own)).toBeNull();
    expect(prompt(own)).toBeNull();
    cache.record([userEntry(third)]);
    // A record rewritten within the same tick keeps its time: move it.
    const later = Math.floor(statSync(cache.recordPath).mtimeMs / 1000) + 5;
    utimesSync(cache.recordPath, later, later);
    expect(prompt(own)).toBe(outdatedSessionText("2.3.3", "2.3.1"));
    expect(prompt(own)).toBeNull();
  });

  test("no session id: no line and nothing recorded", () => {
    const own = cache.install("2.3.1");
    cache.record([userEntry(cache.install("2.3.2"))]);
    for (const sessionId of [undefined, "", "---"]) {
      const notice = promptOutdatedNotice({
        root: own,
        running: "2.3.1",
        cwd: work,
        sessionId,
        ledgerVault: vault,
      });
      expect(notice).toEqual({ line: null, stamp: null });
    }
  });

  test("the record is parsed again only after its file time or size changed", () => {
    const own = cache.install("2.3.1");
    const next = cache.install("2.3.2");
    const third = cache.install("2.3.3");
    // Whole seconds, so the test can give the rewritten record the same time.
    const at = Math.floor(Date.now() / 1000) - 60;
    cache.record([userEntry(next)]);
    utimesSync(cache.recordPath, at, at);
    expect(prompt(own)).toBe(UPDATE_LINE);
    const seen = statSync(cache.recordPath);
    expect(readOutdatedSessionNoticed(vault, "session-one")).toEqual({
      installed: "2.3.2",
      mtimeMs: seen.mtimeMs,
      size: seen.size,
      checkedAtMs: expect.any(Number),
      delivered: ["2.3.2"],
    });
    // The same size and the same time: the record is not read again, so
    // the move to 2.3.3 is not seen yet.
    cache.record([userEntry(third)]);
    utimesSync(cache.recordPath, at, at);
    expect(statSync(cache.recordPath).size).toBe(seen.size);
    expect(prompt(own)).toBeNull();
    // Its time moved: read again, and the line names 2.3.3.
    utimesSync(cache.recordPath, at + 5, at + 5);
    expect(prompt(own)).toBe(outdatedSessionText("2.3.3", "2.3.1"));
  });

  test("a current verdict stands at most a minute: a folder replaced in place is told on the next prompt after it", () => {
    const own = cache.install("2.3.1");
    cache.record([userEntry(own)]);
    const t0 = Date.now();
    expect(prompt(own, "session-one", t0)).toBeNull();
    // The host replaces the folder's code in place and leaves the record as it is.
    writePackage(own, "2.3.2");
    expect(prompt(own, "session-one", t0 + 30_000)).toBeNull();
    expect(prompt(own, "session-one", t0 + 61_000)).toBe(UPDATE_LINE);
    // An outdated verdict keeps its once-per-session rule.
    expect(prompt(own, "session-one", t0 + 200_000)).toBeNull();
  });

  test("a current session records what it read and gets no line", () => {
    const own = cache.install("2.3.1");
    cache.record([userEntry(own)]);
    expect(prompt(own)).toBeNull();
    expect(readOutdatedSessionNoticed(vault, "session-one")?.installed).toBeNull();
  });

  test("a broken record gives no line and no throw", () => {
    const own = cache.install("2.3.1");
    cache.install("2.3.2");
    writeFileSync(cache.recordPath, "{ cut off");
    expect(prompt(own)).toBeNull();
  });
});
