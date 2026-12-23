import { afterEach, beforeEach, describe, expect, test } from "bun:test";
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
import { basename, dirname, join, relative } from "node:path";

import type { NoteContradictionFinding } from "../../../src/core/paths/index.ts";
import { parseLogDay } from "../../../src/core/brain/log.ts";
import { tensionsDir } from "../../../src/core/brain/paths.ts";
import {
  confirmTension,
  detectTensions,
  dismissTension,
  listTensions,
  listUnresolvedTensions,
  persistTension,
  resolveTension,
  showTension,
  TENSION_STATUS,
  TENSION_TYPE,
  TensionError,
  tensionDedupKey,
  tensionWarningsForContextItems,
} from "../../../src/core/claims/tensions.ts";
import {
  REMOTE_DENY_VISIBILITY_TOKEN as RESERVED,
  strictestVisibility,
} from "../../../src/core/graph/visibility.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { useUnshardedLegacyLog } from "../../helpers/device-id.ts";
import { resolveAgentName } from "../../../src/core/config.ts";
import { TRANSPORT_REACH } from "../../../src/core/graph/transport-reach.ts";
import { isPathReadableAtReach } from "../../../src/core/sources/provenance/reach-read.ts";
import { readLanePage, writeLanePage } from "../../../src/core/store/lane-pages.ts";
import { makeLaneEnv } from "../lanes/fixtures/lane-env.ts";

let vault: string;

// The tension log events are read from the un-sharded day log.
useUnshardedLegacyLog();

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-tensions-"));
  // The legacy layout: tension pages under `Brain/` (a bare vault is store-only).
  mkdirSync(join(vault, "Brain"), { recursive: true });
});
afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

/** Two notes with high token overlap and opposite stance (a negation particle). */
const TABS: ReadonlyArray<{ id: string; text: string }> = [
  { id: "pref-tabs", text: "Always use tabs for indentation in source files." },
  { id: "pref-spaces", text: "Never use tabs for indentation in source files." },
];

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function finding(): NoteContradictionFinding {
  return {
    aId: "pref-tabs",
    bId: "pref-spaces",
    subject: "for indentation source tabs use",
    jaccard: 0.6,
    aSign: "positive",
    bSign: "negative",
    aQuote: "Always use tabs for indentation in source files.",
    bQuote: "Never use tabs for indentation in source files.",
    action: "ask_user",
  };
}

describe("tensionDedupKey", () => {
  test("is stable and pair-order independent", () => {
    const f = finding();
    const swapped: NoteContradictionFinding = {
      ...f,
      aId: f.bId,
      bId: f.aId,
      aSign: f.bSign,
      bSign: f.aSign,
      aQuote: f.bQuote,
      bQuote: f.aQuote,
    };
    expect(tensionDedupKey(f)).toBe(tensionDedupKey(swapped));
  });

  test("changes when the stance signature changes", () => {
    const f = finding();
    const flipped: NoteContradictionFinding = { ...f, aSign: "negative", bSign: "positive" };
    expect(tensionDedupKey(f)).not.toBe(tensionDedupKey(flipped));
  });

  test("uses printable space separators and no control bytes", () => {
    // Guards against control characters (e.g. NUL) leaking into the
    // dedup_key that is written verbatim into tension note frontmatter -
    // such bytes make the Markdown note binary to grep/git and break the
    // Syncthing-safe, human-readable contract.
    const key = tensionDedupKey(finding());
    expect(key).toBe("pref-spaces pref-tabs negative-positive");
  });
});

describe("persistTension", () => {
  test("creates a tension note in open state with subjects and stances", () => {
    const res = persistTension(vault, finding(), { resolveAgentName, agent: "tester" });
    expect(res.created).toBe(true);
    expect(res.record.type).toBe(TENSION_TYPE);
    expect(res.record.status).toBe(TENSION_STATUS.open);
    expect(res.record.subjectA).toBe("pref-spaces");
    expect(res.record.subjectB).toBe("pref-tabs");
    expect(existsSync(res.record.path)).toBe(true);

    const raw = readFileSync(res.record.path, "utf8");
    expect(raw).toContain("_status: open");
    expect(raw).toContain(`type: ${TENSION_TYPE}`);
  });

  test("logs a tension event on creation", () => {
    persistTension(vault, finding(), { resolveAgentName, agent: "tester" });
    const events = parseLogDay(vault, today()).entries.filter((e) => e.eventType === "tension");
    expect(events.length).toBe(1);
  });

  test("re-detection of the same pair updates the existing note instead of duplicating", () => {
    const first = persistTension(vault, finding(), { resolveAgentName, agent: "tester" });
    const second = persistTension(vault, finding(), { resolveAgentName, agent: "tester" });
    expect(second.created).toBe(false);
    expect(second.record.slug).toBe(first.record.slug);
    expect(second.record.detectedCount).toBe(2);

    const files = readdirSync(tensionsDir(vault)).filter((n) => n.endsWith(".md"));
    expect(files.length).toBe(1);
  });

  test("re-detection preserves a manual status transition", () => {
    const first = persistTension(vault, finding(), { resolveAgentName, agent: "tester" });
    confirmTension(vault, first.record.slug, { resolveAgentName, agent: "tester" });
    const again = persistTension(vault, finding(), { resolveAgentName, agent: "tester" });
    expect(again.record.status).toBe(TENSION_STATUS.confirmed);
  });
});

