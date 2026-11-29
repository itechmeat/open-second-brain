/**
 * Preload for a hook run in a child process: when the child exits, the
 * number of reads of this device's board shards (`readBoardRecords`,
 * spied in the child as the board's read-count tests spy it in their own
 * process) is written to the file `RECORD_BOARD_READS_TO` names. It shares
 * the hook's module instances, so the count is the hook's own.
 */
import { spyOn } from "bun:test";
import { writeFileSync } from "node:fs";

import * as boardRead from "../../../src/core/board/read.ts";

const target = process.env["RECORD_BOARD_READS_TO"];
if (target !== undefined && target !== "") {
  const reads = spyOn(boardRead, "readBoardRecords");
  process.on("exit", () => {
    writeFileSync(target, String(reads.mock.calls.length));
  });
}
