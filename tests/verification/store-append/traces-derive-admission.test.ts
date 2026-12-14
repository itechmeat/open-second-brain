/**
 * The kept admission and read traces (`pendingBody`, `replyOrder`,
 * `unheldBatch`) re-derive from the current model.
 */
import { describe } from "bun:test";

import { deriveGroup } from "./derive-fixture.ts";

describe("the kept admission and read traces re-derive", () => {
  deriveGroup("admission");
});