describe("detectTensions", () => {
  test("consumes the contradiction detector and persists one tension", () => {
    const res = detectTensions(vault, TABS, { resolveAgentName, jaccard: 0.3, agent: "tester" });
    expect(res.created).toBe(1);
    expect(res.records.length).toBe(1);
    expect(listTensions(vault).length).toBe(1);
  });

  test("re-running detection does not duplicate", () => {
    detectTensions(vault, TABS, { resolveAgentName, jaccard: 0.3, agent: "tester" });
    const second = detectTensions(vault, TABS, { resolveAgentName, jaccard: 0.3, agent: "tester" });
    expect(second.created).toBe(0);
    expect(second.updated).toBe(1);
    expect(listTensions(vault).length).toBe(1);
  });
});

describe("state machine transitions", () => {
  test("open -> confirmed logs an event and stays unresolved", () => {
    const { record } = persistTension(vault, finding(), { resolveAgentName, agent: "tester" });
    const confirmed = confirmTension(vault, record.slug, { resolveAgentName, agent: "tester" });
    expect(confirmed.status).toBe(TENSION_STATUS.confirmed);
    const events = parseLogDay(vault, today()).entries.filter((e) => e.eventType === "tension");
    // one on create + one on confirm
    expect(events.length).toBe(2);
    expect(listUnresolvedTensions(vault).length).toBe(1);
  });

  test("open -> dismissed drops it from the unresolved set", () => {
    const { record } = persistTension(vault, finding(), { resolveAgentName, agent: "tester" });
    dismissTension(vault, record.slug, {
      resolveAgentName,
      agent: "tester",
      reason: "not a real conflict",
    });
    expect(showTension(vault, record.slug)!.status).toBe(TENSION_STATUS.dismissed);
    expect(listUnresolvedTensions(vault).length).toBe(0);
  });

  test("open -> resolved drops it from the unresolved set", () => {
    const { record } = persistTension(vault, finding(), { resolveAgentName, agent: "tester" });
    resolveTension(vault, record.slug, {
      resolveAgentName,
      agent: "tester",
      reason: "merged the two rules",
    });
    expect(showTension(vault, record.slug)!.status).toBe(TENSION_STATUS.resolved);
    expect(listUnresolvedTensions(vault).length).toBe(0);
  });

  test("an invalid transition raises a typed error", () => {
    const { record } = persistTension(vault, finding(), { resolveAgentName, agent: "tester" });
    resolveTension(vault, record.slug, { resolveAgentName, agent: "tester" });
    expect(() => confirmTension(vault, record.slug, { resolveAgentName, agent: "tester" })).toThrow(
      TensionError,
    );
    expect(() => resolveTension(vault, record.slug, { resolveAgentName, agent: "tester" })).toThrow(
      TensionError,
    );
  });

  test("a transition on an unknown slug raises a typed error", () => {
    expect(() =>
      confirmTension(vault, "does-not-exist", { resolveAgentName, agent: "tester" }),
    ).toThrow(TensionError);
  });
});

describe("tensionWarningsForContextItems", () => {
  test("warns for an included subject of an unresolved tension", () => {
    persistTension(vault, finding(), { resolveAgentName, agent: "tester" });
    const warnings = tensionWarningsForContextItems(vault, ["pref-tabs", "pref-unrelated"]);
    expect(warnings.length).toBe(1);
    expect(warnings[0]).toContain("pref-tabs");
  });

  test("emits nothing when no included item is a tension subject", () => {
    persistTension(vault, finding(), { resolveAgentName, agent: "tester" });
    expect(tensionWarningsForContextItems(vault, ["pref-unrelated"]).length).toBe(0);
  });

  test("emits nothing for a dismissed or resolved tension", () => {
    const { record } = persistTension(vault, finding(), { resolveAgentName, agent: "tester" });
    dismissTension(vault, record.slug, { resolveAgentName, agent: "tester" });
    expect(tensionWarningsForContextItems(vault, ["pref-tabs", "pref-spaces"]).length).toBe(0);
  });
});

