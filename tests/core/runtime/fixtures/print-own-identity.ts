/** Print the start identity of this process (`process-probes.test.ts`). */
import { processStartIdentity } from "../../../../src/core/runtime/index.ts";

console.log(processStartIdentity(process.pid));
