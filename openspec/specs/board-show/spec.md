# board-show Specification

## Purpose

What "show the board" does at local reach on the machine that holds the board: the board as text in every answer, in the layout the chat renders, and, where the machine can show it, the static HTML page opened in the default browser or, when the vault board is turned on and shows every item or is asked for, the vault board opened in Obsidian, chosen by one decision table in precedence order, opened without a shell, leaving the opened program running and without piling up tabs.

## Requirements

### Requirement: Show the board always answers with the board as text

Every answer to "show the board" at local reach on a machine that holds the board, from chat or from `o2b brain board open`, SHALL carry the board as text, whatever else it opens and whatever fails after the text is rendered, and SHALL say what it did: the surface chosen, what was written, opened or refreshed or why nothing was, and the pages it may name. Below local reach, and on a machine without the private partition, the answer SHALL be the fixed line of board-views instead.

#### Scenario: A headless machine

- **WHEN** the user asks to show the board on a machine with no desktop
- **THEN** the answer is the board as text and says that nothing could be opened there and where the vault board and the HTML page are

#### Scenario: A surface that fails

- **WHEN** rendering the HTML page fails and the opener of the Obsidian link fails
- **THEN** the answer still holds the board as text and names both attempts with their reasons

### Requirement: The text board fits the chat that shows it

The board as text SHALL come in two layouts: lists under one heading per column, and one Markdown table with a column per board column. The chat tool SHALL take the layout as a parameter, default lists; the agent contract SHALL ask agents to pass the table where their chat renders Markdown tables. The CLI SHALL print lists unless asked for the table.

#### Scenario: The table layout

- **WHEN** an agent shows the board with the table layout, a title holds a `|` and a line break, and a column holds fifteen items
- **THEN** the answer is one table with the five columns side by side, the pipe escaped, the line break collapsed, one item per cell, ten rows, and a last row counting what each column hides

#### Scenario: The default layout

- **WHEN** a caller shows the board without a layout
- **THEN** the answer lists each column under its own heading

### Requirement: The surface is chosen by one decision table

The surface SHALL be chosen by the first matching row of one decision table in a fixed order, after the refusals of board-views, which choose no surface. The surface `text`, opening set to `none`, a machine with neither a desktop nor a configured open command (the HTML file is written but not opened when `html` was asked there), an HTML destination inside the vault or the view folder, and an empty board under `auto` SHALL get the text and no opened surface.

#### Scenario: An empty board

- **WHEN** the board holds nothing and the surface is `auto`
- **THEN** nothing is opened, and the answer holds the text with the capture-health line

#### Scenario: No store

- **WHEN** a machine with no store and a desktop asks to show the board
- **THEN** the answer is the fixed line of a machine without a board, nothing is opened and no HTML page is written

#### Scenario: A store without the private partition

- **WHEN** a machine whose store does not hold the private partition and a desktop asks to show the board
- **THEN** the answer is the same fixed line with the same action value as a machine with no store, nothing is opened and no HTML page is written

### Requirement: An explicit vault surface opens the vault board or says why not

An explicit `vault` request SHALL open the vault board only when the selected board is the common or a project board, its page exists and is this store's, and Obsidian is present or an open command is configured; otherwise it SHALL open nothing and give the reason with the text. An answer that opened it SHALL say it holds the shared commitments only and the cards are in the text and on the HTML page. A topic's board has no vault page; the answer SHALL say so.

#### Scenario: The vault board asked for where it cannot open

- **WHEN** the user asks for the vault board explicitly, `board.md` exists, and Obsidian is not present
- **THEN** nothing is opened, and the answer gives the text, says the vault board needs Obsidian to open as a board, and names `board.md`

#### Scenario: A topic's board asked for in the vault

- **WHEN** the user asks for a topic's board with the vault surface on a desktop with Obsidian
- **THEN** nothing is opened, and the answer gives the text and says a topic's board has no vault page

