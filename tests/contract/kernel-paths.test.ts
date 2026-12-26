/**
 * The paths door `core/paths`: note paths under an explicit vault root
 * and time under an explicit observation instant. Every import of product
 * code goes through the door; the vaults are temporary directories.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join, parse, sep } from "node:path";

import {
  MS_PER_DAY,
  compactRunStampAt,
  fileAgeMs,
  isoDateAt,
  isoSecondAt,
  msToWholeDays,
  relativeAgeAt,
  resolveNotePathIn,
} from "../../src/core/paths/index.ts";
import type { NoteContext, TimeContext } from "../../src/core/paths/index.ts";
import * as pathsDoor from "../../src/core/paths/index.ts";
import { sourcesBelow } from "../helpers/shipped-sources.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const mkTemp = tempDirs();

const IS_WINDOWS = process.platform === "win32";
const NOTE = "note.md";
const MISSING_NOTE_ERROR = /note does not exist/;
const OUTSIDE_VAULT_ERROR = /outside the vault/;
const SECOND_MS = 1_000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
/** One millisecond before the first UTC midnight of 2026. */
const BEFORE_MIDNIGHT_MS = Date.UTC(2026, 0, 1) - 1;
const MIDNIGHT_MS = Date.UTC(2026, 0, 1);

/** A vault holding `note.md` and `dir/note.md`, each with its own body. */
function vault(label: string): string {
  const root = mkTemp(`o2b-kernel-paths-${label}-`);
  writeFileSync(join(root, NOTE), label);
  mkdirSync(join(root, "dir"));
  writeFileSync(join(root, "dir", NOTE), label);
  return root;
}

const at = (nowMs: number): TimeContext => ({ nowMs });

