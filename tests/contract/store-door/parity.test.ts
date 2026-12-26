/**
 * The rules the engine keeps a copy of agree with the ones they came from
 * (design Decisions 1 and 5): the envelope check gives the verdicts it
 * gave before the move on the same valid and invalid corpus, a record the
 * legacy writer builds verifies, the identifier grammars equal the host
 * predicates declaration by declaration and on hard cases, and every key
 * the engine sorts is in code-unit order.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript-api";

import { isUsableLocalDeviceId } from "../../../src/core/config.ts";
import { isValidDeviceId, isWindowsReservedDeviceId } from "../../../src/core/paths/index.ts";
import { compareCodeUnits } from "../../../src/core/store/compare.ts";
import * as legacyEnvelope from "../../../src/core/store/envelope.ts";
import {
  isUlid,
  listShardFiles,
  prepareRecords,
  shardRelPath,
  verifyEnvelope,
} from "../../../src/core/store-engine/index.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import { appendShard, line, record } from "./fixtures.ts";

const mkTemp = tempDirs();

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..", "..");

interface CorpusCase {
  readonly name: string;
  readonly input: unknown;
  readonly verdict: {
    readonly ok: boolean;
    readonly reason?: string;
    readonly unknownVersion?: number;
  };
}

/** Captured from `verifyEnvelope` before the check moved into the engine. */
const CORPUS = JSON.parse(
  readFileSync(resolve(HERE, "envelope-corpus.json"), "utf8"),
) as ReadonlyArray<CorpusCase>;

function verdictOf(input: unknown): CorpusCase["verdict"] {
  const check = verifyEnvelope(input);
  if (check.ok) return { ok: true };
  return {
    ok: false,
    reason: check.reason,
    ...(check.unknownVersion !== undefined ? { unknownVersion: check.unknownVersion } : {}),
  };
}

describe("the envelope check after the move", () => {
  test("the corpus holds valid and invalid lines", () => {
    expect(CORPUS.filter((c) => c.verdict.ok).length).toBeGreaterThan(2);
    expect(CORPUS.filter((c) => !c.verdict.ok).length).toBeGreaterThan(20);
  });

  for (const c of CORPUS) {
    test(`gives the captured verdict: ${c.name}`, () => {
      expect(verdictOf(c.input)).toEqual(c.verdict);
    });
  }

  test("the legacy export is the engine's check", () => {
    expect(legacyEnvelope.verifyEnvelope).toBe(verifyEnvelope);
  });

  test("a record the legacy writer builds verifies, inline and nested", () => {
    for (const body of [{}, { a: 1 }, { nested: { z: [1, "two"], a: null } }]) {
      const built = record({ device: "laptop-1", physical: 1_700_000_000_000, id: 3, body });
      expect(verifyEnvelope(JSON.parse(JSON.stringify(built)))).toEqual({
        ok: true,
        record: JSON.parse(JSON.stringify(built)),
      });
      expect(built.sum).toBe(legacyEnvelope.bodyChecksum(built.body));
    }
  });
});

/** The text of the top-level statement that declares `name`. */
function declaration(file: string, name: string): string {
  const path = resolve(REPO, file);
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest);
  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === name) {
      return statement.getText(source);
    }
    if (ts.isVariableStatement(statement)) {
      for (const d of statement.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.name.text === name) return statement.getText(source);
      }
    }
  }
  throw new Error(`${file} declares no ${name}`);
}

describe("the identifier grammars equal the host predicates", () => {
  const ENGINE = "src/core/store-engine/ids.ts";

  for (const name of [
    "DEVICE_ID_RE",
    "WINDOWS_RESERVED_DEVICE_NAME_RE",
    "isValidDeviceId",
    "isWindowsReservedDeviceId",
    "isUsableLocalDeviceId",
  ]) {
    test(`${name} reads as in src/core/paths/config-values.ts`, () => {
      expect(declaration(ENGINE, name)).toBe(declaration("src/core/paths/config-values.ts", name));
    });
  }

  const devices = [
    "a",
    "laptop-1",
    "-a",
    "A",
    "a_b",
    "sync-conflict",
    "sync-conflict-x",
    "nul",
    "con",
    "lpt9",
    "x".repeat(32),
    "x".repeat(33),
  ];

  test("a shard key takes exactly the device ids the host predicate takes", () => {
    for (const device of devices) {
      const keyed = (() => {
        try {
          shardRelPath({ stream: "events" }, device, "2026-01");
          return true;
        } catch {
          return false;
        }
      })();
      expect([device, keyed]).toEqual([device, isValidDeviceId(device)]);
    }
    expect(devices.filter((d) => isWindowsReservedDeviceId(d))).toEqual(["nul", "con", "lpt9"]);
    expect(isUsableLocalDeviceId("nul", "win32")).toBe(false);
    expect(isUsableLocalDeviceId("nul", "linux")).toBe(true);
  });

  test("isUlid takes canonical ULIDs only", () => {
    expect(isUlid("01HZX5K6V3N1A2B3C4D5E6F7G8")).toBe(true);
    for (const bad of [
      "01hzx5k6v3n1a2b3c4d5e6f7g8",
      "81HZX5K6V3N1A2B3C4D5E6F7G8",
      "01HZX5K6V3N1A2B3C4D5E6F7G",
      "01HZX5K6V3N1A2B3C4D5E6F7GI",
      7,
      null,
    ]) {
      expect(isUlid(bad)).toBe(false);
    }
  });
});

describe("engine keys sort in code-unit order", () => {
  test("a listing sorts its keys as compareCodeUnits does", () => {
    const root = mkTemp("o2b-door-order-");
    const devices = ["b-2", "a-10", "a-9", "z", "0"];
    for (const device of devices) {
      for (const name of ["2026-01.jsonl", "2026-01.zz.jsonl", "2025-12.jsonl"]) {
        appendShard(
          root,
          "shared",
          `events/${device}/${name}`,
          line({ device, physical: 1, id: 1 }),
        );
      }
    }
    const rels = listShardFiles(resolve(root, "shared"), { stream: "events" }).map((e) => e.rel);
    expect(rels).toHaveLength(15);
    expect(rels).toEqual(rels.toSorted(compareCodeUnits));
  });

  test("conflicting ids report in code-unit order", () => {
    const a = record({ device: "d", physical: 5, id: 40, body: { v: 1 } });
    const b = record({ device: "d", physical: 5, id: 7, body: { v: 1 } });
    const prepared = prepareRecords([
      a,
      { ...a, body: { v: 2 }, sum: legacyEnvelope.bodyChecksum({ v: 2 }) },
      b,
      { ...b, body: { v: 3 }, sum: legacyEnvelope.bodyChecksum({ v: 3 }) },
    ]);
    const ids = prepared.conflicts.map((c) => c.id);
    expect(ids).toEqual(ids.toSorted(compareCodeUnits));
    expect(ids).toHaveLength(2);
  });
});