#### Scenario: The vault board opened with cards on the board

- **WHEN** the user asks for the vault board explicitly on a desktop with Obsidian while the board holds cards
- **THEN** `board.md` is opened, and the answer says the vault board holds the shared commitments only and the cards are in the text and on the HTML page

#### Scenario: The vault board asked for where it does not exist

- **WHEN** the user asks for the vault board explicitly with the view switched off
- **THEN** nothing is opened and the answer gives the text and says why there is no vault board

### Requirement: Auto picks the vault board only where it shows every item, else the HTML page

Under `auto`, a machine where Obsidian is present or an open command is configured SHALL get the vault board page only when `board.vault_board` is `on`, the page shows at least one item of the selected board and that board holds no card and no placement, so the page shows every item in its column; every other `html` or `auto` request reaching this point SHALL get the HTML page, so a board holding a card always opens the HTML page. A file SHALL be opened only after its existence is checked.

#### Scenario: A desktop with Obsidian and no card

- **WHEN** a local caller on a desktop asks to show the board, `board.vault_board` is `on`, the view folder is inside a vault with an `.obsidian` folder, Obsidian has run on the machine, `board.md` exists with shared pledges, and the board holds no card and no placement
- **THEN** the vault board is opened in Obsidian and the answer says which file

#### Scenario: The vault board off by default

- **WHEN** a local caller on a desktop with Obsidian asks to show the board, `board.vault_board` was never set, and a `board.md` from an earlier `on` is still in the view folder
- **THEN** the HTML page is opened, because the vault family is off

#### Scenario: A desktop without Obsidian

- **WHEN** a local caller on a desktop asks to show the board and Obsidian has never run on the machine
- **THEN** the HTML page is rendered and opened in the default browser

#### Scenario: A board with cards

- **WHEN** the board holds cards and shared pledges, and the machine has a desktop with Obsidian
- **THEN** the HTML page is opened, because the vault board would show none of the cards

#### Scenario: A placed pledge

- **WHEN** the board holds no card, a shared pledge was moved to Doing on the board, and the machine has a desktop with Obsidian
- **THEN** the HTML page is opened, because the vault board shows the pledge in To do

#### Scenario: An explicit surface

- **WHEN** the user asks for the HTML page on a machine where the vault board would be chosen
- **THEN** the HTML page is opened

### Requirement: A desktop is detected from the session

A session SHALL count as a desktop on macOS and Windows unless it is a remote shell, and on other systems only when a display is named and it is not a remote shell. A remote shell SHALL be recognised by the variables a secure shell server sets, even with a forwarded display. A configured open command SHALL be used on any session; an explicit surface alone SHALL never override the absence of a desktop.

#### Scenario: A remote shell to a desktop machine

- **WHEN** `o2b brain board open` runs over a secure shell on a macOS machine with no open command configured
- **THEN** no opener runs, and the answer gives the text and the page paths

#### Scenario: Linux without a display

- **WHEN** it runs on Linux with no display named
- **THEN** no opener runs

#### Scenario: A forwarded display

- **WHEN** it runs over a secure shell with a display forwarded
- **THEN** no opener runs

#### Scenario: A configured command over a remote shell

- **WHEN** an open command is configured and `open` runs over a secure shell
- **THEN** the configured command runs once with the target as one argument

### Requirement: Obsidian opens the board without piling up tabs

The vault board SHALL be opened through Obsidian's `open` link with the file's absolute path and no pane type, so that Obsidian replaces its last active tab instead of adding one, and SHALL open the selected board's page unless the next requirement picks `board.base`. The answer SHALL name the file Obsidian was asked to show, not claim that a tab was seen.

#### Scenario: Asking twice

- **WHEN** the user asks to show the board twice with Obsidian chosen
- **THEN** the same link without a pane type is opened both times, and no link ever asks for a new tab, split or window

### Requirement: Only the common board opens as the Bases file

