# Design

## What holds for every rule here

A rule may only hide more than before. The frozen earlier redactor in the tests stays the floor. Each rule has examples of ordinary text it leaves alone, and each scan is linear: a hostile input of 1 MB is measured against one of 512 KB.

Private regions are taken out before any reading below replaces text, so a replacement never removes the tag that opens or closes a region. A row, a turn or a capture is judged private by its original text.

No new source file is added. Every place that needs a rule already loads the redactor, so no command, tool or hook loads more files. No write to disk and no reader of private pages is added.

## Decision 1: one test for a name that declares a credential

The audit trail judges a field name by its last words: `api_key`, `githubToken` and `secret_access_key` declare a credential, `dedupe_key`, `input_tokens` and `key` do not. That test moves into the redactor as `keyHidesValue`, and the audit trail, the stored rows and the tables share it.

## Decision 2: stored activity rows

`safeContinuityPayload` hides the whole value under a name that declares a credential: a text, a number, a flag, a list or an object. Null stays, because absence is no secret. The sibling and argument shapes the export reads (the item after a credential flag, the `value` beside a `name` that declares a credential, cookie pairs) are read here through the same functions, with `keyHidesValue` as the judge of a name. A pair is read alone as well as in a list, and its name may stand under `key` or `header`; there and for a pair outside a list the export judges the name by `keyHidesValue` too. The value is walked for private regions before it is replaced, so the row keeps its private mark. The row is marked `redacted`. Field names stay as they are, and everything else goes through the same text pass as before.

`by_source` and `verdicts` at the top of a payload are maps whose keys are references to pages and sessions, not field names. Their keys are not judged; their values go through the text pass.

Under a flag about a credential (`has_password`, `missing_credentials`) and under a name with a `/` in it, which may be the reference of a page or a parameter's path, only a text is hidden; a number, a switch and a list stay. `pwd` with an absolute path is the working directory of a shell and stays, as a field and as a pair.

## Decision 3: settings tables

A row is read as a setting and its value in two layouts:

1. A column header has the word `value`, `values` or `val` in it (`default_value`, `Value (prod)`). The cells of such columns are hidden in a row where another cell names a credential, and so are cells past the header, which an unquoted delimiter split off the value. Where the first column alone is headed so and the table has two (`min_value,3`), it may be a list without a header, so a row may name its credential in the first cell as well.
2. The table has exactly two columns and no such header. The second cell is hidden when the first names a credential. This is the reading a line `password: text` gets already. The first record counts as a row, because an export without a header starts with data; a header such as `token,rate` loses its second word by that, which is accepted. A table whose second heading says that the column holds something else (`status`, `type`, `definition`, `count`, `views` and the like) is no list of settings.

A cell names a credential when it is a name, not a sentence (at most three words, no sentence punctuation), and `keyHidesValue` says so, also with a word after it that says which one (`password_prod`, `Password (new)`). It does not when it is several words that start with an action (`Reset password`), is the text id of an interface (`form.label.password`) or names the mark of a language model or a price (`eos_token`, `price_per_token`). A switch, an empty word and a decimal number are never hidden by the name in their row; a column headed by a credential name is hidden whole.

One identifier of several words that ends in `key` may name a credential or an id. Its value decides: only a long value with letters and digits is hidden, unless it is a file or an id in parts (`agent:main:12`). Known names of ids (`primary_key`, `issue_key`, `object_key` and the like) stay in any case.

Not read as settings: a table with a column for each environment, one with a title row above its header, and a `.csv` with another delimiter than a comma or a semicolon.

The names are read from the source cells, before anything is hidden in them. A data dictionary (`column,type,nullable`) is no list of settings, and its cells stay.

The archived copy of a table source passes through the same reading, the columns headed by a credential name included (`passwords`, `api_key_2`, `Password for admin account`), before the text pass. A column whose name only ends in `key`, or in `tokens` as a count does, keeps its short values there, which the note hides. Cells past a last heading that names a credential are hidden in both. The first name of a list without a header is no heading in the copy when a random value stands beside it; the note hides the names below it, as it did before. Only the cells concerned are replaced; every other byte, quoting and line ends included, stays. A table whose quoting never closes is read with its quotes up to the open one and line by line from there, and from the first cell with a line break on in both ways. One-time codes and login links go out of each cell by itself, so the cells beside them stay and a code on the last line of a quoted cell is found as in the note; a last pass over the whole text follows, in which a semicolon belongs to a link, so a cell behind a link to a login page may go with it.