describe("strictestVisibility", () => {
  test("the reserved token on either side wins alone", () => {
    expect(strictestVisibility([RESERVED, "team"], [])).toEqual([RESERVED]);
    expect(strictestVisibility(["team"], [RESERVED])).toEqual([RESERVED]);
  });

  test("a default-visibility side takes the other side's tokens", () => {
    expect(strictestVisibility([], ["team"])).toEqual(["team"]);
    expect(strictestVisibility(["team"], [])).toEqual(["team"]);
    expect(strictestVisibility([], [])).toEqual([]);
  });

  test("two tagged sides keep the shared tokens, or the reserved token when none is shared", () => {
    expect(strictestVisibility(["team", "ops"], ["ops", "qa"])).toEqual(["ops"]);
    expect(strictestVisibility(["team"], ["qa"])).toEqual([RESERVED]);
  });
});

describe.each(["legacy", "store"] as const)("a tension page a person marked (%s)", (mode) => {
  test("keeps its marks when it is seen again and when it is confirmed", () => {
    const lane = makeLaneEnv(mode);
    try {
      const { path } = persistTension(lane.vault, finding(), { resolveAgentName }).record;
      const page = readLanePage(lane.vault, path)!;
      const held = { visibility: [RESERVED], owner: "someone", house_key: "kept" };
      writeLanePage(lane.vault, path, { ...page.frontmatter, ...held }, page.body, {
        overwrite: true,
      });
      const slug = basename(path, ".md").replace("tension-", "");
      for (const change of [
        () => persistTension(lane.vault, finding(), { resolveAgentName }),
        () => confirmTension(lane.vault, slug, { resolveAgentName }),
      ]) {
        change();
        expect(readLanePage(lane.vault, path)!.frontmatter).toMatchObject(held);
        expect(
          isPathReadableAtReach(
            lane.vault,
            relative(lane.vault, path),
            TRANSPORT_REACH.remote,
            new Map(),
          ),
        ).toBe(false);
      }
    } finally {
      lane.cleanup();
    }
  });
});

describe("a tension page that is there and does not read as a tension", () => {
  test.skipIf(CHMOD_CANNOT_DENY)("one that cannot be read is left as it is", () => {
    const { path } = persistTension(vault, finding(), { resolveAgentName }).record;
    const before = readFileSync(path, "utf8");
    chmodSync(path, 0o000);
    try {
      expect(() => persistTension(vault, finding(), { resolveAgentName })).toThrow();
    } finally {
      chmodSync(path, 0o600);
    }
    expect(readFileSync(path, "utf8")).toBe(before);
  });

  test("one whose type was changed by hand keeps what a person added", () => {
    const { path } = persistTension(vault, finding(), { resolveAgentName }).record;
    writeFileSync(
      path,
      readFileSync(path, "utf8").replace(
        `type: ${TENSION_TYPE}\n`,
        "type: other\nvisibility: private\nhouse_key: kept\n",
      ),
    );
    const again = persistTension(vault, finding(), { resolveAgentName });
    expect(again.record.visibility).toEqual([RESERVED]);
    const text = readFileSync(path, "utf8");
    expect(text).toContain(`type: ${TENSION_TYPE}\n`);
    expect(text).toContain("house_key: kept");
    expect(
      isPathReadableAtReach(vault, relative(vault, path), TRANSPORT_REACH.remote, new Map()),
    ).toBe(false);
  });
});

test.skipIf(CHMOD_CANNOT_DENY)(
  "a pass over a page that cannot be read says which one and writes nothing",
  () => {
    const { path, slug } = persistTension(vault, finding(), { resolveAgentName }).record;
    const notes = [
      { id: "aa-wrap", text: "Always wrap lines at eighty columns." },
      { id: "ab-wrap", text: "Never wrap lines at eighty columns." },
      ...TABS,
    ];
    chmodSync(path, 0o000);
    try {
      expect(() => detectTensions(vault, notes, { resolveAgentName, jaccard: 0.3 })).toThrow(
        TensionError,
      );
    } finally {
      chmodSync(path, 0o600);
    }
    expect(readdirSync(dirname(path))).toEqual([`tension-${slug}.md`]);
  },
);
