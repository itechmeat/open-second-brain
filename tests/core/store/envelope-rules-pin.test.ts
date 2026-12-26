/**
 * The pin of the envelope check's source. The hooks remember which shard
 * bytes passed `verifyEnvelope` (the store engine's verified-prefix memory,
 * `src/core/store-engine/prefix-trust.ts`)
 * under `ENVELOPE_RULES_VERSION` and the store format, across releases, and
 * skip the check for those bytes. A change to any part of the check could
 * let an old "verified" answer stand for a line the new check refuses, so
 * every part is pinned here and a change fails until the rules version is
 * bumped (then every machine checks every line once more).
 *
 * The parts, and why each one decides a verdict:
 *
 *  - `src/core/store-engine/envelope.ts`, whole: `verifyEnvelope` itself,
 *    the label, kind and sum rules, the depth bound, `isBlobRef`,
 *    `bodyChecksum` and the rules version. The check moved here from
 *    `src/core/store/envelope.ts` with the store engine; only its imports
 *    and the writer's record building changed, which the verdict corpus
 *    `tests/contract/store-door/envelope-corpus.json`, checked by
 *    `tests/contract/store-door/parity.test.ts`, proves (the same valid and
 *    invalid lines get the same verdicts), so the rules version did not
 *    move;
 *  - `src/core/integrity/digest.ts`, whole: `canonicalJson` and `sha256Hex`,
 *    the text a body's checksum is taken over and the hash;
 *  - `src/core/store-engine/layout.ts`: `STORE_FORMAT_VERSION` (the only
 *    version a line may carry), `ENVELOPE_FIELDS` (the fields a line must
 *    have), `BLOB_REF_KEY` and `BLOB_REF_BYTES_KEY` (the shape of a blob
 *    reference, whose hash must equal `sum`), `STORE_BODY_MAX_DEPTH`;
 *  - `src/core/store-engine/hlc.ts`: `HLC_RE` and `parseHlc` (a valid `hlc`);
 *  - `src/core/store-engine/ids.ts`: `ULID_RE` and `isUlid` (a valid `id`
 *    and `topic`), `DEVICE_ID_RE` and `isValidDeviceId` (a valid `device`).
 *    Their declarations are the ones `src/core/store/ulid.ts` and
 *    `src/core/paths/config-values.ts` held, digest for digest;
 *  - `src/core/paths/config-values.ts`: `DEVICE_ID_RE` and
 *    `isValidDeviceId` (a valid `device`), the host copy re-exported by
 *    `core/config.ts`, pinned with the same digests as the engine copy
 *    because the two copies must judge a device id alike.
 *
 * Whole files are pinned for the two modules that are the check; for the
 * shared modules only the declarations the check uses, so an unrelated
 * edit there does not ask for a bump. What a trusted line still goes
 * through in the reader (the parse, the line-size cap, the device of its
 * shard, its blob) is not skipped, so it is not pinned.
 *
 * The memory file itself is pinned the same way to its layout version
 * (`VERIFIED_PREFIXES_LAYOUT`): what an entry holds and means
 * (`PrefixEntry`, `parseEntries`, `serialise`) and the key it is kept
 * under (`VERIFIED_PREFIXES_VERIFIER`), in
 * `src/core/store-engine/prefix-format.ts`. A change there could make a new
 * build read an old entry as vouching for bytes it never verified.
 *
 * Line endings are normalised to LF and a byte order mark dropped before
 * hashing, so the pin is the same on every platform and checkout.
 */
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript-api";

import {
  ENVELOPE_RULES_VERSION,
  VERIFIED_PREFIXES_LAYOUT,
} from "../../../src/core/store-engine/index.ts";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** A pinned part: a whole file, or named top-level declarations of one. */
type Part = { readonly file: string; readonly names?: ReadonlyArray<string> };

