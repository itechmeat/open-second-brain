/**
 * Portability format bytes (change `portability-module`,
 * promise 1): the outputs the fixture builder takes from the product on the
 * base, masked by the three masks of the design, equal the files committed
 * under `tests/fixtures/portability-formats/`. The knowledge pack's table
 * and digest are checked with the written-out form of the design, not
 * through the module, before anything is masked.
 */
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { createBrain } from "../../src/core/brain/sdk.ts";
import { SNAPSHOT_GATE } from "../helpers/destructive-effects.ts";
import { compress, expand } from "../../src/core/text/index.ts";
import { openPortability } from "../../src/core/brain/portability/index.ts";
import { runCli } from "../helpers/run-cli.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import {
  PORTABILITY_MASK,
  PORTABILITY_PACK_NAME,
  PORTABILITY_PACK_VERSION,
  buildPortabilityFixture,
  maskPortabilityOutputs,
  type PortabilityFixtureFunctions,
} from "./portability-fixture.ts";
import { testPortabilityPolicy } from "../helpers/portability-policy.ts";

const FIXTURE_DIR = join(import.meta.dir, "..", "fixtures", "portability-formats");
const {
  buildLog,
  buildOkfBundleFromPages,
  collectOkfPages,
  exportBankBundleDetailed,
  exportVaultGraph,
  readKnowledgePack,
  sealKnowledgePack,
  selectKnowledgePack,
} = await openPortability().groups("bank", "graph", "knowledgePack", "okf");
const mkTemp = tempDirs();
const VERSION = (
  JSON.parse(readFileSync(join(import.meta.dir, "..", "..", "package.json"), "utf8")) as {
    version: string;
  }
).version;
const UNMASKED_PACK_ENTRIES = new Set(["okf.json", "index.md", "preferences.json"]);

type Json = Record<string, unknown>;

function brainOf(vault: string) {
  return createBrain(
    vault,
    join(dirname(vault), "config.yaml"),
    () => SNAPSHOT_GATE,
    testPortabilityPolicy,
  );
}

const FUNCTIONS: PortabilityFixtureFunctions = {
  exportPreferencesJson: (vault) =>
    JSON.parse(JSON.stringify(brainOf(vault).exportPreferencesJson())) as Json,
  exportPreferencesLlmsTxt: (vault) => brainOf(vault).exportPreferencesLlmsTxt(),
  exportBankBundle: (vault) =>
    JSON.parse(
      JSON.stringify(exportBankBundleDetailed(vault, { policy: testPortabilityPolicy }).bundle),
    ) as Json,
  exportVaultGraph: (vault) => JSON.parse(JSON.stringify(exportVaultGraph(vault))) as Json,
  buildOkfBundle: (vault) => {
    const bundle = buildOkfBundleFromPages(vault, collectOkfPages(vault), buildLog(vault));
    return {
      manifest: bundle.manifest as unknown,
      files: bundle.files.map((file) => ({ path: file.path, contents: file.contents })),
    };
  },
  selectKnowledgePack: (vault, selectors) =>
    selectKnowledgePack(vault, selectors, {
      policy: testPortabilityPolicy,
    }) as unknown as ReturnType<PortabilityFixtureFunctions["selectKnowledgePack"]>,
  sealKnowledgePack: (input) =>
    sealKnowledgePack(input as never) as unknown as ReturnType<
      PortabilityFixtureFunctions["sealKnowledgePack"]
    >,
  compress,
  expand,
};

/** The digest of a written pack in the released form: one line per part, each ended by a line feed. */
function writtenDigest(name: string, packVersion: string, files: Record<string, string>): string {
  const lines = ["osb-knowledge-pack/1", `name=${name}`, `version=${packVersion}`];
  for (const path of Object.keys(files).toSorted()) lines.push(`${path}\t${files[path]}`);
  return createHash("sha256")
    .update(`${lines.join("\n")}\n`, "utf8")
    .digest("hex");
}

describe("portability format bytes", () => {
  test("every output equals its committed fixture, and two roots give the same bytes", async () => {
    const first = await buildPortabilityFixture(mkTemp("o2b-formats-a-"), FUNCTIONS, runCli);
    const second = await buildPortabilityFixture(mkTemp("o2b-formats-b-"), FUNCTIONS, runCli);
    const masked = maskPortabilityOutputs(first.outputs, {
      version: VERSION,
      tempRoot: first.dir,
    });
    const names = Object.keys(masked).sort();
    expect(names).toEqual([
      "bank.json",
      "codec.json",
      "export-commands.json",
      "graph.json",
      "knowledge-pack.json",
      "llms.txt",
      "okf.json",
      "preferences.json",
    ]);
    expect(
      maskPortabilityOutputs(second.outputs, { version: VERSION, tempRoot: second.dir }),
    ).toEqual(masked);
    for (const [name, bytes] of Object.entries(masked)) {
      expect({ name, bytes: readFileSync(join(FIXTURE_DIR, name), "utf8") }).toEqual({
        name,
        bytes,
      });
    }
  });

  test("the knowledge pack's table and digest follow the written-out form, and the pack verifies", async () => {
    const fx = await buildPortabilityFixture(mkTemp("o2b-formats-pack-"), FUNCTIONS, runCli);
    const directory = JSON.parse(fx.outputs["knowledge-pack.json"] ?? "") as Record<string, string>;
    const manifest = JSON.parse(directory["knowledge-pack.json"] ?? "{}") as {
      name: string;
      version: string;
      integrity: { files: Record<string, string>; digest: string };
    };
    const { files, digest } = manifest.integrity;
    for (const [path, hash] of Object.entries(files)) {
      if (UNMASKED_PACK_ENTRIES.has(path)) continue;
      const text = directory[path];
      expect({ path, hash }).toEqual({
        path,
        hash: createHash("sha256")
          .update(text ?? "", "utf8")
          .digest("hex"),
      });
    }
    expect(digest).toMatch(/^[0-9a-f]{64}$/u);
    expect(digest).toBe(writtenDigest(manifest.name, manifest.version, files));
    expect(manifest.name).toBe(PORTABILITY_PACK_NAME);
    expect(manifest.version).toBe(PORTABILITY_PACK_VERSION);
    const pack = readKnowledgePack(join(fx.dir, "commands-work", "knowledge-pack-out"));
    expect(pack.integrity.verified).toBe(true);
    const masked = maskPortabilityOutputs(fx.outputs, { version: VERSION, tempRoot: fx.dir });
    expect(masked["knowledge-pack.json"]).toContain(
      `\\"digest\\": \\"${PORTABILITY_MASK.packDigest}\\"`,
    );
    expect(masked["knowledge-pack.json"]).not.toContain(digest);
    expect(masked["knowledge-pack.json"]).toContain(PORTABILITY_MASK.pageHash);
  });
});
