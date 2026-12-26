/**
 * One GET against the live explorer server in a process of its own:
 * `<vault> <config path> <route> [<reason>]`; the answer is printed as JSON.
 * With a reason, the graph read throws an error that says it. The runtime
 * reports an error a route throws to the process, and a test runner counts
 * it against the running test, so such a server cannot stand in one.
 */
import { buildLiveServer } from "../../src/core/brain/temporal/explorer.ts";
import { runDoctor } from "../../src/core/brain/doctor/run.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../src/core/runtime/markdown-neutralize-mode.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { attestationIndexStamp } from "./host-inputs.ts";
import { diagnosticHost } from "./diagnostic-host.ts";
import { doctorRulePolicy as testRulePolicy } from "./doctor-policy.ts";
import { searchOperations } from "./search-ports.ts";
import { snapshotHygieneScan } from "./upkeep-ports.ts";

const [vault, configPath, route, reason] = process.argv.slice(2) as [
  string,
  string,
  string,
  string?,
];
const inputs = {
  configPath,
  policy: testRulePolicy,
  protectToOwner: restrictToOwner,
  platformDirsEnv: processDirsEnv(),
};
const server = buildLiveServer(vault, 0, {
  hygieneScan: snapshotHygieneScan,
  ...inputs,
  ...(reason === undefined
    ? {}
    : {
        policy: {
          ...testRulePolicy,
          buildBacklinkIndex: () => {
            throw new Error(reason);
          },
        },
      }),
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
// A route that threw leaves the exit code of an uncaught error behind.
if (reason !== undefined) process.exit(0);
