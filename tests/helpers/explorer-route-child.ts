/**
 * One GET against the live explorer server in a process of its own:
 * `<vault> <config path> <route>`; the answer is printed as JSON.
 */
import { buildLiveServer } from "../../src/core/brain/explorer.ts";
import { runDoctor } from "../../src/core/brain/doctor/run.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../src/core/runtime/markdown-neutralize-mode.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { attestationIndexStamp } from "./host-inputs.ts";
import { diagnosticHost } from "../../src/core/serving/diagnostic-host.ts";
import { doctorRulePolicy as testRulePolicy } from "./doctor-policy.ts";
import { searchOperations } from "./search-ports.ts";
import { snapshotHygieneScan } from "./upkeep-ports.ts";

const [vault, configPath, route] = process.argv.slice(2) as [string, string, string];
const inputs = {
  configPath,
  policy: testRulePolicy,
  protectToOwner: restrictToOwner,
  platformDirsEnv: processDirsEnv(),
};
const server = buildLiveServer(vault, 0, {
  hygieneScan: snapshotHygieneScan,
  ...inputs,
  searchOperations: async () => searchOperations,
  doctorPass: (target, options) =>
    runDoctor(
      target,
      {
        ...inputs,
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
        env: process.env,
        ...options,
      },
      configPath,
    ),
});
const answer = await fetch(new URL(route, server.url));
const body = await answer.text();
await server.close();
process.stdout.write(JSON.stringify({ status: answer.status, body }));
