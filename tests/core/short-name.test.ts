/**
 * The short-name rename: the code writes O2B spellings only, the released
 * spellings live in `src/core/short-name.ts` alone, and what a released
 * version left behind keeps working, read through the one parser of each
 * family (a second read or run changes nothing).
 */

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

import { discoverMarkers } from "../../src/core/brain/notes/inline.ts";
import { rewriteMarkers } from "../../src/core/brain/notes/inline-rewrite.ts";
import { scanPayloadReferences } from "../../src/core/upkeep/payload-inventory.ts";
import {
  mayHoldPayloadRef,
  PAYLOAD_REF_PREFIX,
  PAYLOAD_REF_RE,
  payloadIdFromRef,
  payloadRefFor,
} from "../../src/core/brain/payload-registry.ts";
import {
  envValue,
  PAYLOAD_SCHEME_WRITTEN,
  RELEASED_HERMES_JOB_PREFIXES,
  releasedJobName,
  SHORT_NAME_ENV,
  SHORT_NAME_JOBS,
  SHORT_NAME_SPELLINGS,
} from "../../src/core/short-name.ts";
import { listResources, listResourceTemplates } from "../../src/mcp/resources.ts";
import { parseUri } from "../../src/mcp/resources-shared.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { defaultConfigPath } from "../../src/core/config.ts";
import { payloadPort } from "../helpers/upkeep-ports.ts";

const ROOT = join(import.meta.dir, "..", "..");
const mkTemp = tempDirs();

/** The old short name, in any case, not inside a longer word. */
const RELEASED_NAME = /(?<![A-Za-z0-9])osb/i;

/**
 * Where the shipped source lives, and what it may hold: this suite and the
 * historical records (the changelog, the specs, the dated brainstorms and
 * plans, another tool's material) are not shipped source.
 */
const SKIPPED_PATHS: ReadonlySet<string> = new Set([
  ".git",
  ".apb",
  ".agents",
  ".ai-notes",
  ".claude",
  ".zvec-grep",
  "node_modules",
  "openspec",
  "tests",
  "docs/brainstorm",
  "docs/plans",
  "CHANGELOG.md",
  "bun.lock",
  "uv.lock",
]);

/** Files that hold a released spelling on purpose, and why. */
const ALLOWED: Readonly<Record<string, string>> = {
  "src/core/short-name.ts": "the table of released spellings",
  "plugins/opencode/open-second-brain.ts":
    "copied into opencode's plugin folder; reads the released environment names itself",
  "scripts/o2b-hook": "the hook launcher; reads the released plugin-root variable itself",
  "scripts/o2b-hook.cmd": "the Windows hook launcher; reads the released plugin-root variable",
  "openclaw/index.js": "generated from src, the table included",
};

function* shippedFiles(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    const rel = relative(ROOT, abs).split("\\").join("/");
    if (SKIPPED_PATHS.has(rel) || entry.name === "__pycache__") continue;
    if (entry.isDirectory()) yield* shippedFiles(abs);
    else if (entry.isFile()) yield rel;
  }
}

describe("the released short name in the shipped source", () => {
  test("stands only in the table and the files that cannot import it", () => {
    const offenders: string[] = [];
    let scanned = 0;
    for (const rel of shippedFiles(ROOT)) {
      if (Object.hasOwn(ALLOWED, rel)) continue;
      const bytes = readFileSync(join(ROOT, rel));
      if (bytes.includes(0)) continue;
      scanned++;
      const lines = bytes.toString("utf8").split("\n");
      for (let i = 0; i < lines.length; i++) {
        // The one released spelling this release still writes may be named
        // where the docs and texts say what a placeholder holds.
        const line = lines[i]!.replaceAll(PAYLOAD_SCHEME_WRITTEN, "");
        if (RELEASED_NAME.test(line)) offenders.push(`${rel}:${i + 1}`);
      }
    }
    expect(scanned).toBeGreaterThan(1000);
    expect(offenders).toEqual([]);
  });

  test("every released spelling differs from the current one, and the current ones say O2B", () => {
    for (const { current, released } of Object.values(SHORT_NAME_SPELLINGS)) {
      expect(current).toMatch(/o2b/i);
      expect(released).toMatch(RELEASED_NAME);
      expect(current.length).toBe(released.length);
    }
    for (const [current, released] of [
      ...Object.entries(SHORT_NAME_ENV),
      ...Object.entries(SHORT_NAME_JOBS),
    ]) {
      expect(current).toMatch(/o2b/i);
      expect(released).toMatch(RELEASED_NAME);
    }
    for (const prefix of RELEASED_HERMES_JOB_PREFIXES) expect(prefix).toMatch(RELEASED_NAME);
  });
});

describe("environment variables", () => {
  test("the current name wins; the released one is read when the current one is unset", () => {
    for (const [current, released] of Object.entries(SHORT_NAME_ENV) as Array<
      [keyof typeof SHORT_NAME_ENV, string]
    >) {
      expect(envValue({ [released]: "/old" }, current)).toBe("/old");
      expect(envValue({ [current]: "/new", [released]: "/old" }, current)).toBe("/new");
      expect(envValue({ [current]: "", [released]: "/old" }, current)).toBe("/old");
      expect(envValue({}, current)).toBeUndefined();
    }
  });
});

