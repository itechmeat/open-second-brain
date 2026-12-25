/** Two stopped migrations: a try while the other works, and a corrected clock (`fixtures/stopped-pairs.ts`). */
import { everyCorrectedClockEnds, everySyncDuringARunEnds } from "./fixtures/stopped-pairs.ts";

everySyncDuringARunEnds();
everyCorrectedClockEnds();
