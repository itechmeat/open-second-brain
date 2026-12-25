/**
 * Who asks an embedding provider for a vector. The rule that keeps private
 * text on this machine holds because every sender of stored text passes it;
 * a new sender has to be named here, with the way it passes.
 */

import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const SRC = join(import.meta.dir, "..", "..", "..", "src");

const SENDERS: Readonly<Record<string, string>> = {
  "core/claims/entities/semantic-dedup.ts": "names of entities that are not reserved",
  "core/search/belief-semantic-load.ts": "the text of a query",
  "core/search/indexer.ts": "the embedding phase, which judges each page",
  "core/search/semantic-phase.ts": "the text of a query",
  "core/upkeep/hygiene/detectors/dedup.ts": "rules that pass embeddingTextGate",
  "core/upkeep/hygiene/detectors/document-dedup.ts": "documents that pass embeddingTextGate",
};

test("every call of a provider's embed is one of the named senders", () => {
  const found = readdirSync(SRC, { recursive: true, encoding: "utf8" })
    .map((rel) => rel.replaceAll("\\", "/"))
    .filter((rel) => rel.endsWith(".ts"))
    .filter((rel) =>
      readFileSync(join(SRC, rel), "utf8")
        .split("\n")
        .some((line) => /\.embed\(/.test(line) && !/^\s*(\*|\/\/)/.test(line)),
    );
  expect(found.toSorted()).toEqual(Object.keys(SENDERS).toSorted());
});
