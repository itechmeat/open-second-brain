/**
 * Heal-enrichment runner (Brain lifecycle suite, Feature 6) - safety
 * properties: the Brain root AND the standard excluded dirs (.git /
 * .obsidian / .trash / .stversions) are never rewritten, and a page is
 * never linked to its own title or aliases.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runHealEnrichment } from "../../../src/core/upkeep/heal-run.ts";
import {
  createSafeguard,
  SafeguardTimeoutError,
} from "../../../src/core/brain/policy/safeguard.ts";
import type { Safeguard } from "../../../src/core/integrity/index.ts";

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-heal-run-"));
});
afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function note(rel: string, content: string): string {
  const p = join(vault, rel);
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, content, "utf8");
  return p;
}

describe("runHealEnrichment safety", () => {
  test("links exact mentions in ordinary user pages", () => {
    note("Notes/Acme.md", "---\ntitle: Acme\n---\nThe Acme page.\n");
    const ref = note("Notes/ref.md", "---\ntitle: Ref\n---\nwe rely on Acme daily\n");
    const result = runHealEnrichment(vault);
    expect(result.enriched).toBeGreaterThanOrEqual(1);
    expect(readFileSync(ref, "utf8")).toContain("[[Acme]]");
  });

  test("never rewrites pages under .obsidian / .stversions / .trash", () => {
    note("Notes/Acme.md", "---\ntitle: Acme\n---\nThe Acme page.\n");
    const obsidian = note(".obsidian/snippets/note.md", "mentions Acme here");
    const stversion = note(".stversions/old.md", "mentions Acme here");
    const trash = note(".trash/gone.md", "mentions Acme here");
    runHealEnrichment(vault);
    expect(readFileSync(obsidian, "utf8")).not.toContain("[[Acme]]");
    expect(readFileSync(stversion, "utf8")).not.toContain("[[Acme]]");
    expect(readFileSync(trash, "utf8")).not.toContain("[[Acme]]");
  });

  test("never rewrites pages under the Brain root", () => {
    note("Notes/Acme.md", "---\ntitle: Acme\n---\nx\n");
    const brainPage = note("Brain/preferences/pref-x.md", "mentions Acme here");
    runHealEnrichment(vault);
    expect(readFileSync(brainPage, "utf8")).not.toContain("[[Acme]]");
  });

  test("does not link a page to its own alias", () => {
    // ego.md has title Ego and an alias "Acme"; it must not link its own
    // alias even though another page also references "Acme".
    const ego = note(
      "Notes/ego.md",
      "---\ntitle: Ego\naliases:\n  - Acme\n---\nThis Acme note is mine.\n",
    );
    runHealEnrichment(vault);
    expect(readFileSync(ego, "utf8")).not.toContain("[[Acme]]");
  });
});

describe("what heal keeps on a page", () => {
  test("adds the title and the link and leaves every other byte", () => {
    note("Blue Lamp.md", "---\ntitle: Blue Lamp\n---\n\nA lamp.\n");
    const block =
      "# my own comment\nlocation:\n  city: Lyon\n  hotel: 'Grand'\nitems:\n" +
      "  - name: tent\n    price: 90\nsummary: |\n  line one\n  line two\n";
    const titled = note("Trip.md", `---\ntitle: Trip\n${block}---\n\nWe took the Blue Lamp.\n\n`);
    const untitled = note(
      "Plan.md",
      `\uFEFF---\n${block}---\n# Plan\n\nBring the Blue Lamp.`.replaceAll("\n", "\r\n"),
    );
    expect(runHealEnrichment(vault)).toMatchObject({ enriched: 2, skipped: [] });
    expect(readFileSync(titled, "utf8")).toBe(
      `---\ntitle: Trip\n${block}---\n\nWe took the [[Blue Lamp]].\n\n`,
    );
    expect(readFileSync(untitled, "utf8")).toBe(
      `\uFEFF---\n${block}title: Plan\n---\n# Plan\n\nBring the [[Blue Lamp]].`.replaceAll(
        "\n",
        "\r\n",
      ),
    );
  });

  test("leaves a page it cannot change safely and says why", () => {
    note("Blue Lamp.md", "---\ntitle: Blue Lamp\n---\n\nA lamp.\n");
    const open = note("Open.md", "---\nstatus: draft\n\nThe Blue Lamp.\n");
    const latin = join(vault, "Latin.md");
    writeFileSync(latin, Buffer.from("---\ntitle: Caf\xe9\n---\nThe Blue Lamp.\n", "latin1"));
    const list = note("List.md", "---\ntitle:\n  - One\n  - Two\n---\n# Other\n");
    const before = [open, latin, list].map((path) => readFileSync(path));

    const result = runHealEnrichment(vault);
    expect(result.enriched).toBe(0);
    expect(result.skipped.map((page) => page.path).toSorted()).toEqual([latin, open].toSorted());
    expect([open, latin, list].map((path) => readFileSync(path))).toEqual(before);
  });
});

describe("where the deadline is actually honoured", () => {
  /** A guard that never trips and counts how often it was consulted. */
  function countingGuard(): { guard: Safeguard; count: () => number } {
    let seen = 0;
    return {
      guard: Object.freeze({
        operation: "dream",
        timeoutMs: null,
        checkpoint: () => {
          seen += 1;
        },
      }),
      count: () => seen,
    };
  }

  test("the phrase build is consulted before, not only after", () => {
    // Two pages, so the arithmetic distinguishes a per-page checkpoint
    // from a per-phase one. The run consults the guard:
    //
    //   1x after the listing walk (uninterruptible, so bounded on exit),
    //   Px in the index loop,
    //   1x before prepareHealPhrases (uninterruptible, so bounded on
    //     entry - this is the one that was missing, which left the sort
    //     and regex-escape of every title and alias in the vault sitting
    //     between two checkpoints),
    //   Px in the rewrite loop.
    //
    // 2 * P + 2. Before the fix it was 2 * P + 1, and the phrase build
    // ran unconditionally no matter how long the budget had been gone.
    note("Notes/Acme.md", "---\ntitle: Acme\n---\nThe Acme page.\n");
    note("Notes/ref.md", "---\ntitle: Ref\n---\nwe rely on Acme daily\n");
    const { guard, count } = countingGuard();
    const result = runHealEnrichment(vault, { safeguard: guard });
    expect(result.scanned).toBe(2);
    expect(count()).toBe(2 * result.scanned + 2);
  });

  test("an already-elapsed budget stops before the phrase build", () => {
    note("Notes/Acme.md", "---\ntitle: Acme\n---\nThe Acme page.\n");
    const ref = note("Notes/ref.md", "---\ntitle: Ref\n---\nwe rely on Acme daily\n");
    expect(() => runHealEnrichment(vault, { safeguard: trippedGuard() })).toThrow(
      SafeguardTimeoutError,
    );
    // Nothing rewritten: the stop is at a boundary, before any write.
    expect(readFileSync(ref, "utf8")).not.toContain("[[Acme]]");
  });
});