## Decision 4: labels and token redaction

With token redaction on, a mark is set before each value whose label ends in a suffix such as `_KEY`, and the token pass runs over the marked text. The value is then found by its mark even when its label is gone, whatever token shape took it, so a shape added later needs no change here. A cookie whose name stands inside a base64 run is hidden before the pass takes that name, since its later pairs would lose it. A value that opens with the name of a cookie header keeps its mark until the cookies are read, and what they leave of it is hidden then. Where a base64 run holds the end of the label, the sign and the start of the value, all of it is replaced at once.

## Decision 5: terminal colour codes

A colour code is the escape byte or one of its written forms (`\x1b`, `\033`, `\e`, `^[`), then `[`, any number of digits, `;` and `:`, then a letter. The passes run over the text as before. When the text holds a code, a mark is set after each one, the passes run once more over that result, and the marks are taken out. The mark is a character that is no word character and that the text does not hold. The scan window is applied once, to the text without marks. The codes stay in the stored text unless they are part of a hidden value.

Two laws follow: what is hidden after a space is hidden after a code, and what was hidden before is hidden now. The first does not cover a code inside the value of an earlier label: there the first reading ends the value as it always did, and the second law forbids to read it anew.

## Decision 6: password share links

The rule knows the host, the path and the form of the fragment of each service, and is always on. The fragment is replaced whole; scheme, host and path stay.

| Service | Address | Fragment |
| --- | --- | --- |
| 1Password | `share.1password.com`, `.eu`, `.ca`, path `/s` | the key |
| Bitwarden Send | `send.bitwarden.com`; `vault.bitwarden.com`, `vault.bitwarden.eu`, `vault.bitwarden-gov.com` with `#/send/` | id and key |
| Proton Pass | `pass.proton.me`, path `/s/` or `/secure-link/` | the key |
| Keeper | `keepersecurity.com`, `.eu`, `.com.au`, `.ca`, `.jp`, `govcloud.keepersecurity.us`, path `/vault/share` | the token |
| Yopass | `yopass.se`, `share.yopass.se` | `/s/` or `/f/`, then id and key; `/r/`, then one part |

Any other link keeps its fragment, one to another page of the same service included. The slashes may be escaped as in JSON text or encoded as in a parameter of another link, and a tree is read in every field, one that holds a path included.

## Decision 7: one-time codes and login links

The rule is a function of its own, `stripSignInSecrets`, and is no part of the general text pass: a tool result or an audit row may hold a number beside such a word for good reason. It runs where the product stores text it received.

A code is 4 to 8 digits, two groups of 3 or 4 digits, 6 to 10 capitals and digits with both in it, or two groups of four of them (`8F43-6FCF`). It is hidden when a sentence binds it to a sign-in:

- a phrase that names such a code (`verification code`, `sign-in code`, `login code`, `security code`, `authentication code`, `2FA code`, `one-time password`, `one-time PIN`, `OTP`, `passcode`, `password reset code`, `your code`), also with its short name in brackets (`one-time password (OTP)`) and with up to five words after `for`, `to` or `from`, then `is`, `:`, `=` or `-`, then the code; after the bar of a table, and with a sender's name inside `your ... code`, a code of six characters or more; the code right behind the phrase when it has six characters or more; or a code of five characters or more alone on the next line that is not empty, where one line that asks to enter it may stand between;
- the code, then `is your`, then up to three words, then `code`, `OTP`, `passcode`, `PIN` or `one-time password`, unless the words go on to a piece of a program (`your code coverage`);
- `your code is`, then the code;
- `enter` or `use`, a code of six characters or more, then `to sign in`, `to log in` or `to verify`, or the code after `enter this code to sign in:`;
- a last line that binds a code to a site (`@example.com #482913`), which needs no words; the site has a dot and the code a digit, one in small letters also letters between digits, so a mention beside a tag stays. The fixed form is proof enough for a code that looks like a ticket or a standard (`#AB1234`); only a year is none there.

