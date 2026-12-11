/**
 * The once-per-lock report of a lock that cannot be released
 * (`withLocalLock`): one lock is one report however its path is written,
 * a later failure that only a removal by hand can clear is still told
 * after a passing one was, and the set that remembers the reported locks
 * stays bounded in a long-lived process.
 */
import { describe, expect, spyOn, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { withLocalLock } from "../../../src/core/store/local-lock.ts";

/** Run `fn` with stderr captured; return what was written. */
function said(fn: () => void): string {
  const stderr = spyOn(process.stderr, "write").mockImplementation(() => true);
  try {
    fn();
    return stderr.mock.calls.map((call) => String(call[0])).join("");
  } finally {
    stderr.mockRestore();
  }
}

/**
 * Take the lock of `target` and make its release fail with a refusal that
 * the age rule can clear: the folder that holds the lock directory turns
 * read-only while the lock is held, so its removal is refused (`EACCES`).
 */
function failRelease(target: string): void {
  const parent = dirname(resolve(target));
  try {
    withLocalLock(target, () => chmodSync(parent, 0o555), 0);
  } finally {
    chmodSync(parent, 0o755);
  }
  // The test's own clean-up of the directory the refused release left.
  rmSync(`${target}.lock`, { recursive: true, force: true });
}

function count(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

// A read-only folder refuses nothing to the superuser, and Windows has no such mode.
const canRefuse = process.platform !== "win32" && process.getuid?.() !== 0;

describe.skipIf(!canRefuse)("the report of a lock that cannot be released", () => {
  test("names one lock once, however its path is spelled", () => {
    const dir = mkdtempSync(join(tmpdir(), "o2b-release-key-"));
    try {
      mkdirSync(join(dir, "sub"));
      const plain = join(dir, "same.json");
      const roundabout = `${dir}/sub/../same.json`;
      const text = said(() => {
        failRelease(plain);
        failRelease(roundabout);
      });
      expect(count(text, "could not be released")).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("still tells a lock that needs removal by hand after a passing failure of it was told", () => {
    const dir = mkdtempSync(join(tmpdir(), "o2b-release-escalate-"));
    try {
      const target = join(dir, "escalate.json");
      const first = said(() => failRelease(target));
      expect(first).toContain("take it over");
      const second = said(() => {
        withLocalLock(target, () => writeFileSync(join(`${target}.lock`, "stray"), ""), 0);
      });
      expect(second).toContain("removed by hand");
      // The same escalation is told once.
      rmSync(`${target}.lock`, { recursive: true, force: true });
      const third = said(() => {
        withLocalLock(target, () => writeFileSync(join(`${target}.lock`, "stray"), ""), 0);
      });
      expect(third).toBe("");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("forgets the oldest lock once it has remembered many, so its memory stays bounded", () => {
    const dir = mkdtempSync(join(tmpdir(), "o2b-release-bound-"));
    try {
      const first = join(dir, "lock-first.json");
      const text = said(() => {
        failRelease(first);
        for (let i = 0; i < 300; i++) failRelease(join(dir, `lock-${i}.json`));
        failRelease(first);
      });
      expect(count(text, `${first}.lock could not be released`)).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
