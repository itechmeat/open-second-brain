/**
 * The store the test's own environment names, as a caller of the board
 * hands it over: looked at anew at each call, so a test that points the
 * environment elsewhere is followed.
 */
import { boardStoreSource } from "../../src/core/maintenance/board-store.ts";

export const OWN_STORE = await boardStoreSource(undefined);
