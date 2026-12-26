/**
 * A process that serves MCP over a socket loads the code at its start and
 * builds its first server when a session comes. The shipped paths of its
 * checkout are remembered with the code (`src/mcp/stale-server.ts`).
 */

import { expect, spyOn, test } from "bun:test";
import * as nodeFs from "node:fs";
import { join } from "node:path";

import { loadMcpAssembly } from "../../src/cli/dispatch.ts";

test("loading the MCP code reads the list of shipped paths, before any server", async () => {
  const list = join(import.meta.dir, "..", "..", "package-files.txt");
  const look = spyOn(nodeFs, "lstatSync");
  try {
    await loadMcpAssembly();
    expect(look.mock.calls.map(([path]) => String(path))).toContain(list);
  } finally {
    look.mockRestore();
  }
});
