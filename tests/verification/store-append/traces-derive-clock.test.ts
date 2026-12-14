/** The kept clock traces (`concurrentStamps`, `restartStamps`) re-derive from the current model. */
import { describe } from "bun:test";

import { deriveGroup } from "./derive-fixture.ts";

describe("the kept clock traces re-derive", () => {
  deriveGroup("clock");
});
