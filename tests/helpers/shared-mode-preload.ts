/**
 * The preload of the shared row of `scripts/test-mcp-modes.ts`, given to
 * `bun test` with `--preload` after the common preload of `bunfig.toml`.
 *
 * It installs the shared mode of the MCP test area exactly once per test
 * global (`tests/helpers/shared-mode.ts`): `process.env` and
 * `process.cwd()` routed by connection, every server request run inside
 * a connection, and a real `o2b mcp` a test starts joined to a shared
 * process. Only that row loads it, so no other test run loads the MCP
 * server through a preload.
 */

import { preloadHandoff } from "./preload-handoff.ts";
import { installSharedTestMode } from "./shared-mode.ts";

const handoff = preloadHandoff();
installSharedTestMode(handoff.attributeTo, handoff.outerTmpdir);
