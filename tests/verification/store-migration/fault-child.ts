/**
 * The child of a store migration fault proof: loads the properties module
 * beside it in the disposable staged tree, runs one row's generated
 * property and prints one JSON report. It changes no file.
 *
 *   bun tests/verification/store-migration/fault-child.ts <row>
 */
import { runProperty } from "./properties.ts";
import type { StoreMigrationRow } from "./schedules.ts";

const [row] = process.argv.slice(2);
if (row === undefined) {
  console.error("usage: fault-child.ts <row>");
  process.exit(2);
}
try {
  const counters = await runProperty(row as StoreMigrationRow);
  console.log(JSON.stringify({ ok: true, counters }));
} catch (error) {
  const wrongResult =
    error !== null &&
    typeof error === "object" &&
    "wrongResult" in error &&
    typeof (error as { wrongResult?: unknown }).wrongResult === "string"
      ? (error as { wrongResult: string }).wrongResult
      : null;
  console.log(
    JSON.stringify({
      ok: false,
      name: error instanceof Error ? error.name : "Error",
      message: error instanceof Error ? error.message : String(error),
      wrongResult,
    }),
  );
}