For the common board only, `board.base` SHALL be opened instead of `board.md` when the machine setting says so, or under `auto` when the vault does not enable the Kanban plugin, enables Bases, has card notes on and holds `board.base`. A project's board SHALL always open its own page. An answer that opened `board.base` SHALL say why and how to open `board.md` instead.

#### Scenario: The base is missing

- **WHEN** the vault's plugins lack the Kanban plugin and `board.base` does not exist
- **THEN** `board.md` is opened

#### Scenario: Bases is not enabled

- **WHEN** the vault's plugins lack the Kanban plugin, `board.base` exists, and the vault's core plugins do not enable Bases
- **THEN** `board.md` is opened

#### Scenario: The base is opened

- **WHEN** the vault enables Bases and not the Kanban plugin, and the user asks to show the common board
- **THEN** `board.base` is opened, and the answer says why and that the setting `board_obsidian_page: board` opens `board.md` instead

#### Scenario: A project board with the base chosen

- **WHEN** the machine setting chooses the base and the user asks to show a project's board
- **THEN** the project's page is opened, not `board.base`

### Requirement: A recently opened HTML page is refreshed, not opened again

A request that would open the HTML page within the reuse window after this machine last opened it SHALL rewrite the file and open nothing, and the answer SHALL say the file was rewritten, that a page opened from it reloads itself, and how to open it again. An explicit request to open it again SHALL open it. Concurrent requests SHALL make one decision. After the window the page SHALL be opened again even if a tab is still open, as `docs/board.md` states.

#### Scenario: Asking twice

- **WHEN** the user asks to show the board twice within the reuse window with the HTML page chosen
- **THEN** the opener ran once, the file was rewritten twice, and the second answer says the open page will refresh and how to open a new one

#### Scenario: Two requests at once

- **WHEN** two requests to show the HTML page arrive at the same moment outside the reuse window
- **THEN** the opener runs once, and the other answer says the page was refreshed

#### Scenario: After the window

- **WHEN** the user asks again after the reuse window has passed
- **THEN** the opener runs again

#### Scenario: Asking to open it again

- **WHEN** the user closed the tab and asks to open the board again explicitly
- **THEN** the opener runs and the page opens

#### Scenario: A reuse window of zero

- **WHEN** the machine setting `board_html_reuse_minutes` is 0 and the user asks to show the HTML page twice
- **THEN** the opener runs both times

### Requirement: A vault board file is the board only when a render of this store wrote it

A vault board file, the page or `board.base`, SHALL be opened or named as the board only when a render record of this store names that file; a file's own frontmatter SHALL prove nothing.

#### Scenario: A user's own file under the board's name

- **WHEN** the user asks for the vault board explicitly and `board.md` is a file of the user's that names this store in its frontmatter but no render of this store wrote
- **THEN** nothing is opened and the answer gives the text and the reason

### Requirement: An agent starts an opener at most once per window

A caller that is not a person at the command line SHALL start an opener at most once per reuse window for each surface, whatever it asks and whether or not the opener succeeded, within the default window when the reuse window is set to 0, and its answers SHALL NOT tell it to ask again with `new`; a person at the command line SHALL keep the explicit request to open again. Where the page may not be written, no launch time SHALL be written either, and an agent's request SHALL start nothing.

#### Scenario: An agent asks again and again

- **WHEN** an agent calls the tool ten times within the reuse window to open the HTML page with `new: true`
- **THEN** the opener runs once, and the other answers say the page was refreshed

#### Scenario: An agent's launch fails

- **WHEN** an agent's call starts the opener, the opener fails, the user repairs it, and an agent calls again within the reuse window
- **THEN** the opener does not run again, and the answers say the page was not opened and that a person can open it with `o2b brain board open --new`

#### Scenario: The reuse window set to 0

- **WHEN** `board_html_reuse_minutes` is 0 and an agent calls the tool ten times to open the HTML page with `new: true`
- **THEN** the opener runs once, while a person's requests at the command line each open the page