describe("recipe jobs", () => {
  test("a job names the one a released recipe installed, per vault suffix too", () => {
    expect(releasedJobName("o2b-reindex")).toBe(SHORT_NAME_JOBS["o2b-reindex"]);
    expect(releasedJobName("o2b-maintenance-1a2b3c4d")).toBe(
      `${SHORT_NAME_JOBS["o2b-maintenance"]}-1a2b3c4d`,
    );
    expect(releasedJobName("probe-runner")).toBeNull();
  });
});

describe("a note marker in the released spelling", () => {
  const { markerSigil, markerFence, checkedFence } = SHORT_NAME_SPELLINGS;

  test("is captured, rewritten to the current sentinel, and a second scan finds nothing", async () => {
    const note = join(mkTemp("o2b-short-name-note-"), "Daily.md");
    writeFileSync(
      note,
      [
        "# Day",
        `${markerSigil.released} feedback negative topic=old-inline principle="kept from a release"`,
        "",
        "```" + markerFence.released,
        "kind: feedback",
        "signal: positive",
        "topic: old-block",
        "principle: a block a release wrote",
        "```",
        "",
      ].join("\n"),
    );
    const markers = discoverMarkers(readFileSync(note, "utf8"));
    expect(markers.map((m) => [m.shape, m.topic])).toEqual([
      ["inline", "old-inline"],
      ["block", "old-block"],
    ]);
    await rewriteMarkers(
      note,
      markers.map((marker, n) => ({ marker, signalId: `sig-${n}` })),
    );
    const rewritten = readFileSync(note, "utf8");
    expect(rewritten).toContain(`${markerSigil.current}✓ [[sig-0]] feedback negative`);
    expect(rewritten).toContain("```" + checkedFence.current + "\n");
    expect(rewritten).toContain(`<!-- ${markerSigil.current}✓ [[sig-1]] -->`);
    expect(RELEASED_NAME.test(rewritten)).toBe(false);
    expect(discoverMarkers(rewritten)).toEqual([]);
  });

  test("a sentinel or a checked fence a release wrote is skipped, as before", () => {
    const text = [
      `${markerSigil.released}✓ [[sig-old]] feedback negative topic=t principle=p`,
      "```" + checkedFence.released,
      "kind: feedback",
      "signal: positive",
      "topic: t",
      "principle: p",
      "```",
    ].join("\n");
    expect(discoverMarkers(text)).toEqual([]);
  });
});

describe("a payload reference in the released scheme", () => {
  const sha = "a".repeat(64);
  const released = `${SHORT_NAME_SPELLINGS.payloadScheme.released}${sha}`;

  test("names the same payload as the current scheme does", () => {
    expect(payloadIdFromRef(released)).toBe(sha);
    expect(payloadIdFromRef(`${SHORT_NAME_SPELLINGS.payloadScheme.current}${sha}`)).toBe(sha);
    expect(mayHoldPayloadRef(`[payload: ${released} chars=9]`)).toBe(true);
    expect([...`[payload: ${released} chars=9]`.matchAll(PAYLOAD_REF_RE)].map((m) => m[1])).toEqual(
      [sha],
    );
  });

  test("is the scheme a new reference is still written with, the one 2.5.2 collects by", () => {
    // A machine on 2.5.2 sharing the vault keeps a payload only when its
    // garbage collection finds a referrer by its own pattern.
    const releasedPattern = /osb-payload:\/\/([a-f0-9]{64})/g;
    expect(PAYLOAD_REF_PREFIX).toBe(PAYLOAD_SCHEME_WRITTEN);
    expect(PAYLOAD_SCHEME_WRITTEN).toBe(SHORT_NAME_SPELLINGS.payloadScheme.released);
    const written = `[payload: ${payloadRefFor(sha)} chars=9]`;
    expect([...written.matchAll(releasedPattern)].map((m) => m[1])).toEqual([sha]);
  });

  test("the referrer scan counts a reference of either scheme, read after read", () => {
    const vault = mkTemp("o2b-short-name-payload-");
    const other = "b".repeat(64);
    writeFileSync(join(vault, "Recalled.md"), `A turn: [payload: ${released} chars=9]\n`);
    writeFileSync(
      join(vault, "Later.md"),
      `A turn: [payload: ${SHORT_NAME_SPELLINGS.payloadScheme.current}${other} chars=9]\n`,
    );
    for (const _scan of [1, 2]) {
      expect(
        [...scanPayloadReferences(vault, defaultConfigPath(), payloadPort).refs.keys()].toSorted(),
      ).toEqual([sha, other]);
    }
    expect(readFileSync(join(vault, "Recalled.md"), "utf8")).toContain(released);
  });
});

describe("a resource URI in the released scheme", () => {
  test("reads the same resource; the list names only the current scheme", () => {
    const { current, released } = SHORT_NAME_SPELLINGS.resourceScheme;
    for (const path of [
      "lessons",
      "status",
      "preferences/active",
      "digest/latest",
      "log/2026-06-01",
    ]) {
      expect(parseUri(`${released}${path}`)).toEqual(parseUri(`${current}${path}`));
    }
    const uris = [
      ...listResources().map((r) => r.uri),
      ...listResourceTemplates().map((t) => t.uriTemplate),
    ];
    expect(uris.length).toBeGreaterThan(0);
    for (const uri of uris) expect(uri.startsWith(current)).toBe(true);
  });
});