`code` alone binds nothing, so an error code, a discount code and a postal code stay. A year, the name of a standard or an algorithm (`RFC6238`, `SHA256`), of an error or a ticket (`TS2345`, `JIRA1234`), a number of up to five digits before a counted word (`1200 lines`) and a number after `line` or `PR` are no codes. A ticket such as `ABC-123` looks like a code of two groups and stays.

A login link has a path segment that names the action (`magic-link`, `login`, `reset-password`, `verify-email`, `confirm`, `invite`), in any spelling (`reset_password`, `resetPassword`), and an opaque value in a later segment or a query field: at least 16 characters that mix letters and digits as random text does. In the fields `code`, `token`, `otp`, `ticket` and `key` a shorter value counts too: four characters with a digit, ten letters, or for `code` six capitals. Fields that say where to go, who asks or where a visit came from (`next`, `client_id`, `utm_source`), the files of a page and the hashes of a source repository are no such value. Scheme and host stay. The codes are read before the links, since a link may hold the words that name a code, and once more after a link was cut short, since the code behind it may only then be near enough to its words. A link ends at white space, a quote, a closing bracket, `<` or any other backslash than one before a slash or such a mark. An escaped `&` or `=` and the marks Markdown escapes belong to it. A comma or a bar after the value ends it too, unless more of the link follows, and so do an exclamation mark and an asterisk with no word behind them.

Where it runs:

| Text | Place |
| --- | --- |
| A capture, body and guidance | before its id is computed |
| A turn of a session transcript, its text and the inputs of its tool calls | after the filters and capture boundaries judged the original turn, before anything is taken from it: import with its resumed part, the recall rows, the session hooks, and the handoff note, whoever writes it |
| An activity row, a stored session payload | with the text pass; this includes compaction extracts, host memory writes and session summaries |
| An ingested source | the summary, the derived section and the archived copy |

Digests of a text (`text_hash`, the id of a capture, the content hash of an extract or a summary, the hash of a prompt) are computed after the strip: a digest of the original would let a short code be found by trying. A generation report counts its prompt after the strip as well. A checkpoint an earlier release saved has the digest of its original text; the retry of the same checkpoint is compared with it in memory and still counts as the same, and no such digest is written. The hash of an ingested file (`source_content_hash`) is that of its unchanged bytes, because it has to match the file in the vault. A turn with such a secret that an earlier release stored has another key for that reason: an import of its transcript again adds a row without the secret beside the old one, which stays as it is.

An extract, a heading and a table cell are cut to their limit after the strip, not before. A heading and a title are read with their line breaks before they are folded onto one line. The audit after a compaction looks for a pinned line by the words it was written with, and shows and stores it without the code. What is left of a login link names no page, so the miner refuses it as it refused the link, and no fact is made of it.

What stays as it is: a file of the user in the vault, which the search reads as it stands; a quote on the task board and in a distilled source, which has to match its original; the address a source is known by.

## Decision 8: login cookies in names, layouts and trees

These readings stand beside the cookie rules and run on what those left.

1. **Names.** A name whose words hold `cookie`, followed at most by `header`, `string`, `value` or `jar`, is read like the header: `SESSION_COOKIE`, `cookie_header`, `requestCookie`, a `cookieJar` list. In a list named `cookies` a text is read so when the value of its pair is long and holds a digit. Its value is hidden when it holds a `name=` pair or is a random value. A name that tells something about a cookie (`hasCookie`) and an attribute alone (`SameSite=Lax`) stay. `SESSION_COOKIE=laravel_session`, `cookie_name` and `COOKIE_DOMAIN` stay.
2. **Layouts.** The name in bold or code marks, in the cell of a table before the value, on a line of its own before the value (a copied header list, a YAML block), and the lines a folded header goes on with. curl's `-H` with the header glued to it.
3. **Trees.** `redactStructured` and the stored rows read a pair and a flat list of headers, the cookie glued to curl's `-b`, and the entries of a cookie list named by `key`. Both use one function for an item that is a value by the item before it.

XML, url-encoded text, printed objects of programs, a map of names to values and the lines of a cookie file are not read, and the documentation says so.

## Decision 9: one redactor for the `--json` envelope

