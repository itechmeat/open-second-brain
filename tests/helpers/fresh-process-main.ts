/** The child of `fresh-process.ts`: one line with what `storeOnlyMode` answers for the vault in the first argument. */
import { storeOnlyMode } from "../../src/core/store/store-only.ts";

const vault = JSON.parse(process.argv[2]!) as string | null;
const { storeOnly, reason } = storeOnlyMode({ vault });
console.log(`answer=${JSON.stringify({ storeOnly, reason })}`);
