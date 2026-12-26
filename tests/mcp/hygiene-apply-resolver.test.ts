/**
 * `brain_hygiene` asks the resolver command about conflicts only where its
 * verdict decides something: an apply that names no conflict acts on its own
 * scan at once. Waiting for the command there would let other calls of the
 * same process change the pages between the scan and the first action.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { appendFileSync, cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { openClaims } from "../../src/core/claims/index.ts";
import { resolveDeviceId } from "../../src/core/config.ts";
import { HYGIENE_TOOLS } from "../../src/mcp/brain/hygiene-tools.ts";
import { resolverLine } from "../helpers/resolver-command.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const { appendClaimEvent } = await openClaims().ledger();
const mkTemp = tempDirs();
const saved = process.env["OPEN_SECOND_BRAIN_CONFIG"];

let vault: string;
let configPath: string;
/** Written by the resolver when it is asked. */
let asked: string;
/** What another call does while the resolver works, as a script. */
let meanwhile: string;

beforeEach(() => {
  const root = mkTemp("o2b-hygiene-resolver-");
  vault = join(root, "vault");
  configPath = join(root, "config.yaml");
  asked = join(root, "asked");
  meanwhile = join(root, "meanwhile.cjs");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  mkdirSync(join(vault, "Notes"));
  writeFileSync(configPath, `vault: ${vault}\nagent_name: agent-a\n`);
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = configPath;
  const script = join(root, "resolver.mjs");
  writeFileSync(
    script,
    `const fs = require("node:fs");
fs.writeFileSync(${JSON.stringify(asked)}, "");
const { conflicts } = JSON.parse(fs.readFileSync(0, "utf8"));
if (fs.existsSync(${JSON.stringify(meanwhile)})) require(${JSON.stringify(meanwhile)});
const verdict = { action: "supersede", winner_value: "Lisbon" };
console.log(JSON.stringify({ verdicts: Object.fromEntries(conflicts.map((c) => [c.id, verdict])) }));
`,
  );
  writeFileSync(join(vault, "Brain", "_brain.yaml"), "schema_version: 1\n");
  appendFileSync(configPath, resolverLine(`"${process.execPath}" "${script}"`));
  claim("01", "Berlin");
  claim("05", "Lisbon");
});

/** One claim about the same slot, with the note it cites. */
function claim(day: string, value: string): void {
  writeFileSync(join(vault, "Notes", `note-${day}.md`), `${value}\n`);
  appendClaimEvent(
    vault,
    {
      ts: `2026-06-${day}T10:00:00Z`,
      agent: `agent-${day}`,
      entity: "acme",
      aspect: "hq",
      value,
      source: `[[Notes/note-${day}]]`,
    },
    { resolveDeviceId },
  );
}

afterEach(() => {
  if (saved === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
  else process.env["OPEN_SECOND_BRAIN_CONFIG"] = saved;
});

const hygiene = async (
  args: Record<string, unknown>,
  reach: "local" | "remote" = "local",
): Promise<Record<string, unknown>> =>
  (await HYGIENE_TOOLS.find((tool) => tool.name === "brain_hygiene")!.handler(
    { vault, configPath, reach } as never,
    { detectors: ["conflicts"], ...args },
  )) as Record<string, unknown>;

/** The id of the one conflict a scan shows. */
const conflict = async (reach?: "local" | "remote"): Promise<string> => {
  const found = (await hygiene({ mode: "scan" }, reach))["findings"] as Array<{ id: string }>;
  expect(found).toHaveLength(1);
  return found[0]!.id;
};

test("an apply that names no conflict does not ask the resolver", async () => {
  const applied = await hygiene({ mode: "apply", ids: ["another-finding"] });
  expect(applied["unknown_ids"]).toEqual(["another-finding"]);
  expect(existsSync(asked)).toBe(false);
});

test("an apply that names one, and a scan, do", async () => {
  const id = await conflict();
  expect(existsSync(asked)).toBe(true);
  rmSync(asked);
  const applied = await hygiene({ mode: "apply", ids: [id], dry_run: true });
  expect(existsSync(asked)).toBe(true);
  expect(applied["selected"]).toEqual([id]);
});

test("an apply acts on the pages as they are once the resolver answered", async () => {
  const id = await conflict();
  // While the resolver works, the claims go away.
  writeFileSync(
    meanwhile,
    `const fs = require("node:fs");
const brain = ${JSON.stringify(join(vault, "Brain"))};
for (const name of fs.readdirSync(brain))
  if (name !== "_brain.yaml") fs.rmSync(brain + "/" + name, { recursive: true });
`,
  );
  const applied = await hygiene({ mode: "apply", ids: [id], dry_run: true });
  expect(applied["unknown_ids"]).toEqual([id]);
});

/** The note behind one of the two claims turns private while the resolver works. */
function hideMeanwhile(): void {
  const note = JSON.stringify(join(vault, "Notes", "note-05.md"));
  writeFileSync(
    meanwhile,
    `require("node:fs").writeFileSync(${note}, "---\\nvisibility: private\\n---\\nLisbon\\n");\n`,
  );
}

test("an apply of a remote caller no longer sees a source that turned private meanwhile", async () => {
  const id = await conflict("remote");
  hideMeanwhile();
  const applied = await hygiene({ mode: "apply", ids: [id], dry_run: true }, "remote");
  expect(applied["selected"]).toEqual([]);
  expect(applied["unknown_ids"]).toEqual([id]);
});

test("a scan of a remote caller no longer tells what it said", async () => {
  await conflict("remote");
  hideMeanwhile();
  expect((await hygiene({ mode: "scan" }, "remote"))["findings"]).toEqual([]);
});

test("a verdict on a conflict that got another contender meanwhile is not used", async () => {
  const id = await conflict();
  const brain = join(vault, "Brain");
  const before = join(vault, "before");
  const later = join(vault, "later");
  cpSync(brain, before, { recursive: true });
  claim("06", "Madrid");
  cpSync(brain, later, { recursive: true });
  rmSync(brain, { recursive: true });
  cpSync(before, brain, { recursive: true });
  writeFileSync(
    meanwhile,
    `require("node:fs").cpSync(${JSON.stringify(later)}, ${JSON.stringify(brain)}, { recursive: true });\n`,
  );
  const applied = await hygiene({ mode: "apply", ids: [id], dry_run: true });
  expect(applied["selected"]).toEqual([]);
  expect(applied["unknown_ids"]).toEqual([]);
  expect(applied["excluded_review"]).toEqual([id]);
});