### Requirement: A failed launch is not an opening

A launch whose opener failed SHALL NOT count as an opening of the HTML page for a person at the command line, so the person's next request starts the opener again.

#### Scenario: A failed launch

- **WHEN** the opener fails on the user's request at the command line, the user repairs it, and asks again within the reuse window
- **THEN** the opener runs again

### Requirement: Openers run without a shell

Pages SHALL be opened by a native program resolved to an absolute path and started with an argument array and no shell: the configured command when the machine setting names one, otherwise `open` on macOS, `rundll32.exe url.dll,FileProtocolHandler` on Windows and `xdg-open` elsewhere. A batch launcher SHALL be refused, `none` SHALL open nothing, and a link or path with shell characters or spaces SHALL reach the program as one unchanged argument.

#### Scenario: A link with an ampersand

- **WHEN** the Obsidian link holds `&` and the opener runs on Windows
- **THEN** the program receives the whole link as one argument and nothing else runs because of the ampersand

#### Scenario: A batch launcher or a missing program

- **WHEN** the configured command names a `.cmd` file, or a program that does not exist
- **THEN** nothing runs and the answer reports the opener failed with the reason

### Requirement: An opened program keeps running

A program the opener starts, and any program that one starts, SHALL keep running: the opener SHALL never end or signal a process. A program still running at the opener's deadline SHALL be reported as started with the hand-over not confirmed, never as a failure.

#### Scenario: A launcher that starts a program and exits

- **WHEN** the opener is a launcher that starts a long-running program and exits at once with status 0
- **THEN** the answer reports the page opened and the started program is still running afterwards

#### Scenario: A configured command that stays running

- **WHEN** the configured open command is an application that keeps running in front after it opened the page
- **THEN** after the deadline the answer reports the page as opened with the hand-over not confirmed, and the application is still running

#### Scenario: Opening switched off

- **WHEN** the machine setting says `none`
- **THEN** no opener runs and the answer gives the text and the page paths

### Requirement: When nothing can be opened the answer says so

When the opener fails, exits with an error, or nothing may be opened, the answer SHALL give the board as text, the surface it tried, the reason (with the exit status), and the paths of the vault board and of the HTML page where they exist. Under `auto`, a failed Obsidian link SHALL fall back to the HTML page once; an explicit surface and a failed HTML opener SHALL end there.

#### Scenario: The Obsidian link is not registered

- **WHEN** the system opener exits with an error on the Obsidian link under `auto`
- **THEN** the HTML page is opened instead, and the answer says the Obsidian link failed with its status

#### Scenario: Both openers fail

- **WHEN** the Obsidian link fails and then the HTML opener fails
- **THEN** the answer holds the text and reports both attempts with their statuses

### Requirement: No board surface needs Obsidian

The board SHALL be fully readable without Obsidian: as text in every answer and as the HTML page in any browser, and, when the vault family is turned on, its shared commitments as `board.md` in any Markdown viewer. No answer SHALL fail or come back empty because Obsidian, its plugins, Bases or any generated page are absent.

#### Scenario: A plain folder of Markdown

- **WHEN** the vault is a plain folder never opened in Obsidian and the user asks to show the board on a desktop
- **THEN** the HTML page opens and the answer holds the board as text, and with `board.vault_board` on, `board.md` is readable as headings and tasks

### Requirement: The default surface is a machine setting

The machine setting `board_surface` SHALL take `auto` (the default, which opens the HTML page while the vault family is off), `vault`, `html` or `text`, with an environment twin that wins over the machine config; a surface named in the request SHALL win over both. `text` SHALL open nothing.

#### Scenario: Text by setting

- **WHEN** `board_surface` is `text` and the user asks to show the board on a desktop
- **THEN** only the text is returned, no opener runs and no HTML page is created

#### Scenario: Three sources at once

- **WHEN** the machine config says `vault`, the environment says `text`, and the request names `html`
- **THEN** the HTML page is used