describe("explicit vault root", () => {
  test("alternating roots resolve under the root each call supplies", () => {
    const [a, b] = [vault("a"), vault("b")];
    const expectedA = realpathSync(join(a, "dir", NOTE));
    const expectedB = realpathSync(join(b, "dir", NOTE));
    const seen: string[] = [];
    const readable = (rel: string): boolean => {
      seen.push(rel);
      return true;
    };
    expect(resolveNotePathIn({ vaultRoot: a }, "dir/note.md", { readable })).toBe(expectedA);
    expect(resolveNotePathIn({ vaultRoot: b }, "dir/note.md", { readable })).toBe(expectedB);
    expect(resolveNotePathIn({ vaultRoot: a }, "dir/note.md", { readable })).toBe(expectedA);
    expect(seen).toEqual(["dir/note.md", "dir/note.md", "dir/note.md"]);
  });

  test("denying access in one call changes no later result", () => {
    const [a, b] = [vault("a"), vault("b")];
    expect(() => resolveNotePathIn({ vaultRoot: b }, NOTE, { readable: () => false })).toThrow(
      MISSING_NOTE_ERROR,
    );
    expect(resolveNotePathIn({ vaultRoot: a }, NOTE)).toBe(realpathSync(join(a, NOTE)));
    expect(resolveNotePathIn({ vaultRoot: b }, NOTE)).toBe(realpathSync(join(b, NOTE)));
  });

  test("an excluded note gets the error of an absent note", () => {
    const root = vault("a");
    const refused = () => resolveNotePathIn({ vaultRoot: root }, NOTE, { readable: () => false });
    const absent = () => resolveNotePathIn({ vaultRoot: root }, "absent.md");
    expect(refused).toThrow(MISSING_NOTE_ERROR);
    expect(absent).toThrow(MISSING_NOTE_ERROR);
  });

  test("an optional absent note resolves lexically under the root", () => {
    const root = vault("a");
    expect(resolveNotePathIn({ vaultRoot: root }, "absent.md", { mustExist: false })).toBe(
      join(root, "absent.md"),
    );
  });

  test("a lexical escape and an escaping directory link are refused even when existence is optional", () => {
    const root = vault("a");
    const outside = vault("outside");
    symlinkSync(outside, join(root, "link"), IS_WINDOWS ? "junction" : "dir");
    const optional = { mustExist: false } as const;
    expect(() => resolveNotePathIn({ vaultRoot: root }, "../x.md", optional)).toThrow(
      OUTSIDE_VAULT_ERROR,
    );
    expect(() => resolveNotePathIn({ vaultRoot: root }, `link/${NOTE}`, optional)).toThrow(
      OUTSIDE_VAULT_ERROR,
    );
  });

  test("an optional absent path below an escaping directory link resolves lexically, as the legacy resolver does", () => {
    const root = vault("a");
    const outside = vault("outside");
    symlinkSync(outside, join(root, "link"), IS_WINDOWS ? "junction" : "dir");
    expect(resolveNotePathIn({ vaultRoot: root }, "link/absent.md", { mustExist: false })).toBe(
      join(root, "link", "absent.md"),
    );
  });

  test("a missing context or a missing, non-string, empty, blank or relative root is refused", () => {
    const optional = { mustExist: false } as const;
    const invalid: ReadonlyArray<unknown> = [
      undefined,
      null,
      {},
      { vaultRoot: 7 },
      { vaultRoot: "" },
      { vaultRoot: "   " },
      { vaultRoot: "relative" },
      { vaultRoot: `relative${sep}vault` },
    ];
    for (const context of invalid) {
      expect(() => resolveNotePathIn(context as NoteContext, NOTE, optional)).toThrow();
    }
  });

  test.skipIf(IS_WINDOWS)("a colon in a POSIX filename is a filename under the root", () => {
    const root = vault("a");
    const name = "C:note.md";
    writeFileSync(join(root, name), "colon");
    expect(resolveNotePathIn({ vaultRoot: root }, name)).toBe(realpathSync(join(root, name)));
  });

  test.skipIf(IS_WINDOWS)(
    "the POSIX filesystem root qualifies and gets the resolver's own containment answer",
    () => {
      const { root } = parse(realpathSync(vault("a")));
      expect(() =>
        resolveNotePathIn({ vaultRoot: root }, "absent.md", { mustExist: false }),
      ).toThrow(OUTSIDE_VAULT_ERROR);
    },
  );

  test.skipIf(!IS_WINDOWS)(
    "Windows: drive-qualified roots qualify, drive-dependent ones are refused",
    () => {
      const root = vault("a");
      const drive = root.slice(0, 2);
      const optional = { mustExist: false } as const;
      expect(resolveNotePathIn({ vaultRoot: root }, NOTE)).toBe(realpathSync(join(root, NOTE)));
      const refusedRoots = [
        `${drive}${root.slice(3)}`,
        root.slice(2),
        drive,
        "\\\\server",
        "\\\\server\\",
      ];
      for (const vaultRoot of refusedRoots) {
        expect(() => resolveNotePathIn({ vaultRoot }, NOTE, optional)).toThrow();
      }
      for (const relPath of ["C:note.md", "D:note.md"]) {
        expect(() => resolveNotePathIn({ vaultRoot: root }, relPath, optional)).toThrow();
      }
    },
  );
});