The envelope around the output of a command without a JSON form of its own used a list of words of its own. It now uses the common redactor, with URL credentials and the vendor token shapes, but without the pass for long mixed runs, since a caller reads ids and file names from that output. A new option of the redactor, `redactVendorTokens`, selects that. The words of the common list are also read at the end of a longer word there, as the envelope did before. The redactor is loaded only when such output is written, so no start loads more. Where a flag is followed by another flag, as in help and completion scripts, the second is no value of the first there. The word on the line after a label is hidden, and when it is a label itself, its value is read first.

## Modules

All files belong to units without a declaration, apart from `core/brain/sessions`, whose `module.json` gains the import of `core/redactor.ts` as an exception until that file has its owner.

## Verification

| Behaviour | Level | Source |
| --- | --- | --- |
| A table row whose key cell names a credential is stored with its value cell hidden, in the note and in the archived copy. | law | `docs/architecture.md`, security rules |
| A row whose key cell names no credential keeps its value unchanged. | law | decision 3 |
| A stored payload field whose name declares a credential is written with its value hidden, whatever the value looks like. | law | `docs/architecture.md`, security rules |
| A field whose name declares no credential and whose text holds none is stored unchanged. | law | decision 1 |
| The stored payload, read back without the export path, holds no supplied synthetic secret. | law | `docs/architecture.md`, security rules |
| The value of an assignment hidden with token redaction off is hidden with it on; where several run together without a break, the two may divide the text differently. | law | decision 4 |
| A label that names no credential keeps its value in both modes. | law | decision 4 |
| A credential that is hidden after a space is hidden after a colour code. | law | decision 5 |
| Text with colour codes and no credential stays byte for byte. | law | decision 5 |
| A share link of the five services keeps scheme, host and path and loses its fragment. | law | decision 6 |
| Any other link keeps its fragment. | law | decision 6 |
| A login cookie is hidden in every named form, and in a tree as in the text of that tree. | law | decision 8 |
| Text about cookies that holds none stays. | law | decision 8 |
| Received text is stored, mined and recalled without a recognised one-time code or login link. | law | decision 7 |
| Text with no such code or link is left unchanged by the strip. | law | decision 7 |

| Pair | Hidden | Kept | Defect the check must catch | Test |
| --- | --- | --- | --- | --- |
| table row | `api_key,<synthetic>` | `colour,blue`; `primary_key,id`; a two-column task list | the name cell is not consulted | `tests/core/brain/ingest/table-credential-rows.test.ts` |
| stored field | `password: plainword`, and a number, a flag, a list, an object | `note: plainword`, `dedupe_key`, `input_tokens`, `cache_key`, a reference in `by_source` | the name of a field is lost on the way to its value | `tests/core/brain/continuity/redaction-keys.test.ts` |
| token mode | labels from every token prefix, credential word, suffix and sign | the same with a word that names no credential | the label is replaced before its value is read | `tests/core/redactor-token-labels.test.ts` |
| colour code | code, then every credential shape; code, token and a glued tail | code, then `hello` | the passes run in the other order, or on one form of the code | `tests/core/redactor-colour-codes.test.ts` |
| cookie | each name, layout and tree with one cookie | `SESSION_COOKIE=laravel_session`, `\| Cookie \| 12 g \|`, `tar -bsize=20` | a tree is read by its keys alone, or a name by the word alone | `tests/core/redactor-cookie-forms.test.ts` |
| share link | one link per service | `#install` on another host, and an ordinary page of the same host | the rule reads the host only, or no host | `tests/core/redactor-share-links.test.ts` |
| sign-in text | `your sign-in code is 482913` | `invoice 482913 is paid`, `OTP per RFC6238`, `verification code fix in PR 4821` | the strip runs at recall instead of before storage | `tests/core/redactor-sign-in.test.ts`, `tests/core/brain/sign-in-storage.test.ts` |

Every law is a generated-input property with the defect seeded once to see it fail. The storage check searches every file of a scratch vault and store for the synthetic code. Each new rule has a time check in `tests/core/redactor-forms-linear.test.ts`: many codes without a credential, many phrases without a code, a table on one line, repeated starts of a link, cookie names that run on. The hostile inputs of the cookie rules stay in `tests/core/redactor-cookies-linear.test.ts`. No modelled protocol changes: the model of secret custody promises that a protected result returns no supplied secret, and these rules only hide more.
