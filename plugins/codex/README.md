# Open Second Brain

![Open Second Brain: shared memory for your AI agents on every machine](https://github.com/itechmeat/open-second-brain/raw/main/docs/brand/banner@2x.png)

Open Second Brain is a program that runs on your machine and connects to the AI coding agents you use: Claude Code, Codex, Grok and [others](https://github.com/itechmeat/open-second-brain/blob/main/install.md#supported-clients).
It keeps the corrections, decisions and notes your agents save, turns corrections that repeat into rules, and lets later sessions, in the same agent or a different one, use those rules.

## Why

You correct an agent, and the next session makes the same mistake. You switch agents, and the new one knows nothing the old one learned.
With Open Second Brain connected, an agent can save a correction through its tools, and every connected agent can read the rules that come out of saved corrections. Every record names the agent that wrote it.
Once a day a background pass, called dream, makes a rule of a correction that keeps coming back. A rule stays while agents record that they applied it; it is retired when that record goes stale, when agents report it outdated, or when you reject it.

## What it looks like

An example. You tell your agents a few times not to use internal abbreviations, and they save it each time:

```text
Correction, saved three times:  Expand internal abbreviations in user-facing copy.
After dream and recorded use:   Confirmed rule: Expand internal abbreviations in user-facing copy.
```

On hosts with a session-start hook, such as Claude Code and Codex, each new session receives the confirmed rules; on other hosts the agent asks for them through a tool.
The rules are also written as plain Markdown pages into your vault's `o2b-memory/` folder (or the folder `view_target` names): `about-me.md` with the rules about you as a person, `rules.md` with every confirmed rule by whom it is about, a page per week of history, decisions and topics.
Rewrite a rule on `about-me.md` or `rules.md` and your wording becomes the rule; delete its line and the rule is retired. Your edit is stored the next time the pages are rendered, and it wins over anything an agent or a model recorded.

## Install

### The easy way: let your agent do it

Paste this into the agent you want to connect:

```text
Set up Open Second Brain for this agent. Follow the "Agent setup" procedure in
https://raw.githubusercontent.com/itechmeat/open-second-brain/main/llms.txt
If Bun or the open-second-brain package is missing, tell me the command and
install it after I agree. Ask me only the questions the procedure lists. Run
o2b setup without --apply, show me the plan, then stop and wait for my explicit
approval. Apply only the plan I approved, run the verification commands the
procedure names, report every step that did not pass, and tell me how to undo it.
```

### By hand

With [Bun](https://bun.sh/) 1.1 or later, install the package, then print the setup plan for your host (`--no-vault` instead of `--vault` if you do not use Obsidian):

```bash
bun add -g open-second-brain
o2b setup --target <host> --vault /path/to/vault --agent-name "<agent-name>" --timezone UTC
```

The second command writes nothing; add `--apply` to carry out the plan it printed. Every host, the remaining steps, verification and uninstall: [`install.md`](https://github.com/itechmeat/open-second-brain/blob/main/install.md).

## What you control

1. **What runs on your machine.** The `o2b` command line, two MCP servers your agent host starts, lifecycle hooks on hosts that have them, and once a day a detached dream worker on the one machine that owns dream ([install](https://github.com/itechmeat/open-second-brain/blob/main/install.md), [dream](https://github.com/itechmeat/open-second-brain/blob/main/docs/dream.md#how-dream-starts)). Dream starts by itself from an agent session, through a session-start hook or the MCP server; Pi, Aider and OpenClaw have neither, so on a machine with only those, run `o2b dream run`. Automatic dream is on by default; `o2b brain settings set dream.auto false` turns it off. A host you want to read and not write gets one server that refuses every write with `o2b install --target <host> --read-only --apply`; Aider, Pi, Claude Code, Hermes, OpenClaw and ZCode refuse that flag ([what that does not stop](https://github.com/itechmeat/open-second-brain/blob/main/docs/cli-reference.md#a-host-that-may-only-read)).
2. **What leaves your machine.** Dream's summaries and topic wording are written by the agent command you configure; items built from private records are included by default, and an agent that uses a hosted model sends them to its provider ([dream](https://github.com/itechmeat/open-second-brain/blob/main/docs/dream.md#what-a-session-can-and-cannot-do)). Remote embeddings and a decision model are optional and off until you configure them, and a remote embedding provider is not sent private pages; [every outbound path](https://github.com/itechmeat/open-second-brain/blob/main/docs/cli-reference.md#what-leaves-the-machine-unscanned-network-egress) is listed with what it sends. Exports hide what looks like a secret, and the words you name with `o2b brain redaction add` ([which places](https://github.com/itechmeat/open-second-brain/blob/main/docs/cli-reference.md#words-you-declare-to-be-hidden)).
3. **What it costs.** The software is MIT licensed. Dream's sessions use your agent's subscription or provider allowance; an optional decision model stops sending once a daily spending limit is reached, 0.50 USD unless you change it ([decision models](https://github.com/itechmeat/open-second-brain/blob/main/docs/decision-models.md)).
4. **Your notes.** Records live in a brain store, not in your notes: by default the vault's hidden `.open-second-brain-store/` folder, so the vault's own sync carries it to your other machines when that sync carries hidden folders (Obsidian Sync does not: then move the store to a folder another tool syncs, in the order [brain store](https://github.com/itechmeat/open-second-brain/blob/main/docs/brain-store.md#the-default-the-store-travels-with-the-vault) gives, before `store_root` is set), and note tools and search skip it. A 1.x brain kept in the vault's `Brain/` folder is moved into the store on upgrade, and the `Brain/` folder leaves the vault by itself once every machine has updated ([updating](https://github.com/itechmeat/open-second-brain/blob/main/docs/updating.md#upgrading-to-201)); a store that 2.0.0 left outside the vault moves in when you run `o2b store move-into-vault` on that machine with its agent sessions closed, and an `@o2b` marker you write in a note is annotated once it is captured ([how it works](https://github.com/itechmeat/open-second-brain/blob/main/docs/how-it-works.md#capture-surfaces)).
5. **Undo.** `o2b uninstall --target <host> --apply` removes what setup wrote for a host, and `bun remove -g open-second-brain` removes the package; your vault, notes and brain store are kept ([uninstall](https://github.com/itechmeat/open-second-brain/blob/main/install.md#uninstall)).
6. **Removed is not erased.** The store is append-only: retiring or correcting a rule adds a record, and the old one stays until a compaction rewrites it. Do not put a secret into the brain ([brain store](https://github.com/itechmeat/open-second-brain/blob/main/docs/brain-store.md#what-the-partitions-protect-and-what-they-do-not)).

## Works with Agentic Playbooks

[![Open Second Brain and Agentic Playbooks](https://github.com/itechmeat/open-second-brain/blob/main/docs/brand/banner-open-second-brain-apb.svg)](https://github.com/itechmeat/agentic-playbooks)

apb runs the agents; Open Second Brain gives those agents memory, so what the agents of one run recorded is there for the agents of the next. Each works without the other.
[Agentic Playbooks (apb)](https://github.com/itechmeat/agentic-playbooks) is a separate project.

## Documentation

[The documentation index](https://github.com/itechmeat/open-second-brain/blob/main/docs/README.md) groups the documents by what you want to do: get started, connect an agent, understand how it works, operate, upgrade, contribute.
Open work your agents leave, promise or wait for is kept on a task board on the machine where it is captured: [`docs/board.md`](https://github.com/itechmeat/open-second-brain/blob/main/docs/board.md).
Upgrading from 1.x: [`docs/updating.md`](https://github.com/itechmeat/open-second-brain/blob/main/docs/updating.md).

## Project

[CHANGELOG](https://github.com/itechmeat/open-second-brain/blob/main/CHANGELOG.md) · [Security policy](https://github.com/itechmeat/open-second-brain/blob/main/SECURITY.md) · [Source on GitHub](https://github.com/itechmeat/open-second-brain) · [MIT License](https://github.com/itechmeat/open-second-brain/blob/main/LICENSE)