describe("explicit observation time", () => {
  const operations: ReadonlyArray<readonly [string, (context: TimeContext) => string]> = [
    ["isoSecondAt", isoSecondAt],
    ["isoDateAt", isoDateAt],
    ["compactRunStampAt", compactRunStampAt],
    ["relativeAgeAt", (context) => relativeAgeAt(context, "not a timestamp")],
  ];
  const invalidContexts: ReadonlyArray<unknown> = [
    undefined,
    null,
    {},
    { nowMs: "0" },
    { nowMs: Number.NaN },
    { nowMs: Number.POSITIVE_INFINITY },
    { nowMs: Number.NEGATIVE_INFINITY },
    { nowMs: 1e20 },
  ];

  for (const [name, operation] of operations) {
    test(`${name} refuses a missing or invalid instant before it formats anything`, () => {
      for (const context of invalidContexts) {
        expect(() => operation(context as TimeContext)).toThrow();
      }
    });
  }

  test("epoch zero is a valid instant for all four operations", () => {
    expect(isoSecondAt(at(0))).toBe("1970-01-01T00:00:00Z");
    expect(isoDateAt(at(0))).toBe("1970-01-01");
    expect(compactRunStampAt(at(0))).toBe("1970-01-01-000000");
    expect(relativeAgeAt(at(0), "1970-01-01T00:00:00Z")).toBe("just now");
  });

  test("the day and run stamp change across midnight and change back", () => {
    const sequence = [BEFORE_MIDNIGHT_MS, MIDNIGHT_MS, BEFORE_MIDNIGHT_MS].map((nowMs) => [
      isoSecondAt(at(nowMs)),
      isoDateAt(at(nowMs)),
      compactRunStampAt(at(nowMs)),
    ]);
    expect(sequence).toEqual([
      ["2025-12-31T23:59:59Z", "2025-12-31", "2025-12-31-235959"],
      ["2026-01-01T00:00:00Z", "2026-01-01", "2026-01-01-000000"],
      ["2025-12-31T23:59:59Z", "2025-12-31", "2025-12-31-235959"],
    ]);
  });

  test("whole seconds are truncated at a minute boundary", () => {
    const lastMs = MIDNIGHT_MS + MINUTE_MS - 1;
    expect(isoSecondAt(at(lastMs))).toBe("2026-01-01T00:00:59Z");
    expect(compactRunStampAt(at(lastMs))).toBe("2026-01-01-000059");
    expect(isoSecondAt(at(lastMs + 1))).toBe("2026-01-01T00:01:00Z");
    expect(compactRunStampAt(at(lastMs + 1))).toBe("2026-01-01-000100");
  });

  test("one timestamp reads differently at each supplied instant", () => {
    const stamp = "2026-05-01T00:00:00Z";
    const base = Date.parse(stamp);
    const cases: ReadonlyArray<readonly [number, string]> = [
      [30 * SECOND_MS, "just now"],
      [5 * MINUTE_MS, "5m ago"],
      [3 * HOUR_MS, "3h ago"],
      [2 * MS_PER_DAY, "2d ago"],
      [14 * MS_PER_DAY, "2w ago"],
      [60 * MS_PER_DAY, "2mo ago"],
      [400 * MS_PER_DAY, "1y ago"],
    ];
    for (const [offset, label] of cases) {
      expect(relativeAgeAt(at(base + offset), stamp)).toBe(label);
    }
  });

  test("invalid timestamp text reads as empty and a future one as just now", () => {
    const nowMs = Date.parse("2026-05-01T00:00:00Z");
    expect(relativeAgeAt(at(nowMs), "not a timestamp")).toBe("");
    expect(relativeAgeAt(at(nowMs), "2026-06-01T00:00:00Z")).toBe("just now");
  });
});

describe("file age and whole days", () => {
  test("a missing file has no age, a future modification time a negative one", () => {
    const dir = mkTemp("o2b-kernel-paths-age-");
    const file = join(dir, NOTE);
    writeFileSync(file, "body");
    const nowMs = Date.parse("2026-05-01T00:00:00Z");
    utimesSync(file, (nowMs + HOUR_MS) / SECOND_MS, (nowMs + HOUR_MS) / SECOND_MS);
    expect(fileAgeMs(join(dir, "absent.md"), nowMs)).toBeNull();
    expect(fileAgeMs(file, nowMs)).toBe(-HOUR_MS);
  });

  test("negative fractional days round down", () => {
    expect(msToWholeDays(MS_PER_DAY - 1)).toBe(0);
    expect(msToWholeDays(-1)).toBe(-1);
    expect(msToWholeDays(-1.5 * MS_PER_DAY)).toBe(-2);
  });
});

/**
 * The names of maintenance and diagnostics with the value each had in the
 * file that declared it before the door held it. A help text, a tool schema
 * and a stored code spell these, so a changed value is a changed surface.
 */
