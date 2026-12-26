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
import { fakeCredential } from "../../../helpers/fake-credentials.ts";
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

  test("the note and the archived copy hide the same column of a credential", () => {
    for (const name of [
      "Password (new)",
      "password_hash",
      "test_password",
      "TEST_API_KEY",
      "passwords",
      "API keys",
      "password1",
      "api_key_2",
      "API keys 2",
      "Password for admin account",
    ]) {
      const out = stored(`user,${name},city\nann,${VALUE_CORE},Oslo\n`);
      expect(out.note).not.toContain(VALUE_CORE);
      expect(out.archive).not.toContain(VALUE_CORE);
      expect(out.archive).toContain("Oslo");
    }
  });

  test("cells past a last column of a credential belong to it", () => {
    const out = stored(`user,password\nann,ab,${VALUE_CORE}\n`);
    expect(out.note).not.toContain(VALUE_CORE);
    expect(out.archive).toBe(
      `user,password\nann,${REDACTION_PLACEHOLDER},${REDACTION_PLACEHOLDER}\n`,
    );
  });

  test("a long value is hidden by a name that ends in key or tokens in every place", () => {
    const plain = fakeCredential("live-", "abcdefghijklmnop", "1234");
    for (const value of [fakeCredential(VALUE_CORE, "a1B2c3D4", "e5F6"), plain]) {
      for (const text of [
        `user,openai_key\nann,ab,${value}\n`,
        `min_value,3\nopenai_key,${value}\n`,
        `access_tokens,email\n${value},ann@x.example\n`,
      ]) {
        const out = stored(text);
        expect(out.note).not.toContain(value);
        expect(out.archive).toBe(text.replace(value, REDACTION_PLACEHOLDER));
      }
    }
  });

  test("a list without a header is read whatever its first setting is named", () => {
    const value = stored(`min_value,3\ndb_password,${VALUE_CORE}\ncolour,blue\n`);
    expect(value.note).not.toContain(VALUE_CORE);
    expect(value.archive).toBe(`min_value,3\ndb_password,${REDACTION_PLACEHOLDER}\ncolour,blue\n`);
    expect(stored(`api_key,${VALUE_CORE}\ncolour,blue\n`).archive).toBe(
      `api_key,${REDACTION_PLACEHOLDER}\ncolour,blue\n`,
    );
    // Beside a second heading the same word heads a column.
    expect(stored(`password,user\n${VALUE_CORE},ann\n`).archive).not.toContain(VALUE_CORE);
  });

  test("a quote that never closes changes no record before it", () => {
    const text = `user,name,password\nu,"Doe, J",${VALUE_CORE}\nx,"open,y\n`;
    expect(stored(text).archive).toBe(
      `user,name,password\nu,"Doe, J",${REDACTION_PLACEHOLDER}\nx,"open,${REDACTION_PLACEHOLDER}\n`,
    );
    for (const rows of [
      `password,"line1\n${VALUE_CORE}"\n`,
      `x,"a\npassword,${VALUE_CORE}\ny,"b\n`,
    ]) {
      expect(stored(`name,value\n${rows}x,"open\n`).archive).not.toContain(VALUE_CORE);
    }
  });

  test("a code and a login link go out of their cell and leave the cells beside it", () => {
    const link = `https://x.example/magic-link/${fakeCredential("a1B2c3D4", "e5F6g7H8")}`;
    for (const delimiter of [",", ";"]) {
      const row = ["Ann", link, "Oslo", "https://x.example/a"].join(delimiter);
      const out = stored(`name${delimiter}mail${delimiter}city${delimiter}page\n${row}\n`);
      expect(out.archive).toContain(
        ["Ann", `https://x.example/${REDACTION_PLACEHOLDER}`, "Oslo", "https"].join(delimiter),
      );
      expect(out.note).toContain(`https://x.example/${REDACTION_PLACEHOLDER} | Oslo`);
    }
    const cells = stored(
      `subject,body\nhello,"Your verification code is:\n\n482913"\nsite,"Sign in.\n\n@example.com #731946" \nhi,${link}${"a1B2".repeat(80)}\n`,
    );
    for (const copy of [cells.note, cells.archive]) {
      expect(copy).not.toMatch(/482913|731946/u);
      expect(copy).not.toContain("magic-link");
    }
  });

  test("a code in any cell is hidden in the note and in the archived copy, the cells beside it stay", () => {
    for (const body of [
      "Your verification code\n\n482913",
      "Your verification code\r\nPlease enter it below\r\n482913",
      'Your ""Example"" code is 482913',
    ]) {
      const rows = (cell: string) => `subject,body,city\nhello,"${cell}",Oslo\nbye,"a, b",Paris\n`;
      const out = stored(rows(body));
      expect(out.archive).toBe(rows(body.replace("482913", REDACTION_PLACEHOLDER)));
      expect(out.note).not.toContain("482913");
      expect(out.note).toContain(" | Oslo");
    }
    // The word in the next cell is no part of the text.
    expect(stored("body\tunit\nYour code is 48291\tlines\n", "a.tsv").archive).toBe(
      `body\tunit\nYour code is ${REDACTION_PLACEHOLDER}\tlines\n`,
    );
    const plain = 'subject,body,city\ninvoice,"Paid\n\n482913",Oslo\n';
    expect(stored(plain).archive).toBe(plain);
  });

  test("a code under words in the private part of its cell is hidden, whatever separates the cells", () => {
    const words = "<private>Your verification code</private>";
    for (const delimiter of [",", ";"]) {
      for (const head of ["", "---\ntitle: a\n---\n", "\ufeff---\ntitle: a\n---\n"]) {
        const rows = (cell: string) =>
          `${head}${["subject", "body", "city"].join(delimiter)}\n` +
          `${["<private>x</private>", `"${cell}"`, "Oslo"].join(delimiter)}\n` +
          `${["bye", '"a, b; c\n482913"', "Paris"].join(delimiter)}\n`;
        const out = stored(rows(`${words}\n731946`));
        expect(out.archive).toBe(
          rows(`${PRIVATE_REGION_PLACEHOLDER}\n${REDACTION_PLACEHOLDER}`).replace(
            "<private>x</private>",
            PRIVATE_REGION_PLACEHOLDER,
          ),
        );
        // The note is made from the text behind the frontmatter.
        if (head !== "") continue;
        expect(out.note).not.toContain("731946");
        expect(out.note).toContain("Oslo");
      }
    }
  });

  test("a code under a long login link behind the private part of its cell is hidden", () => {
    const link = `https://x.example/login?token=${fakeCredential("a1B2c3D4".repeat(30))}`;
    const out = stored(
      `s,b,c\nx,"<private>Your verification code</private> ${link}\n731946",Oslo\n`,
    );
    expect(out.archive).toBe(
      `s,b,c\nx,"${PRIVATE_REGION_PLACEHOLDER} https://x.example/${REDACTION_PLACEHOLDER}\n${REDACTION_PLACEHOLDER}",Oslo\n`,
    );
    expect(out.note).not.toContain("731946");
  });

  test("a row keeps the cells behind a login link that holds an encoded one", () => {
    const inner = encodeURIComponent("https://x.example/reset?token=abc12345");
    for (const [path, delimiter] of [
      ["Clips/a.csv", ","],
      ["Clips/a.csv", ";"],
      ["Clips/a.tsv", "\t"],
    ] as const) {
      for (const outer of ["login?continue=", "signin?returnTo=", "verify?next="]) {
        const text = [
          ["name", "link", "city"],
          ["Ann", `https://app.example/${outer}${inner}`, "Oslo"],
          ["Bob", "https://app.example/", "Paris"],
        ]
          .map((row) => `${row.join(delimiter)}\n`)
          .join("");
        expect(stored(text, path).archive).toBe(text);
        expect(stored(text, path).note).toContain("Oslo");
      }
    }
  });

  test("a setting whose name starts like a task or holds an interface word is a setting", () => {
    for (const name of [
      "TEST_API_KEY",
      "RESET_TOKEN",
      "NO_REPLY_PASSWORD",
      "LABEL_STUDIO_API_KEY",
    ]) {
      expect(stored(`name,value\n${name},${VALUE_CORE}\n`).archive).not.toContain(VALUE_CORE);
    }
  });

  test("a name ending in key hides a random value and keeps an id", () => {
    const key = `${VALUE_CORE}${VALUE_CORE}${VALUE_CORE}`;
    const out = stored(`name,value\nopenai_key,${key}\ndeploy_key,main-3\n`);
    expect(out.archive).toBe(
      `name,value\nopenai_key,${REDACTION_PLACEHOLDER}\ndeploy_key,main-3\n`,
    );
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
      "task,status\nReset password,done\n",
      "page,views\nForgot password,231\n",
      "term,definition\ntoken,A piece of text a model reads\n",
      "column,type\npassword,varchar(60)\n",
      "name,value\neos_token,</s>\nprice_per_token,0.03\nrequire_password,true\n",
      "key,text here\nform.label.password,Password\n",
      "issue_key,summary\nPROJ-1,Fix login\n",
      "object_key,size\nphotos/a.jpg,12\n",
      "name,value\nfile_key,uploads/2024/report-12.pdf\nrun_key,agent:main:2024-12-24T10\n",
      "column,datatype\npassword,text\n",
      "day,tokens,max_tokens\nMon,4096,200\n",
      "user,password_changed_at,address\nann,2024-12-24,Oslo\n",
      "value,count\npassword,120\n",
      "Reset passwords,month\n12,May\n",
      "min_value,max_value\n3,4\n",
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
