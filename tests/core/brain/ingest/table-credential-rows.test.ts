/**
 * A table that lists settings: the value of a setting named as a credential
 * is hidden in the note and in the archived copy, every other cell stays.
 */
import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";

import {
  PRIVATE_REGION_PLACEHOLDER,
  REDACTION_PLACEHOLDER,
} from "../../../../src/core/redactor.ts";
import { archivableSourceText } from "../../../../src/core/sources/ingest/extract-source.ts";
import { tableNote } from "../../../../src/core/sources/ingest/table-note.ts";
import {
  credentialName,
  ordinaryName,
  REDACTION_RUNS,
  secretValue,
  VALUE_CORE,
} from "../../../helpers/secret-cases.ts";

const encoder = new TextEncoder();

/** The rendered note and the archived copy of one table source. */
function stored(text: string, path = "Clips/settings.csv"): { note: string; archive: string } {
  const bytes = encoder.encode(text);
  const note = tableNote(path, bytes);
  return { note: note.rendered ? note.section : "", archive: archivableSourceText(path, bytes) };
}

/** Headers of the layouts read as settings; an empty one is an export without a header. */
const LAYOUTS = ["name,value\n", "id,Value (prod)\n", "setting,values\n", "a,b\n", ""] as const;

describe("a settings table", () => {
  test("the value beside a credential name is hidden, the value beside any other name stays", async () => {
    await fc.assert(
      fc.property(
        fc.constantFrom(...LAYOUTS),
        credentialName,
        ordinaryName,
        secretValue,
        fc.constantFrom("\n", "\r\n"),
        fc.boolean(),
        (header, name, other, value, end, quoted) => {
          const cell = quoted ? `"${value}, ""x"""` : value;
          const text = `${header}${other},kept-${other}${end}${name},${cell}${end}`;
          const out = stored(text);
          expect(out.note).not.toContain(VALUE_CORE);
          expect(out.note).toContain(`${other} | kept-${other}`);
          // The archived copy differs in the one cell only.
          expect(out.archive).toBe(text.replace(cell, REDACTION_PLACEHOLDER));
        },
      ),
      { numRuns: REDACTION_RUNS },
    );
  });

  test("a value column is found among more columns, before or after the name", () => {
    const out = stored(`value,name,owner\n${VALUE_CORE},db_password,Ann\nblue,colour,Bob\n`);
    expect(out.note).not.toContain(VALUE_CORE);
    expect(out.archive).toBe(
      `value,name,owner\n${REDACTION_PLACEHOLDER},db_password,Ann\nblue,colour,Bob\n`,
    );
  });

  test("a delimiter inside an unquoted value hides what it split off", () => {
    expect(stored(`name,value\ndb_password,ab,${VALUE_CORE}\n`).archive).not.toContain(VALUE_CORE);
  });

  test("a TSV and a table whose quoting never closes are read as well", () => {
    expect(stored(`name\tvalue\napi_key\t"${VALUE_CORE}\n`, "a.tsv").archive).not.toContain(
      VALUE_CORE,
    );
    expect(stored(`a,b\nx,"open\napi_key,${VALUE_CORE}\n`).archive).not.toContain(VALUE_CORE);
  });

  test("the column under a credential header is hidden in the archived copy", () => {
    const out = stored(`user,password,city\nann,${VALUE_CORE},Oslo\n`);
    expect(out.archive).toBe(`user,password,city\nann,${REDACTION_PLACEHOLDER},Oslo\n`);
  });

  test("a leading frontmatter block is no part of the table", () => {
    const head = "---\nvisibility: private\n---\n";
    const out = stored(`${head}name,value\napi_key,${VALUE_CORE}\n`);
    expect(out.archive).toBe(`${head}name,value\napi_key,${REDACTION_PLACEHOLDER}\n`);
  });

  test("a task list, a data dictionary and a wide table keep every cell", () => {
    for (const text of [
      "task,status\nReset the password for Ann,done\nRotate the api key,open\n",
      "column,type,nullable\npassword,text,no\napi_key,text,yes\n",
      "colour,size\nblue,4\nred,5\n",
    ]) {
      expect(stored(text).archive).toBe(text);
    }
  });

  test("a private region that starts in a value and ends rows later stays private", () => {
    const text = `name,value\npassword,<private>a\nsecret line\n</private>\ncolour,blue\n`;
    const out = stored(text);
    for (const copy of [out.note, out.archive]) {
      expect(copy).not.toContain("secret line");
      expect(copy).toContain("blue");
    }
    expect(stored("name,value\ncolour,<private>x</private>\n").archive).toContain(
      PRIVATE_REGION_PLACEHOLDER,
    );
  });
});