/** A guard whose deadline is already in the past on its first check. */
function trippedGuard(): Safeguard {
  let calls = 0;
  return createSafeguard({
    operation: "dream",
    timeoutMs: 1,
    now: () => {
      calls += 1;
      return calls === 1 ? 0 : 1_000;
    },
  });
}

test("an open page is not linked by the title or alias of a private page", () => {
  const head = "title: Ada Clinic\naliases: [adac]";
  note("Health/visit.md", `---\nvisibility: private\n${head}\n---\nx\n`);
  note("Notes/Acme.md", "---\ntitle: Acme\n---\nx\n");
  const text = "Ada Clinic, adac and Acme\n";
  const open = note("Notes/open.md", `---\ntitle: Open\n---\n${text}`);
  const hidden = note("Notes/hidden.md", `---\ntitle: Hidden\naccess: private\n---\n${text}`);
  runHealEnrichment(vault);
  expect(readFileSync(open, "utf8")).toEndWith("Ada Clinic, adac and [[Acme]]\n");
  expect(readFileSync(hidden, "utf8")).toEndWith("[[Ada Clinic]], [[adac]] and [[Acme]]\n");

  // An open page that carries the same title makes it a name an open page may use.
  note("Notes/other.md", "---\ntitle: Ada Clinic\n---\nx\n");
  runHealEnrichment(vault);
  expect(readFileSync(open, "utf8")).toEndWith("[[Ada Clinic]], adac and [[Acme]]\n");
});