/** Every part of the envelope check. */
const RULES_PARTS: ReadonlyArray<Part> = [
  { file: "src/core/store-engine/envelope.ts" },
  { file: "src/core/integrity/digest.ts" },
  {
    file: "src/core/store-engine/layout.ts",
    names: [
      "STORE_FORMAT_VERSION",
      "ENVELOPE_FIELDS",
      "BLOB_REF_KEY",
      "BLOB_REF_BYTES_KEY",
      "STORE_BODY_MAX_DEPTH",
    ],
  },
  { file: "src/core/store-engine/hlc.ts", names: ["HLC_RE", "parseHlc"] },
  {
    file: "src/core/store-engine/ids.ts",
    names: ["ULID_RE", "isUlid", "DEVICE_ID_RE", "isValidDeviceId"],
  },
  {
    file: "src/core/paths/config-values.ts",
    names: ["DEVICE_ID_RE", "isValidDeviceId"],
  },
];

/** What a remembered entry holds and means, and the key the memory is kept under. */
const LAYOUT_PARTS: ReadonlyArray<Part> = [
  {
    file: "src/core/store-engine/prefix-format.ts",
    names: ["VERIFIED_PREFIXES_VERIFIER", "PrefixEntry", "parseEntries", "serialise"],
  },
];

/**
 * The pinned rules version and the sha256 of every part as it was when
 * that version was set. Update it only together with a bump of
 * `ENVELOPE_RULES_VERSION`; re-pin without a bump only for a change that
 * cannot judge any line differently (a comment, a reflow, a move whose
 * verdicts the corpus proves unchanged), and say so in the commit. The
 * whole-file digest of the engine's `envelope.ts` was re-pinned when the
 * check moved into the engine, and again when the format names it imports
 * moved to `layout.ts`; every declaration digest is the one it had.
 */
const PINNED_RULES: { readonly version: number; readonly parts: Record<string, string> } = {
  version: 1,
  parts: {
    "src/core/store-engine/envelope.ts":
      "77357d838c6748367fa9e1e6ad438c2951d28818a2e0bc88784f2fda24e31099",
    "src/core/integrity/digest.ts":
      "914920f8d809849315d467749b7e80ecd2cb52de66537cc48d6777bacdf8dddf",
    "src/core/store-engine/layout.ts#STORE_FORMAT_VERSION":
      "a630660bf3a0a98c5d7cbb195a893472b40132d9d128347b4c265bb34740f3ba",
    "src/core/store-engine/layout.ts#ENVELOPE_FIELDS":
      "290cfb68d65932e6a1112d90584209269e7fb35a1057a44ca1779013d5d16500",
    "src/core/store-engine/layout.ts#BLOB_REF_KEY":
      "e5a606bb052e9b656a8872788444afcfd0145f3a507095b2663f66c12553b09f",
    "src/core/store-engine/layout.ts#BLOB_REF_BYTES_KEY":
      "8fc4012e5639620806586e6430db33fa63b8e09b9ec52972ace46ba5a804d090",
    "src/core/store-engine/layout.ts#STORE_BODY_MAX_DEPTH":
      "d57ea509540e30843a55338e3beff9b2413cd1109da3bdb984dfe3e1039b83dd",
    "src/core/store-engine/hlc.ts#HLC_RE":
      "90c37248bf960a66369935120bae8e2155e9bb28a7fdae5cdaae11a7ac8b55e7",
    "src/core/store-engine/hlc.ts#parseHlc":
      "b6967e4a5c9679bd63e9b702d9e00391912f98438503aa4f3c052d23d0a46b6e",
    "src/core/store-engine/ids.ts#ULID_RE":
      "5c67b6e052359bebc93c9eae14b298c21a629dfb1942fdd2b9d22532576585d5",
    "src/core/store-engine/ids.ts#isUlid":
      "368cb840dfe3684053a58977b74cc80d05cab0ed47175a6e3ed1f7d56ba0b4e9",
    "src/core/store-engine/ids.ts#DEVICE_ID_RE":
      "c5616d309ca4b11d16cb7d882c1c099b57027afe00dbdd8dd8a376db13519aea",
    "src/core/store-engine/ids.ts#isValidDeviceId":
      "b6c07a054a632ce9a0f0c2139d3ab60a347d4e488f556549dc86371a0462d7ea",
    "src/core/paths/config-values.ts#DEVICE_ID_RE":
      "c5616d309ca4b11d16cb7d882c1c099b57027afe00dbdd8dd8a376db13519aea",
    "src/core/paths/config-values.ts#isValidDeviceId":
      "b6c07a054a632ce9a0f0c2139d3ab60a347d4e488f556549dc86371a0462d7ea",
  },
};

