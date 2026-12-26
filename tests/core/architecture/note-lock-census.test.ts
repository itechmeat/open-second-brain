/**
 * Every call that edits a page in place (`writeEditedPage`,
 * `editPageFrontmatter` of `src/core/vault.ts`) either takes the lock of
 * the note (`withNoteLock`) or edits pages below `Brain/` alone, and is
 * then listed with its reason. A new editor of vault notes that forgets
 * the lock can write over what another process has just reported as
 * applied; it fails here.
 */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Glob } from "bun";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");

/** Editors of pages below `Brain/` alone, each with what it edits. */
const BRAIN_PAGES_ONLY: Readonly<Record<string, string>> = {
  "src/core/brain/doctor/health/remediation.ts": "the content hash of a preference page",
  "src/core/brain/link-graph/orphan-repair.ts": "the session link of a signal page",
  "src/core/delivery/pin.ts": "the pin of a preference page",
  "src/core/repairs/authored-at-backfill.ts": "the date of a signal page",
  "src/core/rules/expiration-set.ts": "the expiry of a preference or signal page",
};

const EDIT_RE = /(?<!function )\b(?:writeEditedPage|editPageFrontmatter)\(/g;

/** The text of the call whose open bracket is the last character of `match`. */
function callText(text: string, start: number, open: number): string {
  let depth = 0;
  for (let at = open; at < text.length; at++) {
    if (text[at] === "(") depth++;
    else if (text[at] === ")" && --depth === 0) return text.slice(start, at + 1);
  }
  return text.slice(start);
}

test("every page editor holds the note's lock or edits Brain pages alone", () => {
  const without = new Set<string>();
  let held = 0;
  for (const found of new Glob("src/**/*.ts").scanSync({ cwd: REPO_ROOT })) {
    const file = found.replaceAll("\\", "/");
    if (file === "src/core/vault.ts") continue;
    const text = readFileSync(join(REPO_ROOT, file), "utf8");
    for (const match of text.matchAll(EDIT_RE)) {
      const call = callText(text, match.index, match.index + match[0].length - 1);
      if (call.includes("withNoteLock")) held++;
      else without.add(file);
    }
  }
  expect([...without].toSorted()).toEqual(Object.keys(BRAIN_PAGES_ONLY).toSorted());
  expect(held).toBeGreaterThan(10);
});
