/** Two stopped migrations of one vault (`fixtures/stopped-pairs.ts`). */
import { everyPairEnds } from "./fixtures/stopped-pairs.ts";

everyPairEnds("no earlier migration");
