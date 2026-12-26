/**
 * Tests for `inline-rewrite.ts` — atomic in-place annotation of
 * `@o2b` markers with `@o2b✓ [[sig-...]]` (inline form) and info-string
 * flip from `o2b` → `o2b-checked` (block form).
 */

import { afterEach, beforeEach, expect, describe, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { rewriteMarkers } from "../../src/core/brain/notes/inline-rewrite.ts";
import { discoverMarkers } from "../../src/core/brain/notes/inline.ts";
import { holdNote } from "../helpers/held-note.ts";

let tmp: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-inline-rewrite-"));
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

function writeTmp(name: string, content: string): string {
  const path = join(tmp, name);
  writeFileSync(path, content, "utf8");
  return path;
}

describe("rewriteMarkers (inline form)", () => {
  test("rewrites '@o2b ' to '@o2b✓ [[sig-...]] '", async () => {
    const path = writeTmp(
      "note.md",
      "Some text\n@o2b feedback negative topic=t principle=p\nMore text\n",
    );
    const markers = discoverMarkers(readFileSync(path, "utf8"));
    expect(markers.length).toBe(1);

    await rewriteMarkers(path, [{ marker: markers[0]!, signalId: "sig-2026-05-16-t" }]);

    const after = readFileSync(path, "utf8");
    expect(after).toMatch(
      /^@o2b✓ \[\[sig-2026-05-16-t\]\] feedback negative topic=t principle=p$/m,
    );
    expect(after).toMatch(/^Some text$/m);
    expect(after).toMatch(/^More text$/m);
  });

  test("re-running discoverMarkers after rewrite returns zero matches", async () => {
    const path = writeTmp("note.md", "@o2b feedback negative topic=t principle=p\n");
    const first = discoverMarkers(readFileSync(path, "utf8"));
    await rewriteMarkers(path, [{ marker: first[0]!, signalId: "sig-x" }]);
    const second = discoverMarkers(readFileSync(path, "utf8"));
    expect(second.length).toBe(0);
  });
});

test("a note another writer holds is not annotated", async () => {
  const text = "@o2b feedback negative topic=t principle=p\n";
  const path = writeTmp("note.md", text);
  const [marker] = discoverMarkers(text);
  const ops = [{ marker: marker!, signalId: "sig-x" }];
  const letGo = holdNote(path);
  try {
    expect(await rewriteMarkers(path, ops).then(() => "written", String)).toContain(
      "another writer on this machine holds it",
    );
    expect(readFileSync(path, "utf8")).toBe(text);
  } finally {
    letGo();
  }
  await rewriteMarkers(path, ops);
  expect(readFileSync(path, "utf8")).toContain("[[sig-x]]");
});

test("a marker that moved since it was found is left, and so is the one in its place", async () => {
  const text = "@o2b feedback negative topic=t principle=p\n";
  const [marker] = discoverMarkers(text);
  const moved = `@o2b feedback positive topic=new principle=q\n${text}`;
  const path = writeTmp("note.md", moved);
  const applied = await rewriteMarkers(path, [{ marker: marker!, signalId: "sig-x" }]);
  expect(applied.size).toBe(0);
  expect(readFileSync(path, "utf8")).toBe(moved);
});

test("a block whose lines changed since it was found is left, whatever its fence says", async () => {
  const block = (topic: string): string =>
    `\`\`\`o2b\nkind: feedback\nsignal: positive\ntopic: ${topic}\nprinciple: p\n\`\`\`\n`;
  const [marker] = discoverMarkers(block("old"));
  const op = { marker: marker!, signalId: "sig-x" };
  const path = writeTmp("note.md", block("new"));
  expect((await rewriteMarkers(path, [op])).size).toBe(0);
  expect(readFileSync(path, "utf8")).toBe(block("new"));

  // Other line ends are no other text.
  writeFileSync(path, block("old").replaceAll("\n", "\r\n"));
  expect([...(await rewriteMarkers(path, [op]))]).toEqual([op]);
  expect(readFileSync(path, "utf8")).toContain("[[sig-x]]");
});

describe("rewriteMarkers (block form)", () => {
  test("flips info-string o2b → o2b-checked and prepends '<!-- @o2b✓ [[id]] -->'", async () => {
    const path = writeTmp(
      "note.md",
      [
        "Before",
        "```o2b",
        "kind: feedback",
        "signal: positive",
        "topic: t",
        "principle: p",
        "```",
        "After",
        "",
      ].join("\n"),
    );
    const markers = discoverMarkers(readFileSync(path, "utf8"));
    expect(markers.length).toBe(1);

    await rewriteMarkers(path, [{ marker: markers[0]!, signalId: "sig-2026-05-16-t" }]);

    const after = readFileSync(path, "utf8");
    expect(after).toMatch(/^```o2b-checked$/m);
    expect(after).toMatch(/^<!-- @o2b✓ \[\[sig-2026-05-16-t\]\] -->$/m);
    // Body preserved.
    expect(after).toMatch(/^kind: feedback$/m);
    expect(after).toMatch(/^principle: p$/m);
    // Closing fence unchanged.
    expect(after).toMatch(/^```$/m);
  });

  test("block rewrite is idempotent (re-run yields no new markers)", async () => {
    const path = writeTmp(
      "note.md",
      ["```o2b", "kind: feedback", "signal: positive", "topic: t", "principle: p", "```", ""].join(
        "\n",
      ),
    );
    const first = discoverMarkers(readFileSync(path, "utf8"));
    await rewriteMarkers(path, [{ marker: first[0]!, signalId: "sig-x" }]);
    const second = discoverMarkers(readFileSync(path, "utf8"));
    expect(second.length).toBe(0);
  });
});

describe("rewriteMarkers — mixed and multiple", () => {
  test("processes multiple inline markers in order", async () => {
    const path = writeTmp(
      "note.md",
      [
        "@o2b feedback negative topic=a principle=pa",
        "...",
        "@o2b feedback positive topic=b principle=pb",
        "",
      ].join("\n"),
    );
    const markers = discoverMarkers(readFileSync(path, "utf8"));
    expect(markers.length).toBe(2);
    await rewriteMarkers(path, [
      { marker: markers[0]!, signalId: "sig-aaa" },
      { marker: markers[1]!, signalId: "sig-bbb" },
    ]);
    const after = readFileSync(path, "utf8");
    expect(after).toMatch(/@o2b✓ \[\[sig-aaa\]\] feedback negative topic=a/);
    expect(after).toMatch(/@o2b✓ \[\[sig-bbb\]\] feedback positive topic=b/);
  });

  test("handles mixed inline + block markers", async () => {
    const path = writeTmp(
      "note.md",
      [
        "@o2b feedback negative topic=a principle=pa",
        "",
        "```o2b",
        "kind: feedback",
        "signal: positive",
        "topic: b",
        "principle: pb",
        "```",
        "",
      ].join("\n"),
    );
    const markers = discoverMarkers(readFileSync(path, "utf8"));
    expect(markers.length).toBe(2);
    await rewriteMarkers(path, [
      { marker: markers[0]!, signalId: "sig-aaa" },
      { marker: markers[1]!, signalId: "sig-bbb" },
    ]);
    const after = readFileSync(path, "utf8");
    expect(after).toMatch(/^@o2b✓ \[\[sig-aaa\]\] feedback negative/m);
    expect(after).toMatch(/^```o2b-checked$/m);
    expect(after).toMatch(/^<!-- @o2b✓ \[\[sig-bbb\]\] -->$/m);
  });
});
