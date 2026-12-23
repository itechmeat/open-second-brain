/**
 * Test helper: one board for the display name tests (change
 * pulse-project-names): project `my-app`, first written from the folder
 * `My-App` (letters `ma`), project `site` (letters `si`), a group 2.2.0
 * wrote under the key `zz` that nobody adopted, and one item outside
 * every project; each with one open item.
 */
import type { StoreRecord } from "../../../../src/core/store-engine/index.ts";
import { at, claimAndItem, projectRec, raiseRec, ref } from "./records.ts";

export const MY_APP_ID = ref(at(0));
export const SITE_ID = ref(at(1));

export function namedBoardRecords(): StoreRecord[] {
  return [
    projectRec({ at: at(0), key: "my-app", id: MY_APP_ID, letters: "ma", name: "My-App" }),
    projectRec({ at: at(1), key: "site", id: SITE_ID, letters: "si" }),
    raiseRec({
      at: at(2),
      item: ref(at(2)),
      project_id: MY_APP_ID,
      n: 1,
      summary: "Which database?",
    }),
    raiseRec({ at: at(3), item: ref(at(3)), project_id: SITE_ID, n: 1, summary: "Ship the page?" }),
    ...claimAndItem({ at: at(4), project: "zz", summary: "An old item", kind: "notice" }).records,
    raiseRec({
      at: at(6),
      item: ref(at(6)),
      project_id: "outside",
      n: 1,
      summary: "A one-off",
      kind: "notice",
    }),
  ];
}
