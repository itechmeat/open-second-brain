/**
 * The child of a fault proof of the note revision model: loads the properties
 * module beside it in the disposable staged tree, runs one invariant's
 * generated property and prints one JSON report.
 *
 *   bun tests/verification/note-revision/fault-child.ts <invariant>
 */
import { runProperty } from "./properties.ts";
import type { Invariant } from "./schedules.ts";

const [invariant] = process.argv.slice(2);
if (invariant === undefined) {
  console.error("usage: fault-child.ts <invariant>");
  process.exit(2);
}
try {
  const counters = await runProperty(invariant as Invariant);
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
