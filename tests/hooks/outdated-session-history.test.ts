/**
 * The prompt hook's notice keeps the versions it was given for apart from
 * the latest verdict (`hooks/lib/outdated-session.ts`, design D4.2; spec
 * `outdated-session-notice` "The prompt hook says it once per session"): a
 * prompt that reads the record while the host rewrites it gives no verdict,
 * and the record read whole again must not repeat a line already given.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { outdatedSessionText, promptOutdatedNotice } from "../../hooks/lib/outdated-session.ts";
import {
  readOutdatedSessionNoticed,
  recordOutdatedSessionNoticed,
} from "../../hooks/lib/injection-ledger.ts";
import { makeInstalledCache, userEntry, type PluginCache } from "../helpers/installed-cache.ts";

let tmp: string;
let cache: PluginCache;
let work: string;
let vault: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-outdated-history-"));
  cache = makeInstalledCache(join(tmp, "machine"));
  work = join(tmp, "work", "alpha");
  vault = join(tmp, "vault");
  mkdirSync(work, { recursive: true });
  // A legacy vault keeps its machine state, the hook-state ledger included.
  mkdirSync(join(vault, "Brain"), { recursive: true });
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

/** One prompt of the session at `nowMs`: the notice, recorded as the hook records it. */
function prompt(root: string, nowMs: number): string | null {
  const notice = promptOutdatedNotice({
    root,
    running: "2.3.1",
    cwd: work,
    sessionId: "session-one",
    ledgerVault: vault,
    nowMs,
  });
  if (notice.stamp !== null)
    recordOutdatedSessionNoticed(vault, "session-one", notice.stamp, nowMs);
  return notice.line;
}

/** Gives the record the file time `seconds`, so each rewrite is read again. */
function touchRecord(seconds: number): void {
  utimesSync(cache.recordPath, seconds, seconds);
}

describe("the prompt hook's notice and a record read while it is rewritten", () => {
  test("a line given for 2.3.2 is not given again once the record reads whole again", () => {
    const own = cache.install("2.3.1");
    const next = cache.install("2.3.2");
    const at = Math.floor(Date.now() / 1000) - 600;
    const t0 = Date.now();
    cache.record([userEntry(next)]);
    touchRecord(at);
    const whole = readFileSync(cache.recordPath, "utf8");
    expect(prompt(own, t0)).toBe(outdatedSessionText("2.3.2", "2.3.1"));

    // The host is rewriting the record: one prompt reads it cut off.
    writeFileSync(cache.recordPath, whole.slice(0, 20));
    touchRecord(at + 10);
    expect(prompt(own, t0 + 1_000)).toBeNull();
    expect(readOutdatedSessionNoticed(vault, "session-one")?.installed).toBeNull();

    // The same record, whole again.
    writeFileSync(cache.recordPath, whole);
    touchRecord(at + 20);
    expect(prompt(own, t0 + 2_000)).toBeNull();
    // And past the minute a verdict with no line stands.
    touchRecord(at + 30);
    expect(prompt(own, t0 + 120_000)).toBeNull();
  });

  test("a version not yet told is still told after such a gap", () => {
    const own = cache.install("2.3.1");
    const next = cache.install("2.3.2");
    const third = cache.install("2.3.3");
    const at = Math.floor(Date.now() / 1000) - 600;
    const t0 = Date.now();
    cache.record([userEntry(next)]);
    touchRecord(at);
    expect(prompt(own, t0)).toBe(outdatedSessionText("2.3.2", "2.3.1"));
    writeFileSync(cache.recordPath, "{ cut off");
    touchRecord(at + 10);
    expect(prompt(own, t0 + 1_000)).toBeNull();
    cache.record([userEntry(third)]);
    touchRecord(at + 20);
    expect(prompt(own, t0 + 2_000)).toBe(outdatedSessionText("2.3.3", "2.3.1"));
    expect(prompt(own, t0 + 3_000)).toBeNull();
  });
});
