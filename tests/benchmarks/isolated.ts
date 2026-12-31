/** The namespaces of a place, and the tests that need them: a machine without them is told in the output. */
import { describe, test } from "bun:test";

import { namespaces } from "../../benchmarks/lib/isolation.ts";

export const isolation = namespaces();
const missing = isolation.unavailable();
if (missing !== null) console.warn(`the tests of an isolated place are skipped: ${missing}`);

export const describeIsolated = describe.skipIf(missing !== null);
export const testIsolated = test.skipIf(missing !== null);