/**
 * The pinned layout version of the memory file, as {@link PINNED_RULES} is
 * for the check. Layout 2 pins the entries of the block-hash shape (the
 * whole-prefix `sha256` became `blocks`, a hash per block); `ENVELOPE_RULES_VERSION`
 * did not move with it.
 */
const PINNED_LAYOUT: { readonly version: number; readonly parts: Record<string, string> } = {
  version: 2,
  parts: {
    "src/core/store-engine/prefix-format.ts#VERIFIED_PREFIXES_VERIFIER":
      "c29897b1bf8ecb8185194e93a301c5009162420351524f034643323408098bcf",
    "src/core/store-engine/prefix-format.ts#PrefixEntry":
      "4cec878681026ca7e338c0ade14267eb4a3ab431c27f4d7de6195b4ca4308cb0",
    "src/core/store-engine/prefix-format.ts#parseEntries":
      "6a60fdd4b5d6a1e18d7b7337ffbc682c74d67484a8ba08fb53e53eb0a6858469",
    "src/core/store-engine/prefix-format.ts#serialise":
      "22d6df791a88fa45a5d3e50c68c0127701686f1c1a1f5c3afa89c5953901090e",
  },
};

/** What the engine's `envelope.ts` imports, by module: a new one may be a new part of the check. */
const ENVELOPE_IMPORTS: Record<string, ReadonlyArray<string>> = {
  "../integrity/index.ts": ["canonicalJson", "sha256Hex"],
  "./hlc.ts": ["compareHlc", "parseHlc"],
  "./ids.ts": ["isUlid", "isValidDeviceId"],
  "./layout.ts": [
    "BLOB_REF_BYTES_KEY",
    "BLOB_REF_KEY",
    "ENVELOPE_FIELDS",
    "STORE_BODY_MAX_DEPTH",
    "STORE_FORMAT_VERSION",
  ],
};

function normalised(text: string): string {
  return text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
}

function sourceOf(file: string): ts.SourceFile {
  const path = resolve(REPO, file);
  return ts.createSourceFile(path, normalised(readFileSync(path, "utf8")), ts.ScriptTarget.Latest);
}

/** The text of the top-level statement that declares `name`, without its leading comment. */
function declarationText(source: ts.SourceFile, name: string): string {
  for (const statement of source.statements) {
    if (
      (ts.isFunctionDeclaration(statement) || ts.isInterfaceDeclaration(statement)) &&
      statement.name?.text === name
    ) {
      return statement.getText(source);
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.name.text === name) {
          return statement.getText(source);
        }
      }
    }
  }
  throw new Error(`${source.fileName} declares no top-level "${name}"`);
}

function sha(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function currentParts(parts: ReadonlyArray<Part>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of parts) {
    if (part.names === undefined) {
      out[part.file] = sha(normalised(readFileSync(resolve(REPO, part.file), "utf8")));
      continue;
    }
    const source = sourceOf(part.file);
    for (const name of part.names) out[`${part.file}#${name}`] = sha(declarationText(source, name));
  }
  return out;
}

