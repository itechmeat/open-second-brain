/**
 * The members of the search handle that functions of other modules take as
 * a parameter, for the tests that call those functions.
 */
import { openSearch } from "../../src/core/search/index.ts";

export const searchMembers = await openSearch().groups(
  "config",
  "delivery",
  "recallTelemetry",
  "focus",
  "packStamp",
  "lines",
  "progress",
  "maintenance",
  "render",
  "options",
  "providers",
  "storeFiles",
  "text",
  "capability",
  "timeRange",
  "crossVault",
  "gates",
);
