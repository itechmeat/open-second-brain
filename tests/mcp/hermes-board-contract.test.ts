/**
 * The Hermes copy of the board contract (task-board WP10 10.2; design
 * D6.2): `plugins/hermes/_board_contract.py` holds exactly the board segment
 * the server renders in `initialize.instructions`, the static-schema
 * anti-drift pattern. The provider's `system_prompt_block` appends it after
 * the `brain_context` body (`tests/python/test_memory_provider.py`).
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { evaluateToolCapabilities } from "../../src/mcp/capabilities.ts";
import {
  BOARD_CONTRACT_SEGMENT,
  PARAGRAPH_BREAK,
  renderScopeBody,
} from "../../src/mcp/instruction-segments.ts";
import { buildToolTable } from "../../src/mcp/tools.ts";

const PYTHON_FILE = join(import.meta.dir, "..", "..", "plugins", "hermes", "_board_contract.py");

/** The value of `BOARD_CONTRACT` in the Python file: its string literals, joined. */
function pythonContract(): string {
  const source = readFileSync(PYTHON_FILE, "utf8");
  const match = /^BOARD_CONTRACT = \(\n((?:[ ]+"[^"\\\n]*"\n)+)\)$/m.exec(source);
  if (match === null)
    throw new Error("BOARD_CONTRACT is not a parenthesised run of plain literals");
  return [...match[1]!.matchAll(/"([^"\\\n]*)"/g)].map((m) => m[1]!).join("");
}

describe("the Hermes board contract (WP10 10.2)", () => {
  test("_board_contract.py holds exactly the segment the server renders", () => {
    const report = evaluateToolCapabilities(buildToolTable("full"), {
      scope: "full",
      serverName: "open-second-brain-test",
    }).report;
    const rendered = renderScopeBody("full", report).split(PARAGRAPH_BREAK);
    expect(rendered).toContain(BOARD_CONTRACT_SEGMENT);
    expect(pythonContract()).toBe(BOARD_CONTRACT_SEGMENT);
  });
});