/** Throws, with the bump to make and the pin to set, when a part or the version moved. */
function assertPinned(
  what: string,
  parts: ReadonlyArray<Part>,
  pinned: { readonly version: number; readonly parts: Record<string, string> },
  version: number,
  bump: string,
  pinName: string,
): void {
  const now = currentParts(parts);
  const changed = Object.keys(now).filter((key) => pinned.parts[key] !== now[key]);
  const gone = Object.keys(pinned.parts).filter((key) => !(key in now));
  const problems = [...changed, ...gone];
  if (problems.length === 0 && version === pinned.version) return;
  throw new Error(
    [
      `${what} changed (${problems.join(", ") || "version"}).`,
      `${bump}, so no machine trusts a line it verified before the change, then set`,
      `${pinName} in tests/core/store/envelope-rules-pin.test.ts to:`,
      JSON.stringify({ version, parts: now }, null, 2),
    ].join("\n"),
  );
}

describe("the envelope check's source is pinned to its rules version", () => {
  test("every part of the check is as it was when the rules version was set", () => {
    assertPinned(
      "The envelope check",
      RULES_PARTS,
      PINNED_RULES,
      ENVELOPE_RULES_VERSION,
      "Bump the rules version: raise ENVELOPE_RULES_VERSION in src/core/store-engine/envelope.ts",
      "PINNED_RULES",
    );
  });

  test("the memory file's entries and key are as they were when its layout was set", () => {
    assertPinned(
      "The memory of verified prefixes",
      LAYOUT_PARTS,
      PINNED_LAYOUT,
      VERIFIED_PREFIXES_LAYOUT,
      "Bump the layout version: raise VERIFIED_PREFIXES_LAYOUT in src/core/store-engine/prefix-format.ts",
      "PINNED_LAYOUT",
    );
  });

  test("the engine's envelope.ts imports nothing the pin does not know of", () => {
    const source = sourceOf("src/core/store-engine/envelope.ts");
    const imports: Record<string, string[]> = {};
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement)) continue;
      const from = (statement.moduleSpecifier as ts.StringLiteral).text;
      const bindings = statement.importClause?.namedBindings;
      const names =
        bindings !== undefined && ts.isNamedImports(bindings)
          ? bindings.elements.map((element) => element.name.text)
          : ["*"];
      imports[from] = [...(imports[from] ?? []), ...names].toSorted();
    }
    // A new import into the check's module: if the check uses it, add it to
    // RULES_PARTS and bump the rules version; either way, list it here.
    expect(imports).toEqual(
      Object.fromEntries(
        Object.entries(ENVELOPE_IMPORTS).map(([from, names]) => [from, [...names].toSorted()]),
      ),
    );
  });

  test("a changed part fails with the bump to make", () => {
    expect(() =>
      assertPinned(
        "The envelope check",
        RULES_PARTS,
        {
          version: PINNED_RULES.version,
          parts: { ...PINNED_RULES.parts, "src/core/store-engine/hlc.ts#parseHlc": "0".repeat(64) },
        },
        ENVELOPE_RULES_VERSION,
        "Bump the rules version: raise ENVELOPE_RULES_VERSION in src/core/store-engine/envelope.ts",
        "PINNED_RULES",
      ),
    ).toThrow(/src\/core\/store-engine\/hlc\.ts#parseHlc[\s\S]*Bump the rules version/);
  });

  test("the pin reads the same with CRLF line endings and a byte order mark", () => {
    const text = readFileSync(resolve(REPO, "src/core/store-engine/hlc.ts"), "utf8");
    const windows = `﻿${normalised(text).replace(/\n/g, "\r\n")}`;
    const parse = (t: string) =>
      ts.createSourceFile("hlc.ts", normalised(t), ts.ScriptTarget.Latest);
    expect(declarationText(parse(windows), "parseHlc")).toBe(
      declarationText(parse(text), "parseHlc"),
    );
    expect(normalised(windows)).toBe(normalised(text));
  });
});