const MAINTENANCE_AND_DIAGNOSTIC_NAMES = {
  HYGIENE_DETECTOR_IDS: [
    "conflicts",
    "dedup",
    "document-dedup",
    "freshness",
    "usefulness",
    "slug-collisions",
    "tags",
    "frontmatter-tags",
    "capture-scope",
  ],
  DEFAULT_SCAN_IDS: [
    "conflicts",
    "dedup",
    "freshness",
    "usefulness",
    "slug-collisions",
    "capture-scope",
  ],
  LANE_TASKS: ["dream", "reindex", "bridges", "clusters", "relink"],
  MAINTENANCE_BUSY_THRESHOLD: 5,
  MAINTENANCE_BUSY_MINUTES: 10,
  MAINTENANCE_BUSY_MINUTES_MAX: 1440,
  MAINTENANCE_BUSY_THRESHOLD_MAX: 10_000,
  MAINTENANCE_JOURNAL_CAP: 500,
  CUSTOM_TASK_MAX: 8,
  DEAD_WEIGHT_MAX_LIMIT: 500,
  LINT_CONSOLIDATE_KIND: {
    mergedLink: "fix-merged-link",
    staleStableDemotion: "demote-stale-stable",
  },
  ATTESTATION_CHECK_CODE: "attestation-stale-or-diverged",
  RECEIPT_CONTENT_DRIFT_CODE: "receipt-content-drift",
  GIT_TRACKED_DERIVED_STATE_CODE: "git-tracked-derived-state",
  STORE_SET_ASIDE_CODE: "store-set-aside",
  STORE_SHARD_CORRUPT_LINE_CODE: "store-shard-corrupt-line",
  ENTITY_QUOTE_VARIANT_COLLISION_CODE: "entity-quote-variant-collision",
  STORAGE_CAPACITY_WARN_CODE: "storage-capacity-warn",
  STORAGE_CAPACITY_CRITICAL_CODE: "storage-capacity-critical",
  STORAGE_CAPACITY_UNMEASURED_CODE: "storage-capacity-unmeasured",
  STORE_MISSING_CODE: "store-missing",
  STORAGE_WARN_PERCENT_DEFAULT: 80,
  STORAGE_CRITICAL_PERCENT_DEFAULT: 95,
  STORAGE_WARN_DAYS_DEFAULT: 30,
  STORAGE_CRITICAL_DAYS_DEFAULT: 7,
  BRAIN_CONFIG_SUPPORTED_VERSIONS: [1],
  STORAGE_ERROR_CODES: ["capacity_unmeasurable", "capacity_exhausted"],
} as const;

describe("the shared names of maintenance and diagnostics", () => {
  test("each keeps its value, and the error its name, code and details", () => {
    const door = pathsDoor as unknown as Record<string, unknown>;
    for (const [name, value] of Object.entries(MAINTENANCE_AND_DIAGNOSTIC_NAMES)) {
      expect({ [name]: door[name] }).toEqual({ [name]: value });
    }
    const error = new pathsDoor.StorageCapacityError("capacity_exhausted", "full", { tier: "x" });
    expect([error.name, error.code, error.message, error.details]).toEqual([
      "StorageCapacityError",
      "capacity_exhausted",
      "full",
      { tier: "x" },
    ]);
    expect(pathsDoor.isHygieneDetectorId("tags")).toBe(true);
    expect(pathsDoor.isHygieneDetectorId("tag")).toBe(false);
  });

  test("no other source file declares one of them", () => {
    const names = [
      ...Object.keys(MAINTENANCE_AND_DIAGNOSTIC_NAMES),
      "StorageCapacityError",
      "isHygieneDetectorId",
    ].join("|");
    const declaration = new RegExp(`^(?:export )?(?:const|class|function) (${names})\\b`, "gm");
    const twice = [...sourcesBelow("src"), ...sourcesBelow("hooks")]
      .filter((file) => !file.path.startsWith("src/core/paths/"))
      .flatMap((file) =>
        [...file.text.matchAll(declaration)].map((match) => `${file.path} ${match[1]}`),
      );
    expect(twice).toEqual([]);
  });
});
