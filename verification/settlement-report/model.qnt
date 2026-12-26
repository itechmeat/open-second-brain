// The report of a settled staged write (design D7 of the change
// `session-start-context`): one staged entry, two session starts of its
// agent on one device, one interest file. `rule` names the one rule a
// control weakens; the ordinary model weakens none (`decisions.md`).
module report {
  const rule: str
  // How many crashes and how many holders that outlive the age of a claim the
  // environment may add.
  const CRASHES: int
  const MISJUDGED: int

  val STARTS = Set(1, 2)

  // "none", "staged", "settled": the entry of the review queue.
  var entry: str
  // Whether the owner's setting was on when the entry was staged.
  var consent: bool
  // The interest file: "absent", "open", or "claimed" under the name of `holder`.
  var file: str
  var holder: int
  // Each start: "idle", "looked", "claimed", "printed", "done", "dead".
  var phase: int -> str
  // Reports written to an agent, crashes, crashes after the report and
  // before its claim was deleted, and claims taken from a living holder.
  var printed: int
  var crashed: int
  var unmarked: int
  var misjudged: int

  action init = all {
    entry' = "none",
    consent' = false,
    file' = "absent",
    holder' = 0,
    phase' = STARTS.mapBy(_ => "idle"),
    printed' = 0,
    crashed' = 0,
    unmarked' = 0,
    misjudged' = 0,
  }

  action counters = all {
    printed' = printed, crashed' = crashed, unmarked' = unmarked, misjudged' = misjudged,
  }

  action stage = {
    nondet on = Set(true, false).oneOf()
    all {
      entry == "none",
      entry' = "staged",
      consent' = on,
      file' = if (on or rule == "ask-nobody") "open" else "absent",
      holder' = holder, phase' = phase, counters,
    }
  }

  action settle = all {
    entry == "staged",
    entry' = "settled",
    consent' = consent, file' = file, holder' = holder, phase' = phase, counters,
  }

  // A start reads the open interest and the ledger; without a verdict it says nothing.
  action look = {
    nondet s = STARTS.oneOf()
    all {
      phase.get(s) == "idle",
      file == "open",
      entry == "settled" or rule == "skip-verdict",
      phase' = phase.set(s, "looked"),
      entry' = entry, consent' = consent, file' = file, holder' = holder, counters,
    }
  }

  // The rename: one start gets the file, the other finds it gone.
  action claim = {
    nondet s = STARTS.oneOf()
    all {
      phase.get(s) == "looked",
      if (file == "open" or rule == "mark-after") all {
        phase' = phase.set(s, "claimed"),
        file' = if (rule == "mark-after") file else if (rule == "drop-first") "absent" else "claimed",
        holder' = s,
      } else all {
        phase' = phase.set(s, "done"), file' = file, holder' = holder,
      },
      entry' = entry, consent' = consent, counters,
    }
  }

  action print = {
    nondet s = STARTS.oneOf()
    all {
      phase.get(s) == "claimed",
      phase' = phase.set(s, "printed"),
      printed' = printed + 1,
      entry' = entry, consent' = consent, file' = file, holder' = holder,
      crashed' = crashed, unmarked' = unmarked, misjudged' = misjudged,
    }
  }

  // A start deletes only the claim that carries its own name.
  action finish = {
    nondet s = STARTS.oneOf()
    all {
      phase.get(s) == "printed",
      phase' = phase.set(s, "done"),
      file' = if (rule == "mark-after" or (file == "claimed" and holder == s)) "absent" else file,
      holder' = holder, entry' = entry, consent' = consent, counters,
    }
  }

  action crash = {
    nondet s = STARTS.oneOf()
    all {
      crashed < CRASHES,
      Set("looked", "claimed", "printed").contains(phase.get(s)),
      phase' = phase.set(s, "dead"),
      crashed' = crashed + 1,
      unmarked' = if (phase.get(s) == "printed") unmarked + 1 else unmarked,
      entry' = entry, consent' = consent, file' = file, holder' = holder,
      printed' = printed, misjudged' = misjudged,
    }
  }

  // A later start puts back a claim that is older than any start may live.
  action recover = {
    nondet s = STARTS.oneOf()
    all {
      phase.get(s) == "idle",
      file == "claimed",
      phase.get(holder) == "dead",
      file' = "open", holder' = 0,
      phase' = phase, entry' = entry, consent' = consent, counters,
    }
  }

  // The same with a holder that lives past that age.
  action misjudge = {
    nondet s = STARTS.oneOf()
    all {
      misjudged < MISJUDGED,
      phase.get(s) == "idle",
      file == "claimed",
      Set("claimed", "printed").contains(phase.get(holder)),
      misjudged' = misjudged + 1,
      file' = "open", holder' = 0,
      phase' = phase, entry' = entry, consent' = consent,
      printed' = printed, crashed' = crashed, unmarked' = unmarked,
    }
  }

  action step = any { stage, settle, look, claim, print, finish, crash, recover, misjudge }

  // A report is given only after the entry settled.
  val reportAfterSettled = printed > 0 implies entry == "settled"
  // One report, and one more only for a crash between the report and the
  // deletion of its claim or for a living holder taken for dead.
  val reportOnce = printed <= 1 + unmarked + misjudged
  // A settled entry somebody asked about and nobody was told of keeps its interest.
  val reportNotLost =
    (consent and entry == "settled" and printed == 0) implies file != "absent"
  // Without consent nothing is reported.
  val reportOnlyAsked = printed > 0 implies consent

  // Witnesses: each is false exactly when its situation is reached.
  val neverReported = printed == 0
  val neverTwoLooked = not(STARTS.forall(s => phase.get(s) == "looked"))
  val neverReportedAfterCrash = not(printed > 0 and crashed > 0 and unmarked == 0)
  val neverSettledUnasked = not(entry == "settled" and not(consent))
}

module model {
  import report(rule = "none", CRASHES = 1, MISJUDGED = 1).*
}
