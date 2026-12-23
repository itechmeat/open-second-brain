/**
 * Preload of a spawned process: the board receives its view operations
 * without the member `O2B_TEST_DROPPED_MEMBER` names, as a caller that
 * forgot to pass it would send them. The source of the composer is changed
 * as it loads; a composer this preload cannot change ends the process.
 * Without the variable nothing is changed: that is the control run.
 */

import { readFileSync } from "node:fs";
import { plugin } from "bun";

/** Where the record the composer hands to the board ends, behind a comma. */
const OPERATIONS = "} satisfies PulseViewOperations)";
const member = process.env["O2B_TEST_DROPPED_MEMBER"];

if (member !== undefined) {
  plugin({
    name: "drop-a-pulse-member",
    setup(build) {
      build.onLoad({ filter: /maintenance[\\/]pulse-operations\.ts$/ }, ({ path }) => {
        const source = readFileSync(path, "utf8");
        if (member === "" || source.split(OPERATIONS).length !== 2) {
          throw new Error("the preload found no operations to take a member from");
        }
        const dropped = `${JSON.stringify(member)}: undefined })`;
        return { contents: source.replace(OPERATIONS, dropped), loader: "ts" };
      });
    },
  });
}
